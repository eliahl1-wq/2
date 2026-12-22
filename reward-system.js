import mongoose from 'mongoose';
import { randomUUID } from 'crypto';

const RewardPoolStateSchema = new mongoose.Schema({
    creditAdminTesting: { type: Boolean, default: false },
    key: { type: String, unique: true, required: true, default: 'global' },
    pendingHouseUsd: { type: Number, default: 0 },
    totalFundedUsd: { type: Number, default: 0 },
    totalSweptUsd: { type: Number, default: 0 },
    totalClaimedUsd: { type: Number, default: 0 },
    ownerSurplusUsd: { type: Number, default: 0 },
    ownerSurplusReservedUsd: { type: Number, default: 0 },
    totalOwnerSurplusSweptUsd: { type: Number, default: 0 },
    fundingKeys: { type: [String], default: [], select: false },
    ownerSurplusSweep: {
        sweepId: { type: String, default: null },
        amountUsd: { type: Number, default: 0 },
        solAmount: { type: Number, default: null },
        status: { type: String, enum: ['reserved', 'broadcast', 'confirmed', 'failed'], default: null },
        signature: { type: String, default: null },
        blockhash: { type: String, default: null },
        lastValidBlockHeight: { type: Number, default: null },
        error: { type: String, default: null },
        createdAt: { type: Date, default: null },
    },
}, { timestamps: true });

const RewardClaimSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    claimKey: { type: String, unique: true, required: true },
    amountUsd: { type: Number, required: true },
    sponsoredAmountUsd: { type: Number, default: 0 },
    permanentAmountUsd: { type: Number, default: 0 },
    rentFallbackAmountUsd: { type: Number, default: 0 },
    solAmount: { type: Number, default: null },
    status: { type: String, enum: ['reserved', 'broadcast', 'confirmed', 'failed'], default: 'reserved', index: true },
    payoutAsset: { type: String, enum: ['SOL', 'ARC'] },
    conversion: {
        mint: String, program: String, decimals: Number, owner: String, destination: String,
        payer: String, taker: String, blockhash: String, startSlot: Number, lastValidBlockHeight: Number,
        lamports: Number, quoted: String, minimum: String, received: String,
        networkFee: Number, ataRent: Number, impactBps: Number, slippageBps: Number,
        route: { type: [String], default: undefined }, verifiedSlot: Number, review: String,
        routeFees: { type: [{ _id: false, mint: String, raw: String }], default: undefined },
    },
    signature: { type: String, sparse: true, unique: true },
    error: { type: String, default: null },
}, { timestamps: true });

RewardClaimSchema.index({ payoutAsset: 1, status: 1, updatedAt: 1 });
RewardClaimSchema.index({ userId: 1, createdAt: -1 });

const DepositSourceSchema = new mongoose.Schema({
    signature: { type: String, required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sourceWallet: { type: String, required: true, index: true },
    destinationWallet: { type: String, required: true },
    amountLamports: { type: Number, required: true },
}, { timestamps: true });
DepositSourceSchema.index({ signature: 1, userId: 1, destinationWallet: 1 }, { unique: true });

const RewardSecurityAlertSchema = new mongoose.Schema({
    type: { type: String, default: 'shared_deposit_wallet' },
    sourceWallet: { type: String, unique: true, required: true },
    userIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    approvedUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    snapshots: [{
        userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        hasFreeTicket: Boolean,
        freeTicketUsed: Boolean,
        freeTicketChallengeCompleted: Boolean,
        freeTicketChallengeCompletedAt: Date,
        completedFiveDollarNormalGames: Number,
        completedTenDollarNormalGames: Number,
        sponsoredRewardsUnlocked: Boolean,
        sponsoredRewardsCompleted: Boolean,
        sponsoredRewardsBalance: Number,
        fundedRewardsUsd: Number,
        permanentRewardProgressVolumeUsdMicros: Number,
        permanentRewardProgressEarnedUsdMicros: Number,
        permanentRewardsBalanceUsdMicros: Number,
        permanentRewardLifetimeVolumeUsdMicros: Number,
        permanentRewardLifetimeEarnedUsdMicros: Number,
        permanentRewardCyclesCompleted: Number,
    }],
    status: { type: String, enum: ['pending', 'approved', 'denied'], default: 'pending', index: true },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
    note: { type: String, default: '' },
}, { timestamps: true });

export const RewardPoolState = mongoose.models.RewardPoolState || mongoose.model('RewardPoolState', RewardPoolStateSchema);
export const RewardClaim = mongoose.models.RewardClaim || mongoose.model('RewardClaim', RewardClaimSchema);
export const DepositSource = mongoose.models.DepositSource || mongoose.model('DepositSource', DepositSourceSchema);
export const RewardSecurityAlert = mongoose.models.RewardSecurityAlert || mongoose.model('RewardSecurityAlert', RewardSecurityAlertSchema);

let cachedPendingHouseUsd = 0;

export async function hydrateRewardPoolState() {
    let state = await RewardPoolState.findOne({ key: 'global' });
    if (!state) {
        const Transaction = mongoose.model('Transaction');
        const legacy = await Transaction.aggregate([
            { $match: { 'meta.event': { $in: ['reward_pool_contribution', 'reward_pool_correction', 'reward_pool_sweep'] } } },
            { $group: {
                _id: null,
                funded: { $sum: { $cond: [{ $eq: ['$meta.event', 'reward_pool_contribution'] }, { $ifNull: ['$meta.contributionUsd', 0] }, 0] } },
                corrected: { $sum: { $cond: [{ $eq: ['$meta.event', 'reward_pool_correction'] }, { $ifNull: ['$meta.correctionUsd', 0] }, 0] } },
                swept: { $sum: { $cond: [{ $eq: ['$meta.event', 'reward_pool_sweep'] }, { $ifNull: ['$meta.amountUsd', '$amount'] }, 0] } },
            } },
        ]);
        const funded = Math.max(0, Number(legacy[0]?.funded) || 0);
        const swept = Math.max(0, Number(legacy[0]?.swept) || 0);
        const corrected = Number(legacy[0]?.corrected) || 0;
        state = await RewardPoolState.findOneAndUpdate(
            { key: 'global' },
            { $setOnInsert: {
                pendingHouseUsd: Math.max(0, funded + corrected - swept),
                totalFundedUsd: funded,
                totalSweptUsd: swept,
                totalClaimedUsd: 0,
            } },
            { upsert: true, new: true },
        );
    }
    cachedPendingHouseUsd = Math.max(0, Number(state.pendingHouseUsd) || 0);
    return state;
}
export function getCachedPendingRewardUsd() {
    return cachedPendingHouseUsd;
}

export async function addRewardFundingUsd(amountUsd, { ownerSurplusUsd = 0 } = {}) {
    const amount = Math.max(0, Number(amountUsd) || 0);
    if (!amount) return cachedPendingHouseUsd;
    const surplus = Math.min(amount, Math.max(0, Number(ownerSurplusUsd) || 0));
    const state = await RewardPoolState.findOneAndUpdate(
        { key: 'global' },
        { $inc: { pendingHouseUsd: amount, totalFundedUsd: amount, ownerSurplusUsd: surplus } },
        { upsert: true, new: true },
    );
    cachedPendingHouseUsd = Math.max(0, Number(state.pendingHouseUsd) || 0);
    return cachedPendingHouseUsd;
}

export async function addRewardFundingUsdOnce(amountUsd, fundingKey, { ownerSurplusUsd = 0 } = {}) {
    const amount = Math.max(0, Number(amountUsd) || 0);
    const surplus = Math.min(amount, Math.max(0, Number(ownerSurplusUsd) || 0));
    const key = String(fundingKey || '').trim();
    if (!amount || !key) return { applied: false, pendingHouseUsd: cachedPendingHouseUsd };
    let state;
    try {
        state = await RewardPoolState.findOneAndUpdate(
            { key: 'global', fundingKeys: { $ne: key } },
            {
                $inc: {
                    pendingHouseUsd: amount,
                    totalFundedUsd: amount,
                    ownerSurplusUsd: surplus,
                },
                $addToSet: { fundingKeys: key },
            },
            { upsert: true, new: true },
        );
    } catch (error) {
        if (error?.code === 11000) return { applied: false, pendingHouseUsd: cachedPendingHouseUsd };
        throw error;
    }
    if (!state) return { applied: false, pendingHouseUsd: cachedPendingHouseUsd };
    cachedPendingHouseUsd = Math.max(0, Number(state.pendingHouseUsd) || 0);
    return { applied: true, pendingHouseUsd: cachedPendingHouseUsd };
}

export async function rollbackRewardFundingUsd(amountUsd, { ownerSurplusUsd = 0 } = {}) {
    const amount = Math.max(0, Number(amountUsd) || 0);
    if (!amount) return cachedPendingHouseUsd;
    const surplus = Math.min(amount, Math.max(0, Number(ownerSurplusUsd) || 0));
    const state = await RewardPoolState.findOne({ key: 'global' });
    if (!state) return cachedPendingHouseUsd;
    state.pendingHouseUsd = Math.max(0, (Number(state.pendingHouseUsd) || 0) - amount);
    state.totalFundedUsd = Math.max(0, (Number(state.totalFundedUsd) || 0) - amount);
    state.ownerSurplusUsd = Math.max(0, (Number(state.ownerSurplusUsd) || 0) - surplus);
    await state.save();
    cachedPendingHouseUsd = state.pendingHouseUsd;
    return cachedPendingHouseUsd;
}

export async function reducePendingRewardUsd(amountUsd, { swept = false } = {}) {
    const amount = Math.max(0, Number(amountUsd) || 0);
    if (!amount) return cachedPendingHouseUsd;
    
    // Fetch, update, and save to avoid Mongoose aggregation pipeline limitations
    let state = await RewardPoolState.findOne({ key: 'global' });
    if (!state) {
        state = new RewardPoolState({ key: 'global' });
    }
    
    const currentPending = Number(state.pendingHouseUsd) || 0;
    const currentSwept = Number(state.totalSweptUsd) || 0;
    
    state.pendingHouseUsd = Math.max(0, currentPending - amount);
    if (swept) {
        state.totalSweptUsd = currentSwept + amount;
    }
    
    await state.save();
    cachedPendingHouseUsd = state.pendingHouseUsd;
    return cachedPendingHouseUsd;
}

/** Record an on-chain house -> reward transfer without pretending that every
 * lamport came from newly pending contributions. Extra funding may be needed
 * solely because a USD liability now costs more SOL than at the prior sweep. */
export async function recordRewardWalletTopUpUsd(amountUsd, pendingReductionUsd = amountUsd) {
    const amount = Math.max(0, Number(amountUsd) || 0);
    const reduction = Math.min(amount, Math.max(0, Number(pendingReductionUsd) || 0));
    if (!amount) return cachedPendingHouseUsd;
    let state = await RewardPoolState.findOne({ key: 'global' });
    if (!state) state = new RewardPoolState({ key: 'global' });
    state.pendingHouseUsd = Math.max(0, (Number(state.pendingHouseUsd) || 0) - reduction);
    state.totalSweptUsd = (Number(state.totalSweptUsd) || 0) + amount;
    await state.save();
    cachedPendingHouseUsd = Math.max(0, Number(state.pendingHouseUsd) || 0);
    return cachedPendingHouseUsd;
}


export async function resetRewardPoolAccounting() {
    const state = await RewardPoolState.findOneAndUpdate(
        { key: 'global' },
        { $set: {
            pendingHouseUsd: 0,
            totalFundedUsd: 0,
            totalSweptUsd: 0,
            totalClaimedUsd: 0,
            ownerSurplusUsd: 0,
            ownerSurplusReservedUsd: 0,
        } },
        { upsert: true, new: true },
    );
    cachedPendingHouseUsd = 0;
    return state;
}

export function eligibleRewards(user) {
    const sponsoredAmountUsd = user.sponsoredRewardsUnlocked && user.sponsoredRewardsCompleted && !user.rewardsDisabled
        ? Math.max(0, Number(user.sponsoredRewardsBalance) || 0) : 0;
    const permanentAmountUsdMicros = !user.rewardsDisabled
        ? Math.max(0, Math.floor(Number(user.permanentRewardsBalanceUsdMicros) || 0)) : 0;
    return { sponsoredAmountUsd, permanentAmountUsdMicros, amountUsd: sponsoredAmountUsd + permanentAmountUsdMicros / 1e6 };
}

export async function reserveRewardClaim(userId, { retainedOnly = false } = {}) {
    const User = mongoose.model('User');
    const claimId = new mongoose.Types.ObjectId();
    const claimKey = randomUUID();
    // Fetch the user first to calculate the values
    const user = await User.findOne({
        _id: userId,
        rewardClaimInProgress: { $ne: true },
        $or: [
            { rentFallbackBalanceUsd: { $gt: 0 } },
            {
                sponsoredRewardsUnlocked: true,
                sponsoredRewardsCompleted: true,
                sponsoredRewardsBalance: { $gt: 0 },
                rewardsDisabled: { $ne: true },
            },
            {
                permanentRewardsBalanceUsdMicros: { $gt: 0 },
                rewardsDisabled: { $ne: true },
            },
        ],
    });
    if (!user) return null;

    const { sponsoredAmountUsd, permanentAmountUsdMicros } = retainedOnly
        ? { sponsoredAmountUsd: 0, permanentAmountUsdMicros: 0 } : eligibleRewards(user);
    const permanentAmountUsd = permanentAmountUsdMicros / 1_000_000;
    const rentFallbackAmountUsd = Number(user.rentFallbackBalanceUsd) || 0;
    const amountUsd = sponsoredAmountUsd + permanentAmountUsd + rentFallbackAmountUsd;
    if (!(amountUsd > 0)) return null;

    // Perform the update atomically, matching the expected balances to prevent race conditions
    const updatedUser = await User.findOneAndUpdate(
        {
            _id: userId,
            rewardClaimInProgress: { $ne: true },
            sponsoredRewardsBalance: user.sponsoredRewardsBalance,
            // Existing accounts may predate the permanent-reward fields. Treat
            // a missing value as the schema's zero default during the first claim.
            permanentRewardsBalanceUsdMicros: user.permanentRewardsBalanceUsdMicros > 0
                ? user.permanentRewardsBalanceUsdMicros
                : { $in: [0, null] },
            rentFallbackBalanceUsd: user.rentFallbackBalanceUsd,
        },
        {
            $set: {
                activeRewardClaimId: claimId,
                rewardClaimInProgress: true,
                rewardClaimReservedUsd: amountUsd,
                sponsoredRewardsBalance: user.sponsoredRewardsBalance - sponsoredAmountUsd,
                permanentRewardsBalanceUsdMicros: (Number(user.permanentRewardsBalanceUsdMicros) || 0) - permanentAmountUsdMicros,
                rentFallbackBalanceUsd: 0,
            }
        },
        { returnDocument: 'before' },
    );

    if (!updatedUser) return null;
    try {
        const claim = await RewardClaim.create({
            _id: claimId,
            userId,
            claimKey,
            amountUsd,
            sponsoredAmountUsd,
            permanentAmountUsd,
            rentFallbackAmountUsd,
            status: 'reserved',
        });
        return { user, claim };
    } catch (err) {
        await User.updateOne(
            { _id: userId, activeRewardClaimId: claimId },
            {
                $inc: {
                    sponsoredRewardsBalance: sponsoredAmountUsd,
                    permanentRewardsBalanceUsdMicros: permanentAmountUsdMicros,
                    rentFallbackBalanceUsd: rentFallbackAmountUsd,
                },
                $set: { rewardClaimInProgress: false, rewardClaimReservedUsd: 0 },
                $unset: { activeRewardClaimId: 1 },
            },
        );
        throw err;
    }
}
export async function markClaimBroadcast(claimId, { signature, solAmount }) {
    return RewardClaim.findOneAndUpdate(
        { _id: claimId, status: 'reserved' },
        { $set: { status: 'broadcast', signature, solAmount, error: null } },
        { new: true },
    );
}

export async function completeRewardClaim(claimId) {
    let claim = await RewardClaim.findOneAndUpdate(
        { _id: claimId, payoutAsset: { $ne: 'ARC' }, status: { $in: ['reserved', 'broadcast'] } },
        { $set: { status: 'confirmed', error: null } },
        { returnDocument: 'after' },
    );
    const newlyConfirmed = !!claim;
    if (!claim) {
        claim = await RewardClaim.findById(claimId);
        if (claim?.status !== 'confirmed') throw new Error('Reward claim record not found');
    }

    // The active-claim id makes this cleanup idempotent if the process stopped
    // after persisting the confirmed claim but before clearing the user lock.
    const User = mongoose.model('User');
    await User.updateOne(
        { _id: claim.userId, activeRewardClaimId: claim._id },
        { $set: { rewardClaimInProgress: false, rewardClaimReservedUsd: 0 }, $unset: { activeRewardClaimId: 1 } },
    );
    if (newlyConfirmed) {
        await RewardPoolState.updateOne({ key: 'global' }, { $inc: { totalClaimedUsd: claim.amountUsd } }, { upsert: true });
    }
    return claim;
}

export async function failAndReleaseRewardClaim(claimId, error) {
    let claim = await RewardClaim.findOneAndUpdate(
        { _id: claimId, payoutAsset: { $ne: 'ARC' }, status: { $in: ['reserved', 'broadcast'] } },
        { $set: { status: 'failed', error: String(error || 'Claim failed') } },
        { new: true },
    );
    if (!claim) {
        claim = await RewardClaim.findById(claimId);
        if (claim?.status !== 'failed') return null;
    }

    // This update can safely be retried: only the user that still points at this
    // exact claim receives the reserved balances back.
    const User = mongoose.model('User');
    await User.updateOne(
        { _id: claim.userId, activeRewardClaimId: claim._id },
        {
            $inc: {
                sponsoredRewardsBalance: claim.sponsoredAmountUsd || 0,
                permanentRewardsBalanceUsdMicros: Math.round((claim.permanentAmountUsd || 0) * 1_000_000),
                rentFallbackBalanceUsd: claim.rentFallbackAmountUsd || 0,
            },
            $set: { rewardClaimInProgress: false, rewardClaimReservedUsd: 0 },
            $unset: { activeRewardClaimId: 1 },
        },
    );
    return claim;
}

export async function recordDepositSource({ signature, userId, sourceWallet, destinationWallet, amountLamports }) {
    if (!signature || !sourceWallet || !destinationWallet || !userId || !(amountLamports > 0)) return null;
    const trustedSystemWallets = new Set([
        process.env.HOUSE_WALLET_ADDRESS,
        process.env.REWARD_WALLET_ADDRESS,
        process.env.OWNER_VAULT_ADDRESS,
    ].filter(Boolean));
    // Arena payouts and reward claims come from shared platform wallets by design.
    if (trustedSystemWallets.has(sourceWallet)) return null;
    try {
        await DepositSource.create({ signature, userId, sourceWallet, destinationWallet, amountLamports });
    } catch (err) {
        if (err?.code !== 11000) throw err;
    }
    return evaluateSharedDepositWallet(sourceWallet);
}

async function snapshotUser(user) {
    return {
        userId: user._id,
        hasFreeTicket: !!user.hasFreeTicket,
        freeTicketUsed: !!user.freeTicketUsed,
        freeTicketChallengeCompleted: !!user.freeTicketChallengeCompleted,
        freeTicketChallengeCompletedAt: user.freeTicketChallengeCompletedAt || null,
        completedFiveDollarNormalGames: user.completedFiveDollarNormalGames || 0,
        completedTenDollarNormalGames: user.completedTenDollarNormalGames || 0,
        sponsoredRewardsUnlocked: !!user.sponsoredRewardsUnlocked,
        sponsoredRewardsCompleted: !!user.sponsoredRewardsCompleted,
        sponsoredRewardsBalance: user.sponsoredRewardsBalance || 0,
        fundedRewardsUsd: user.fundedRewardsUsd || 0,
        permanentRewardProgressVolumeUsdMicros: user.permanentRewardProgressVolumeUsdMicros || 0,
        permanentRewardProgressEarnedUsdMicros: user.permanentRewardProgressEarnedUsdMicros || 0,
        permanentRewardsBalanceUsdMicros: user.permanentRewardsBalanceUsdMicros || 0,
        permanentRewardLifetimeVolumeUsdMicros: user.permanentRewardLifetimeVolumeUsdMicros || 0,
        permanentRewardLifetimeEarnedUsdMicros: user.permanentRewardLifetimeEarnedUsdMicros || 0,
        permanentRewardCyclesCompleted: user.permanentRewardCyclesCompleted || 0,
    };
}

export async function evaluateSharedDepositWallet(sourceWallet) {
    const sources = await DepositSource.find({ sourceWallet }).lean();
    const userIds = [...new Set(sources.map(source => source.userId.toString()))];
    if (userIds.length < 2) return null;

    const User = mongoose.model('User');
    // Admin-owned accounts are trusted and do not count as separate players
    // when detecting a shared external deposit wallet.
    const users = await User.find({ _id: { $in: userIds }, isOwnerAccount: { $ne: true } });
    if (users.length < 2) return null;
    let alert = await RewardSecurityAlert.findOne({ sourceWallet });

    // Migrate alerts created before approvals were scoped per account.
    if (alert?.status === 'approved' && !alert.approvedUserIds?.length) {
        alert.approvedUserIds = [...alert.userIds];
    }
    const knownIds = new Set((alert?.userIds || []).map(id => id.toString()));
    const newlyLinkedUsers = users.filter(user => !knownIds.has(user._id.toString()));

    if (alert && newlyLinkedUsers.length === 0 && ['approved', 'denied'].includes(alert.status)) {
        return alert;
    }

    if (!alert) {
        alert = new RewardSecurityAlert({
            sourceWallet,
            userIds: users.map(user => user._id),
            snapshots: await Promise.all(users.map(snapshotUser)),
            status: 'pending',
        });
    } else {
        for (const user of newlyLinkedUsers) {
            alert.userIds.push(user._id);
            alert.snapshots.push(await snapshotUser(user));
        }
        if (newlyLinkedUsers.length > 0) {
            alert.status = 'pending';
            alert.resolvedBy = null;
            alert.resolvedAt = null;
        }
    }
    try {
        await alert.save();
    } catch (err) {
        if (err?.code !== 11000) throw err;
        alert = await RewardSecurityAlert.findOne({ sourceWallet });
        if (!alert) throw err;
    }

    // Detection is alert-only. Reward access is changed only by an explicit
    // admin action, never merely because accounts share a funding wallet.
    return alert;
}
async function restoreSharedWalletSnapshot(User, alert, snapshot) {
    const reason = `shared_wallet:${alert.sourceWallet}`;
    const current = await User.findById(snapshot.userId).lean();
    if (!current || current.rewardsDisabledReason !== reason) return;
    await User.updateOne(
        { _id: snapshot.userId, rewardsDisabledReason: reason },
        { $set: {
            rewardsDisabled: false,
            rewardsDisabledReason: '',
            hasFreeTicket: snapshot.hasFreeTicket,
            freeTicketUsed: snapshot.freeTicketUsed,
            freeTicketChallengeCompleted: snapshot.freeTicketChallengeCompleted,
            freeTicketChallengeCompletedAt: snapshot.freeTicketChallengeCompletedAt,
            freeTicketChallengeCheckedAt: new Date(),
            completedFiveDollarNormalGames: snapshot.completedFiveDollarNormalGames,
            completedTenDollarNormalGames: snapshot.completedTenDollarNormalGames,
            sponsoredRewardsUnlocked: snapshot.sponsoredRewardsUnlocked,
            sponsoredRewardsCompleted: snapshot.sponsoredRewardsCompleted,
            sponsoredRewardsBalance: Math.max(snapshot.sponsoredRewardsBalance || 0, current.sponsoredRewardsBalance || 0),
            fundedRewardsUsd: Math.max(snapshot.fundedRewardsUsd || 0, current.fundedRewardsUsd || 0),
            permanentRewardProgressVolumeUsdMicros: snapshot.permanentRewardProgressVolumeUsdMicros || 0,
            permanentRewardProgressEarnedUsdMicros: snapshot.permanentRewardProgressEarnedUsdMicros || 0,
            permanentRewardsBalanceUsdMicros: Math.max(snapshot.permanentRewardsBalanceUsdMicros || 0, current.permanentRewardsBalanceUsdMicros || 0),
            permanentRewardLifetimeVolumeUsdMicros: Math.max(snapshot.permanentRewardLifetimeVolumeUsdMicros || 0, current.permanentRewardLifetimeVolumeUsdMicros || 0),
            permanentRewardLifetimeEarnedUsdMicros: Math.max(snapshot.permanentRewardLifetimeEarnedUsdMicros || 0, current.permanentRewardLifetimeEarnedUsdMicros || 0),
            permanentRewardCyclesCompleted: Math.max(snapshot.permanentRewardCyclesCompleted || 0, current.permanentRewardCyclesCompleted || 0),
        } },
    );
}

/** Restore accounts affected by the retired automatic shared-wallet block. */
export async function restoreAutomaticSharedWalletBlocks() {
    const User = mongoose.model('User');
    const alerts = await RewardSecurityAlert.find({});
    for (const alert of alerts) {
        for (const snapshot of alert.snapshots || []) {
            await restoreSharedWalletSnapshot(User, alert, snapshot);
        }
    }
    const orphaned = await User.updateMany(
        { rewardsDisabledReason: /^shared_wallet:/ },
        { $set: { rewardsDisabled: false, rewardsDisabledReason: '' } },
    );
    return orphaned.modifiedCount;
}

export async function setOwnerAccountStatus(userIds, isOwnerAccount) {
    const User = mongoose.model('User');
    const ids = [...new Set((userIds || []).map(id => id.toString()))]
        .filter(id => mongoose.Types.ObjectId.isValid(id));
    if (ids.length === 0) return { modifiedCount: 0, alertsRemoved: 0 };

    const update = await User.updateMany(
        { _id: { $in: ids } },
        { $set: { isOwnerAccount: !!isOwnerAccount } },
    );

    let alertsRemoved = 0;
    if (isOwnerAccount) {
        const ownerIdSet = new Set(ids);
        const alerts = await RewardSecurityAlert.find({ userIds: { $in: ids } });
        for (const alert of alerts) {
            const remainingIds = alert.userIds.filter(id => !ownerIdSet.has(id.toString()));
            const removedSnapshots = alert.snapshots.filter(snapshot => ownerIdSet.has(snapshot.userId.toString()));
            for (const snapshot of removedSnapshots) {
                await restoreSharedWalletSnapshot(User, alert, snapshot);
            }

            if (remainingIds.length < 2) {
                // Once trusted accounts are removed there is no shared-player
                // condition left, so restore any remaining blocked player too.
                for (const snapshot of alert.snapshots) {
                    await restoreSharedWalletSnapshot(User, alert, snapshot);
                }
                await RewardSecurityAlert.deleteOne({ _id: alert._id });
                alertsRemoved += 1;
                continue;
            }

            alert.userIds = remainingIds;
            alert.approvedUserIds = alert.approvedUserIds.filter(id => !ownerIdSet.has(id.toString()));
            alert.snapshots = alert.snapshots.filter(snapshot => !ownerIdSet.has(snapshot.userId.toString()));
            await alert.save();
        }
    } else {
        // Re-check historical funding wallets when an account loses its trusted
        // owner status, instead of waiting for its next deposit.
        const sourceWallets = await DepositSource.distinct('sourceWallet', { userId: { $in: ids } });
        for (const sourceWallet of sourceWallets) {
            await evaluateSharedDepositWallet(sourceWallet);
        }
    }

    return { modifiedCount: update.modifiedCount, alertsRemoved };
}
export async function resolveRewardSecurityAlert(alertId, action, adminUserId, note = '') {
    const alert = await RewardSecurityAlert.findById(alertId);
    if (!alert) throw new Error('Alert not found');
    if (!['approve', 'deny'].includes(action)) throw new Error('Invalid alert action');

    const User = mongoose.model('User');
    if (action === 'approve') {
        for (const snapshot of alert.snapshots) {
            await User.updateOne(
                { _id: snapshot.userId, rewardsDisabledReason: `shared_wallet:${alert.sourceWallet}` },
                { $set: {
                    rewardsDisabled: false,
                    rewardsDisabledReason: '',
                    hasFreeTicket: snapshot.hasFreeTicket,
                    freeTicketUsed: snapshot.freeTicketUsed,
                    freeTicketChallengeCompleted: snapshot.freeTicketChallengeCompleted,
                    freeTicketChallengeCompletedAt: snapshot.freeTicketChallengeCompletedAt,
                    freeTicketChallengeCheckedAt: new Date(),
                    completedFiveDollarNormalGames: snapshot.completedFiveDollarNormalGames,
                    completedTenDollarNormalGames: snapshot.completedTenDollarNormalGames,
                    sponsoredRewardsUnlocked: snapshot.sponsoredRewardsUnlocked,
                    sponsoredRewardsCompleted: snapshot.sponsoredRewardsCompleted,
                    sponsoredRewardsBalance: Math.max(snapshot.sponsoredRewardsBalance || 0, (await User.findById(snapshot.userId).lean())?.sponsoredRewardsBalance || 0),
                    fundedRewardsUsd: snapshot.fundedRewardsUsd || 0,
                    permanentRewardProgressVolumeUsdMicros: snapshot.permanentRewardProgressVolumeUsdMicros || 0,
                    permanentRewardProgressEarnedUsdMicros: snapshot.permanentRewardProgressEarnedUsdMicros || 0,
                    permanentRewardsBalanceUsdMicros: snapshot.permanentRewardsBalanceUsdMicros || 0,
                    permanentRewardLifetimeVolumeUsdMicros: snapshot.permanentRewardLifetimeVolumeUsdMicros || 0,
                    permanentRewardLifetimeEarnedUsdMicros: snapshot.permanentRewardLifetimeEarnedUsdMicros || 0,
                    permanentRewardCyclesCompleted: snapshot.permanentRewardCyclesCompleted || 0,
                } },
            );
        }
        alert.approvedUserIds = [...alert.userIds];
        alert.status = 'approved';
    } else {
        await User.updateMany(
            { _id: { $in: alert.userIds } },
            { $set: {
                rewardsDisabled: true,
                rewardsDisabledReason: `manual_shared_wallet:${alert.sourceWallet}`,
            } },
        );
        alert.status = 'denied';
    }
    alert.resolvedBy = adminUserId;
    alert.resolvedAt = new Date();
    alert.note = String(note || '').slice(0, 500);
    await alert.save();
    return alert;
}
