#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { inspectOrArchive } from '../external-games/clash-history-reset.js';

async function main(args) {
    const releaseMode = args[0] === '--release-owner-test';
    if (releaseMode) args = args.slice(1);
    if (args.length && (args.length !== 2 || args[0] !== '--apply' || !/^[a-f0-9]{64}$/.test(args[1]))) {
        throw new Error('Usage: node scripts/reset-clash-test-history.mjs [--release-owner-test] [--apply REVIEW_TOKEN]');
    }
    const uri = process.env.MONGO_URI;
    if (!uri) throw new Error('MONGO_URI must already be configured on this machine.');
    let payments = null;
    if (releaseMode) {
        const { Connection, clusterApiUrl } = await import('@solana/web3.js');
        const { createClashPaidRuntime } = await import('../external-games/sol-paid-runtime.js');
        const rpc = new Connection(process.env.SOLANA_RPC_URL || clusterApiUrl('mainnet-beta'), 'confirmed');
        const runtime = createClashPaidRuntime({ env: process.env, rpc });
        if (!runtime) throw new Error('Clash Escrow is not configured in this runtime.');
        payments = {
            escrowAddress: runtime.escrowAddress, platformVault: runtime.platformVault, legacyFeePayerAddress: runtime.legacyFeePayerAddress,
            reconcileFunding: attempt => runtime.reconcileFunding(attempt, false),
            escrowBalanceAboveRent: runtime.escrowBalanceAboveRent, inspectSettlementAttempt: runtime.inspectSettlementAttempt,
        };
    }
    const { default: mongoose } = await import('mongoose');
    const connection = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 15000 });
    try {
        await connection.asPromise();
        const result = await connection.getClient().withSession(session => session.withTransaction(
            () => inspectOrArchive(connection.db, session, args[1], Date.now, payments),
            { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
        console.log(JSON.stringify(result, null, 2));
    } finally { await connection.close(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    main(process.argv.slice(2)).catch(error => {
        if (error.summary) console.error(JSON.stringify(error.summary, null, 2));
        // Avoid printing driver errors that could expose production connection details.
        const safe = /^(Usage:|MONGO_URI must|Clash Escrow is not configured|Review token changed|Match set changed)/.test(error.message);
        console.error(safe ? error.message : 'Clash reset could not complete using the configured database.');
        process.exitCode = 1;
    });
}
