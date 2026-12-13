import test from 'node:test';
import assert from 'node:assert/strict';
import { parseResetIds, planRewardReset, resetBlockReason } from './admin-reward-reset.js';

test('requires a bounded list of valid IDs and normalizes duplicates', () => {
    const id = 'a'.repeat(24);
    for (const invalid of [undefined, [], id, [id, 'bad'], [null], Array(51).fill(id)]) {
        assert.equal(parseResetIds(invalid), null);
    }
    assert.deepEqual(parseResetIds([id, id.toUpperCase()]), [id]);
});

test('only selected idle accounts release funded starter and unfinished cycle reserves', () => {
    const users = [
        { _id: 'a', sponsoredRewardsBalance: 10, fundedRewardsUsd: 2 },
        { _id: 'b', permanentRewardProgressEarnedUsdMicros: 125000, tournamentRewardsBalance: 30 },
        { _id: 'c', hasFreeTicket: true },
        { _id: 'd', hasFreeTicket: true },
        { _id: 'e', hasFreeTicket: true, rentFallbackBalanceUsd: 1 },
        { _id: 'unselected', sponsoredRewardsBalance: 5, fundedRewardsUsd: 5 },
    ];
    const result = planRewardReset(['a', 'b', 'c', 'd', 'e', 'missing'], users, ['c'], id => id === 'd', 'admin');
    assert.deepEqual(result.entries.map(row => row.userId), ['a', 'b']);
    assert.equal(result.releasedUsd, 2.125);
    assert.equal(result.entries[0].meta.starterPotentialDiscardedUsd, 10);
    assert.equal(result.entries[1].meta.adminActorId, 'admin');
    assert.deepEqual(result.skipped.map(item => item.id), ['c', 'd', 'e', 'missing']);
});

test('blocks protected accounts and already reset progress', () => {
    for (const field of ['rewardClaimInProgress', 'rewardClaimReservedUsd', 'tournamentRewardClaimInProgress',
        'tournamentRewardClaimReservedUsd', 'sponsoredRewardsCompleted', 'sponsoredRewardsUnlocked',
        'permanentRewardsBalanceUsdMicros', 'rentFallbackBalanceUsd']) {
        assert.ok(resetBlockReason({ hasFreeTicket: true, [field]: 1 }), field);
    }
    assert.ok(resetBlockReason({ freeTicketUsed: true }));
    assert.equal(resetBlockReason({ hasFreeTicket: true }), null);
    assert.equal(resetBlockReason({ completedFiveDollarNormalGames: 1 }), null);
});
