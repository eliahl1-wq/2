import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectOrArchive, resetPlan } from '../scripts/reset-clash-test-history.mjs';

const settings = { paused: true };
const free = { _id: 'free', state: 'completed', entry: 'free' };
const locked = { _id: 'held', state: 'completed', entry: 'sol', paid: { closed: false, status: 'awaiting_review' } };
const refunded = { ...locked, paid: { closed: true, status: 'refunded', settlementSignature: 'test-fixture' } };

test('locked escrow prevents every match from being archived', () => {
    const plan = resetPlan([free, locked], settings);
    assert.equal(plan.reviewToken, null);
    assert.deepEqual(plan.blockers, [{ matchId: 'held', reason: 'escrow_not_reconciled', paidStatus: 'awaiting_review' }]);
});

test('rejects ongoing matches, paused withdrawals, and unproven closed stakes', () => {
    const plan = resetPlan([{ ...free, state: 'battle' }, { ...refunded, paid: { ...refunded.paid, settlementSignature: null } }],
        { paused: false, escrowWithdrawalId: 'fixture' });
    assert.deepEqual(plan.blockers.map(x => x.reason),
        ['clash_matchmaking_not_paused', 'escrow_withdrawal_pending', 'match_not_finished', 'escrow_not_reconciled']);
});

test('allows no-funds closure only if every funding attempt is definitively failed without a hold', () => {
    const noFunds = { ...locked, paid: { closed: true, status: 'no_funds', funding: { user: { state: 'failed' } } } };
    assert.ok(resetPlan([noFunds], settings).reviewToken);
    noFunds.paid.funding.user.hold = { state: 'confirmed' };
    assert.equal(resetPlan([noFunds], settings).reviewToken, null);
});

test('review does not write; apply archives only the reviewed Clash rows and leaves financial records untouched', async () => {
    const writes = [];
    let rows = [free, refunded];
    const matchCollection = {
        find(query) {
            assert.deepEqual(query, { provider: 'clash-royale', testArchivedAt: { $exists: false } });
            return { sort: () => ({ limit: () => ({ toArray: async () => rows }) }) };
        },
        async updateMany(query, update) { writes.push({ query, update }); return { modifiedCount: rows.length }; },
    };
    const db = { collection(name) {
        if (name === 'external_game_control') return { findOne: async () => settings, findOneAndUpdate: async () => settings };
        if (name === 'external_game_matches') return matchCollection;
        if (name === 'external_game_audit') return { insertOne: async event => writes.push(event) };
        throw new Error('Unexpected collection: ' + name);
    } };
    const preview = await inspectOrArchive(db, {});
    assert.equal(writes.length, 0);
    rows = [free, locked];
    await assert.rejects(inspectOrArchive(db, {}, preview.reviewToken), /reset is blocked/);
    assert.equal(writes.length, 0);
    rows = [refunded, free];
    assert.deepEqual(await inspectOrArchive(db, {}, preview.reviewToken, () => 0), { archived: 2, archivedAt: new Date(0) });
    assert.deepEqual(writes[0].query, { provider: 'clash-royale', testArchivedAt: { $exists: false }, _id: { $in: ['held', 'free'] } });
    assert.deepEqual(writes[0].update, { $set: { testArchivedAt: new Date(0) } });
    assert.equal(writes[1].action, 'clash_test_history_archived');
});

const p1 = '1'.repeat(24), p2 = '2'.repeat(24);
const matchId = 'locked', signature = 'stake-signature', amountLamports = 10_000_000;
const ownerMatch = {
    _id: matchId, state: 'completed', entry: 'sol', players: [{ id: p1 }, { id: p2 }], quote: { stakeLamports: amountLamports },
    paid: { closed: false, status: 'awaiting_review', escrow: 'escrow', vault: 'vault', feePayer: 'escrow',
        funding: { [p1]: { state: 'confirmed', signature,
            intent: { matchId, playerId: p1, source: 'original-funder', escrow: 'escrow', amountLamports },
            hold: { matchId, playerId: p1, state: 'confirmed', amountLamports, reference: signature } } } },
};
function fixtures(initialRow = ownerMatch) {
    const writes = [];
    let prior = null;
    const matchCollection = {
        find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => [free, initialRow] }) }) }),
        findOne: async () => initialRow,
        updateOne: async (filter, update) => { writes.push(['release', filter, update]); return { modifiedCount: 1 }; },
        updateMany: async (filter, update) => { writes.push(['archive', filter, update]); return { modifiedCount: 2 }; },
    };
    return {
        writes,
        setPrior(record) { prior = record; },
        db: { collection(name) {
            if (name === 'external_game_control') return { findOne: async () => settings, findOneAndUpdate: async () => settings };
            if (name === 'external_game_matches') return matchCollection;
            if (name === 'external_game_sol_journal') return { findOne: async () => prior };
            if (name === 'external_game_audit') return { insertOne: async event => writes.push(['audit', event]) };
            throw new Error('Unexpected collection: ' + name);
        } },
        payments: {
            escrowAddress: 'escrow', platformVault: 'vault',
            reconcileFunding: async (a, maySend) => {
                assert.equal(maySend, false);
                return { state: 'confirmed', hold: a.hold };
            },
            escrowBalanceAboveRent: async () => amountLamports,
            inspectSettlementAttempt: async () => 'failed',
        },
    };
}

test('releases exactly the verified test liability, archives atomically and never sends SOL', async () => {
    const { db, payments, writes } = fixtures();
    const plan = await inspectOrArchive(db, {}, null, Date.now, payments);
    assert.deepEqual(plan.release, { matchId, escrow: 'escrow', amountLamports });
    assert.equal(writes.length, 0);
    const result = await inspectOrArchive(db, {}, plan.reviewToken, () => 0, payments);
    assert.deepEqual(result, { archived: 2, archivedAt: new Date(0), releasedLamports: amountLamports, escrow: 'escrow' });
    assert.deepEqual(writes.map(x => x[0]), ['release', 'archive', 'audit']);
    assert.equal(writes[0][2].$set['paid.closed'], true);
    assert.equal(writes[0][2].$set['paid.settlementSignature'], undefined);
    assert.deepEqual(writes[2][1].ownerTestRelease.fundingSignatures, [signature]);
});

test('apply rechecks and blocks if a settlement is signed after the preview', async () => {
    const { db, payments, writes, setPrior } = fixtures();
    const plan = await inspectOrArchive(db, {}, null, Date.now, payments);
    setPrior({ signature: 'new-settlement' });
    await assert.rejects(inspectOrArchive(db, {}, plan.reviewToken, Date.now, payments), /reset is blocked/);
    assert.deepEqual(writes, []);
});

test('a refund journal stays intact and releases only after an exact matching finalized failure', async () => {
    const row = { ...ownerMatch, paid: { ...ownerMatch.paid, status: 'settlement_review', decision: 'refund' } };
    const { db, payments, setPrior } = fixtures(row);
    setPrior({ signature: 'failed-refund', transfers: [{ kind: 'refund', recipientId: p1, to: 'original-funder', amountLamports }] });
    for (const status of ['pending', 'unknown', 'settled']) {
        const blocked = await inspectOrArchive(db, {}, null, Date.now, { ...payments, inspectSettlementAttempt: async () => status });
        assert.equal(blocked.reviewToken, null);
    }
    const plan = await inspectOrArchive(db, {}, null, Date.now, payments);
    assert.equal(plan.release.amountLamports, amountLamports);
    setPrior({ signature: 'failed-refund', transfers: [{ kind: 'refund', recipientId: p1, to: 'wrong', amountLamports }] });
    assert.equal((await inspectOrArchive(db, {}, null, Date.now, payments)).reviewToken, null);
});

test('rejects uncertain funding, verified results, alternate custody or a short escrow wallet', async () => {
    for (const row of [
        { ...ownerMatch, result: { verifiedAt: new Date(0) } },
        { ...ownerMatch, paid: { ...ownerMatch.paid, escrow: 'different' } },
        { ...ownerMatch, paid: { ...ownerMatch.paid, funding: { ...ownerMatch.paid.funding, [p2]: { state: 'pending' } } } },
    ]) {
        const { db, payments } = fixtures(row);
        assert.equal((await inspectOrArchive(db, {}, null, Date.now, payments)).reviewToken, null);
    }
    const { db, payments } = fixtures();
    assert.equal((await inspectOrArchive(db, {}, null, Date.now, { ...payments, escrowBalanceAboveRent: async () => 0 })).reviewToken, null);
});
