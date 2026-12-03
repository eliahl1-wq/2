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
