import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import { RewardClaim, RewardPoolState, eligibleRewards } from './reward-system.js';
import { PERMANENT_REWARD_PER_CYCLE_USD_MICROS } from './permanent-rewards.js';
import { decryptWalletSecret } from './wallet-crypto.js';
import { CREDIT_MINT, check, swapConfig, quoteCredits, prepareCredits } from './reward-credit-swap.js';
import { commitCreditClaim, creditWorker } from './reward-credit-settlement.js';

export function creditMode(env) {
    const mode = env.REWARD_CREDIT_MODE?.trim() || 'off';
    check(['off', 'admin', 'public'].includes(mode), 'Invalid reward payout mode');
    return mode;
}

export function previewCodec(secret) {
    const mac = encoded => createHmac('sha256', secret).update('reward-credits/v1/' + encoded).digest();
    return {
        sign(data) {
            const encoded = Buffer.from(JSON.stringify(data)).toString('base64url');
            return encoded + '.' + mac(encoded).toString('base64url');
        },
        read(token, userId) {
            check(typeof token === 'string' && token.length < 2048);
            const [encoded, signature] = token.split('.');
            check(timingSafeEqual(Buffer.from(signature, 'base64url'), mac(encoded)));
            const receipt = JSON.parse(Buffer.from(encoded, 'base64url').toString());
            check(receipt.user === String(userId));
            return receipt;
        },
    };
}

export function validatePreview(receipt, user, details) {
    check(receipt.until > Date.now() && receipt.version === (user.rewardCreditVersion || 0)
        && receipt.usd === eligibleRewards(user).amountUsd && receipt.owner === user.depositAddress
        && details.owner === receipt.owner && details.mint === CREDIT_MINT
        && details.decimals === receipt.decimals && BigInt(details.minimum) >= BigInt(receipt.minimum),
        'Refresh reward estimate');
}

export function claimView(claim) {
    if (!claim) return null;
    const c = claim.conversion;
    return {
        id: claim._id, status: claim.status, amountUsd: claim.amountUsd, error: claim.error,
        signature: claim.signature, createdAt: claim.createdAt, payoutAsset: claim.payoutAsset || 'SOL',
        ...(claim.payoutAsset === 'ARC' && { received: c.received, quoted: c.quoted, decimals: c.decimals,
            destination: c.owner, mint: c.mint, impactBps: c.impactBps }),
    };
}

function publicEstimate(quote, usd) {
    const { quoted, decimals, impactBps, minimum, slippageBps, routeFees } = quote.details;
    return { usd, quoted, decimals, impactBps, minimum, slippageBps, routeFees };
}

export function createCreditService({ User, rpc, fallback, isAdmin, getPrice, queue, secret, resetting,
    env = process.env, quote = quoteCredits, prepare = prepareCredits, commit = commitCreditClaim, verifyOwner = user =>
        Keypair.fromSecretKey(decryptWalletSecret(user.depositSecret)).publicKey.toBase58() }) {
    const codec = previewCodec(secret);
    const reconcile = creditWorker(rpc, fallback);
    const mode = creditMode(env);
    const enabled = async user => mode === 'public' || (mode === 'admin' && isAdmin(user)
        && !!(await RewardPoolState.exists({ key: 'global', creditAdminTesting: true })));
    const account = id => User.findById(id).select('username depositAddress depositSecret sponsoredRewardsUnlocked sponsoredRewardsCompleted sponsoredRewardsBalance permanentRewardsBalanceUsdMicros rewardsDisabled rewardClaimInProgress rewardCreditVersion');
    const configFor = user => {
        check(env.DEV_FREE_PLAY !== 'true' && env.REWARD_WALLET_ADDRESS && user.depositAddress
            && verifyOwner(user) === user.depositAddress && new URL(rpc.rpcEndpoint).hostname !== new URL(fallback.rpcEndpoint).hostname,
            'Invalid settlement wallets or RPC');
        return swapConfig(env);
    };
    async function estimates(req, res) {
        res.set('Cache-Control', 'no-store');
        if (mode === 'off') return res.json({ enabled: false });
        const user = await account(req.user.id);
        if (!await enabled(user)) return res.json({ enabled: false });
        const response = { enabled: true, owner: user.depositAddress, estimates: {} };
        try {
            const config = configFor(user);
            const solPrice = await getPrice();
            const { amountUsd } = eligibleRewards(user);
            const amounts = {
                available: amountUsd, starter: Number(user.sponsoredRewardsBalance) || 0,
                permanent: (Number(user.permanentRewardsBalanceUsdMicros) || 0) / 1e6,
                next: PERMANENT_REWARD_PER_CYCLE_USD_MICROS / 1e6,
            };
            const quotes = new Map();
            for (const [type, usd] of Object.entries(amounts)) {
                if (!(usd > 0) || (type === 'available' && user.rewardClaimInProgress)) continue;
                if (!quotes.has(usd)) quotes.set(usd, quote({ rpc, config, owner: user.depositAddress,
                    payer: env.REWARD_WALLET_ADDRESS, amountUsd: usd, solPrice }));
            }
            await Promise.allSettled(Object.entries(amounts).map(async ([type, usd]) => {
                if (!quotes.has(usd) || (type === 'available' && user.rewardClaimInProgress)) return;
                const current = await quotes.get(usd);
                response.estimates[type] = publicEstimate(current, usd);
                if (type !== 'available') return;
                response.expiresAt = Date.now() + 45000;
                response.preview = codec.sign({ id: randomUUID(), user: String(user._id), version: user.rewardCreditVersion || 0,
                    owner: user.depositAddress, usd, minimum: current.details.minimum, decimals: config.decimals, until: response.expiresAt });
            }));
        } catch { /* No estimate is safer than a stale price or fallback payment. */ }
        return res.json(response);
    }

    async function claim(req, res) {
        let receipt;
        try {
            receipt = codec.read(req.body?.preview, req.user.id);
        } catch { return res.status(409).json({ error: 'Refresh your reward estimate before claiming.' }); }
        const existing = () => RewardClaim.findOne({ claimKey: receipt.id, userId: req.user.id, payoutAsset: 'ARC' });
        const reply = row => res.status(row.status === 'broadcast' ? 202 : 200).json({
            success: row.status === 'confirmed', processing: row.status === 'broadcast', claim: claimView(row),
        });
        try {
            const row = await queue.run(async () => {
                const previous = await existing();
                if (previous) return previous;
                const user = await account(req.user.id);
                check(!user.rewardClaimInProgress && !resetting() && await enabled(user));
                const config = configFor(user);
                const amountUsd = eligibleRewards(user).amountUsd;
                check(amountUsd > 0 && receipt.usd === amountUsd && receipt.until > Date.now()
                    && receipt.version === (user.rewardCreditVersion || 0));
                const payer = env.REWARD_WALLET_ADDRESS;
                const keypair = Keypair.fromSecretKey(Buffer.from(env.REWARD_WALLET_SECRET, 'hex'));
                check(String(keypair.publicKey) === payer && !await User.exists({ depositAddress: payer }));
                const fresh = await quote({ rpc, config, owner: user.depositAddress, payer, amountUsd, solPrice: await getPrice() });
                validatePreview(receipt, user, fresh.details);
                const prepared = await prepare(rpc, fresh, config, keypair);
                validatePreview(receipt, user, prepared);
                check(receipt.until > Date.now() && !resetting() && await enabled(user));
                const pending = await commit(user._id, receipt, prepared);
                try {
                    if (Date.now() < prepared.expires) {
                        const signature = await rpc.sendRawTransaction(prepared.raw, { skipPreflight: false, maxRetries: 2, preflightCommitment: 'confirmed' });
                        check(signature === pending.signature);
                    }
                } catch { /* Ambiguous send. Reconcile only the recorded signature. */ }
                return pending;
            });
            return reply(row);
        } catch {
            // Includes an unknown Mongo commit result. Never submit the packet
            // from this path and never release an ambiguous reservation.
            const previous = await existing();
            if (previous) return reply(previous);
            return res.status(409).json({ error: 'A safe conversion is unavailable or your estimate changed. Refresh and try again.' });
        }
    }

    async function report(req, res) {
        const [state, totals, recent, pending] = await Promise.all([
            RewardPoolState.findOne({ key: 'global' }).lean(),
            RewardClaim.aggregate([
                { $match: { payoutAsset: 'ARC' } },
                { $group: { _id: { status: '$status', decimals: '$conversion.decimals' }, count: { $sum: 1 },
                    usd: { $sum: '$amountUsd' }, lamports: { $sum: '$conversion.lamports' },
                    tokens: { $sum: { $toDecimal: '$conversion.received' } } } },
            ]),
            RewardClaim.find({ payoutAsset: 'ARC', status: { $in: ['confirmed', 'failed'] } }).sort({ createdAt: -1 }).limit(50).lean(),
            RewardClaim.find({ payoutAsset: 'ARC', status: 'broadcast' }).sort({ createdAt: 1 }).limit(100).lean(),
        ]);
        return res.set('Cache-Control', 'no-store').json({
            mode, testing: mode === 'admin' && !!state?.creditAdminTesting, mint: CREDIT_MINT,
            totals: totals.map(t => ({ ...t, tokens: String(t.tokens) })),
            claims: [...pending, ...recent].map(c => ({ ...claimView(c), userId: c.userId, conversion: c.conversion })),
        });
    }
    async function toggle(req, res) {
        if (mode !== 'admin' || typeof req.body?.enabled !== 'boolean') return res.sendStatus(403);
        await RewardPoolState.updateOne({ key: 'global' }, { $set: { creditAdminTesting: req.body.enabled } }, { upsert: true });
        return report(req, res);
    }
    return { enabled, claim, estimates, report, toggle, reconcile, mode };
}
