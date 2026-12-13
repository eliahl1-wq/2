import { getStarterRewardLiabilityUsd, permanentProgressReserveUsd } from './permanent-rewards.js';

export function parseResetIds(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 50
        || ids.some(id => typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id))) return null;
    return [...new Set(ids.map(id => id.toLowerCase()))];
}

export function resetBlockReason(user) {
    if (user.rewardClaimInProgress || user.rewardClaimReservedUsd > 0
        || user.tournamentRewardClaimInProgress || user.tournamentRewardClaimReservedUsd > 0) return 'Active claim';
    if (user.sponsoredRewardsCompleted || user.sponsoredRewardsUnlocked
        || user.permanentRewardsBalanceUsdMicros > 0 || user.rentFallbackBalanceUsd > 0) return 'Protected balance or completed challenge';
    if (user.sponsoredRewardsBalance > 0 || user.fundedRewardsUsd > 0
        || user.permanentRewardProgressVolumeUsdMicros > 0 || user.permanentRewardProgressEarnedUsdMicros > 0
        || user.hasFreeTicket || user.freeTicketChallengeCompleted
        || user.completedFiveDollarNormalGames > 0 || user.completedTenDollarNormalGames > 0) return null;
    return 'No unfinished rewards';
}

export function planRewardReset(ids, users, activeClaims, isBusy, actorId) {
    const accounts = new Map(users.map(user => [String(user._id), user]));
    const claims = new Set(activeClaims.map(String));
    const skipped = [];
    const entries = [];
    let releasedUsd = 0;
    for (const id of ids) {
        const user = accounts.get(id);
        const reason = !user ? 'User not found' : isBusy(id) ? 'Account busy'
            : claims.has(id) ? 'Active claim' : resetBlockReason(user);
        if (reason) {
            skipped.push({ id, username: user?.username || id, reason });
            continue;
        }
        const starter = getStarterRewardLiabilityUsd(user);
        const progress = permanentProgressReserveUsd(user.permanentRewardProgressEarnedUsdMicros);
        releasedUsd += starter + progress;
        entries.push({
            userId: user._id,
            type: 'game',
            amount: 0,
            currency: 'USD',
            status: 'confirmed',
            meta: {
                event: 'admin_action',
                action: 'reset_unfinished_rewards',
                adminActorId: String(actorId),
                starterPotentialDiscardedUsd: Math.max(0, Number(user.sponsoredRewardsBalance) || 0),
                releasedStarterReserveUsd: starter,
                releasedPermanentProgressUsd: progress,
                releasedToOwnerSurplusUsd: starter + progress,
                permanentLifetimeHistoryPreserved: true,
                tournamentRewardsPreserved: true,
            },
        });
    }
    return { entries, skipped, releasedUsd };
}
