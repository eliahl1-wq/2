import { createHash } from 'node:crypto';
import { verifyOwnerTestRelease } from './owner-test-release.js';

const TARGET = { provider: 'clash-royale', testArchivedAt: { $exists: false } };
const FINISHED = new Set(['completed', 'disputed', 'cancelled', 'expired']);
const SETTLED = new Set(['settled', 'refunded', 'returned_to_owner_vault']);
const MAX_MATCHES = 500;

// Legacy reset markers were written before the cutoff was stored.
const ORIGINAL_TEST_CUTOFF = new Date('2026-12-03T23:40:00Z');
export function dashboardResetUsed(settings, cutoff) {
    return Boolean(settings?.adminClashTestResetAt
        && +(settings.adminClashTestResetCutoff ?? ORIGINAL_TEST_CUTOFF) >= +cutoff);
}

export function resetPlan(rows, settings, release = null, admin = null) {
    const blockers = [];
    if (admin && dashboardResetUsed(settings, admin.cutoff)) blockers.push({ reason: 'test_reset_already_run' });
    if (admin && rows.some(row => !(row.createdAt instanceof Date) || !Number.isFinite(+row.createdAt) || +row.createdAt > +admin.cutoff)) {
        blockers.push({ reason: 'matches_outside_confirmed_test_window' });
    }
    if (!settings || (!settings.paused && !admin)) blockers.push({ reason: 'clash_matchmaking_not_paused' });
    if (!admin && settings?.escrowWithdrawalId) blockers.push({ reason: 'escrow_withdrawal_pending' });
    if (rows.length > MAX_MATCHES) blockers.push({ reason: 'too_many_matches_for_one_reset' });
    for (const row of rows) {
        const { paid } = row;
        if (!FINISHED.has(row.state)) blockers.push({ matchId: row._id, reason: 'match_not_finished' });
        else if (row.entry !== 'free' && row.entry !== 'sol') blockers.push({ matchId: row._id, reason: 'unknown_entry_type' });
        else if (!admin && (row.entry === 'sol' || paid != null)) {
            const safelyClosed = paid?.closed === true && (
                (paid.status === 'no_funds' && !paid.settlementSignature
                    && paid.funding && !Array.isArray(paid.funding) && typeof paid.funding === 'object'
                    && Object.values(paid.funding).every(attempt => attempt?.state === 'failed' && !attempt.hold)) ||
                (SETTLED.has(paid.status) && typeof paid.settlementSignature === 'string' && paid.settlementSignature.length > 0)
            );
            if (!safelyClosed && release?.matchId !== row._id) blockers.push({ matchId: row._id, reason: 'escrow_not_reconciled', paidStatus: paid?.status ?? null });
        }
    }
    // The dashboard token binds the archive selection, not the independently
    // changing transaction status. Re-evaluate the open reservations at apply.
    const snapshot = rows.map(row => admin ? [row._id, row.state, row.entry, row.createdAt]
        : [row._id, row.state, row.entry, row.updatedAt, row.paid?.closed, row.paid?.status, row.paid?.settlementSignature])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const pending = admin ? rows.filter(row => row.entry === 'sol' && row.paid?.closed !== true).length : 0;
    return { count: rows.length, ...(admin && { escrowChecksPending: pending }), free: rows.filter(row => row.entry === 'free').length,
        sol: rows.filter(row => row.entry === 'sol').length, blockers,
        ...(release && { release: { matchId: release.matchId, escrow: release.escrow, amountLamports: release.amountLamports } }),
        reviewToken: blockers.length || !rows.length ? null : createHash('sha256').update(JSON.stringify([snapshot, release, admin])).digest('hex') };
}

export async function inspectOrArchive(db, session, token, clock = Date.now, payments = null, admin = null) {
    const options = { session };
    const control = db.collection('external_game_control');
    const matches = db.collection('external_game_matches');
    // The dashboard apply already holds the same transaction lock used by
    // pairing, withdrawals and admin recovery. It does not change pause state.
    const settings = admin ? await control.findOne({ _id: 'control' }, options)
        : token ? await control.findOneAndUpdate({ _id: 'control', paused: true },
        { $inc: { revision: 1 } }, { ...options, returnDocument: 'after' }) : await control.findOne({ _id: 'control' }, options);
    const rows = await matches.find(TARGET, { ...options,
        projection: { _id: 1, entry: 1, state: 1, createdAt: 1, updatedAt: 1, 'paid.closed': 1, 'paid.status': 1,
            'paid.settlementSignature': 1 } })
        .sort({ _id: 1 }).limit(MAX_MATCHES + 1).toArray();
    // Dynamic funding keys require the funding object to be read as a whole.
    // The full object is never printed or copied anywhere.
    for (const row of rows) {
        if (!admin && row.paid?.status === 'no_funds') {
            const current = await matches.findOne({ _id: row._id }, { ...options, projection: { 'paid.funding': 1 } });
            row.paid.funding = current?.paid?.funding;
        }
    }
    let release = null;
    const open = rows.filter(row => (row.entry === 'sol' || row.paid != null) && row.paid?.closed !== true);
    // This recovery is scoped to the one owner-confirmed unresolved test match.
    // Do not touch the legacy settlement journal or rely on wallet balance alone.
    if (!admin && payments && settings?.paused && !settings.escrowWithdrawalId && open.length === 1 && rows.length <= MAX_MATCHES) {
        const row = await matches.findOne({ ...TARGET, _id: open[0]._id, 'paid.closed': false }, {
            ...options, projection: { _id: 1, entry: 1, state: 1, 'players.id': 1, 'result.verifiedAt': 1, quote: 1, paid: 1 },
        });
        if (row) {
            const prior = await db.collection('external_game_sol_journal').findOne({ _id: 'clash:' + row._id },
                { ...options, projection: { signature: 1, transfers: 1 } });
            release = await verifyOwnerTestRelease({ match: row, payments, settlement: prior });
        }
    }
    const result = resetPlan(rows, settings, release, admin);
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
    if (admin) {
        const openIds = open.map(row => row._id);
        if (openIds.length) {
            const flagged = await matches.updateMany({ ...TARGET, _id: { $in: openIds }, 'paid.closed': { $ne: true } },
                { $set: { 'paid.resetReconciliation': true, 'paid.nextCheck': archivedAt } }, options);
            if (flagged.modifiedCount !== openIds.length) throw new Error('Match set changed. Nothing was archived.');
        }
    }
    const ids = rows.map(row => row._id);
    const update = await matches.updateMany({ ...TARGET, _id: { $in: ids } }, { $set: { testArchivedAt: archivedAt } }, options);
    if (update.modifiedCount !== ids.length) throw new Error('Match set changed. Nothing was archived.');
    if (admin) {
        const used = await control.updateOne({ _id: 'control', adminClashTestResetAt: settings.adminClashTestResetAt ?? null },
            { $set: { adminClashTestResetAt: archivedAt, adminClashTestResetCutoff: admin.cutoff } }, options);
        if (used.modifiedCount !== 1) throw new Error('Match set changed. Nothing was archived.');
    }
    await db.collection('external_game_audit').insertOne({
        action: 'clash_test_history_archived', at: archivedAt, count: ids.length, reviewToken: token, ...(admin && { id: admin.actorId }), ...(release && { ownerTestRelease: release }),
    }, options);
    return { archived: ids.length, archivedAt, ...(admin && { escrowChecksPending: result.escrowChecksPending }), ...(release && { releasedLamports: release.amountLamports, escrow: release.escrow }) };
}

