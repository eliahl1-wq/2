import bs58 from 'bs58';
import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';

const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const ESCROW_REFUND_BUFFER = 2_000_000;

export async function quoteEscrowWithdrawal({ rpc, escrow, vault, id }) {
    const [balance, rent, latest] = await Promise.all([
        rpc.getBalance(escrow, 'finalized'), rpc.getMinimumBalanceForRentExemption(0), rpc.getLatestBlockhash('finalized'),
    ]);
    const compose = amount => new Transaction({ feePayer: escrow, ...latest }).add(
        SystemProgram.transfer({ fromPubkey: escrow, toPubkey: vault, lamports: amount }),
        new TransactionInstruction({ keys: [], programId: MEMO, data: Buffer.from(`clash-vault:${id}`) }),
    );
    const { value: fee } = await rpc.getFeeForMessage(compose(1).compileMessage(), 'finalized');
    if (![balance, rent, fee].every(Number.isSafeInteger) || balance < 0 || rent < 0 || fee <= 0) {
        throw new Error('Solana did not provide a valid withdrawal quote.');
    }
    return { balance, retained: rent + ESCROW_REFUND_BUFFER, amount: Math.max(0, balance - rent - ESCROW_REFUND_BUFFER - fee),
        fee, compose, lastValidBlockHeight: latest.lastValidBlockHeight };
}

export function signEscrowWithdrawal(quote, amount, signer) {
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > quote.amount) throw new RangeError('Outside available escrow surplus.');
    const tx = quote.compose(amount);
    tx.sign(signer);
    return { amount, fee: quote.fee, lastValidBlockHeight: quote.lastValidBlockHeight,
        signature: bs58.encode(tx.signature), wire: tx.serialize().toString('base64') };
}

export async function reconcileEscrowWithdrawal(rpc, attempt) {
    const status = (await rpc.getSignatureStatuses([attempt.signature], { searchTransactionHistory: true })).value[0];
    if (status?.confirmationStatus === 'finalized') return status.err ? 'failed' : 'settled';
    if (status) return 'pending';
    if (await rpc.getBlockHeight('finalized') > attempt.lastValidBlockHeight) return 'expired_unconfirmed';
    const signature = await rpc.sendRawTransaction(Buffer.from(attempt.wire, 'base64'), { preflightCommitment: 'confirmed', maxRetries: 0 });
    if (signature !== attempt.signature) throw new Error('Unexpected withdrawal signature.');
    return 'pending';
}
