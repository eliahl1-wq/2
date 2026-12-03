import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, SystemInstruction, Transaction } from '@solana/web3.js';
import { createExternalGames } from './service.js';
import { quoteEscrowWithdrawal, reconcileEscrowWithdrawal, signEscrowWithdrawal } from './escrow-withdrawal.js';

test('a signed withdrawal keeps rent and refund buffer and can only send to Owner Vault', async () => {
    const escrow = Keypair.generate(), owner = Keypair.generate().publicKey;
    const calls = [];
    let status = null, height = 50;
    const rpc = {
        getBalance: async (pubkey, commitment) => { assert.ok(pubkey.equals(escrow.publicKey)); assert.equal(commitment, 'finalized'); return 10_000_000; },
        getMinimumBalanceForRentExemption: async () => 890_880,
        getLatestBlockhash: async () => ({ blockhash: owner.toBase58(), lastValidBlockHeight: 50 }),
        getFeeForMessage: async message => { assert.equal(message.header.numRequiredSignatures, 1); return { value: 5000 }; },
        getSignatureStatuses: async () => ({ value: [status] }),
        getBlockHeight: async () => height,
        sendRawTransaction: async bytes => { calls.push(bytes.toString('base64')); return attempt.signature; },
    };
    const quote = await quoteEscrowWithdrawal({ rpc, escrow: escrow.publicKey, vault: owner, id: 'preview' });
    assert.equal(quote.retained, 2_890_880);
    assert.equal(quote.amount, 7_104_120);
    assert.throws(() => signEscrowWithdrawal(quote, quote.amount + 1, escrow), RangeError);
    const attempt = signEscrowWithdrawal(quote, quote.amount, escrow);
    const tx = Transaction.from(Buffer.from(attempt.wire, 'base64'));
    const transfer = SystemInstruction.decodeTransfer(tx.instructions[0]);
    assert.ok(tx.verifySignatures() && transfer.toPubkey.equals(owner));
    assert.equal(transfer.lamports, 7_104_120n);
    assert.equal(await reconcileEscrowWithdrawal(rpc, attempt), 'pending');
    status = { confirmationStatus: 'confirmed', err: null };
    assert.equal(await reconcileEscrowWithdrawal(rpc, attempt), 'pending');
    status = { confirmationStatus: 'finalized', err: null };
    assert.equal(await reconcileEscrowWithdrawal(rpc, attempt), 'settled');
    status = null;
    height++;
    assert.equal(await reconcileEscrowWithdrawal(rpc, attempt), 'expired_unconfirmed');
    assert.deepEqual(calls, [attempt.wire], 'no new signature is broadcast after expiry');
});

test('uncertain matches block withdrawals; known principal stays reserved and the journal precedes broadcast', async () => {
    const control = {};
    let open = { _id: 'unresolved' }, journal, sends = 0, quoted = 0, committed = false;
    const collections = {
        external_game_control: {
            findOne: async () => control, findOneAndUpdate: async () => control,
            updateOne: async (_query, update) => { Object.assign(control, update.$set); if (update.$unset) delete control.escrowWithdrawalId; },
        },
        external_game_matches: { find: query => {
            assert.deepEqual(query['paid.closed'], { $ne: true });
            assert.equal(query['paid.escrow'], 'escrow');
            return { limit: () => ({ toArray: async () => open ? [open] : [] }) };
        } },
        external_game_sol_journal: {
            insertOne: async row => { journal = row; },
            findOne: async () => journal,
            updateOne: async (_query, update) => { Object.assign(journal, update.$set); if (update.$unset) delete journal.wire; },
        },
    };
    const db = { collection: name => ({ createIndex: async () => {}, ...collections[name] }) };
    const connection = { db, readyState: 1, getClient: () => ({ withSession: fn => fn({ withTransaction: async work => {
        const result = await work(); committed = true; return result;
    } }) }) };
    const payments = {
        escrowAddress: 'escrow', feePayerAddress: 'escrow', platformVault: 'vault',
        quoteWithdrawal: async () => { quoted++; return { amount: 25 }; },
        signWithdrawal: (_quote, amount) => ({ amount, signature: 'sig', wire: 'signed-wire' }),
        reconcileWithdrawal: async attempt => {
            assert.equal(committed, true);
            assert.equal(control.escrowWithdrawalId, journal._id);
            assert.equal(attempt.wire, 'signed-wire');
            sends++;
            return sends === 1 ? 'pending' : 'settled';
        },
    };
    const service = createExternalGames({ connection, payments, env: {} });
    const admin = { id: 'admin' };
    await assert.rejects(service.withdrawEscrow(admin, 25), /Uncertain SOL match obligations/);
    assert.equal(quoted, 0);
    open = { _id: 'legacy', state: 'completed', players: [{ id: 'alice' }, { id: 'bob' }],
        quote: { stakeLamports: 10 }, paid: { escrow: 'escrow', feePayer: 'escrow', vault: 'vault',
            status: 'awaiting_review', refundFeeReserved: 2, funding: {
                alice: { state: 'confirmed', hold: { state: 'confirmed', matchId: 'legacy', playerId: 'alice',
                    amountLamports: 10, reference: 'deposit-1' } }, bob: { state: 'pending' },
            } } };
    await assert.rejects(service.withdrawEscrow(admin, 1), /Uncertain SOL match obligations/);
    assert.equal(quoted, 0);
    open.paid.funding.bob.state = 'failed';
    await assert.rejects(service.withdrawEscrow(admin, 14), /Available SOL changed/);
    assert.deepEqual(await service.withdrawEscrow(admin, 13), { signature: 'sig', status: 'pending' });
    assert.equal(sends, 0);
    assert.equal(journal.actorId, 'admin');
    await assert.rejects(service.withdrawEscrow(admin, 25), /already being reconciled/);
    await service.tick();
    assert.equal(journal.status, 'pending');
    await service.tick();
    assert.equal(journal.status, 'settled');
    assert.equal(control.escrowWithdrawalId, undefined);
    assert.equal(journal.wire, undefined);
});
