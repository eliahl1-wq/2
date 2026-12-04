import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAdminOverviewBreakdowns, overviewMoneyBandStages } from './admin-overview-breakdowns.js';

const from = new Date('2026-11-01T00:00:00Z');
const fixture = {
    from, newUserIds: new Set(['new']), newUserCount: 20, newUsersWhoPlayed: 8, newUsersWhoPaid: 3,
    visitorData: { since: from, complete: false, visitors: 12, devices: [{ _id: 'mobile', count: 8 }, { _id: 'desktop', count: 3 }] },
    depositAccounts: [
        { _id: 'new', currentCount: 2, firstAt: from },
        { _id: 'old', currentCount: 1, firstAt: new Date('2026-10-25') },
        { _id: 'old2', currentCount: 1, firstAt: from }, { _id: 'none', currentCount: 0, firstAt: from },
    ],
    gameModes: [{ _id: 'agar', games: 14, paidGames: 8, freeGames: 6, paidVolumeUsd: 55.25 }],
    currentPlayers: [{ games: 1 }, { games: 3 }, { games: 5 }],
    depositBands: [{ _id: 'under5', count: 4, usd: 12.36 }, { _id: '5to10', count: 2, usd: 14.25 },
        { _id: '20plus', count: 3, usd: 123 }, { _id: 'unknown', count: 1, usd: 0 }],
    cashoutBands: [{ _id: '5to20', count: 2, usd: 19.75 }],
    feesByMode: [{ _id: 'agar', usd: 2.98 }],
    sweepsBySource: [{ event: 'pool_sweep', usd: 3.42, count: 5 }, { event: 'br_owner_sweep', usd: 22.87, count: 1 }],
};
const values = chart => chart.rows.map(row => row.value);

test('partitions new users, devices, repeat deposits, and first depositors without overlapping groups', () => {
    const { audience } = buildAdminOverviewBreakdowns(fixture);
    assert.deepEqual(values(audience[0]), [12, 5, 3]);
    assert.deepEqual(audience[0].highlight, { label: 'Played at least once', value: 8, total: 20 });
    assert.deepEqual(values(audience[1]), [8, 3, 1]);
    assert.deepEqual(values(audience[2]), [2, 1]);
    assert.deepEqual(values(audience[3]), [1, 1]);
    assert.equal(buildAdminOverviewBreakdowns({ ...fixture, visitorData: {} }).audience[1].unavailable, true);
});

test('breaks down games, money and earnings and never treats unvalued deposits as under $5', () => {
    const { games, money, earnings } = buildAdminOverviewBreakdowns(fixture);
    assert.deepEqual(games.map(values), [[14], [8, 6], [1, 1, 1]]);
    assert.deepEqual(money.map(values), [[4, 2, 0, 3, 1], [55.25], [0, 2, 0], [2.98]]);
    assert.deepEqual(money[0].highlight, { label: '$5 or more', value: 5, total: 9 });
    assert.equal(money[0].rows[4].usd, undefined);
    assert.deepEqual(values(earnings[0]), [22.87, 3.42]);
    assert.deepEqual(earnings[0].rows.map(item => item.count), [1, 5]);
});

test('band aggregation uses rounded USD and strict comparison at the $5/$10/$20 thresholds', () => {
    const [set, group] = overviewMoneyBandStages('$usd', [5, 10, 20], ['low', 'med', 'high', 'top']);
    assert.deepEqual(set.$set._overviewBandValue.$cond, [{ $gt: ['$usd', 0] }, { $round: ['$usd', 2] }, null]);
    assert.deepEqual(group.$group._id.$switch.branches.map(item => item.case.$lt?.[1] ?? null), [null, 5, 10, 20]);
    assert.equal(group.$group._id.$switch.default, 'top');
});
