import assert from 'node:assert/strict';
import test from 'node:test';
import { createExternalGames } from './service.js';
import { quoteClashStake } from './sol-settlement-plan.js';

const id = '00000000-0000-4000-8000-000000000057';
const actor = { id: 'alice' };
function setup({ journal = null, policyEnabled = true } = {}) {
    const quote = quoteClashStake(10_000_000);
    const hold = playerId => ({ matchId: id, playerId, state: 'confirmed', amountLamports: quote.stakeLamports, reference: playerId });
    const row = { _id: id, entry: 'sol', state: 'completed', quote, players: [{ id: 'alice', tag: 'A' }, { id: 'bob', tag: 'B' }],
        evidence: [{ sources: 3, fingerprint: 'battle', score: [2, 1], winnerTag: 'A' }], fingerprint: 'battle',
        result: { verifiedAt: new Date(), scores: { alice: 2, bob: 1 }, winnerId: 'alice' },
        paid: { escrow: 'escrow', feePayer: 'fees', vault: 'vault', status: 'awaiting_review', closed: false,
            funding: { alice: { state: 'confirmed', hold: hold('alice') }, bob: { state: 'confirmed', hold: hold('bob') } } } };
    const audit = [], updates = [];
    const collections = {
        external_game_control: { updateOne: async () => {}, findOneAndUpdate: async () => ({}) },
        external_game_matches: { findOne: async filter => {
            assert.equal(filter['paid.escrow'], 'escrow');
            return row.paid.closed ? null : structuredClone(row);
        }, updateOne: async (filter, update) => { updates.push({ filter, update }); return { matchedCount: 1 }; } },
        external_game_sol_journal: { findOne: async () => journal },
        external_game_audit: { insertOne: async event => audit.push(event) },
    };
    const db = { collection: name => ({ createIndex: async () => {}, ...collections[name] }) };
    const connection = { db, readyState: 1, getClient: () => ({ withSession: fn => fn({ withTransaction: work => work() }) }) };
    const env = policyEnabled ? { EXTERNAL_GAMES_ENABLED: 'true', CLASH_ROYALE_ENABLED: 'true' } : {};
    const service = createExternalGames({ connection, env, payments: { escrowAddress: 'escrow', feePayerAddress: 'fees', platformVault: 'vault' } });
    return { row, updates, audit, recover: action => service.recoverEscrowMatch(actor, id, action) };
}

test('admin can queue an objectively verified result without changing its recipient or sending funds', async () => {
    const f = setup();
    assert.deepEqual(await f.recover('approve_verified'), { ok: true, recovery: 'payout' });
    const { filter, update } = f.updates[0];
    assert.equal(filter['paid.decision'], null);
    assert.deepEqual(Object.keys(update.$set).sort(), ['paid.closed', 'paid.decision', 'paid.nextCheck', 'paid.status']);
    assert.equal(update.$set['paid.decision'], 'payout');
    assert.equal(f.audit[0].event, 'sol_verified_admin_approval');
});

test('one battle log, unresolved funding, invalid holds, and prior signed settlement all block approval', async () => {
    for (const corrupt of [
        r => r.evidence[0].sources = 1,
        r => r.paid.funding.bob.state = 'review',
        r => r.paid.funding.bob.hold.amountLamports += 1,
    ]) {
        const f = setup(); corrupt(f.row);
        await assert.rejects(f.recover('approve_verified'), { status: 409 });
        assert.equal(f.updates.length, 0);
    }
    const f = setup({ journal: { _id: `clash:${id}` } });
    await assert.rejects(f.recover('approve_verified'), /already recorded/);
    assert.equal(f.updates.length, 0);
});

test('recheck can resume a terminal legacy match but cannot override custody, a live match, or the feature switch', async () => {
    const f = setup();
    f.row.paid.status = 'settlement_review';
    delete f.row.paid.closed;
    assert.deepEqual(await f.recover('recheck'), { ok: true, recovery: 'recheck' });
    assert.deepEqual(Object.keys(f.updates[0].update.$set).sort(), ['paid.closed', 'paid.nextCheck']);
    assert.equal(f.audit[0].event, 'sol_admin_recheck');
    f.row.state = 'battle';
    await assert.rejects(f.recover('recheck'), { status: 409 });
    f.row.state = 'completed'; f.row.paid.vault = 'old-vault';
    await assert.rejects(f.recover('recheck'), { status: 409 });
    await assert.rejects(setup({ policyEnabled: false }).recover('recheck'), { status: 409 });
});
