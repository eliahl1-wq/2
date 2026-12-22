import {
    ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, TransactionInstruction,
    TransactionMessage, VersionedTransaction,
} from '@solana/web3.js';
import {
    ACCOUNT_SIZE, ExtensionType, NATIVE_MINT, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID,
    createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction,
    createSyncNativeInstruction, getAssociatedTokenAddressSync, getExtensionTypes, unpackAccount, unpackMint,
} from '@solana/spl-token';
import bs58 from 'bs58';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pump = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');

export const CREDIT_MINT = '4L2byeAV4hp8P1UZNgxTiKTQsFqsPFQk4eYp84rMEt2T';
const mint = new PublicKey(CREDIT_MINT);
const JUPITER = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const SOL = NATIVE_MINT.toBase58();
export const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const QUOTE_MS = 12000;
const positive = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) < 2n ** 64n;
export function check(condition, message = 'Unsafe swap route') {
    if (!condition) throw new Error(message);
}
function bounded(value, max) {
    const n = Number(value);
    check(Number.isInteger(n) && n > 0 && n <= max, 'Invalid credit payout configuration');
    return n;
}
export function swapConfig(env) {
    check(env.AGAR_TOKEN_MINT?.trim() === CREDIT_MINT && Number(env.AGAR_TOKEN_DECIMALS) === 6
        && env.JUPITER_API_KEY?.trim(), 'Check credit mint and Jupiter configuration');
    return {
        decimals: 6,
        slippage: bounded(env.REWARD_CREDIT_SLIPPAGE_BPS ?? 50, 200),
        impact: bounded(env.REWARD_CREDIT_MAX_IMPACT_BPS ?? 200, 500),
        priority: bounded(env.REWARD_CREDIT_PRIORITY_LAMPORTS ?? 10000, 100000),
        key: env.JUPITER_API_KEY.trim(),
    };
}
export function validateMint(info, decimals) {
    check(info && TOKEN_2022_PROGRAM_ID.equals(info.owner) && decimals === 6, 'Unsupported mint program or decimals');
    const data = unpackMint(mint, info, info.owner);
    check(data.isInitialized && data.decimals === decimals && !data.freezeAuthority, 'Mint validation failed');
    check(getExtensionTypes(data.tlvData).every(t => [ExtensionType.MetadataPointer, ExtensionType.TokenMetadata].includes(t)),
        'Unsupported mint extensions');
    return info.owner;
}
async function request(path, params, config) {
    const response = await fetch('https://api.jup.ag/' + path + '?' + new URLSearchParams(params), {
        headers: { 'x-api-key': config.key }, redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    check(response.ok, 'Jupiter unavailable');
    return response.json();
}

// Accept only exact-in Jupiter RouteV2 / SharedAccountsRouteV2. Ignore all
// third-party setup, tip, fee, compute and cleanup instructions.
export function checkedRoute(build, ctx) {
    const { taker, source, destination, program, payer, lamports, config } = ctx;
    check(build.inputMint === SOL && build.outputMint === CREDIT_MINT && build.inAmount === String(lamports)
        && positive(build.outAmount) && positive(build.otherAmountThreshold)
        && build.slippageBps === config.slippage && build.routePlan?.length > 0 && !build.platformFee?.feeBps);
    const minimum = BigInt(build.outAmount) * BigInt(10000 - config.slippage) / 10000n;
    check(minimum > 0n && BigInt(build.otherAmountThreshold) >= minimum && BigInt(build.otherAmountThreshold) <= BigInt(build.outAmount));
    const ix = build.swapInstruction;
    check(ix?.programId === JUPITER && Array.isArray(ix.accounts) && ix.accounts.length <= 64);
    const data = Buffer.from(ix.data, 'base64');
    const discriminator = data.subarray(0, 8).toString('hex');
    const shared = discriminator === 'd19853937cfed8e9';
    check(shared || discriminator === 'bb64facc31c4af14');
    const offset = shared ? 9 : 8;
    check(data.readBigUInt64LE(offset) === BigInt(lamports) && data.readBigUInt64LE(offset + 8) === BigInt(build.outAmount)
        && data.readUInt16LE(offset + 16) === config.slippage && data.readUInt32LE(offset + 18) === 0);
    const accounts = ix.accounts;
    const indexes = shared ? [1,2,5,6,7,8,9,11] : [0,1,2,3,4,5,6,9];
    const intermediate = getAssociatedTokenAddressSync(mint, taker, false, program);
    const viaAta = !shared && accounts[2]?.pubkey === String(intermediate);
    const expected = [taker, source, viaAta ? intermediate : destination, NATIVE_MINT, mint, TOKEN_PROGRAM_ID, program, JUPITER];
    check(indexes.every((i, j) => accounts[i]?.pubkey === String(expected[j])));
    check(accounts[indexes[1]].isWritable && accounts[indexes[2]].isWritable);
    if (viaAta) check(accounts[7].pubkey === String(destination) && accounts[7].isWritable);
    else if (!shared) check([JUPITER, String(destination)].includes(accounts[7].pubkey));
    const keys = accounts.map(({ pubkey, isSigner, isWritable }, i) => {
        check(pubkey !== String(payer) && typeof isSigner === 'boolean' && typeof isWritable === 'boolean'
            && (!isSigner || pubkey === String(taker)) && (i !== indexes[0] || isSigner));
        return { pubkey: new PublicKey(pubkey), isSigner, isWritable };
    });
    return new TransactionInstruction({ keys, data, programId: new PublicKey(JUPITER) });
}

export function priceImpactBps(build, reference, config) {
    // Compare net executable rates, not a last-trade price (often stale on
    // thin markets). Also enforce the router's own price impact independently.
    const impact = Math.max(0, 1 - (Number(build.outAmount) / Number(build.inAmount))
        / (Number(reference.outAmount) / Number(reference.inAmount)));
    check([build, reference].every(q => /^-?\d+(\.\d+)?$/.test(q.priceImpactPct)), 'Unknown price impact');
    const bps = Math.ceil(10000 * Math.max(impact, Math.abs(Number(build.priceImpactPct)), Math.abs(Number(reference.priceImpactPct))));
    check(bps <= config.impact, 'Price impact exceeds limit');
    return bps;
}

export async function quoteCredits({ rpc, config, owner, payer, amountUsd, solPrice }) {
    const lamports = Math.round(amountUsd / solPrice * 1e9);
    check(Number.isSafeInteger(lamports) && lamports > 0 && owner !== payer && PublicKey.isOnCurve(owner));
    const started = Date.now();
    const [genesis, mintAccount] = await Promise.all([
        rpc.getGenesisHash(), rpc.getAccountInfo(mint, 'finalized'),
    ]);
    check(genesis === MAINNET, 'Mainnet required');
    const program = validateMint(mintAccount, config.decimals);
    const wallet = new PublicKey(owner);
    const destination = getAssociatedTokenAddressSync(mint, wallet, false, program);
    const signer = Keypair.generate();
    const taker = signer.publicKey;
    const source = getAssociatedTokenAddressSync(NATIVE_MINT, taker);
    const getBuild = amount => request('swap/v2/build', {
        inputMint: SOL, outputMint: CREDIT_MINT, amount: String(amount), taker: String(taker),
        slippageBps: String(config.slippage), destinationTokenAccount: String(destination),
        wrapAndUnwrapSol: 'false', maxAccounts: '36',
    }, config);
    const probe = Math.max(1, Math.floor(lamports / 10));
    const [build, reference] = await Promise.all([getBuild(lamports), getBuild(probe)]);
    const ctx = { payer, lamports, program, taker, source, destination, config };
    const swap = checkedRoute(build, ctx);
    checkedRoute(reference, { ...ctx, lamports: probe });
    const impactBps = priceImpactBps(build, reference, config);
    const expires = started + QUOTE_MS;
    check(Date.now() < expires, 'Stale quote');
    const details = {
        lamports, owner, payer, mint: CREDIT_MINT, decimals: config.decimals, program: String(program),
        destination: String(destination), quoted: build.outAmount, slippageBps: config.slippage, impactBps,
        minimum: (BigInt(build.outAmount) * BigInt(10000 - config.slippage) / 10000n).toString(),
        route: build.routePlan.map(step => String(step.swapInfo?.label || 'AMM').slice(0, 40)),
        routeFees: build.routePlan.flatMap(({ swapInfo }) => positive(swapInfo?.feeAmount) && swapInfo.feeMint
            ? [{ mint: new PublicKey(swapInfo.feeMint).toBase58(), raw: swapInfo.feeAmount }] : []),
    };
    return { details, signer, swap, source, destination, wallet, program, expires,
        lookupKeys: Object.keys(build.addressesByLookupTableAddress || {}) };
}

export async function prepareCredits(rpc, quote, config, rewardKey) {
    const { details, signer, swap, source, destination, wallet, program, expires, lookupKeys } = quote;
    const payer = rewardKey.publicKey;
    check(String(payer) === details.payer && lookupKeys.length <= 8 && Date.now() < expires);
    const [recipient, balance, rent, latest, tables] = await Promise.all([
        rpc.getAccountInfo(destination, 'confirmed'), rpc.getBalance(payer, 'confirmed'),
        rpc.getMinimumBalanceForRentExemption(ACCOUNT_SIZE), rpc.getLatestBlockhashAndContext('confirmed'),
        Promise.all(lookupKeys.map(async key => (await rpc.getAddressLookupTable(new PublicKey(key))).value)),
    ]);
    const readBalance = info => {
        const token = unpackAccount(destination, info, program);
        check(token.owner.equals(wallet) && token.mint.equals(mint) && token.isInitialized && !token.isFrozen
            && !token.delegate && !token.closeAuthority, 'Unsafe destination');
        return token.amount;
    };
    const before = recipient ? readBalance(recipient) : 0n;
    const limit = 1_400_000;
    const intermediate = getAssociatedTokenAddressSync(mint, signer.publicKey, false, program);
    const setup = [], cleanup = [];
    if (swap.keys[2].pubkey.equals(intermediate)) {
        setup.push(createAssociatedTokenAccountIdempotentInstruction(payer, intermediate, signer.publicKey, mint, program));
        // SPL rejects closing a non-empty account. No purchased tokens can
        // remain with the disposable signer even if the route changes.
        cleanup.push(createCloseAccountInstruction(intermediate, payer, signer.publicKey, [], program));
    }
    const [volume] = PublicKey.findProgramAddressSync([Buffer.from('user_volume_accumulator'), signer.publicKey.toBuffer()], pump);
    const usesVolume = swap.keys.some(k => k.pubkey.equals(volume));
    if (usesVolume) {
        const { PUMP_SDK } = require('@pump-fun/pump-sdk');
        setup.push(await PUMP_SDK.initUserVolumeAccumulator({ payer, user: signer.publicKey }));
        cleanup.push(await PUMP_SDK.closeUserVolumeAccumulator(signer.publicKey));
    }
    // The only authority Jupiter receives is a disposable signer with exactly
    // this claim's WSOL. The reward key never enters the router account list.
    const instructions = [
        ComputeBudgetProgram.setComputeUnitLimit({ units: limit }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: Math.floor(config.priority * 1e6 / limit) }),
        createAssociatedTokenAccountIdempotentInstruction(payer, destination, wallet, mint, program),
        createAssociatedTokenAccountIdempotentInstruction(payer, source, signer.publicKey, NATIVE_MINT),
        SystemProgram.transfer({ fromPubkey: payer, toPubkey: source, lamports: details.lamports }),
        createSyncNativeInstruction(source), ...setup, swap, ...cleanup, createCloseAccountInstruction(source, payer, signer.publicKey),
    ];
    const { blockhash, lastValidBlockHeight } = latest.value;
    const compile = () => new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message(tables);
    if (usesVolume) {
        // Pump refunds its PDA rent to the trader. Measure that refund on an
        // unsigned simulation, then sweep it back in the same transaction.
        const probe = await rpc.simulateTransaction(new VersionedTransaction(compile()), {
            sigVerify: false, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: [String(signer.publicKey)] },
        });
        const refund = probe.value.accounts?.[0]?.lamports;
        check(!probe.value.err && refund > 0 && refund <= 5000000, 'Unsafe Pump account setup');
        instructions.push(SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: payer, lamports: refund }));
    }
    const message = compile();
    const tx = new VersionedTransaction(message);
    check(tx.serialize().length <= 1232, 'Route too large');
    const [fee, simulation] = await Promise.all([
        rpc.getFeeForMessage(message, 'confirmed'),
        rpc.simulateTransaction(tx, { sigVerify: false, commitment: 'confirmed', accounts: {
            encoding: 'base64', addresses: [String(destination), String(payer)],
        } }),
    ]);
    const { err, accounts } = simulation.value;
    check(!err && accounts?.[0] && accounts[1] && Number.isSafeInteger(fee.value)
        && fee.value > 0 && fee.value <= 10000 + config.priority, 'Transaction simulation failed');
    const output = readBalance({ ...accounts[0], owner: new PublicKey(accounts[0].owner), data: Buffer.from(accounts[0].data[0], 'base64') });
    const ataRent = recipient ? 0 : accounts[0].lamports;
    check(output - before >= BigInt(details.minimum) && ataRent <= 5_000_000
        && balance >= details.lamports + fee.value + rent + ataRent
        && balance - accounts[1].lamports === details.lamports + fee.value + ataRent, 'Unexpected simulated settlement');
    check(Date.now() < expires, 'Quote expired');
    tx.sign([rewardKey, signer]);
    return { ...details, signature: bs58.encode(tx.signatures[0]), networkFee: fee.value, ataRent,
        taker: String(signer.publicKey), blockhash, lastValidBlockHeight, startSlot: latest.context.slot,
        raw: tx.serialize(), expires };
}
