import { createHash } from 'node:crypto';
import bs58 from 'bs58';
import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { planClashSettlement } from './sol-settlement-plan.js';

const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

// For an isolated escrow integration only: supply server-owned records and a
// dedicated payout journal. There is deliberately no HTTP or wallet wiring here.
export function createClashEscrowDisbursement({ rpc, journal, escrow, feePayer }) {
    const escrowPays = escrow.publicKey.equals(feePayer.publicKey);
    const readRecord = key => journal.findOne({ _id: key }, { readConcern: { level: 'majority' } });

    async function prepare({ payoutWallets, platformVault, reserveRefundFee, persistAttempt, ...input }) {
        const plan = planClashSettlement(input);
        if (plan.status !== 'planned') return plan;
        const transfers = plan.transfers.map(transfer => {
            const address = transfer.kind === 'platform' ? platformVault : payoutWallets.get(transfer.recipientId);
            if (!address) throw new Error('Missing recipient wallet pinned at entry.');
            const to = new PublicKey(address);
            if (to.equals(escrow.publicKey) || to.equals(feePayer.publicKey)) throw new Error('Invalid escrow disbursement destination.');
            return { ...transfer, to: to.toBase58() };
        });
        const planHash = createHash('sha256').update(JSON.stringify([escrow.publicKey.toBase58(), feePayer.publicKey.toBase58(), transfers])).digest('hex');
        const key = plan.settlementKey;
        const assertSamePlan = (record) => {
            if (record?.planHash !== planHash) throw new Error('A different settlement plan is already pinned for this match.');
            return record;
        };
        const existing = await readRecord(key);
        if (existing) return assertSamePlan(existing);

        const { blockhash, lastValidBlockHeight } = await rpc.getLatestBlockhash('finalized');
        function compose(items) {
            const tx = new Transaction({ feePayer: feePayer.publicKey, blockhash, lastValidBlockHeight });
            for (const { to, amountLamports } of items) tx.add(SystemProgram.transfer({
                fromPubkey: escrow.publicKey, toPubkey: new PublicKey(to), lamports: amountLamports,
            }));
            tx.add(new TransactionInstruction({ keys: [], programId: MEMO, data: Buffer.from(key) }));
            return tx;
        }
        let networkFeeLamports = 0;
        let finalTransfers = transfers;
        if (escrowPays) {
            const { value: fee } = await rpc.getFeeForMessage(compose(transfers).compileMessage(), 'finalized');
            if (!Number.isSafeInteger(fee) || fee <= 0) throw new Error('Clash settlement network fee unavailable.');
            networkFeeLamports = fee;
            const winner = transfers.find(transfer => transfer.kind === 'winner');
            if (winner) {
                if (winner.amountLamports <= fee) throw new Error('Clash winner payout cannot cover the network fee.');
                finalTransfers = transfers.map(transfer => transfer === winner ? { ...transfer, amountLamports: transfer.amountLamports - fee } : transfer);
            } else if (!await reserveRefundFee?.(fee)) return { status: 'refund_fee_buffer_required' };
        }
        const tx = compose(finalTransfers);
        tx.sign(...(escrowPays ? [escrow] : [feePayer, escrow]));
        const attempt = { planHash, transfers: finalTransfers, networkFeeLamports, blockhash, lastValidBlockHeight,
            signature: bs58.encode(tx.signature), wire: tx.serialize().toString('base64') };
        // Only the transaction that won this durable insert may ever be sent.
        try {
            if (persistAttempt) {
                const record = await persistAttempt(key, attempt);
                return record ? assertSamePlan(record) : { status: 'cancelled' };
            }
            return assertSamePlan(await journal.findOneAndUpdate({ _id: key }, { $setOnInsert: attempt }, {
                upsert: true, returnDocument: 'after', writeConcern: { w: 'majority' },
            }));
        } catch (error) {
            if (error.code !== 11000) throw error;
            return assertSamePlan(await readRecord(key));
        }
    }

    async function reconcile(settlementKey, { maySend } = {}) {
        const record = await readRecord(settlementKey);
        if (!record) throw new Error('No signed settlement journal entry.');
        const { signature, lastValidBlockHeight } = record;
        const status = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
        if (status?.confirmationStatus === 'finalized') return { status: status.err ? 'review' : 'settled', signature };
        if (status) return { status: 'pending', signature };
        if (await rpc.getBlockHeight('finalized') > lastValidBlockHeight) return { status: 'review', signature };
        // Never re-sign in this worker, even after expiry; an inconclusive RPC
        // response must not produce a second transfer with a new signature.
        if (maySend && !await maySend()) return { status: 'pending', signature };
        const returned = await rpc.sendRawTransaction(Buffer.from(record.wire, 'base64'), { preflightCommitment: 'confirmed', maxRetries: 0 });
        if (returned !== signature) throw new Error('RPC returned an unexpected settlement signature.');
        return { status: 'pending', signature };
    }

    return { prepare, reconcile };
}
