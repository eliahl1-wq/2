import { createHash } from 'node:crypto';
import bs58 from 'bs58';
import { PublicKey } from '@solana/web3.js';

const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

// Created by the server from an immutable funding intent, not from an HTTP body.
export function clashFundingMemo({ matchId, playerId, source, escrow, amountLamports, nonce }) {
    return `arenifi-clash:${createHash('sha256').update(JSON.stringify([matchId, playerId, source, escrow, amountLamports, nonce])).digest('hex')}`;
}

export async function inspectClashEscrowFunding({ rpc, intent, signature }) {
    if (typeof signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)
        || bs58.decode(signature).length !== 64) throw new TypeError('Invalid funding signature.');
    const { matchId, playerId, source, escrow, amountLamports, nonce, startsAtSeconds, expiresAtSeconds } = intent;
    if (new PublicKey(source).equals(new PublicKey(escrow)) || !Number.isSafeInteger(amountLamports) || amountLamports <= 0
        || ![matchId, playerId, nonce].every(value => typeof value === 'string' && value.length > 0)
        || !Number.isSafeInteger(startsAtSeconds) || !Number.isSafeInteger(expiresAtSeconds) || expiresAtSeconds <= startsAtSeconds) {
        throw new TypeError('Invalid immutable funding intent.');
    }
    const transaction = await rpc.getParsedTransaction(signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
    if (!transaction) return { status: 'pending' };
    const message = transaction.transaction?.message;
    const instructions = message?.instructions || [];
    const transfer = instructions.find(ix => ix.programId?.toString() === SYSTEM_PROGRAM && ix.parsed?.type === 'transfer');
    const memo = instructions.find(ix => ix.programId?.toString() === MEMO_PROGRAM);
    const info = transfer?.parsed?.info;
    if (transaction.meta?.err !== null || transaction.transaction?.signatures?.[0] !== signature
        || !Number.isSafeInteger(transaction.blockTime) || transaction.blockTime < startsAtSeconds || transaction.blockTime > expiresAtSeconds
        || instructions.length !== 2 || memo?.parsed !== clashFundingMemo(intent)
        || !message?.accountKeys?.some(key => key.pubkey?.toString() === source && key.signer === true)
        || info?.source !== source || info?.destination !== escrow || info?.lamports !== amountLamports) return { status: 'review' };

    // The future reservation store must consume this signature once and lock
    // one receipt per funding intent before placing the match into Ready.
    return { status: 'confirmed', hold: { matchId, playerId, state: 'confirmed', amountLamports, reference: signature } };
}
