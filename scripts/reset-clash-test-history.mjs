#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { verifyOwnerTestRelease } from '../external-games/owner-test-release.js';

const TARGET = { provider: 'clash-royale', testArchivedAt: { $exists: false } };
const FINISHED = new Set(['completed', 'disputed', 'cancelled', 'expired']);
const SETTLED = new Set(['settled', 'refunded', 'returned_to_owner_vault']);
const MAX_MATCHES = 500;

export function resetPlan(rows, settings, release = null) {
    const blockers = [];
    if (!settings?.paused) blockers.push({ reason: 'clash_matchmaking_not_paused' });
    if (settings?.escrowWithdrawalId) blockers.push({ reason: 'escrow_withdrawal_pending' });
    if (rows.length > MAX_MATCHES) blockers.push({ reason: 'too_many_matches_for_one_reset' });
    for (const row of rows) {
        const { paid } = row;
        if (!FINISHED.has(row.state)) blockers.push({ matchId: row._id, reason: 'match_not_finished' });
        else if (row.entry !== 'free' && row.entry !== 'sol') blockers.push({ matchId: row._id, reason: 'unknown_entry_type' });
        else if (row.entry === 'sol' || paid != null) {
            const safelyClosed = paid?.closed === true && (
                (paid.status === 'no_funds' && !paid.settlementSignature
                    && paid.funding && !Array.isArray(paid.funding) && typeof paid.funding === 'object'
                    && Object.values(paid.funding).every(attempt => attempt?.state === 'failed' && !attempt.hold)) ||
                (SETTLED.has(paid.status) && typeof paid.settlementSignature === 'string' && paid.settlementSignature.length > 0)
            );
            if (!safelyClosed && release?.matchId !== row._id) blockers.push({ matchId: row._id, reason: 'escrow_not_reconciled', paidStatus: paid?.status ?? null });
        }
    }
    const snapshot = rows.map(row => [row._id, row.state, row.entry, row.updatedAt,
        row.paid?.closed, row.paid?.status, row.paid?.settlementSignature]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return { count: rows.length, free: rows.filter(row => row.entry === 'free').length,
        sol: rows.filter(row => row.entry === 'sol').length, blockers,
        ...(release && { release: { matchId: release.matchId, escrow: release.escrow, amountLamports: release.amountLamports } }),
        reviewToken: blockers.length || !rows.length ? null : createHash('sha256').update(JSON.stringify([snapshot, release])).digest('hex') };
}

export async function inspectOrArchive(db, session, token, clock = Date.now, payments = null) {
    const options = { session };
    const control = db.collection('external_game_control');
    const matches = db.collection('external_game_matches');
    const settings = token ? await control.findOneAndUpdate({ _id: 'control', paused: true },
        { $inc: { revision: 1 } }, { ...options, returnDocument: 'after' }) : await control.findOne({ _id: 'control' }, options);
    const rows = await matches.find(TARGET, { ...options,
        projection: { _id: 1, entry: 1, state: 1, updatedAt: 1, 'paid.closed': 1, 'paid.status': 1,
            'paid.settlementSignature': 1 } })
        .sort({ _id: 1 }).limit(MAX_MATCHES + 1).toArray();
    // Dynamic funding keys require the funding object to be read as a whole.
    // The full object is never printed or copied anywhere.
    for (const row of rows) {
        if (row.paid?.status === 'no_funds') {
            const current = await matches.findOne({ _id: row._id }, { ...options, projection: { 'paid.funding': 1 } });
            row.paid.funding = current?.paid?.funding;
        }
    }
    let release = null;
    const open = rows.filter(row => (row.entry === 'sol' || row.paid != null) && row.paid?.closed !== true);
    // This recovery is scoped to the one owner-confirmed unresolved test match.
    // Do not touch the legacy settlement journal or rely on wallet balance alone.
    if (payments && settings?.paused && !settings.escrowWithdrawalId && open.length === 1 && rows.length <= MAX_MATCHES) {
        const row = await matches.findOne({ ...TARGET, _id: open[0]._id, 'paid.closed': false }, {
            ...options, projection: { _id: 1, entry: 1, state: 1, 'players.id': 1, 'result.verifiedAt': 1, quote: 1, paid: 1 },
        });
        if (row) {
            const prior = await db.collection('external_game_sol_journal').findOne({ _id: 'clash:' + row._id },
                { ...options, projection: { signature: 1, transfers: 1 } });
            release = await verifyOwnerTestRelease({ match: row, payments, settlement: prior });
        }
    }
    const result = resetPlan(rows, settings, release);
    if (!token) return result;
    if (result.reviewToken !== token || result.blockers.length) {
        const error = new Error('Review token changed or reset is blocked. Run a fresh dry run.');
        error.summary = result;
        throw error;
    }
    const archivedAt = new Date(clock());
    if (release) {
        const changed = await matches.updateOne({ ...TARGET, _id: release.matchId, 'paid.closed': false, 'paid.decision': release.existingDecision,
            'paid.settlementSignature': null }, { $set: { 'paid.closed': true, 'paid.status': 'owner_test_reservation_released',
            'paid.reservationReleasedAt': archivedAt } }, options);
        if (changed.modifiedCount !== 1) throw new Error('Match set changed. Nothing was archived.');
    }
    const ids = rows.map(row => row._id);
    const update = await matches.updateMany({ ...TARGET, _id: { $in: ids } }, { $set: { testArchivedAt: archivedAt } }, options);
    if (update.modifiedCount !== ids.length) throw new Error('Match set changed. Nothing was archived.');
    await db.collection('external_game_audit').insertOne({
        action: 'clash_test_history_archived', at: archivedAt, count: ids.length, reviewToken: token, ...(release && { ownerTestRelease: release }),
    }, options);
    return { archived: ids.length, archivedAt, ...(release && { releasedLamports: release.amountLamports, escrow: release.escrow }) };
}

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
