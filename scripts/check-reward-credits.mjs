// Standalone integration test. Only a fresh disposable replica set and fake RPCs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { Keypair, PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { createCreditService } from '../reward-credit-service.js';
import { CREDIT_MINT, MAINNET } from '../reward-credit-swap.js';
import { eligibleRewards, RewardClaim, RewardPoolState, reserveRewardClaim, completeRewardClaim } from '../reward-system.js';

const { MongoMemoryReplSet } = await import(process.env.MONGO_MEMORY_MODULE || 'mongodb-memory-server-core');
const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
try {
    const migration = fileURLToPath(new URL('./migrate-reward-credits.mjs', import.meta.url));
    for (const flags of [['--apply'], []]) {
        execFileSync(process.execPath, [migration, ...flags], { env: {
            ...process.env, MONGO_URI: db.getUri(), DOTENV_CONFIG_PATH: '.nonexistent-reward-test',
        } });
    }
    await mongoose.connect(db.getUri());
    const User = mongoose.model('User', new mongoose.Schema({
        username: String, depositAddress: String, sponsoredRewardsBalance: Number, permanentRewardsBalanceUsdMicros: Number,
        sponsoredRewardsUnlocked: Boolean, sponsoredRewardsCompleted: Boolean, rewardsDisabled: Boolean,
        activeRewardClaimId: mongoose.Schema.Types.ObjectId, rewardClaimInProgress: Boolean,
        rewardClaimReservedUsd: Number, rewardCreditVersion: Number, rentFallbackBalanceUsd: Number,
        tournamentRewardsLamports: Number, balance: Number,
    }));
    const Transaction = mongoose.model('Transaction', new mongoose.Schema({ userId: mongoose.Schema.Types.ObjectId,
        currency: String, amount: Number, status: String, type: String, meta: Object }));
    await Promise.all([RewardClaim.init(), RewardPoolState.init(), Transaction.init(), User.init()]);
    const key = () => Keypair.generate().publicKey;
    const owner = String(key());
    const destination = getAssociatedTokenAddressSync(new PublicKey(CREDIT_MINT), new PublicKey(owner), false, TOKEN_2022_PROGRAM_ID);
    const wallet = Keypair.generate();
    const env = {
        REWARD_CREDIT_MODE: 'admin', JUPITER_API_KEY: 'mock', AGAR_TOKEN_MINT: CREDIT_MINT, AGAR_TOKEN_DECIMALS: '6',
        REWARD_WALLET_ADDRESS: String(wallet.publicKey), REWARD_WALLET_SECRET: Buffer.from(wallet.secretKey).toString('hex'),
    };
    const user = await User.create({ username: 'admin', depositAddress: owner, balance: 3, tournamentRewardsLamports: 5000000,
        sponsoredRewardsBalance: 5, sponsoredRewardsCompleted: true, sponsoredRewardsUnlocked: true,
        permanentRewardsBalanceUsdMicros: 2000000, rentFallbackBalanceUsd: 1 });
    const read = () => User.findById(user._id);
    let response, submitted = 0, output = 12000000, insufficient = false, fault = false, signatureIndex = 0;
    const rpc = {
        rpcEndpoint: 'http://mock-primary', getTransaction: async () => response,
        sendRawTransaction: async () => { submitted++; throw new Error('RPC disconnected after send'); },
        getBlockHeight: async () => 400, getFirstAvailableBlock: async () => 10,
        getSignatureStatuses: async () => ({ value: [null] }), isBlockhashValid: async () => ({ value: false }),
        getSignaturesForAddress: async () => [], getGenesisHash: async () => MAINNET,
    };
    const fallback = { ...rpc, rpcEndpoint: 'http://mock-secondary' };
    const service = () => createCreditService({ rpc, fallback, User, env, secret: 'mock-only', queue: { run: fn => fn() },
        resetting: () => false, isAdmin: u => u.username === 'admin', getPrice: async () => 100,
        verifyOwner: u => u.depositAddress,
        quote: async ({ amountUsd }) => {
            if (insufficient) throw new Error('No route');
            return { details: { lamports: Math.round(amountUsd * 1e7), program: String(TOKEN_2022_PROGRAM_ID), mint: CREDIT_MINT,
                destination: String(destination), owner, payer: env.REWARD_WALLET_ADDRESS, quoted: String(output), decimals: 6,
                minimum: String(output * .99), slippageBps: 100, impactBps: 40 } };
        },
        prepare: async (_, quote) => {
            if (fault) throw new Error('Insufficient funds');
            return { ...quote.details, networkFee: 20000, signature: 'mock-' + (++signatureIndex), taker: String(key()),
                lastValidBlockHeight: 300, blockhash: 'test-block', startSlot: 250, raw: new Uint8Array(), expires: Date.now() + 10000 };
        },
    });
    const invoke = async (handler, body = {}) => {
        let status = 200;
        const res = { status(n) { status = n; return this; }, set() { return this; }, json(value) { return { status, ...value }; } };
        return handler({ user: { id: String(user._id) }, body }, res);
    };
    const api = service();
    assert.equal((await invoke(api.estimates)).enabled, false);
    await invoke(api.toggle, { enabled: true });
    assert.equal(await api.enabled({ username: 'player' }), false);
    const preview = async () => (await invoke(api.estimates)).preview;
    const run = token => invoke(api.claim, { preview: token, amount: 1e9, mint: String(key()), wallet: String(key()) });
    const original = await preview();
    assert.equal(submitted, 0);
    output /= 2;
    assert.equal((await run(original)).status, 409);
    assert.equal(eligibleRewards(await read()).amountUsd, 7);
    insufficient = true;
    assert.equal(await preview(), undefined);
    insufficient = false;
    fault = true;
    assert.equal((await run(await preview())).status, 409);
    fault = false;
    // Two different previews and a duplicate HTTP request race across workers.
    const a = await preview(), b = await preview();
    const results = await Promise.all([run(a), run(b), run(a)]);
    const winner = results.findIndex(r => r.processing);
    assert.ok(winner >= 0);
    assert.equal(submitted, 1);
    assert.equal(await RewardClaim.countDocuments(), 1);
    const claim = await RewardClaim.findOne();
    assert.equal(claim.amountUsd, 7);
    assert.equal(claim.sponsoredAmountUsd, 5);
    assert.equal(claim.permanentAmountUsd, 2);
    assert.equal(claim.conversion.lamports, 70000000);
    assert.equal((await read()).rentFallbackBalanceUsd, 1);
    assert.equal(await reserveRewardClaim(user._id), null);
    await assert.rejects(completeRewardClaim(claim._id));
    const record = row => ({
        slot: 268, transaction: { signatures: [row.signature], message: {
            recentBlockhash: 'test-block', getAccountKeys: () => ({ length: 3, get: i =>
                [wallet.publicKey, new PublicKey(row.conversion.taker), destination][i] }) } },
        meta: { fee: 20000, err: null, preBalances: [1e9, 0, 0], postBalances: [1e9 - row.conversion.lamports - 2020000, 0, 2e6],
            preTokenBalances: [], postTokenBalances: [{ accountIndex: 2, mint: CREDIT_MINT, programId: String(TOKEN_2022_PROGRAM_ID),
                owner, uiTokenAmount: { amount: '6020000', decimals: 6 } }] },
    });
    response = record(claim);
    response.meta.postTokenBalances[0].owner = String(key());
    await service().reconcile();
    assert.equal((await read()).rewardClaimInProgress, true);
    assert.equal(await Transaction.countDocuments(), 0);
    // Verified record after restart, with the feature switched off.
    response = record(claim);
    await User.updateOne({ _id: user._id }, { $inc: { permanentRewardsBalanceUsdMicros: 2000000 } });
    env.REWARD_CREDIT_MODE = 'off';
    await Promise.all([service().reconcile(), service().reconcile()]);
    assert.equal((await read()).rewardClaimInProgress, false);
    assert.equal((await RewardPoolState.findOne()).totalClaimedUsd, 7);
    assert.equal(await Transaction.countDocuments(), 1);
    assert.equal((await Transaction.findOne()).meta.received, '6020000');
    assert.equal((await run([a, b, a][winner])).claim.status, 'confirmed');
    assert.equal(submitted, 1);
    env.REWARD_CREDIT_MODE = 'admin';
    assert.equal(eligibleRewards(await read()).amountUsd, 2);
    const second = await run(await preview());
    const failed = await RewardClaim.findById(second.claim.id);
    response = record(failed);
    response.meta.err = { InstructionError: [4, 'Custom'] };
    await api.reconcile();
    await api.reconcile();
    assert.equal((await read()).permanentRewardsBalanceUsdMicros, 2000000);
    response = null;
    const expiring = await run(await preview());
    fallback.getSignaturesForAddress = async () => { throw new Error('timeout'); };
    await api.reconcile();
    assert.equal((await read()).rewardClaimInProgress, true);
    fallback.getSignaturesForAddress = async () => [];
    await api.reconcile();
    assert.equal((await RewardClaim.findById(expiring.claim.id)).status, 'failed');
    assert.equal((await read()).permanentRewardsBalanceUsdMicros, 2000000);
    const retained = await reserveRewardClaim(user._id, { retainedOnly: true });
    assert.equal(retained.claim.amountUsd, 1);
    assert.equal(retained.claim.permanentAmountUsd, 0);
    const final = await read();
    assert.equal(final.balance, 3);
    assert.equal(final.tournamentRewardsLamports, 5000000);
    assert.equal(final.permanentRewardsBalanceUsdMicros, 2000000);
    const report = await invoke(api.report);
    assert.equal(report.totals.find(t => t._id.status === 'confirmed').tokens, '6020000');
    console.log('Passed replica-set settlement tests including concurrent claims, restart, delivery proof, rollback and expiry.');
} finally {
    await mongoose.disconnect();
    await db.stop();
}
