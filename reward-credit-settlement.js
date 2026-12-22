import mongoose from 'mongoose';
import { PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { RewardClaim, RewardPoolState, eligibleRewards } from './reward-system.js';
import { CREDIT_MINT, MAINNET, check } from './reward-credit-swap.js';

const durable = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' };

// Nothing is submitted until BOTH the lock and the exact signed transaction
// identifier are majority committed. Losing this response cannot cause a retry
// to send a second swap. An unsent transaction follows the same expiry proof.
export function commitCreditClaim(userId, receipt, prepared) {
    return mongoose.connection.transaction(async session => {
        const User = mongoose.model('User');
        const user = await User.findById(userId).session(session);
        const { sponsoredAmountUsd, permanentAmountUsdMicros, amountUsd } = eligibleRewards(user);
        check(!user.rewardClaimInProgress && !user.rewardsDisabled && amountUsd > 0
            && amountUsd === receipt.usd && (user.rewardCreditVersion || 0) === receipt.version
            && user.depositAddress === prepared.owner && Date.now() < prepared.expires, 'Claim changed');
        const { raw, signature, expires, ...conversion } = prepared;
        const [claim] = await RewardClaim.create([{
            userId, claimKey: receipt.id, amountUsd, sponsoredAmountUsd,
            permanentAmountUsd: permanentAmountUsdMicros / 1e6,
            payoutAsset: 'ARC', solAmount: conversion.lamports / 1e9, conversion,
            signature, status: 'broadcast',
        }], { session });
        const lock = await User.updateOne({ _id: userId, rewardClaimInProgress: { $ne: true } }, {
            $set: { rewardClaimInProgress: true, activeRewardClaimId: claim._id, rewardClaimReservedUsd: amountUsd },
            $inc: { sponsoredRewardsBalance: -sponsoredAmountUsd, permanentRewardsBalanceUsdMicros: -permanentAmountUsdMicros, rewardCreditVersion: 1 },
        }, { session });
        check(lock.matchedCount === 1, 'User busy');
        return claim;
    }, durable);
}

export function verifyCreditDelivery(claim, record) {
    const c = claim.conversion;
    const { transaction, meta } = record;
    check(transaction.signatures[0] === claim.signature && transaction.message.recentBlockhash === c.blockhash
        && meta && meta.err === null && c.mint === CREDIT_MINT && meta.fee === c.networkFee);
    const program = new PublicKey(c.program);
    check(program.equals(TOKEN_2022_PROGRAM_ID) && c.decimals === 6);
    const ata = getAssociatedTokenAddressSync(new PublicKey(CREDIT_MINT), new PublicKey(c.owner), false, program);
    const keys = transaction.message.getAccountKeys({ accountKeysFromLookups: meta.loadedAddresses });
    check(String(keys.get(0)) === c.payer && String(keys.get(1)) === c.taker && String(ata) === c.destination);
    let index = -1;
    for (let i = 0; i < keys.length; i++) if (ata.equals(keys.get(i))) index = i;
    check(index >= 0);
    const amount = (balances, before) => {
        const row = balances.find(b => b.accountIndex === index);
        if (!row && before && meta.preBalances[index] === 0) return 0n;
        check(row?.mint === c.mint && row.owner === c.owner && row.programId === c.program
            && row.uiTokenAmount.decimals === c.decimals);
        return BigInt(row.uiTokenAmount.amount);
    };
    const delta = amount(meta.postTokenBalances, false) - amount(meta.preTokenBalances, true);
    const rent = meta.postBalances[index] - meta.preBalances[index];
    check(delta > 0n && delta >= BigInt(c.minimum) && rent >= 0 && rent <= 5000000);
    check(meta.preBalances[0] - meta.postBalances[0] === c.lamports + rent + meta.fee);
    return { received: String(delta), verifiedSlot: record.slot, ataRent: rent };
}

// A null signature or an RPC timeout is not proof of failure. Require archival
// coverage from two independent mainnet providers and an unused one-time signer.
async function expiredWithoutLanding(rpc, claim) {
    const c = claim.conversion;
    const height = await rpc.getBlockHeight('finalized');
    if (height <= c.lastValidBlockHeight + 32) return false;
    const [status, valid, first, history, genesis] = await Promise.all([
        rpc.getSignatureStatuses([claim.signature], { searchTransactionHistory: true }),
        rpc.isBlockhashValid(c.blockhash, { commitment: 'finalized' }),
        rpc.getFirstAvailableBlock(),
        rpc.getSignaturesForAddress(new PublicKey(c.taker), { limit: 1 }, 'finalized'),
        rpc.getGenesisHash(),
    ]);
    return genesis === MAINNET && first <= c.startSlot
        && status.value[0] === null && valid.value === false && history.length === 0;
}

export async function inspectCreditClaim(claim, primary, fallback) {
    const read = rpc => rpc.getTransaction(claim.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
    // A secondary provider can prove delivery even during a primary outage.
    // It cannot prove expiry on its own.
    const first = await read(primary).catch(() => undefined);
    const record = first || await read(fallback);
    if (record) {
        check(record.transaction.signatures[0] === claim.signature && record.transaction.message.recentBlockhash === claim.conversion.blockhash);
        if (record.meta?.err) return { error: 'Swap failed on Solana. Your rewards are available again.' };
        return verifyCreditDelivery(claim, record);
    }
    check(first === null && record === null, 'Incomplete RPC history');
    if (new URL(primary.rpcEndpoint).hostname !== new URL(fallback.rpcEndpoint).hostname
        && await expiredWithoutLanding(primary, claim) && await expiredWithoutLanding(fallback, claim)) {
        return { error: 'Swap expired. Your rewards are available again.' };
    }
    return null;
}

export async function settleCreditClaim(claim, outcome) {
    if (!outcome) return;
    return mongoose.connection.transaction(async session => {
        const { error, ...delivery } = outcome;
        const changes = { status: error ? 'failed' : 'confirmed', error: error || null, 'conversion.review': null };
        if (!error) {
            check(BigInt(delivery.received) >= BigInt(claim.conversion.minimum));
            for (const key of ['received', 'verifiedSlot', 'ataRent']) changes['conversion.' + key] = delivery[key];
        }
        const updated = await RewardClaim.findOneAndUpdate({
            _id: claim._id, status: 'broadcast', payoutAsset: 'ARC', signature: claim.signature,
        }, { $set: changes }, { returnDocument: 'after', session });
        if (!updated) return;
        const result = await mongoose.model('User').updateOne({ _id: updated.userId, activeRewardClaimId: updated._id }, {
            $set: { rewardClaimInProgress: false, rewardClaimReservedUsd: 0, activeRewardClaimId: null },
            ...(error ? { $inc: {
                sponsoredRewardsBalance: updated.sponsoredAmountUsd,
                permanentRewardsBalanceUsdMicros: Math.round(updated.permanentAmountUsd * 1e6),
            } } : {}),
        }, { session });
        check(result.matchedCount === 1, 'Reservation mismatch');
        if (error) return updated;
        await RewardPoolState.updateOne({ key: 'global' }, { $inc: { totalClaimedUsd: updated.amountUsd } }, { upsert: true, session });
        await mongoose.model('Transaction').updateOne({ 'meta.claimId': String(updated._id), 'meta.event': 'sponsored_rewards_claim' }, {
            $setOnInsert: { userId: updated.userId, type: 'game', currency: 'USD', amount: updated.amountUsd, status: 'confirmed',
                meta: { claimId: String(updated._id), event: 'sponsored_rewards_claim', signature: updated.signature,
                    amountUsd: updated.amountUsd, starterAmountUsd: updated.sponsoredAmountUsd,
                    permanentAmountUsd: updated.permanentAmountUsd, retainedWinningsAmountUsd: 0,
                    payoutAsset: 'ARC', mint: CREDIT_MINT, received: delivery.received, decimals: updated.conversion.decimals,
                    destination: updated.conversion.owner, inputLamports: updated.conversion.lamports } },
        }, { upsert: true, session });
        return updated;
    }, durable);
}

export function creditWorker(primary, fallback) {
    let running = false;
    return async () => {
        if (running || mongoose.connection.readyState !== 1) return;
        running = true;
        try {
            const pending = await RewardClaim.find({ payoutAsset: 'ARC', status: 'broadcast' }).sort({ updatedAt: 1 }).limit(25);
            for (const claim of pending) {
                try {
                    const outcome = await inspectCreditClaim(claim, primary, fallback);
                    if (outcome) await settleCreditClaim(claim, outcome);
                    else await RewardClaim.updateOne({ _id: claim._id, status: 'broadcast' }, { $currentDate: { updatedAt: true } }, { timestamps: false });
                } catch {
                    await RewardClaim.updateOne({ _id: claim._id, status: 'broadcast' },
                        { $set: { 'conversion.review': 'Verification pending. Check RPC history and delivery before any manual action.' } });
                }
            }
        } finally { running = false; }
    };
}
