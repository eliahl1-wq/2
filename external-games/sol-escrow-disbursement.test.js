import assert from 'node:assert/strict';
import test from 'node:test';
import bs58 from 'bs58';
import { Keypair, SystemInstruction, Transaction } from '@solana/web3.js';
import { createClashEscrowDisbursement } from './sol-escrow-disbursement.js';
import { quoteClashStake } from './sol-settlement-plan.js';

function fixture({ escrowPays = false } = {}) {
    const escrow = Keypair.generate(), feePayer = escrowPays ? escrow : Keypair.generate(), records = new Map(), sent = [];
    const address = () => Keypair.generate().publicKey.toBase58();
    let status = null, height = 50, writes = 0;
    const journal = {
        async findOne({ _id }, options) { assert.equal(options.readConcern.level, 'majority'); return records.get(_id); },
        async findOneAndUpdate({ _id }, { $setOnInsert }, options) {
            assert.equal(options.writeConcern.w, 'majority');
            if (!records.has(_id)) { writes++; records.set(_id, { _id, ...$setOnInsert }); }
            return records.get(_id);
        },
    };
    const rpc = {
        getLatestBlockhash: async () => ({ blockhash: address(), lastValidBlockHeight: 100 }),
        getFeeForMessage: async message => {
            assert.equal(escrowPays, true);
            assert.equal(message.header.numRequiredSignatures, 1);
            return { value: 5000 };
        },
        getSignatureStatuses: async ([signature], options) => {
            assert.equal(options.searchTransactionHistory, true);
            assert.equal(signature, records.get('clash:fixture').signature);
            return { value: [status] };
        },
        getBlockHeight: async () => height,
        sendRawTransaction: async wire => {
            assert.equal(writes, 1);
            sent.push(wire.toString('base64'));
            return bs58.encode(Transaction.from(wire).signature);
        },
    };
    const input = { matchId: 'fixture', playerIds: ['a', 'b'], state: 'completed', result: { winnerId: 'b', verifiedByBothLogs: true },
        quote: quoteClashStake(10_000_000, 800), payoutWallets: new Map([['a', address()], ['b', address()]]), platformVault: address(),
        holds: ['a', 'b'].map(playerId => ({ matchId: 'fixture', playerId, state: 'confirmed', reference: `hold-${playerId}`, amountLamports: 10_000_000 })) };
    const worker = () => createClashEscrowDisbursement({ rpc, journal, escrow, feePayer });
    return { worker, input, escrow, feePayer, sent, setStatus: value => { status = value; }, expire: () => { height = 101; } };
}

test('one signed transaction is pinned before submission and resumed with the same signature', async () => {
    const f = fixture();
    const [first, second] = await Promise.all([f.worker().prepare(f.input), f.worker().prepare(f.input)]);
    assert.equal(first.signature, second.signature);
    const tx = Transaction.from(Buffer.from(first.wire, 'base64'));
    assert.ok(tx.verifySignatures());
    assert.ok(tx.feePayer.equals(f.feePayer.publicKey));
    assert.equal(tx.instructions.at(-1).data.toString(), 'clash:fixture');
    assert.deepEqual(tx.instructions.slice(0, -1).map(instruction => {
        const transfer = SystemInstruction.decodeTransfer(instruction);
        assert.ok(transfer.fromPubkey.equals(f.escrow.publicKey));
        return [transfer.toPubkey.toBase58(), transfer.lamports];
    }), [[f.input.payoutWallets.get('b'), 18_400_000n], [f.input.platformVault, 1_600_000n]]);
    assert.equal((await f.worker().reconcile(first._id)).status, 'pending');
    assert.equal((await f.worker().reconcile(first._id)).status, 'pending');
    assert.deepEqual(f.sent, [first.wire, first.wire]);
    f.setStatus({ confirmationStatus: 'confirmed', err: null });
    assert.equal((await f.worker().reconcile(first._id)).status, 'pending');
    f.setStatus({ confirmationStatus: 'finalized', err: null });
    assert.equal((await f.worker().reconcile(first._id)).status, 'settled');
    assert.equal(f.sent.length, 2);
});

test('escrow pays the network fee from the prize without changing the owner cut', async () => {
    const f = fixture({ escrowPays: true });
    const record = await f.worker().prepare(f.input);
    const tx = Transaction.from(Buffer.from(record.wire, 'base64'));
    assert.ok(tx.verifySignatures() && tx.feePayer.equals(f.escrow.publicKey));
    assert.equal(tx.signatures.length, 1);
    assert.deepEqual(tx.instructions.slice(0, -1).map(i => SystemInstruction.decodeTransfer(i).lamports), [18_395_000n, 1_600_000n]);
    assert.equal(record.networkFeeLamports, 5000);
    assert.equal((await f.worker().prepare(f.input)).signature, record.signature);
});

test('refunds wait for a network fee buffer and return full stakes', async () => {
    const f = fixture({ escrowPays: true });
    const input = { ...f.input, state: 'cancelled' };
    assert.deepEqual(await f.worker().prepare({ ...input, reserveRefundFee: async () => false }), { status: 'refund_fee_buffer_required' });
    const record = await f.worker().prepare({ ...input, reserveRefundFee: async fee => fee === 5000 });
    const tx = Transaction.from(Buffer.from(record.wire, 'base64'));
    assert.deepEqual(tx.instructions.slice(0, -1).map(i => SystemInstruction.decodeTransfer(i).lamports), [10_000_000n, 10_000_000n]);
    assert.equal(record.networkFeeLamports, 5000);
});

test('a pinned plan cannot change; failed or uncertain expired attempts are not re-signed', async () => {
    const f = fixture();
    assert.equal((await f.worker().prepare({ ...f.input, holds: [] })).status, 'hold');
    const record = await f.worker().prepare(f.input);
    await assert.rejects(f.worker().prepare({ ...f.input, state: 'cancelled' }), /different settlement plan/);
    f.expire();
    assert.equal((await f.worker().reconcile(record._id)).status, 'review');
    f.setStatus({ confirmationStatus: 'finalized', err: { InstructionError: [0, 'Unspecified'] } });
    assert.equal((await f.worker().reconcile(record._id)).status, 'review');
    assert.equal(f.sent.length, 0);
});

test('reset fence refuses to pin an unsigned queue item and never retries a held signature', async () => {
    const f = fixture();
    let seenKey;
    const cancelled = await f.worker().prepare({ ...f.input, persistAttempt: async key => { seenKey = key; return null; } });
    assert.equal(seenKey, 'clash:fixture');
    assert.deepEqual(cancelled, { status: 'cancelled' });
    assert.equal(f.sent.length, 0);
    const record = await f.worker().prepare(f.input);
    assert.equal((await f.worker().reconcile(record._id, { maySend: async () => false })).status, 'pending');
    assert.equal(f.sent.length, 0);
});
