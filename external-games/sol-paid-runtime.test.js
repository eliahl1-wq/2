import assert from 'node:assert/strict';
import test from 'node:test';
import bs58 from 'bs58';
import { Keypair, SystemInstruction, SystemProgram, Transaction } from '@solana/web3.js';
import { createClashPaidRuntime } from './sol-paid-runtime.js';
import { clashFundingMemo } from './sol-escrow-funding.js';

const escrow = Keypair.generate(), feePayer = Keypair.generate(), wallet = Keypair.generate();
const owner = Keypair.generate().publicKey;
const userId = '1042614044b8af8451a31680';
const env = { CLASH_ROYALE_REAL_STAKES_ENABLED: 'true', CLASH_ROYALE_ESCROW_SECRET: bs58.encode(escrow.secretKey),
    CLASH_ROYALE_FEE_PAYER_SECRET: bs58.encode(feePayer.secretKey), OWNER_VAULT_ADDRESS: owner.toBase58(),
    CLASH_ROYALE_PAID_ACCOUNTS: `${userId}:#P0Y,1042614044b8af8451a31681:#Q2L`, CLASH_ROYALE_PAID_STAKES_LAMPORTS: '10000000' };

test('the flag alone cannot open admission and stopping admission leaves recovery configured', () => {
    assert.equal(createClashPaidRuntime({ env: { CLASH_ROYALE_REAL_STAKES_ENABLED: 'true' } }), null);
    assert.equal(createClashPaidRuntime({ env: { ...env, CLASH_ROYALE_REAL_STAKES_ENABLED: 'false' } }).admissionEnabled, false);
    assert.equal(createClashPaidRuntime({ env: { ...env, CLASH_ROYALE_PAID_ACCOUNTS: '' } }).admissionEnabled, false);
    assert.equal(createClashPaidRuntime({ env: { ...env, CLASH_ROYALE_FEE_PAYER_SECRET: env.CLASH_ROYALE_ESCROW_SECRET } }), null);
});

test('signed stake debits only the pinned player to escrow, with separate fees and match memo', async () => {
    const now = 1_000_000;
    const rpc = { getBalance: async () => 40_000_000, getMinimumBalanceForRentExemption: async () => 890_880,
        getAccountInfo: async () => ({ owner: SystemProgram.programId, lamports: 890_880, data: Buffer.alloc(0) }),
        getLatestBlockhash: async () => ({ blockhash: owner.toBase58(), lastValidBlockHeight: 50 }) };
    const runtime = createClashPaidRuntime({ env, rpc, walletFor: async id => id === userId ? wallet : null });
    assert.ok(runtime.admissionEnabled && runtime.allowed(userId, '#P0Y'));
    assert.equal(runtime.allowed(userId, '#Q2L'), false);
    const attempt = await runtime.prepareFunding({ _id: 'room', deadline: new Date(now + 600_000), quote: runtime.tiers[0] }, userId, now);
    const tx = Transaction.from(Buffer.from(attempt.wire, 'base64'));
    const transfer = SystemInstruction.decodeTransfer(tx.instructions[0]);
    assert.ok(tx.verifySignatures() && tx.feePayer.equals(feePayer.publicKey));
    assert.ok(transfer.fromPubkey.equals(wallet.publicKey) && transfer.toPubkey.equals(escrow.publicKey));
    assert.equal(transfer.lamports, 10_000_000n);
    assert.equal(tx.instructions[1].data.toString(), clashFundingMemo(attempt.intent));
});
