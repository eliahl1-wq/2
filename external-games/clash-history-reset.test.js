import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectOrArchive, resetPlan } from './clash-history-reset.js';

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
        updateMany: async (filter, update) => { writes.push(['archive', filter, update]); return { modifiedCount: filter._id.$in.length }; },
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

test('dashboard can reset without changing pause state; review is bound to the admin and test window', async () => {
    const row = { ...ownerMatch, createdAt: new Date('2026-12-03T22:00:00Z'),
        paid: { ...ownerMatch.paid, status: 'processing', decision: 'payout' } };
    const f = fixtures(row);
    f.setPrior({ signature: 'pending-signed-settlement' });
    let used = false;
    const collection = f.db.collection;
    f.db.collection = name => {
        if (name === 'external_game_control') return {
            findOne: async () => ({ paused: false, escrowWithdrawalId: 'pending-owner-withdrawal', ...(used && { adminClashTestResetAt: new Date(0) }) }),
            updateOne: async (_query, update) => {
                assert.deepEqual(update, { $set: { adminClashTestResetAt: new Date(0), adminClashTestResetCutoff: new Date('2026-12-03T23:40:00Z') } });
                used = true;
                return { modifiedCount: 1 };
            },
        };
        if (name === 'external_game_matches') return {
            ...collection(name),
            find: () => ({ sort: () => ({ limit: () => ({
                toArray: async () => [{ ...free, createdAt: row.createdAt }, row],
            }) }) }),
        };
        return collection(name);
    };
    const admin = { actorId: p1, cutoff: new Date('2026-12-03T23:40:00Z') };
    const noRPC = new Proxy({}, { get() { throw new Error('Dashboard reset must not query Solana'); } });
    const preview = await inspectOrArchive(f.db, {}, null, Date.now, noRPC, admin);
    assert.equal(preview.escrowChecksPending, 1);
    assert.ok(preview.reviewToken);
    assert.equal(f.writes.length, 0);
    await assert.rejects(inspectOrArchive(f.db, {}, preview.reviewToken, Date.now, f.payments, { ...admin, actorId: p2 }), /token changed/);
    const laterThanCutoff = await inspectOrArchive(f.db, {}, null, Date.now, f.payments, { ...admin, cutoff: new Date(0) });
    assert.ok(laterThanCutoff.blockers.some(x => x.reason === 'matches_outside_confirmed_test_window'));
    assert.equal(laterThanCutoff.reviewToken, null);
    assert.equal(f.writes.length, 0);
    row.paid.status = 'settlement_review';
    const applied = await inspectOrArchive(f.db, {}, preview.reviewToken, () => 0, noRPC, admin);
    assert.equal(applied.escrowChecksPending, 1);
    assert.equal(applied.releasedLamports, undefined);
    assert.deepEqual(f.writes[0][2], { $set: { 'paid.resetReconciliation': true, 'paid.nextCheck': new Date(0) } });
    assert.equal(f.writes[2][1].id, p1);
    const repeat = await inspectOrArchive(f.db, {}, null, Date.now, f.payments, admin);
    assert.ok(repeat.blockers.some(x => x.reason === 'test_reset_already_run'));
    assert.equal(repeat.reviewToken, null);
});

test('dashboard route denies non-admins and unconfirmed writes before touching the database', async () => {
    const { createExternalGames } = await import('./service.js');
    const registered = new Map();
    const app = {
        use() {},
        get() {},
        delete() {},
        patch() {},
        post(path, ...handlers) { registered.set(path, handlers.at(-1)); },
    };
    const service = createExternalGames({ connection: { get readyState() { throw new Error('Database should not be accessed'); } }, payments: {} });
    service.registerRoutes(app, { authenticateToken() {}, rateLimit: () => (_req, _res, next) => next() });
    const handle = registered.get('/api/external-games/admin/test-history/reset');
    for (const [admin, expected] of [[false, 404], [true, 400]]) {
        const response = {
            sendStatus(status) { this.statusCode = status; },
            status(status) { this.statusCode = status; return this; },
            json(body) { this.body = body; },
        };
        await handle({ externalActor: { id: p1, admin }, body: { phase: 'apply', reviewToken: 'a'.repeat(64) } }, response);
        assert.equal(response.statusCode, expected);
    }
});

test('archived escrow never resends, releases cancelled internal payouts, and retains in-flight funds', async () => {
    const { archivedEscrowResolution } = await import('./archived-escrow-resolution.js');
    const match = { ...ownerMatch, testArchivedAt: new Date(0), paid: { ...ownerMatch.paid,
        resetReconciliation: true, status: 'processing', decision: 'payout' } };
    let statusCalls = 0;
    async function run(status, settlement) {
        return archivedEscrowResolution({ match, settlement, payments: {
            inspectSettlementAttempt: async sig => { assert.equal(sig, 'journal-signature'); statusCalls++; return status; },
            reconcileFunding: async () => assert.fail('known confirmed funding should not be rechecked'),
        } });
    }
    assert.deepEqual(await run(null, null), { status: 'owner_test_reservation_released' });
    assert.equal(statusCalls, 0);
    const settlement = { signature: 'journal-signature' };
    assert.equal(await run('pending', settlement), null);
    assert.equal(await run('unknown', settlement), null);
    assert.deepEqual(await run('failed', settlement), { status: 'owner_test_reservation_released' });
    assert.deepEqual(await run('settled', settlement), { status: 'settled_before_test_reset', signature: 'journal-signature' });
    assert.equal(statusCalls, 4);
});

test('an expired archived payout releases its reservation without creating a replacement', async () => {
    const { archivedEscrowResolution } = await import('./archived-escrow-resolution.js');
    const match = { ...ownerMatch, paid: { ...ownerMatch.paid, resetReconciliation: true } };
    const settlement = { signature: 'stored-signature' };
    const payments = {
        inspectSettlementAttempt: async () => 'unknown',
        inspectArchivedSettlementExpiry: async (record, matchId) => {
            assert.equal(record, settlement);
            assert.equal(matchId, match._id);
            return 'expired';
        },
    };
    assert.deepEqual(await archivedEscrowResolution({ match, settlement, payments }), { status: 'owner_test_reservation_released' });
});

test('a later owner-confirmed cutoff enables another reset without reopening the old one', () => {
    const settings = { paused: false, adminClashTestResetAt: new Date('2026-12-04T00:01:00Z') };
    const row = { ...free, createdAt: new Date('2026-12-03T23:39:00Z') };
    const old = { actorId: p1, cutoff: new Date('2026-12-03T23:40:00Z') };
    assert.ok(resetPlan([row], settings, null, old).blockers.some(x => x.reason === 'test_reset_already_run'));
    assert.ok(resetPlan([row], settings, null, { ...old, cutoff: new Date('2026-12-04T00:02:00Z') }).reviewToken);
});
