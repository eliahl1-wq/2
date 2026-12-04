import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient, ObjectId } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { clashOverviewEntriesUnion, clashOverviewCashoutsUnion, NOT_CLASH_OVERVIEW_ROW, overviewModeExpression } from './admin-overview-modes.js';
import { buildAdminOverviewBreakdowns } from './admin-overview-breakdowns.js';

const from = new Date('2026-12-01T00:00:00Z'), to = new Date('2026-12-04T00:00:00Z');
const a = new ObjectId(), b = new ObjectId(), owner = new ObjectId();
const options = { from, to, excludedUserIds: [owner], solPrice: 70 };
const date = new Date('2026-12-02T10:00:00Z');

test('only the canonical Clash source contributes matches, with a window on actual battle time', () => {
    const { $unionWith: { coll, pipeline } } = clashOverviewEntriesUnion(options);
    assert.equal(coll, 'external_game_matches');
    assert.deepEqual(pipeline[0].$match, { provider: 'clash-royale', state: 'completed', practice: { $ne: true },
        testArchivedAt: { $exists: false }, mode: { $in: ['classic-1v1', 'triple-draft', null] },
        'result.battleAt': { $gte: from, $lte: to }, 'result.verifiedAt': { $type: 'date' }, entry: { $in: ['free', 'sol'] } });
    assert.deepEqual(pipeline.at(-1), { $match: { userId: { $nin: [null, owner] } } });
    assert.deepEqual(NOT_CLASH_OVERVIEW_ROW._overviewMode.$nin, ['clash-royale', 'clash-royale-classic']);
    const report = buildAdminOverviewBreakdowns({ newUserIds: new Set(), from, visitorData: {},
        gameModes: [{ _id: 'clash-royale', games: 2 }, { _id: 'clash-royale-classic', games: 1 }, { _id: 'unrecorded', games: 1 }] });
    assert.deepEqual(report.games[0].rows.map(r => r.label),
        ['Clash Royale · Triple Draft', 'Clash Royale · Classic 1v1', 'Mode not recorded']);
});

test('cashouts count only confirmed match settlements by the recorded settlement time', () => {
    const { pipeline } = clashOverviewCashoutsUnion(options).$unionWith;
    const match = pipeline[0].$match;
    assert.equal(match['paid.status'], 'settled');
    assert.equal(match['paid.decision'], 'payout');
    assert.deepEqual(match['paid.settledAt'], { $gte: from, $lte: to });
    assert.equal(pipeline[2].$project.createdAt, '$paid.settledAt');
});

// Optional real Mongo expression/union integration, only against a local test DB.
const uri = process.env.OVERVIEW_MODE_TEST_MONGO_URI;
test('Mongo recovers legacy Battle Royale and counts only eligible Clash fixtures', { skip: !uri }, async () => {
    if (!/^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\//.test(uri)) throw new Error('Loopback test Mongo required');
    const client = await MongoClient.connect(uri);
    const db = client.db('overview_mode_test_' + randomUUID().replaceAll('-', ''));
    try {
        const transactions = db.collection('transactions');
        await transactions.insertMany([
            { createdAt: date, userId: a, meta: { event: 'br_join', variant: 'slither' } },
            { createdAt: date, userId: a, meta: { reason: 'BR Victory', mode: 'agar', variant: 'agar' } },
            { createdAt: date, userId: a, meta: { mode: 'unspecified', gameMode: 'Surviv' } },
            { createdAt: date, userId: a, meta: { roomId: 'arena-5' } },
            { createdAt: date, userId: a, meta: { mode: 'classic-1v1' } },
        ]);
        const canonical = { $set: { _overviewMode: overviewModeExpression() } };
        assert.deepEqual((await transactions.aggregate([canonical]).toArray()).map(t => t._overviewMode),
            ['br-slither', 'br-agar', 'surviv', 'unrecorded', 'clash-royale-classic']);
        const base = { provider: 'clash-royale', state: 'completed', entry: 'free', players: [{ id: String(a) }, { id: String(b) }],
            result: { battleAt: date, verifiedAt: date } };
        const stake = 100_000_000;
        await db.collection('external_game_matches').insertMany([
            { ...base, mode: 'triple-draft' },
            { ...base, mode: 'triple-draft', testArchivedAt: date },
            { ...base, mode: 'classic-1v1', practice: true },
            { ...base, mode: 'classic-1v1', state: 'cancelled' },
            { ...base, mode: 'classic-1v1', players: [{ id: String(a) }, { id: String(owner) }], entry: 'sol',
                quote: { stakeLamports: stake, stakeUsd: 7, solPriceUsd: 70, feeLamports: 10_000_000 },
                paid: { closed: true, status: 'settled', decision: 'payout', settledAt: date, settlementSignature: 'fixture-signature',
                    funding: { [String(a)]: { state: 'confirmed', hold: { state: 'confirmed', amountLamports: stake } } } },
                result: { ...base.result, winnerId: String(a), settlement: { status: 'settled', signature: 'fixture-signature',
                    recipientId: String(a), amountLamports: 190_000_000 } } },
        ]);
        const entries = await transactions.aggregate([canonical, { $match: NOT_CLASH_OVERVIEW_ROW }, clashOverviewEntriesUnion(options)]).toArray();
        assert.equal(entries.length, 7);
        const clash = entries.filter(row => row._overviewMode.startsWith('clash'));
        assert.equal(clash.length, 3);
        assert.equal(clash.filter(row => row._overviewFreePlay).length, 2);
        assert.equal(clash.find(row => !row._overviewFreePlay)._overviewEntryUsd, 7);
        assert.ok(clash.find(row => !row._overviewFreePlay).userId.equals(a));
        const [payout] = await transactions.aggregate([{ $match: { impossible: true } }, clashOverviewCashoutsUnion(options)]).toArray();
        assert.equal(payout._overviewMode, 'clash-royale-classic');
        assert.equal(payout.amount, 13.3);
        assert.ok(Math.abs(payout.meta.platformFee - 0.7) < 1e-10);
    } finally { await db.dropDatabase(); await client.close(); }
});
