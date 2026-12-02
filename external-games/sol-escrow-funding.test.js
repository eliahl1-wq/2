import assert from 'node:assert/strict';
import test from 'node:test';
import bs58 from 'bs58';
import { Keypair } from '@solana/web3.js';
import { clashFundingMemo, inspectClashEscrowFunding } from './sol-escrow-funding.js';

const source = Keypair.generate().publicKey, escrow = Keypair.generate().publicKey;
const signature = bs58.encode(Buffer.alloc(64, 12));
const intent = { matchId: 'match', playerId: 'player', source: source.toBase58(), escrow: escrow.toBase58(), amountLamports: 3_000_000,
    nonce: 'random-funding-intent', startsAtSeconds: 100, expiresAtSeconds: 200 };
const matching = () => ({ meta: { err: null }, blockTime: 150, transaction: { signatures: [signature], message: {
    accountKeys: [{ pubkey: source, signer: true }], instructions: [
        { programId: '11111111111111111111111111111111', parsed: { type: 'transfer', info: { source: intent.source, destination: intent.escrow, lamports: intent.amountLamports } } },
        { programId: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', parsed: clashFundingMemo(intent) },
    ],
} } });
const inspect = transaction => inspectClashEscrowFunding({ intent, signature, rpc: { getParsedTransaction: async (actual, options) => {
    assert.equal(actual, signature);
    assert.equal(options.commitment, 'finalized');
    return transaction;
} } });

test('a finalized transfer is tied to the exact match, player, payer, escrow and lamport amount', async () => {
    assert.deepEqual(await inspect(null), { status: 'pending' });
    assert.deepEqual(await inspect(matching()), { status: 'confirmed', hold: {
        matchId: intent.matchId, playerId: intent.playerId, state: 'confirmed', amountLamports: intent.amountLamports, reference: signature,
    } });
});

test('changes to a signed funding receipt cannot be accepted', async () => {
    for (const change of [
        tx => { tx.meta.err = 'failed'; }, tx => { tx.blockTime = 201; },
        tx => { tx.transaction.message.accountKeys[0].signer = false; },
        tx => { tx.transaction.signatures[0] = 'different'; },
        tx => { tx.transaction.message.instructions[0].parsed.info.lamports--; },
        tx => { tx.transaction.message.instructions[0].parsed.info.destination = intent.source; },
        tx => { tx.transaction.message.instructions[1].parsed = clashFundingMemo({ ...intent, matchId: 'another-match' }); },
    ]) {
        const tx = matching();
        change(tx);
        assert.deepEqual(await inspect(tx), { status: 'review' });
    }
});
