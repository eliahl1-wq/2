import assert from 'node:assert/strict';
import test from 'node:test';
import bs58 from 'bs58';
import { Keypair, PublicKey, SystemInstruction, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { createClashPaidRuntime, readClashWalletBalances } from './sol-paid-runtime.js';
import { clashFundingMemo } from './sol-escrow-funding.js';

const escrow = Keypair.generate(), feePayer = Keypair.generate(), wallet = Keypair.generate();
const owner = Keypair.generate().publicKey;
const userId = '1042614044b8af8451a31680';
const env = { CLASH_ROYALE_REAL_STAKES_ENABLED: 'true', CLASH_ROYALE_ESCROW_SECRET: bs58.encode(escrow.secretKey),
    OWNER_VAULT_ADDRESS: owner.toBase58() };

test('the flag alone cannot open admission and stopping admission leaves recovery configured', () => {
    assert.equal(createClashPaidRuntime({ env: { CLASH_ROYALE_REAL_STAKES_ENABLED: 'true' } }), null);
    assert.equal(createClashPaidRuntime({ env: { ...env, CLASH_ROYALE_REAL_STAKES_ENABLED: 'false' } }).admissionEnabled, false);
    let price = 100;
    const defaults = createClashPaidRuntime({ env, getSolPrice: () => price });
    assert.ok(defaults.admissionEnabled);
    assert.equal(defaults.feePayerAddress, escrow.publicKey.toBase58());
    assert.equal(defaults.legacyFeePayerAddress, undefined);
    assert.deepEqual(defaults.tiers, [2, 5, 10]);
    assert.deepEqual(defaults.quoteTiers().map(tier => tier.stakeLamports), [20_000_000, 50_000_000, 100_000_000]);
    price = 200;
    assert.equal(defaults.quoteTiers()[0].stakeUsd, 2);
    assert.equal(defaults.quoteTiers()[0].stakeLamports, 10_000_000);
    price = null;
    assert.deepEqual(defaults.quoteTiers()[0], { stakeUsd: 2 });
});

test('admin wallet balances expose only public addresses, even when paid matches are disabled', async () => {
    const data = await readClashWalletBalances({ env: { ...env, CLASH_ROYALE_REAL_STAKES_ENABLED: 'false' }, solPrice: 100,
        rpc: { async getBalance(pubkey, commitment) {
            assert.equal(commitment, 'confirmed');
            if (pubkey.equals(escrow.publicKey)) return 25_000_000;
            throw new Error('RPC unavailable');
        } } });
    assert.deepEqual(data, { escrow: { address: escrow.publicKey.toBase58(), balanceSol: 0.025, balanceUsd: 2.5 } });
    const unconfigured = await readClashWalletBalances({ env: { CLASH_ROYALE_ESCROW_SECRET: 'invalid!' }, rpc: {} });
    assert.deepEqual(unconfigured, { escrow: null });
});

test('new stakes charge the player the network fee, but transfer only the exact stake to escrow', async () => {
    const now = 1_000_000;
    let balance = 40_000_000;
    const rpc = { getBalance: async () => balance, getMinimumBalanceForRentExemption: async () => 890_880,
        getFeeForMessage: async message => {
            assert.equal(message.header.numRequiredSignatures, 1);
            return { value: 5000 };
        },
        getAccountInfo: async () => ({ owner: SystemProgram.programId, lamports: 890_880, data: Buffer.alloc(0) }),
        getLatestBlockhash: async () => ({ blockhash: owner.toBase58(), lastValidBlockHeight: 50 }) };
    const runtime = createClashPaidRuntime({ env, rpc, getSolPrice: () => 200, walletFor: async id => id === userId ? wallet : null });
    assert.ok(runtime.admissionEnabled);
    assert.equal(await runtime.hasStakeBalance(userId, 10_000_000), true);
    assert.equal(await runtime.hasStakeBalance(userId, 40_000_000), false, 'leaves rent reserve on entry wallet');
    assert.equal(await runtime.hasStakeBalance('no-wallet', 10_000_000), false);
    const match = { _id: 'room', deadline: new Date(now + 600_000), quote: runtime.quoteTiers()[0], paid: { feePayer: runtime.feePayerAddress } };
    const attempt = await runtime.prepareFunding(match, userId, now);
    const tx = Transaction.from(Buffer.from(attempt.wire, 'base64'));
    const transfer = SystemInstruction.decodeTransfer(tx.instructions[0]);
    assert.ok(tx.verifySignatures() && tx.feePayer.equals(wallet.publicKey));
    assert.ok(transfer.fromPubkey.equals(wallet.publicKey) && transfer.toPubkey.equals(escrow.publicKey));
    assert.equal(transfer.lamports, 10_000_000n);
    assert.equal(tx.instructions[1].data.toString(), clashFundingMemo(attempt.intent));
    balance = 10_000_000 + 890_880;
    assert.equal(await runtime.hasStakeBalance(userId, 10_000_000), false);
    assert.equal(await runtime.prepareFunding(match, userId, now), null);

    balance = 40_000_000;
    const legacy = createClashPaidRuntime({ env: { ...env, CLASH_ROYALE_FEE_PAYER_SECRET: bs58.encode(feePayer.secretKey) },
        rpc, walletFor: async () => wallet });
    const old = await legacy.prepareFunding({ ...match, paid: { feePayer: legacy.legacyFeePayerAddress } }, userId, now);
    const oldTx = Transaction.from(Buffer.from(old.wire, 'base64'));
    assert.ok(oldTx.verifySignatures() && oldTx.feePayer.equals(feePayer.publicKey));
    assert.equal(oldTx.signatures.length, 2);
});

test('settlement inspection is read-only and requires finalized proof of failure', async () => {
    const signature = bs58.encode(Buffer.alloc(64, 42));
    let chainStatus;
    const runtime = createClashPaidRuntime({ env, rpc: { async getSignatureStatuses(sigs, options) {
        assert.deepEqual(sigs, [signature]);
        assert.deepEqual(options, { searchTransactionHistory: true });
        if (chainStatus === 'offline') throw new Error('RPC unavailable');
        return { value: [chainStatus] };
    } } });
    for (const [status, expected] of [
        [null, 'unknown'], ['offline', 'unknown'],
        [{ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'InvalidArgument'] } }, 'pending'],
        [{ confirmationStatus: 'finalized', err: { InstructionError: [0, 'InvalidArgument'] } }, 'failed'],
        [{ confirmationStatus: 'finalized', err: null }, 'settled'],
        [{ confirmationStatus: 'finalized' }, 'unknown'],
    ]) {
        chainStatus = status;
        assert.equal(await runtime.inspectSettlementAttempt(signature), expected);
    }
    assert.equal(await runtime.inspectSettlementAttempt('1'.repeat(65)), 'unknown');
});

test('archived settlement expiry requires the exact signed match and finalized proof', async () => {
    const blockhash = Keypair.generate().publicKey.toBase58();
    const matchId = 'expiry-fixture', _id = 'clash:' + matchId;
    const tx = new Transaction({ recentBlockhash: blockhash, feePayer: escrow.publicKey }).add(
        SystemProgram.transfer({ fromPubkey: escrow.publicKey, toPubkey: owner, lamports: 10_000_000 }),
        new TransactionInstruction({ keys: [], programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), data: Buffer.from(_id) }),
    );
    tx.sign(escrow);
    const signature = bs58.encode(tx.signature);
    const record = { _id, signature, blockhash, lastValidBlockHeight: 50, wire: tx.serialize().toString('base64') };
    let height = 50, valid = true, status = null, historical = null;
    const runtime = createClashPaidRuntime({ env, rpc: {
        getBlockHeight: async commitment => { assert.equal(commitment, 'finalized'); return height; },
        getSignatureStatuses: async () => ({ value: [status] }),
        getParsedTransaction: async () => historical,
        isBlockhashValid: async () => ({ value: valid }),
    } });
    assert.equal(await runtime.inspectArchivedSettlementExpiry(record, matchId), 'unknown');
    height = 51;
    assert.equal(await runtime.inspectArchivedSettlementExpiry(record, matchId), 'unknown');
    valid = false;
    assert.equal(await runtime.inspectArchivedSettlementExpiry(record, matchId), 'expired');
    assert.equal(await runtime.inspectArchivedSettlementExpiry({ ...record, blockhash: owner.toBase58() }, matchId), 'unknown');
    assert.equal(await runtime.inspectArchivedSettlementExpiry({ ...record, _id: 'clash:other' }, 'other'), 'unknown');
    status = { confirmationStatus: 'confirmed', err: null };
    assert.equal(await runtime.inspectArchivedSettlementExpiry(record, matchId), 'unknown');
    status = null;
    historical = { transaction: { signatures: [signature] }, meta: { err: null } };
    assert.equal(await runtime.inspectArchivedSettlementExpiry(record, matchId), 'settled');
});
