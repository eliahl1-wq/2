import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, PublicKey, VersionedTransaction } from '@solana/web3.js';
import { ACCOUNT_SIZE, AccountLayout, NATIVE_MINT, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { eligibleRewards } from './reward-system.js';
import { CREDIT_MINT, checkedRoute, prepareCredits, priceImpactBps, swapConfig } from './reward-credit-swap.js';
import { creditMode, previewCodec, validatePreview } from './reward-credit-service.js';
import { inspectCreditClaim } from './reward-credit-settlement.js';

const env = { AGAR_TOKEN_MINT: CREDIT_MINT, AGAR_TOKEN_DECIMALS: 6, JUPITER_API_KEY: 'mock' };
const config = swapConfig(env);
const mint = new PublicKey(CREDIT_MINT);
const key = () => Keypair.generate().publicKey;
const program = TOKEN_2022_PROGRAM_ID;
const owner = key();
const payer = Keypair.generate();
const signer = Keypair.generate();
const taker = signer.publicKey;
const destination = getAssociatedTokenAddressSync(mint, owner, false, program);
const source = getAssociatedTokenAddressSync(NATIVE_MINT, taker);
const intermediate = getAssociatedTokenAddressSync(mint, taker, false, program);
const router = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const lamports = 20000000;
const ctx = { payer: String(payer.publicKey), lamports, config, program, source, destination, taker };

function build() {
    const accounts = [taker, source, intermediate, NATIVE_MINT, mint, TOKEN_PROGRAM_ID, program, destination, key(), router, taker]
        .map((pubkey, i) => ({ pubkey: String(pubkey), isWritable: [1,2,7].includes(i), isSigner: pubkey === taker }));
    const data = Buffer.alloc(38);
    Buffer.from('bb64facc31c4af14', 'hex').copy(data);
    data.writeBigUInt64LE(BigInt(lamports), 8);
    data.writeBigUInt64LE(10000000n, 16);
    data.writeUInt16LE(50, 24);
    return { inputMint: String(NATIVE_MINT), outputMint: CREDIT_MINT, inAmount: String(lamports), outAmount: '10000000',
        otherAmountThreshold: '9950000', routePlan: [{}], slippageBps: 50, priceImpactPct: '0.01',
        swapInstruction: { data: data.toString('base64'), accounts, programId: router } };
}

test('disabled by default, pinned mint, server limits and missing route rejected', () => {
    assert.equal(creditMode({}), 'off');
    assert.throws(() => creditMode({ REWARD_CREDIT_MODE: 'yes' }));
    for (const settings of [{ AGAR_TOKEN_MINT: String(key()) }, { REWARD_CREDIT_SLIPPAGE_BPS: 201 },
        { REWARD_CREDIT_MAX_IMPACT_BPS: 800 }, { REWARD_CREDIT_PRIORITY_LAMPORTS: -1 }]) {
        assert.throws(() => swapConfig({ ...env, ...settings }));
    }
    assert.throws(() => checkedRoute({ ...build(), routePlan: [] }, ctx));
});

test('free-ticket proceeds require both unlocks, permanent rewards never include accumulated cashouts or tournament SOL', () => {
    const user = { sponsoredRewardsBalance: 5, permanentRewardsBalanceUsdMicros: 2000000,
        tournamentRewardsLamports: 25000000, rentFallbackBalanceUsd: 3, permanentRewardProgressEarnedUsdMicros: 1800000 };
    assert.equal(eligibleRewards(user).amountUsd, 2);
    user.sponsoredRewardsCompleted = true;
    assert.equal(eligibleRewards(user).amountUsd, 2);
    user.sponsoredRewardsUnlocked = true;
    assert.equal(eligibleRewards(user).amountUsd, 7);
    user.rewardsDisabled = true;
    assert.equal(eligibleRewards(user).amountUsd, 0);
});

test('reject altered Jupiter amount, signer, program, fee, recipient and slippage', () => {
    assert.ok(checkedRoute(build(), ctx));
    for (const edit of [
        b => b.inAmount = '30000000', b => b.outputMint = String(key()), b => b.swapInstruction.programId = String(key()),
        b => b.swapInstruction.accounts[7].pubkey = String(key()), b => b.swapInstruction.accounts[10].pubkey = ctx.payer,
        b => b.swapInstruction.accounts[8].isSigner = true, b => b.otherAmountThreshold = '1',
        ...[8, 16, 24, 26, 28].map(index => b => {
            const data = Buffer.from(b.swapInstruction.data, 'base64');
            data[index]++;
            b.swapInstruction.data = data.toString('base64');
        }),
    ]) {
        const b = build();
        edit(b);
        assert.throws(() => checkedRoute(b, ctx));
    }
});

test('excessive marginal impact, bad router price, stale and altered previews fail closed', () => {
    assert.equal(priceImpactBps(build(), build(), config), 100);
    assert.throws(() => priceImpactBps(build(), { ...build(), outAmount: '12000000' }, config));
    assert.throws(() => priceImpactBps({ ...build(), priceImpactPct: '0.20' }, build(), config));
    const codec = previewCodec('local');
    const user = { depositAddress: String(owner), permanentRewardsBalanceUsdMicros: 2e6 };
    const receipt = { user: 'user', usd: 2, version: 0, owner: String(owner), until: Date.now() + 5000, decimals: 6, minimum: '10000' };
    const token = codec.sign(receipt);
    assert.deepEqual(codec.read(token, 'user'), receipt);
    assert.throws(() => codec.read(token, 'another'));
    assert.throws(() => codec.read('x' + token, 'user'));
    const details = { mint: CREDIT_MINT, minimum: '10001', owner: String(owner), decimals: 6 };
    validatePreview(receipt, user, details);
    assert.throws(() => validatePreview(receipt, user, { ...details, minimum: '9000' }));
    assert.throws(() => validatePreview({ ...receipt, until: 0 }, user, details));
});

test('unsigned simulation before signing, new Token-2022 ATA, fees and failed delivery', async () => {
    const details = { owner: String(owner), payer: ctx.payer, minimum: '9950000', lamports };
    const quote = { swap: checkedRoute(build(), ctx), signer, details, source, program, wallet: owner,
        destination, expires: Date.now() + 10000, lookupKeys: [] };
    const data = Buffer.alloc(ACCOUNT_SIZE);
    AccountLayout.encode({ mint, owner, amount: 10000000n, delegateOption: 0, delegate: PublicKey.default,
        state: 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0, closeAuthority: PublicKey.default }, data);
    const token = { data: [data.toString('base64'), 'base64'], owner: String(program), lamports: 2100000 };
    const rpc = {
        getAccountInfo: async () => null, getBalance: async () => 1e9, getMinimumBalanceForRentExemption: async () => 2000000,
        getLatestBlockhashAndContext: async () => ({ value: { blockhash: String(key()), lastValidBlockHeight: 150 }, context: { slot: 130 } }),
        getFeeForMessage: async () => ({ value: 20000 }),
        simulateTransaction: async tx => {
            assert.ok(tx.signatures.every(sig => sig.every(byte => byte === 0)));
            return { value: { accounts: [token, { lamports: 1e9 - lamports - 20000 - token.lamports }] } };
        },
    };
    const signed = await prepareCredits(rpc, quote, config, payer);
    const tx = VersionedTransaction.deserialize(signed.raw);
    assert.equal(signed.ataRent, token.lamports);
    assert.equal(tx.signatures.length, 2);
    assert.ok(tx.message.staticAccountKeys[0].equals(payer.publicKey));
    assert.ok(tx.message.staticAccountKeys[1].equals(taker));
    assert.ok(tx.message.staticAccountKeys.some(k => k.equals(destination)));
    await assert.rejects(prepareCredits(rpc, { ...quote, expires: 0 }, config, payer));
    await assert.rejects(prepareCredits({ ...rpc, getBalance: async () => lamports }, quote, config, payer));
    await assert.rejects(prepareCredits({ ...rpc, simulateTransaction: async () => ({ value: { err: 'failed' } }) }, quote, config, payer));
    await assert.rejects(prepareCredits(rpc, { ...quote, details: { ...details, minimum: '10000001' } }, config, payer));
});

test('an unknown result from one provider never authorizes release', async () => {
    const rpc = { rpcEndpoint: 'https://test.invalid', getTransaction: async () => null };
    assert.equal(await inspectCreditClaim({}, rpc, rpc), null);
    await assert.rejects(inspectCreditClaim({}, rpc, { getTransaction: async () => { throw new Error('RPC unavailable'); } }));
});
