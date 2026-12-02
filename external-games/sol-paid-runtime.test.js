import assert from 'node:assert/strict';
import test from 'node:test';
import bs58 from 'bs58';
import { Keypair, SystemInstruction, SystemProgram, Transaction } from '@solana/web3.js';
import { createClashPaidRuntime, readClashWalletBalances } from './sol-paid-runtime.js';
import { clashFundingMemo } from './sol-escrow-funding.js';

const escrow = Keypair.generate(), feePayer = Keypair.generate(), wallet = Keypair.generate();
const owner = Keypair.generate().publicKey;
const userId = '1042614044b8af8451a31680';
const env = { CLASH_ROYALE_REAL_STAKES_ENABLED: 'true', CLASH_ROYALE_ESCROW_SECRET: bs58.encode(escrow.secretKey),
    CLASH_ROYALE_FEE_PAYER_SECRET: bs58.encode(feePayer.secretKey), OWNER_VAULT_ADDRESS: owner.toBase58() };

test('the flag alone cannot open admission and stopping admission leaves recovery configured', () => {
    assert.equal(createClashPaidRuntime({ env: { CLASH_ROYALE_REAL_STAKES_ENABLED: 'true' } }), null);
    assert.equal(createClashPaidRuntime({ env: { ...env, CLASH_ROYALE_REAL_STAKES_ENABLED: 'false' } }).admissionEnabled, false);
    let price = 100;
    const defaults = createClashPaidRuntime({ env, getSolPrice: () => price });
    assert.ok(defaults.admissionEnabled);
    assert.deepEqual(defaults.tiers, [2, 5, 10]);
    assert.deepEqual(defaults.quoteTiers().map(tier => tier.stakeLamports), [20_000_000, 50_000_000, 100_000_000]);
    price = 200;
    assert.equal(defaults.quoteTiers()[0].stakeUsd, 2);
    assert.equal(defaults.quoteTiers()[0].stakeLamports, 10_000_000);
    price = null;
    assert.deepEqual(defaults.quoteTiers()[0], { stakeUsd: 2 });
    assert.equal(createClashPaidRuntime({ env: { ...env, CLASH_ROYALE_FEE_PAYER_SECRET: env.CLASH_ROYALE_ESCROW_SECRET } }), null);
});

test('admin wallet balances expose only public addresses, even when paid matches are disabled', async () => {
    const data = await readClashWalletBalances({ env: { ...env, CLASH_ROYALE_REAL_STAKES_ENABLED: 'false' }, solPrice: 100,
        rpc: { async getBalance(pubkey, commitment) {
            assert.equal(commitment, 'confirmed');
            if (pubkey.equals(escrow.publicKey)) return 25_000_000;
            throw new Error('RPC unavailable');
        } } });
    assert.deepEqual(data, { escrow: { address: escrow.publicKey.toBase58(), balanceSol: 0.025, balanceUsd: 2.5 },
        feePayer: { address: feePayer.publicKey.toBase58(), balanceSol: null, balanceUsd: null } });
    const unconfigured = await readClashWalletBalances({ env: { CLASH_ROYALE_ESCROW_SECRET: 'invalid!' }, rpc: {} });
    assert.deepEqual(unconfigured, { escrow: null, feePayer: null });
});

test('signed stake debits only the pinned player to escrow, with separate fees and match memo', async () => {
    const now = 1_000_000;
    const rpc = { getBalance: async () => 40_000_000, getMinimumBalanceForRentExemption: async () => 890_880,
        getAccountInfo: async () => ({ owner: SystemProgram.programId, lamports: 890_880, data: Buffer.alloc(0) }),
        getLatestBlockhash: async () => ({ blockhash: owner.toBase58(), lastValidBlockHeight: 50 }) };
    const runtime = createClashPaidRuntime({ env, rpc, getSolPrice: () => 200, walletFor: async id => id === userId ? wallet : null });
    assert.ok(runtime.admissionEnabled);
    assert.equal(await runtime.hasStakeBalance(userId, 10_000_000), true);
    assert.equal(await runtime.hasStakeBalance(userId, 40_000_000), false, 'leaves rent reserve on entry wallet');
    assert.equal(await runtime.hasStakeBalance('no-wallet', 10_000_000), false);
    const attempt = await runtime.prepareFunding({ _id: 'room', deadline: new Date(now + 600_000), quote: runtime.quoteTiers()[0] }, userId, now);
    const tx = Transaction.from(Buffer.from(attempt.wire, 'base64'));
    const transfer = SystemInstruction.decodeTransfer(tx.instructions[0]);
    assert.ok(tx.verifySignatures() && tx.feePayer.equals(feePayer.publicKey));
    assert.ok(transfer.fromPubkey.equals(wallet.publicKey) && transfer.toPubkey.equals(escrow.publicKey));
    assert.equal(transfer.lamports, 10_000_000n);
    assert.equal(tx.instructions[1].data.toString(), clashFundingMemo(attempt.intent));
});
