import { randomUUID } from 'node:crypto';
import bs58 from 'bs58';
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemInstruction, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { clashFundingMemo, inspectClashEscrowFunding } from './sol-escrow-funding.js';
import { createClashEscrowDisbursement } from './sol-escrow-disbursement.js';
import { quoteClashStake } from './sol-settlement-plan.js';
import { quoteEscrowWithdrawal, signEscrowWithdrawal, reconcileEscrowWithdrawal } from './escrow-withdrawal.js';

const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const DEFAULT_TIERS_USD = [2, 5, 10];
const decodeKeypair = secret => Keypair.fromSecretKey(bs58.decode(secret || ''));
const ENTRY_FEE_BUFFER = 10_000;

export function readClashEscrowAddress(env) {
    try { return decodeKeypair(env.CLASH_ROYALE_ESCROW_SECRET).publicKey.toBase58(); } catch { return null; }
}

export async function readClashWalletBalances({ env, rpc, solPrice }) {
    // Display escrow independently of whether new paid matches are open.
    const read = async secret => {
        let publicKey;
        try { publicKey = decodeKeypair(secret).publicKey; } catch { return null; }
        const address = publicKey.toBase58();
        try {
            const balanceSol = await rpc.getBalance(publicKey, 'confirmed') / LAMPORTS_PER_SOL;
            return { address, balanceSol, balanceUsd: Number.isFinite(solPrice) && solPrice > 0 ? balanceSol * solPrice : null };
        } catch { return { address, balanceSol: null, balanceUsd: null }; }
    };
    return { escrow: await read(env.CLASH_ROYALE_ESCROW_SECRET) };
}

export function createClashPaidRuntime({ env, rpc, walletFor, getSolPrice = () => null }) {
    if (env.DEV_FREE_PLAY === 'true') return null;
    const rawTiers = env.CLASH_ROYALE_PAID_STAKES_USD?.trim();
    const tiers = [...new Set(rawTiers ? rawTiers.split(',').map(Number) : DEFAULT_TIERS_USD)].filter(value =>
        Number.isSafeInteger(value) && value >= 1 && value <= 100).sort((a, b) => a - b).slice(0, 4);
    const admissionEnabled = env.CLASH_ROYALE_REAL_STAKES_ENABLED === 'true' && tiers.length > 0;
    let escrow, legacyFeePayer, vault;
    try {
        escrow = decodeKeypair(env.CLASH_ROYALE_ESCROW_SECRET);
        vault = new PublicKey(env.OWNER_VAULT_ADDRESS);
        if (escrow.publicKey.equals(vault)) return null;
    } catch { return null; }
    try { legacyFeePayer = decodeKeypair(env.CLASH_ROYALE_FEE_PAYER_SECRET); } catch { /* Optional, only for previously opened matches. */ }
    const escrowAddress = escrow.publicKey.toBase58();
    async function playerWallet(id) {
        const wallet = await walletFor(id);
        return wallet && ![escrow.publicKey, legacyFeePayer?.publicKey, vault].some(key => key?.equals(wallet.publicKey)) ? wallet : null;
    }
    return {
        admissionEnabled, tiers, escrowAddress, feePayerAddress: escrowAddress, legacyFeePayerAddress: legacyFeePayer?.publicKey.toBase58(),
        quoteTiers() {
            const solPriceUsd = getSolPrice();
            return tiers.map(stakeUsd => {
                const lamports = Math.round(stakeUsd / solPriceUsd * LAMPORTS_PER_SOL);
                if (!Number.isFinite(solPriceUsd) || solPriceUsd <= 0 || !Number.isSafeInteger(lamports) || lamports < 1_000_000 || lamports > 1_000_000_000) return { stakeUsd };
                const quote = quoteClashStake(lamports);
                return quote.payoutLamports > quote.stakeLamports ? { stakeUsd, solPriceUsd, ...quote } : { stakeUsd };
            });
        },
        async hasStakeBalance(playerId, stakeLamports) {
            const wallet = await playerWallet(playerId);
            if (!wallet) return false;
            const [balance, reserve] = await Promise.all([
                rpc.getBalance(wallet.publicKey, 'confirmed'), rpc.getMinimumBalanceForRentExemption(0),
            ]);
            return balance >= stakeLamports + reserve + ENTRY_FEE_BUFFER;
        },
        async prepareFunding(match, playerId, now) {
            const wallet = await playerWallet(playerId);
            if (!wallet) return null;
            const legacy = match.paid?.feePayer && match.paid.feePayer !== escrowAddress;
            const feePayer = legacy ? legacyFeePayer : wallet;
            if (!feePayer || (legacy && match.paid.feePayer !== feePayer.publicKey.toBase58())) return null;
            const amountLamports = match.quote.stakeLamports;
            const [balance, reserve, networkFees, latest, escrowAccount] = await Promise.all([
                rpc.getBalance(wallet.publicKey, 'confirmed'), rpc.getMinimumBalanceForRentExemption(0),
                legacy ? rpc.getBalance(feePayer.publicKey, 'confirmed') : null, rpc.getLatestBlockhash('confirmed'),
                rpc.getAccountInfo(escrow.publicKey, 'finalized'),
            ]);
            if (balance < amountLamports + reserve || (legacy && networkFees < reserve + 25_000) || !escrowAccount?.owner.equals(SystemProgram.programId)
                || escrowAccount.data.length !== 0 || escrowAccount.lamports < reserve) return null;
            const intent = { matchId: match._id, playerId, source: wallet.publicKey.toBase58(), escrow: escrowAddress, amountLamports,
                nonce: randomUUID(), startsAtSeconds: Math.floor(now / 1000) - 5, expiresAtSeconds: Math.ceil(+match.deadline / 1000) + 600 };
            const tx = new Transaction({ feePayer: feePayer.publicKey, ...latest }).add(
                SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: escrow.publicKey, lamports: amountLamports }),
                new TransactionInstruction({ keys: [], programId: MEMO, data: Buffer.from(clashFundingMemo(intent)) }),
            );
            if (!legacy) {
                const { value: fee } = await rpc.getFeeForMessage(tx.compileMessage(), 'confirmed');
                if (!Number.isSafeInteger(fee) || fee <= 0) throw new Error('Clash entry network fee unavailable.');
                if (balance < amountLamports + reserve + fee) return null;
            }
            tx.sign(...(legacy ? [feePayer, wallet] : [wallet]));
            return { state: 'pending', intent, signature: bs58.encode(tx.signature), wire: tx.serialize().toString('base64'),
                lastValidBlockHeight: latest.lastValidBlockHeight };
        },
        async reconcileFunding(attempt, maySend) {
            const { signature, intent, lastValidBlockHeight } = attempt;
            if (intent.escrow !== escrowAddress) return { state: 'review' };
            const status = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
            if (status?.confirmationStatus === 'finalized') {
                if (status.err) return { state: 'failed' };
                const verified = await inspectClashEscrowFunding({ rpc, intent, signature });
                if (verified.status === 'confirmed') return { state: 'confirmed', hold: verified.hold };
                return { state: verified.status };
            }
            if (!status && await rpc.getBlockHeight('finalized') > lastValidBlockHeight) return { state: 'review' };
            if (!status && maySend) {
                // Skip preflight so an insufficient balance can be recorded as a
                // definitive failed transaction rather than retried with a new signature.
                const returned = await rpc.sendRawTransaction(Buffer.from(attempt.wire, 'base64'), { skipPreflight: true, maxRetries: 0 });
                if (returned !== signature) throw new Error('RPC returned an unexpected stake signature.');
            }
            return { state: 'pending' };
        },
        async inspectSettlementAttempt(signature) {
            if (typeof signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) return 'unknown';
            let status;
            try {
                if (bs58.decode(signature).length !== 64) return 'unknown';
                status = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
            } catch { return 'unknown'; }
            if (status?.confirmationStatus !== 'finalized') return status ? 'pending' : 'unknown';
            if (status.err === null) return 'settled';
            return status.err && (typeof status.err === 'object' || typeof status.err === 'string') ? 'failed' : 'unknown';
        },
        async inspectArchivedSettlementExpiry(record, matchId) {
            // Match journal only. Prove this is the stored, ordinary blockhash-
            // based transaction, not a durable-nonce or arbitrary signature.
            if (record?._id !== `clash:${matchId}` || !Number.isSafeInteger(record.lastValidBlockHeight)
                || record.lastValidBlockHeight <= 0 || !record.blockhash || !record.signature || !record.wire) return 'unknown';
            try {
                const tx = Transaction.from(Buffer.from(record.wire, 'base64'));
                if (!tx.signature || bs58.encode(tx.signature) !== record.signature
                    || !tx.verifySignatures() || tx.recentBlockhash !== record.blockhash
                    || tx.instructions.length < 2) return 'unknown';
                const memo = tx.instructions.at(-1);
                if (!memo.programId.equals(MEMO) || memo.data.toString() !== record._id
                    || !tx.instructions.slice(0, -1).every(ix => ix.programId.equals(SystemProgram.programId)
                        && SystemInstruction.decodeTransfer(ix).fromPubkey.equals(escrow.publicKey))) return 'unknown';

                const height = await rpc.getBlockHeight('finalized');
                if (!Number.isSafeInteger(height) || height <= record.lastValidBlockHeight) return 'unknown';
                const [status, historical, validity] = await Promise.all([
                    rpc.getSignatureStatuses([record.signature], { searchTransactionHistory: true }),
                    rpc.getParsedTransaction(record.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 }),
                    rpc.isBlockhashValid(record.blockhash, { commitment: 'finalized' }),
                ]);
                const recent = status?.value?.[0];
                if (recent?.confirmationStatus === 'finalized') return recent.err === null ? 'settled' : recent.err ? 'failed' : 'unknown';
                if (recent !== null) return 'unknown';
                if (historical?.transaction?.signatures?.[0] === record.signature && historical.meta) {
                    return historical.meta.err === null ? 'settled' : historical.meta.err ? 'failed' : 'unknown';
                }
                return historical === null && validity?.value === false ? 'expired' : 'unknown';
            } catch { return 'unknown'; }
        },
        async escrowBalanceAboveRent() {
            const [balance, reserve] = await Promise.all([rpc.getBalance(escrow.publicKey, 'finalized'), rpc.getMinimumBalanceForRentExemption(0)]);
            return balance - reserve;
        },
        quoteWithdrawal: id => quoteEscrowWithdrawal({ rpc, escrow: escrow.publicKey, vault, id }),
        signWithdrawal: (quote, amount) => signEscrowWithdrawal(quote, amount, escrow),
        reconcileWithdrawal: attempt => reconcileEscrowWithdrawal(rpc, attempt),
        disbursement: (journal, payerAddress) => createClashEscrowDisbursement({ rpc, journal, escrow,
            feePayer: payerAddress === escrowAddress ? escrow : legacyFeePayer }),
        platformVault: vault.toBase58(),
    };
}
