#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const TARGET = { provider: 'clash-royale', testArchivedAt: { $exists: false } };
const FINISHED = new Set(['completed', 'disputed', 'cancelled', 'expired']);
const SETTLED = new Set(['settled', 'refunded', 'returned_to_owner_vault']);
const MAX_MATCHES = 500;

export function resetPlan(rows, settings) {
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
            if (!safelyClosed) blockers.push({ matchId: row._id, reason: 'escrow_not_reconciled', paidStatus: paid?.status ?? null });
        }
    }
    const snapshot = rows.map(row => [row._id, row.state, row.entry, row.updatedAt,
        row.paid?.closed, row.paid?.status, row.paid?.settlementSignature]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return { count: rows.length, free: rows.filter(row => row.entry === 'free').length,
        sol: rows.filter(row => row.entry === 'sol').length, blockers,
        reviewToken: blockers.length || !rows.length ? null : createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') };
}

export async function inspectOrArchive(db, session, token, clock = Date.now) {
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
    const result = resetPlan(rows, settings);
    if (!token) return result;
    if (result.reviewToken !== token || result.blockers.length) {
        const error = new Error('Review token changed or reset is blocked. Run a fresh dry run.');
        error.summary = result;
        throw error;
    }
    const archivedAt = new Date(clock());
    const ids = rows.map(row => row._id);
    const update = await matches.updateMany({ ...TARGET, _id: { $in: ids } }, { $set: { testArchivedAt: archivedAt } }, options);
    if (update.modifiedCount !== ids.length) throw new Error('Match set changed. Nothing was archived.');
    await db.collection('external_game_audit').insertOne({
        action: 'clash_test_history_archived', at: archivedAt, count: ids.length, reviewToken: token,
    }, options);
    return { archived: ids.length, archivedAt };
}

async function main(args) {
    if (args.length && (args.length !== 2 || args[0] !== '--apply' || !/^[a-f0-9]{64}$/.test(args[1]))) {
        throw new Error('Usage: node scripts/reset-clash-test-history.mjs [--apply REVIEW_TOKEN]');
    }
    const uri = process.env.MONGO_URI;
    if (!uri) throw new Error('MONGO_URI must already be configured on this machine.');
    const { default: mongoose } = await import('mongoose');
    const connection = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 15000 });
    try {
        await connection.asPromise();
        const result = await connection.getClient().withSession(session => session.withTransaction(
            () => inspectOrArchive(connection.db, session, args[1]),
            { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
        console.log(JSON.stringify(result, null, 2));
    } finally { await connection.close(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    main(process.argv.slice(2)).catch(error => {
        if (error.summary) console.error(JSON.stringify(error.summary, null, 2));
        // Avoid printing driver errors that could expose production connection details.
        const safe = /^(Usage:|MONGO_URI must|Review token changed|Match set changed)/.test(error.message);
        console.error(safe ? error.message : 'Clash reset could not complete using the configured database.');
        process.exitCode = 1;
    });
}
