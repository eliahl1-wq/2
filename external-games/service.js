import { randomUUID } from 'node:crypto';
import { createClashRoyaleAdapter, externalError, normalizeTag, parseBattleRule } from './clash-royale.js';
import { canAbortRoom, friendInvite, roomAbortVote, roomChatText } from './room.js';
import { planClashSettlement } from './sol-settlement-plan.js';
import { dashboardResetUsed, inspectOrArchive } from './clash-history-reset.js';
import { archivedEscrowResolution } from './archived-escrow-resolution.js';

// This one-time dashboard reset applies only to the owner's original test
// history, not to production matches played after the owner confirmed it.
const OWNER_TEST_HISTORY_CUTOFF = new Date('2026-12-03T23:40:00Z');
const MIN = 60_000;
const ROOM_SETUP_MS = 20 * MIN;
const BATTLE_WINDOW_MS = 30 * MIN;
const RESULT_GRACE_MS = 2 * MIN;
const RESULT_RECHECK_MS = 15_000;
const TROPHY_FALLBACK_MS = 15_000;
const PREFERRED_TROPHY_GAP = 500;
const LIVE = ['ready', 'baseline', 'armed', 'battle'];
const TRANSITIONS = {
    ready: ['baseline', 'cancelled', 'expired'], baseline: ['armed', 'cancelled', 'expired'],
    armed: ['battle', 'cancelled', 'expired'],
    battle: ['completed', 'expired', 'disputed'],
};
const blocked = () => externalError(404, 'Not found.');
const conflict = message => externalError(409, message);
const idPattern = /^[a-f0-9]{24}$/i;
const roomPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bool = value => value === 'true';
const TRIPLE_DRAFT = 'triple-draft';
const CLASSIC = 'classic-1v1';
function clashMode(value = TRIPLE_DRAFT) {
    if (value !== TRIPLE_DRAFT && value !== CLASSIC) throw externalError(400, 'Unknown Clash Royale mode.');
    return value;
}

function automaticPaidDecision(match) {
    const { players, evidence, result, paid, fingerprint } = match;
    if (match.state !== 'completed' || players?.length !== 2 || !result?.verifiedAt || !fingerprint || evidence?.length !== 1) return null;
    const [battle] = evidence;
    if (battle.fingerprint !== fingerprint || battle.sources !== 3 || battle.conflict || battle.score?.length !== 2
        || !battle.score.every(score => Number.isInteger(score) && score >= 0)) return null;
    const ordered = [...players].sort((a, b) => a.tag.localeCompare(b.tag));
    if (!ordered.every((player, index) => paid?.funding?.[player.id]?.state === 'confirmed'
        && result.scores?.[player.id] === battle.score[index])) return null;
    const [first, second] = battle.score;
    const winner = first === second ? null : ordered[first > second ? 0 : 1];
    if (result.winnerId !== (winner?.id ?? null) || battle.winnerTag !== (winner?.tag ?? null)) return null;
    return winner ? 'payout' : 'refund';
}

export function getExternalPolicy(env = process.env) {
    const testers = new Set(String(env.EXTERNAL_GAMES_TESTER_IDS || '').split(',').map(x => x.trim().toLowerCase()).filter(x => idPattern.test(x)));
    const adminOnly = env.EXTERNAL_GAMES_ADMIN_ONLY == null || bool(env.EXTERNAL_GAMES_ADMIN_ONLY);
    const publicDemo = env.EXTERNAL_GAMES_ADMIN_ONLY === 'false' && bool(env.CLASH_ROYALE_PUBLIC_DEMO_ENABLED);
    return {
        enabled: bool(env.EXTERNAL_GAMES_ENABLED) && bool(env.CLASH_ROYALE_ENABLED) && (adminOnly || publicDemo),
        publicDemo,
        requireTrophyBand: publicDemo,
        realStakesRequested: bool(env.CLASH_ROYALE_REAL_STAKES_ENABLED),
        realStakes: false,
        allow: (id, admin) => admin || (publicDemo && idPattern.test(String(id))) || testers.has(String(id).toLowerCase()),
        rules: {
            [TRIPLE_DRAFT]: parseBattleRule(env.CLASH_ROYALE_TRIPLE_DRAFT_RULE),
            [CLASSIC]: parseBattleRule(env.CLASH_ROYALE_CLASSIC_1V1_RULE),
        },
    };
}

export function nextMatchState(match, state, now, reason = null) {
    if (!TRANSITIONS[match.state]?.includes(state)) throw conflict('This match can no longer make that transition.');
    return { ...match, state, reason, updatedAt: new Date(now), audit: [...match.audit, { state, at: new Date(now), reason }] };
}

export function choosePair(seats, now, { requireTrophyBand = true } = {}) {
    // Seats arrive oldest first. Give each player a short chance at a close
    // opponent, then use their oldest eligible fallback regardless of trophies.
    for (let i = 0; i < seats.length; i++) {
        const a = seats[i];
        let fallback;
        for (let j = i + 1; j < seats.length; j++) {
            const b = seats[j];
            if (a._id === b._id || a.profile.tag === b.profile.tag || (a.mode || TRIPLE_DRAFT) !== (b.mode || TRIPLE_DRAFT)
                || (a.stakeUsd || 0) !== (b.stakeUsd || 0)
                || (!a.stakeUsd && (a.stakeLamports || 0) !== (b.stakeLamports || 0))) continue;
            if (!requireTrophyBand || Math.abs(a.profile.trophies - b.profile.trophies) <= PREFERRED_TROPHY_GAP) return [a, b];
            if (now - Math.min(+a.joinedAt, +b.joinedAt) >= TROPHY_FALLBACK_MS) fallback ??= b;
        }
        if (fallback) return [a, fallback];
    }
    return null;
}

export function resultConfirmation(match, consistent, now) {
    const confirmedAt = match.confirmedAt || (consistent ? new Date(now) : null);
    const finalizeAfter = Math.min(confirmedAt ? +confirmedAt + RESULT_RECHECK_MS : Infinity, +match.battleUntil + RESULT_GRACE_MS);
    return { confirmedAt, ready: Boolean(consistent && now >= finalizeAfter) };
}

export function createExternalGames({ connection, User, isAdmin, env = process.env, clock = Date.now, adapter, payments } = {}) {
    const policy = getExternalPolicy(env);
    const provider = adapter || createClashRoyaleAdapter({ apiKey: env.CLASH_ROYALE_API_KEY });
    const recoveryMs = 5 * MIN;
    let initialized;
    function prepare() {
        if (connection.readyState !== 1) throw externalError(503, 'Private matchmaking database is unavailable.');
        if (!initialized) initialized = (async () => {
            const db = connection.db;
            const privateLinks = db.collection('external_game_links');
            const links = policy.publicDemo ? db.collection('external_game_public_links') : privateLinks;
            const seats = db.collection('external_game_seats');
            const matches = db.collection('external_game_matches');
            const control = db.collection('external_game_control');
            const audit = db.collection('external_game_audit');
            const access = db.collection('external_game_access');
            const journal = payments ? db.collection('external_game_sol_journal') : null;
            await Promise.all([
                privateLinks.createIndex({ 'profile.tag': 1 }, { unique: true }),
                seats.createIndex({ state: 1, joinedAt: 1 }),
                matches.createIndex({ fingerprint: 1 }, { unique: true, partialFilterExpression: { fingerprint: { $type: 'string' } } }),
                matches.createIndex({ state: 1, nextCheck: 1 }),
                matches.createIndex({ provider: 1, state: 1, 'result.battleAt': 1 }),
                matches.createIndex({ provider: 1, 'paid.status': 1, 'paid.settledAt': 1 }),
                matches.createIndex({ 'players.id': 1, createdAt: -1 }),
                ...(payments ? [matches.createIndex({ entry: 1, 'paid.closed': 1, 'paid.nextCheck': 1 }),
                    matches.createIndex({ 'paid.escrow': 1, 'paid.closed': 1, updatedAt: -1 }),
                    journal.createIndex({ kind: 1, escrow: 1, createdAt: -1 }),
                    journal.createIndex({ signature: 1 }, { unique: true })] : []),
                audit.createIndex({ at: -1 }),
                access.createIndex({ active: 1, changedAt: -1 }),
                control.updateOne({ _id: 'control' }, { $setOnInsert: { paused: false, revision: 0 } }, { upsert: true }),
            ]);
            return { links, privateLinks, seats, matches, control, audit, access, journal };
        })().catch(error => { initialized = null; throw error; });
        return initialized;
    }

    async function transaction(fn) {
        const db = await prepare();
        return connection.getClient().withSession(session => session.withTransaction(async () => {
            // Serialize infrequent internal queue mutations and account changes across replicas.
            // Provider HTTP never runs in the transaction or under the write lock.
            const settings = await db.control.findOneAndUpdate({ _id: 'control' }, { $inc: { revision: 1 } }, { session, returnDocument: 'after' });
            return fn(db, { session }, settings);
        }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
    }

    async function hasAccess(id, admin, opt) {
        if (!policy.enabled || !idPattern.test(String(id))) return false;
        if (admin) return true;
        if (connection.readyState !== 1) return false;
        const grant = await connection.db.collection('external_game_access').findOne({ _id: String(id) }, { ...opt, projection: { active: 1 }, maxTimeMS: 1500 });
        return grant ? grant.active === true : policy.allow(id, false);
    }

    async function identity(id, opt) {
        if (!policy.enabled || !idPattern.test(String(id))) return null;
        const user = await User.findById(id).select('username').lean();
        if (!user || !await hasAccess(String(user._id), isAdmin(user), opt)) return null;
        return { id: String(user._id), username: user.username, admin: isAdmin(user) };
    }

    // Public tags are a match preference, not an ownership claim. Reuse an existing
    // private selection until that player changes or disconnects it in public mode.
    async function readLink(db, id, opt) {
        const link = await db.links.findOne({ _id: id }, opt);
        return link || (policy.publicDemo ? db.privateLinks.findOne({ _id: id }, opt) : null);
    }

    async function eligiblePlayers(players, db, opt) {
        for (const player of players) {
            const actor = await identity(player.id, opt);
            const link = await readLink(db, player.id, opt);
            if (!actor || !link?.active || link.profile.tag !== player.tag) return false;
        }
        return true;
    }

    const auditEvent = (db, opt, id, event, fields = {}) => db.audit.insertOne({ id, event, at: new Date(clock()), ...fields }, opt);
    function publicMatch(match, viewerId, includeRoom = false) {
        if (!match) return null;
        const { _id, state, mode, players, ready, hostId, createdAt, deadline, opensAt, battleUntil, reason, result, attempts, practice } = match;
        const visiblePlayers = players.map(({ playerId, ...player }) => player);
        const now = clock();
        const joined = match.joined || players.map(player => player.id);
        const room = includeRoom && joined.includes(viewerId) && LIVE.includes(state) && !practice ? {
            friendInvites: (match.friendInvites || []).filter(invite => +invite.expiresAt > now),
            chat: match.chat || [], abortVotes: match.abortVotes || [], canAbort: canAbortRoom(match, now),
        } : null;
        const paid = match.paid ? { stakeLamports: match.quote.stakeLamports, payoutLamports: match.quote.payoutLamports,
            stakeUsd: match.quote.stakeUsd,
            feeLamports: match.quote.feeLamports, status: match.paid.status, autoFund: !!match.paid.autoFund,
            networkFeesFromPayout: match.paid.feePayer === match.paid.escrow,
            funding: Object.fromEntries(players.map(p => [p.id, match.paid.funding?.[p.id]?.state || 'unfunded'])) } : undefined;
        return { id: _id, mode: mode || TRIPLE_DRAFT, state, players: visiblePlayers, joined, ready, hostId, createdAt, deadline, opensAt, battleUntil, reason, result, attempts,
            ...(paid && { entry: 'sol', paid }),
            startVotes: match.startVotes || [], resultPending: state === 'battle' && Boolean(match.confirmedAt),
            resultSeen: state === 'battle' && Boolean(match.evidence?.length), practice: !!practice, ...(room && { room }) };
    }

    async function finish(db, opt, match, state, reason, extra = {}) {
        const next = { ...nextMatchState(match, state, clock(), reason), ...extra, lease: null, nextCheck: null };
        if (next.paid) {
            const decision = automaticPaidDecision(next);
            next.paid = { ...next.paid, ...(decision && { decision }),
                status: decision ? 'processing' : state === 'completed' ? 'awaiting_review' : 'refund_pending', nextCheck: new Date(clock()) };
        }
        delete next.friendInvites;
        delete next.chat;
        delete next.abortVotes;
        await db.matches.replaceOne({ _id: match._id }, next, opt);
        await db.seats.deleteMany({ matchId: match._id }, opt);
        return next;
    }

    async function pair(db, opt, settings, now, mode) {
        const rule = policy.rules[mode];
        if (settings.paused || !rule || !provider.health().configured) return;
        // Keep this private preview below the provider polling budget.
        if (await db.matches.countDocuments({ state: { $in: LIVE } }, { ...opt, limit: 6 }) >= 6) return;
        const modeFilter = mode === TRIPLE_DRAFT ? { $in: [TRIPLE_DRAFT, null] } : mode;
        const queued = await db.seats.find({ mode: modeFilter, state: 'queued', expiresAt: { $gt: new Date(now) } }, opt).sort({ joinedAt: 1 }).limit(100).toArray();
        const busyTags = policy.publicDemo ? new Set((await db.matches.find({ state: { $in: LIVE } }, { ...opt, projection: { 'players.tag': 1 } }).limit(6).toArray())
            .flatMap(match => match.players.map(player => player.tag))) : null;
        const quotes = new Map((payments?.admissionEnabled && !settings.escrowWithdrawalId ? payments.quoteTiers() : []).filter(quote => quote.stakeLamports).map(quote => [quote.stakeUsd, quote]));
        const available = queued.filter(row => (!busyTags || !busyTags.has(row.profile.tag))
            && (row.stakeUsd ? quotes.has(row.stakeUsd) : !row.stakeLamports));
        const picked = choosePair(available, now, policy);
        if (!picked) return;
        const players = picked.map(row => ({ id: row._id, ...row.profile }));
        if (await db.matches.findOne({ state: { $in: LIVE }, 'players.tag': { $in: players.map(p => p.tag) } }, opt)) return;
        if (!await eligiblePlayers(players, db, opt)) {
            // Don't leave a revoked or unlinked account blocking the front of the queue.
            for (const player of players) if (!await eligiblePlayers([player], db, opt)) await db.seats.deleteOne({ _id: player.id }, opt);
            return;
        }
        const date = new Date(now), deadline = new Date(now + ROOM_SETUP_MS), matchId = randomUUID();
        const recentPairCount = await db.matches.countDocuments({ 'players.id': { $all: players.map(p => p.id) },
            state: 'completed', testArchivedAt: { $exists: false }, createdAt: { $gte: new Date(now - 24 * 60 * MIN) } }, opt);
        const quote = quotes.get(picked[0].stakeUsd);
        const paid = quote ? { status: 'funding', closed: false, funding: {}, nextCheck: date, autoFund: true,
            escrow: payments.escrowAddress, feePayer: payments.feePayerAddress, vault: payments.platformVault } : null;
        await db.matches.insertOne({ _id: matchId, provider: provider.id, mode, entry: paid ? 'sol' : 'free', state: 'ready', players, joined: [], ready: [],
            ...(paid && { paid, quote }),
            hostId: players[0].id, rule, createdAt: date, updatedAt: date, deadline, nextCheck: deadline, attempts: 0,
            risk: recentPairCount >= 3 ? ['repeated_pair'] : [], audit: [{ state: 'ready', at: date }] }, opt);
        await db.seats.updateMany({ _id: { $in: players.map(p => p.id) } }, { $set: { state: 'matched', matchId } }, opt);
    }

    async function snapshot(actor, roomId, mode = TRIPLE_DRAFT) {
        if (roomId != null && (typeof roomId !== 'string' || !roomPattern.test(roomId))) throw blocked();
        const db = await prepare();
        const participant = { 'players.id': actor.id, testArchivedAt: { $exists: false } };
        const modeParticipant = { ...participant, mode: mode === TRIPLE_DRAFT ? { $in: [TRIPLE_DRAFT, null] } : mode, practice: { $ne: true } };
        const [link, seat, history, settings, stats, requestedRoom] = await Promise.all([
            readLink(db, actor.id), db.seats.findOne({ _id: actor.id }),
            db.matches.find({ ...modeParticipant, state: { $nin: LIVE } }).sort({ createdAt: -1 }).limit(30).toArray(),
            db.control.findOne({ _id: 'control' }),
            db.matches.aggregate([{ $match: { ...modeParticipant, state: 'completed' } }, { $group: { _id: '$result.winnerId', count: { $sum: 1 } } }]).toArray(),
            roomId ? db.matches.findOne({ ...participant, _id: roomId }) : null,
        ]);
        if (roomId && !requestedRoom) throw blocked();
        const match = seat?.matchId ? await db.matches.findOne({ ...participant, _id: seat.matchId }) : null;
        const wins = stats.find(row => row._id === actor.id)?.count || 0;
        const draws = stats.find(row => row._id === null)?.count || 0;
        const losses = stats.reduce((sum, row) => sum + row.count, 0) - wins - draws;
        const health = provider.health();
        const { playerId, ...linkedProfile } = link?.profile || {};
        const realStakes = !!payments?.admissionEnabled;
        const matchView = publicMatch(requestedRoom || match, actor.id, !!requestedRoom);
        const ownerProof = requestedRoom ? await ownerTestProof(requestedRoom) : null;
        if (ownerProof && matchView?.paid) {
            const index = requestedRoom.players.findIndex(p => p.id === actor.id);
            if (index >= 0) matchView.paid.ownerTest = { consented: ownerProof.consented[index],
                destination: requestedRoom.paid.vault };
        }
        return { self: actor.id, admin: actor.admin, publicDemo: policy.publicDemo, profile: link?.active ? { ...linkedProfile, linkedAt: link.linkedAt || link.createdAt } : null,
            canQueue: !settings.paused && !!policy.rules[mode] && health.configured,
            paused: settings.paused, ruleReady: !!policy.rules[mode], configured: health.configured,
            realStakes, ...(realStakes && { paidTiers: payments.quoteTiers() }),
            queue: seat?.state === 'queued' ? { mode: seat.mode || TRIPLE_DRAFT, joinedAt: seat.joinedAt, expiresAt: seat.expiresAt, stakeUsd: seat.stakeUsd } : null,
            match: matchView, serverNow: new Date(clock()), history: history.map(row => publicMatch(row)), stats: { wins, losses, draws, winRate: wins + losses ? Math.round(100 * wins / (wins + losses)) : null } };
    }

    async function linkAccount(actor, tag) {
        const db = await prepare();
        const [existing, seat] = await Promise.all([readLink(db, actor.id), db.seats.findOne({ _id: actor.id })]);
        if (seat) throw conflict('Leave matchmaking before changing your linked account.');
        if (!policy.publicDemo && existing && existing.profile.tag !== tag) throw conflict('This Arenifi account already has a permanent player tag.');
        const profile = await provider.profile(tag, { fresh: true });
        try {
            return await transaction(async (db, opt) => {
                if (!await hasAccess(actor.id, actor.admin, opt)) throw blocked();
                if (await db.seats.findOne({ _id: actor.id }, opt)) throw conflict('Leave matchmaking before changing your linked account.');
                const latest = await readLink(db, actor.id, opt);
                if (!policy.publicDemo && latest && latest.profile.tag !== tag) throw conflict('This Arenifi account already has a permanent player tag.');
                const linkedAt = new Date(clock());
                await db.links.updateOne({ _id: actor.id }, { $set: { profile, active: true, linkedAt }, $setOnInsert: { createdAt: linkedAt } }, { ...opt, upsert: true });
                await auditEvent(db, opt, actor.id, latest ? 'relinked' : 'linked', { tag });
                return { ...profile, linkedAt };
            });
        } catch (error) {
            if (error.code === 11000) throw conflict('This Clash Royale account is already associated with another Arenifi account.');
            throw error;
        }
    }

    async function enqueue(actor, entry, mode = TRIPLE_DRAFT, stakeUsd) {
        if (entry !== 'free' && !(entry === 'sol' && payments?.admissionEnabled && payments.tiers.includes(stakeUsd))) throw externalError(403, 'SOL battles are not available. Refresh to see the current stake options.');
        const stake = entry === 'sol' ? stakeUsd : 0;
        const quote = stake ? payments.quoteTiers().find(tier => tier.stakeUsd === stake) : null;
        if (stake && !quote?.stakeLamports) throw externalError(503, 'Live SOL price is temporarily unavailable.');
        if (stake && !await payments.hasStakeBalance(actor.id, quote.stakeLamports)) throw externalError(409, 'Not enough available SOL for this stake.');
        await transaction(async (db, opt, settings) => {
            if (settings.paused || !policy.rules[mode] || !provider.health().configured) throw externalError(503, 'Private matchmaking for this mode is not enabled.');
            if (stake && settings.escrowWithdrawalId) throw conflict('Paid matchmaking will resume when the escrow withdrawal is reconciled.');
            const existing = await db.seats.findOne({ _id: actor.id }, opt);
            if (existing?.state === 'queued' && existing.stakeLamports && !existing.stakeUsd) {
                await db.seats.deleteOne({ _id: actor.id, state: 'queued' }, opt);
            } else if (existing) {
                if ((existing.mode || TRIPLE_DRAFT) !== mode) throw conflict('Leave the other Clash Royale queue first.');
                if ((existing.stakeUsd || 0) !== stake) throw conflict('Leave your current queue before changing the stake.');
                return;
            }
            const link = await readLink(db, actor.id, opt);
            if (!link?.active || !await eligiblePlayers([{ id: actor.id, tag: link.profile.tag }], db, opt)) throw conflict('Link your Clash Royale player tag first.');
            if (stake && await db.matches.findOne({ entry: 'sol', 'players.id': actor.id, 'paid.closed': false }, opt)) throw conflict('Your previous SOL match is still being reconciled.');
            const now = clock();
            await db.seats.insertOne({ _id: actor.id, mode, state: 'queued', profile: link.profile,
                ...(stake && { stakeUsd: stake, stakeLamports: quote.stakeLamports }), joinedAt: new Date(now), expiresAt: new Date(now + 10 * MIN) }, opt);
            await pair(db, opt, settings, now, mode);
        });
    }

    async function respond(actor, matchId, accept) {
        await transaction(async (db, opt, settings) => {
            const match = await db.matches.findOne({ _id: matchId, 'players.id': actor.id }, opt);
            if (!match) throw blocked();
            if (!await hasAccess(actor.id, actor.admin, opt)) throw blocked();
            if (match.state !== 'ready') throw conflict('The ready check has already ended.');
            if (+match.deadline <= clock()) return finish(db, opt, match, 'expired', 'ready_timeout');
            if (settings.paused) return finish(db, opt, match, 'cancelled', 'matchmaking_paused');
            if (!accept) return updateAbort(db, opt, match, actor.id, true);
            if (match.joined && match.joined.length !== 2) throw conflict('Both players must accept the match before marking ready.');
            if (match.paid && (!sameCustody(match) || !match.players.every(p => match.paid.funding[p.id]?.state === 'confirmed'))) throw conflict('Both SOL stakes must be confirmed before marking ready.');
            if (match.abortVotes?.length) throw conflict('Resolve the abort request before marking ready.');
            const ready = [...new Set([...match.ready, actor.id])];
            if (ready.length !== 2) {
                if (ready.length !== match.ready.length) await db.matches.updateOne({ _id: matchId }, { $set: { ready }, $push: { audit: { state: 'ready', actor: actor.id, at: new Date(clock()), reason: 'accepted' } } }, opt);
                return;
            }
            if (!await eligiblePlayers(match.players, db, opt)) return finish(db, opt, match, 'cancelled', 'link_unavailable');
            const next = nextMatchState({ ...match, ready, audit: [...match.audit, { state: 'ready', actor: actor.id, at: new Date(clock()), reason: 'accepted' }] }, 'baseline', clock());
            await db.matches.replaceOne({ _id: matchId }, { ...next, deadline: new Date(clock() + MIN), nextCheck: new Date(clock()) }, opt);
        });
    }

    async function joinMatch(actor, matchId, agreedLamports) {
        if (!roomPattern.test(matchId)) throw blocked();
        return transaction(async (db, opt, settings) => {
            const match = await db.matches.findOne({ _id: matchId, 'players.id': actor.id }, opt);
            if (!match || !await hasAccess(actor.id, actor.admin, opt)) throw blocked();
            if (settings.paused || match.state !== 'ready' || +match.deadline <= clock()) throw conflict('This match can no longer be accepted.');
            if (match.paid?.autoFund && (!sameCustody(match) || agreedLamports !== match.quote.stakeLamports)) throw conflict('Confirm the displayed SOL stake to accept this match.');
            if (match.joined && !match.joined.includes(actor.id)) {
                await db.matches.updateOne({ _id: matchId }, { $addToSet: { joined: actor.id },
                    ...(match.paid?.autoFund && match.joined.length === 1 && { $set: { 'paid.nextCheck': new Date(clock()) } }) }, opt);
            }
            return { ok: true };
        });
    }

    async function startMatch(actor, matchId) {
        if (!roomPattern.test(matchId)) throw blocked();
        return transaction(async (db, opt, settings) => {
            const match = await db.matches.findOne({ _id: matchId, 'players.id': actor.id }, opt);
            if (!match || !await hasAccess(actor.id, actor.admin, opt)) throw blocked();
            if (match.state === 'battle' && match.startVotes?.includes(actor.id)) return { ok: true };
            const now = clock();
            if (settings.paused || match.state !== 'armed' || +match.deadline <= now || match.abortVotes?.length) {
                throw conflict('This match is not ready to start.');
            }
            const ids = match.players.map(player => player.id);
            if (new Set(ids).size !== 2 || !ids.every(id => match.ready.includes(id))) throw conflict('Both players must mark ready first.');
            if (match.paid && (!sameCustody(match) || !ids.every(id => match.paid.funding[id]?.state === 'confirmed'))) throw conflict('Both SOL stakes must be confirmed before starting.');
            const startVotes = [...new Set([...(match.startVotes || []), actor.id])].filter(id => ids.includes(id));
            if (!ids.every(id => startVotes.includes(id))) {
                await db.matches.updateOne({ _id: matchId }, { $set: { startVotes } }, opt);
                return { ok: true };
            }
            if (!await eligiblePlayers(match.players, db, opt)) {
                await finish(db, opt, match, 'cancelled', 'link_unavailable');
                return { ok: true };
            }
            const opened = clock();
            const opensAt = new Date(Math.ceil((opened + 3000) / 1000) * 1000);
            const battleUntil = new Date(+opensAt + BATTLE_WINDOW_MS);
            const next = nextMatchState({ ...match, startVotes }, 'battle', opened);
            await db.matches.replaceOne({ _id: matchId }, { ...next, opensAt, battleUntil, deadline: battleUntil, evidence: [],
                lastProviderError: null, lease: null, leaseUntil: new Date(0), nextCheck: new Date(+opensAt + RESULT_RECHECK_MS) }, opt);
            return { ok: true };
        });
    }

    async function updateAbort(db, opt, match, actorId, requested) {
        if (!canAbortRoom(match, clock())) throw conflict('This match can no longer be aborted.');
        const { votes, unanimous } = roomAbortVote(match, actorId, requested);
        if (unanimous) return finish(db, opt, match, 'cancelled', 'mutual_abort');
        await db.matches.updateOne({ _id: match._id }, { $set: { abortVotes: votes } }, opt);
    }

    async function updateRoom(actor, matchId, action, input) {
        if (!roomPattern.test(matchId)) throw blocked();
        return transaction(async (db, opt) => {
            const match = await db.matches.findOne({ _id: matchId, 'players.id': actor.id }, opt);
            if (!match || match.practice || !await hasAccess(actor.id, actor.admin, opt)) throw blocked();
            if (match.joined && !match.joined.includes(actor.id)) throw conflict('Accept the match to use its room.');
            if (!LIVE.includes(match.state) || +match.deadline <= clock()) throw conflict('This match room has closed.');
            if (action === 'abort') {
                if (typeof input !== 'boolean') throw externalError(400, 'Choose whether to request an abort.');
                await updateAbort(db, opt, match, actor.id, input);
            } else if (action === 'friend-invite') {
                if (match.state !== 'ready') throw conflict('Share the friend link before both players are ready.');
                const player = match.players.find(player => player.id === actor.id);
                const invites = match.friendInvites || [];
                const next = friendInvite(input, player.tag, clock(), invites.find(invite => invite.by === actor.id));
                await db.matches.updateOne({ _id: matchId }, { $set: { friendInvites: [...invites.filter(invite => invite.by !== actor.id), { ...next, by: actor.id }] } }, opt);
            } else if (action === 'chat') {
                const text = roomChatText(input);
                await db.matches.updateOne({ _id: matchId }, { $push: { chat: { id: randomUUID(), by: actor.id, text, at: new Date(clock()) } } }, opt);
            }
            return { ok: true };
        });
    }

    async function processMatch() {
        const db = await prepare();
        const now = clock(), lease = randomUUID();
        const match = await db.matches.findOneAndUpdate({ state: { $in: LIVE }, nextCheck: { $lte: new Date(now) },
            $or: [{ leaseUntil: { $lte: new Date(now) } }, { leaseUntil: { $exists: false } }] },
        { $set: { lease, leaseUntil: new Date(now + 40_000) }, $inc: { attempts: 1 } }, { returnDocument: 'after', sort: { nextCheck: 1 } });
        if (!match) return;
        let logs, errorCode;
        const expired = () => match.state === 'battle' ? clock() >= +match.battleUntil + RESULT_GRACE_MS + recoveryMs : clock() >= +match.deadline;
        if (['battle', 'baseline'].includes(match.state) && !expired()) {
            try { logs = await Promise.all(match.players.map(p => provider.battles(p.tag))); }
            catch (error) { errorCode = error.code || 'PROVIDER_ERROR'; }
        }
        async function commit(replayed = false) {
            return transaction(async (db, opt) => {
                const current = await db.matches.findOne({ _id: match._id, lease, leaseUntil: { $gt: new Date(clock()) }, state: match.state }, opt);
                if (!current) return;
                if (replayed) return finish(db, opt, current, 'disputed', 'battle_already_claimed');
                if (current.state === 'ready') return finish(db, opt, current, 'expired', 'ready_timeout');
                if (current.state === 'armed') return finish(db, opt, current, 'expired', 'start_not_confirmed');
                if (expired()) return finish(db, opt, current, current.state === 'battle' && current.evidence?.length ? 'disputed' : 'expired', errorCode || current.lastProviderError || 'verification_timeout');
                if (!logs) {
                    await db.matches.updateOne({ _id: current._id }, { $set: { lastProviderError: errorCode, leaseUntil: new Date(0), nextCheck: new Date(clock() + 15_000) } }, opt);
                    return;
                }
                if (current.state === 'baseline') {
                    if (current.abortVotes?.length) {
                        await db.matches.updateOne({ _id: current._id }, { $set: { leaseUntil: new Date(0), nextCheck: new Date(clock() + 5000) } }, opt);
                        return;
                    }
                    const verificationPlayers = current.practice ? current.players.filter(p => p.id === current.hostId) : current.players;
                    if (!await eligiblePlayers(verificationPlayers, db, opt) || (current.practice && !(await identity(current.hostId))?.admin)) {
                        return finish(db, opt, current, 'expired', 'link_unavailable');
                    }
                    const tags = current.players.map(p => p.tag);
                    const baseline = [...new Set(logs.flatMap(log => log.map(row => provider.normalizeBattle(row, tags, current.rule)?.fingerprint).filter(Boolean)))];
                    const deadline = new Date(clock() + 5 * MIN);
                    await db.matches.replaceOne({ _id: current._id }, { ...nextMatchState(current, 'armed', clock()), baseline, startVotes: [],
                        deadline, lastProviderError: null, leaseUntil: new Date(0), nextCheck: deadline }, opt);
                    return;
                }
                const { evidence, ambiguous } = provider.mergeEvidence(current.evidence, logs, current);
                if (ambiguous) return finish(db, opt, current, 'disputed', 'ambiguous_evidence', { evidence });
                const [battle] = evidence;
                const fresh = provider.mergeEvidence([], logs, current);
                const consistent = fresh.evidence.length === 1 && fresh.evidence[0].fingerprint === battle?.fingerprint
                    && fresh.evidence[0].sources === 3 && battle?.sources === 3 && battle.score;
                // The longer start window should not hold up an already visible result. Recheck both
                // official logs after the grace period; ambiguity/replay checks still run first.
                const { confirmedAt, ready } = resultConfirmation(current, consistent, now);
                if (ready) {
                    const winnerId = current.players.find(p => p.tag === battle.winnerTag)?.id ?? null;
                    const orderedTags = current.players.map(p => p.tag).sort((a, b) => a.localeCompare(b));
                    return finish(db, opt, current, 'completed', null, { evidence, fingerprint: battle.fingerprint,
                        result: { winnerId, scores: Object.fromEntries(current.players.map(p => [p.id, battle.score[orderedTags.indexOf(p.tag)]])), verifiedAt: new Date(clock()), battleAt: new Date(battle.at) } });
                }
                await db.matches.updateOne({ _id: current._id }, { $set: { evidence, confirmedAt, lastProviderError: null, leaseUntil: new Date(0), nextCheck: new Date(clock() + 15_000) } }, opt);
            });
        }
        try { await commit(); } catch (error) {
            if (error.code === 11000) await commit(true);
            else throw error;
        }
    }

    function sameCustody(match) {
        return payments && match.paid.escrow === payments.escrowAddress
            && (match.paid.feePayer === payments.feePayerAddress || (payments.legacyFeePayerAddress && match.paid.feePayer === payments.legacyFeePayerAddress))
            && match.paid.vault === payments.platformVault;
    }

    async function fundMatch(actor, matchId, agreedLamports) {
        if (!payments || !roomPattern.test(matchId)) throw blocked();
        const db = await prepare();
        const participant = { _id: matchId, entry: 'sol', 'players.id': actor.id };
        function validate(match, settings) {
            if (!match) throw blocked();
            if (match.paid.autoFund || !sameCustody(match) || settings?.paused || match.joined?.length !== 2
                || match.state !== 'ready' || +match.deadline - clock() < MIN || match.abortVotes?.length
                || agreedLamports !== match.quote.stakeLamports) throw conflict('This SOL stake can no longer be confirmed.');
        }
        const match = await db.matches.findOne(participant, { readConcern: { level: 'majority' } });
        validate(match);
        if (match.paid.funding[actor.id]) return { ok: true };
        const attempt = await payments.prepareFunding(match, actor.id, clock());
        if (!attempt) throw externalError(409, 'SOL balance or funding wallet is not available for this stake.');
        return transaction(async (db, opt, settings) => {
            const latest = await db.matches.findOne(participant, opt);
            if (!await hasAccess(actor.id, actor.admin, opt)) throw blocked();
            validate(latest, settings);
            if (!latest.paid.funding[actor.id]) await db.matches.updateOne(participant, {
                $set: { [`paid.funding.${actor.id}`]: attempt, 'paid.nextCheck': new Date(clock()) },
            }, opt);
            return { ok: true };
        });
    }

    async function reviewPaidMatch(actor, matchId, decision, note) {
        if (!payments || !roomPattern.test(matchId)) throw blocked();
        if (!['payout', 'refund'].includes(decision) || typeof note !== 'string' || note.trim().length < 8 || note.length > 300) {
            throw externalError(400, 'Choose a decision and describe the review (8–300 characters).');
        }
        return transaction(async (db, opt) => {
            const match = await db.matches.findOne({ _id: matchId, entry: 'sol', testArchivedAt: { $exists: false } }, opt);
            if (!match || !sameCustody(match) || match.paid.closed === true) throw blocked();
            if (match.players.some(p => p.id === actor.id)) throw conflict('A participant cannot review their own SOL match.');
            const automatic = automaticPaidDecision(match);
            if (match.state !== 'completed' || match.paid.status !== 'awaiting_review' || match.paid.decision
                || (decision === 'payout' && automatic !== 'payout')
                || (decision === 'refund' && automatic === 'payout')) {
                throw conflict('This SOL match is not eligible for that review decision.');
            }
            await db.matches.updateOne({ _id: matchId }, { $set: { 'paid.decision': decision, 'paid.status': 'processing', 'paid.nextCheck': new Date(clock()) } }, opt);
            await auditEvent(db, opt, actor.id, 'sol_result_review', { matchId, decision, note: note.trim() });
            return { ok: true };
        });
    }

    function escrowRecoveryOptions(match) {
        if (match.testArchivedAt) return { canRecheck: false, verifiedDecision: null };
        const paid = match.paid;
        const terminal = ['completed', 'cancelled', 'expired', 'disputed'].includes(match.state);
        if (!policy.enabled || !paid || !terminal || paid.closed === true || !sameCustody(match)
            || paid.settlementSignature || !paid.funding || Array.isArray(paid.funding) || typeof paid.funding !== 'object') {
            return { canRecheck: false, verifiedDecision: null };
        }
        const review = match.state === 'completed' && ['awaiting_review', 'funding_review'].includes(paid.status) && paid.decision == null;
        let verifiedDecision = null;
        if (review && match.players?.length === 2 && match.players.every(p => typeof p?.tag === 'string')) {
            const decision = automaticPaidDecision(match);
            if (decision) {
                try {
                    const plan = planClashSettlement({ matchId: match._id, playerIds: match.players.map(p => p.id),
                        quote: match.quote, holds: Object.values(paid.funding).map(a => a?.hold),
                        state: decision === 'payout' ? 'completed' : 'cancelled',
                        result: { ...match.result, verifiedByBothLogs: true } });
                    if (plan.status === 'planned' && plan.transfers.length) verifiedDecision = decision;
                } catch { /* Invalid legacy custody remains locked. */ }
            }
        }
        return { canRecheck: true, verifiedDecision };
    }

    function ownerTestFunding(match) {
        const { paid, players } = match;
        if (!paid || !sameCustody(match) || match.state !== 'completed' || paid.closed === true
            || paid.settlementSignature || paid.decision != null || !['awaiting_review', 'funding_review'].includes(paid.status)
            || players?.length !== 2 || new Set(players.map(p => p.id)).size !== 2
            || players.some(p => !idPattern.test(p.id) || typeof p.tag !== 'string')
            || automaticPaidDecision(match) || Object.keys(paid.funding || {}).length !== 2) return null;
        const attempts = players.map(p => paid.funding[p.id]);
        if (attempts.some((a, i) => a?.state !== 'confirmed' || !a.signature || !a.hold || a.hold.reference !== a.signature
            || a.intent?.playerId !== players[i].id || a.intent?.escrow !== paid.escrow || !a.intent?.source
            || a.intent?.matchId !== match._id || a.intent?.amountLamports !== match.quote?.stakeLamports)
            || attempts[0].intent.source === attempts[1].intent.source) return null;
        try {
            const plan = planClashSettlement({ matchId: match._id, playerIds: players.map(p => p.id),
                quote: match.quote, holds: attempts.map(a => a.hold), state: 'cancelled' });
            return plan.status === 'planned' ? attempts : null;
        } catch { return null; }
    }

    async function ownerTestProof(match, opt = {}) {
        const attempts = ownerTestFunding(match);
        if (!attempts || !User) return null;
        const users = await Promise.all(match.players.map(p =>
            User.findById(p.id).select('_id username isOwnerAccount depositAddress').lean()));
        if (users.some((u, i) => !u || (!u.isOwnerAccount && !isAdmin(u))
            || u.depositAddress !== attempts[i].intent.source)) return null;
        const consents = match.paid.ownerTestConsent || {};
        const consented = match.players.map((p, i) => {
            const consent = consents[p.id];
            return consent?.signature === attempts[i].signature && consent?.vault === match.paid.vault;
        });
        return { attempts, consented };
    }

    async function consentOwnerTest(actor, matchId, confirmation) {
        if (!payments || !roomPattern.test(matchId)) throw blocked();
        if (confirmation !== 'RETURN MY TEST STAKE TO OWNER VAULT') throw externalError(400, 'Confirmation required.');
        return transaction(async (db, opt) => {
            const filter = { ...openEscrowMatches(), testArchivedAt: { $exists: false }, _id: matchId, 'players.id': actor.id, 'paid.decision': null };
            const match = await db.matches.findOne(filter, opt);
            if (!match) throw blocked();
            const proof = await ownerTestProof(match, opt);
            const index = match.players.findIndex(p => p.id === actor.id);
            if (!proof || index === -1) throw conflict('This match does not have two verified owner test stakes.');
            if (await db.journal.findOne({ _id: `clash:${matchId}` }, { ...opt, projection: { _id: 1 } })) {
                throw conflict('An existing settlement must be reconciled first.');
            }
            const signature = proof.attempts[index].signature;
            const updated = await db.matches.updateOne(filter, { $set: { [`paid.ownerTestConsent.${actor.id}`]:
                { signature, vault: match.paid.vault, at: new Date(clock()) } } }, opt);
            if (updated.matchedCount !== 1) throw conflict('Match status changed. Refresh.');
            await auditEvent(db, opt, actor.id, 'sol_owner_test_consent', { matchId, signature, vault: match.paid.vault });
            return { ok: true };
        });
    }

    function originalRefundFunding(match, actor) {
        const { paid, players } = match;
        if (!escrowRecoveryOptions(match).canRecheck || (paid.decision != null && paid.decision !== 'refund')
            || players?.length !== 2 || new Set(players.map(p => p.id)).size !== 2
            || players.some(p => typeof p?.tag !== 'string')) return null;
        const verdict = automaticPaidDecision(match);
        if (verdict === 'payout' || (['completed', 'disputed'].includes(match.state)
            && verdict !== 'refund' && players.some(p => p.id === actor.id))) return null;
        const attempts = [];
        for (const [playerId, attempt] of Object.entries(paid.funding)) {
            if (!players.some(p => p.id === playerId) || !attempt) return null;
            if (attempt.state === 'failed' && !attempt.hold) continue;
            const { intent, hold, signature } = attempt;
            if (attempt.state !== 'confirmed' || !signature || hold?.reference !== signature
                || intent?.playerId !== playerId || intent?.matchId !== match._id || intent?.escrow !== paid.escrow
                || intent?.amountLamports !== match.quote?.stakeLamports || !intent?.source) return null;
            attempts.push(attempt);
        }
        try {
            const plan = planClashSettlement({ matchId: match._id, playerIds: players.map(p => p.id),
                quote: match.quote, holds: attempts.map(a => a.hold), state: attempts.length === 1 ? 'unfunded_refund' : 'cancelled' });
            return plan.status === 'planned' && plan.transfers.length ? attempts : null;
        } catch { return null; }
    }

    async function recoverEscrowMatch(actor, matchId, action, confirmation) {
        if (!payments || !roomPattern.test(matchId)) throw blocked();
        if (!policy.enabled) throw conflict('Clash processing is disabled; no funds have moved.');
        if (!['approve_verified', 'recheck', 'owner_test_vault', 'refund_original'].includes(action)) throw externalError(400, 'Unknown recovery action.');
        if (action === 'refund_original' && confirmation !== 'REFUND ORIGINAL CLASH STAKES') throw externalError(400, 'Confirmation required.');
        if (action === 'owner_test_vault' && confirmation !== 'RETURN OWNER TEST STAKES') throw externalError(400, 'Confirmation required.');
        const key = `clash:${matchId}`;
        let examined = null;
        if (action === 'refund_original') {
            if (!actor.admin) throw blocked();
            // The signed attempt is selected server-side; callers cannot supply a
            // signature. Read Solana before acquiring the shared escrow lock.
            const db = await prepare();
            const record = await db.journal.findOne({ _id: key }, { projection: { signature: 1 }, readConcern: { level: 'majority' } });
            if (record) examined = { signature: record.signature,
                status: await payments.inspectSettlementAttempt?.(record.signature) || 'unknown' };
        }
        return transaction(async (db, opt, settings) => {
            const filter = { ...openEscrowMatches(), testArchivedAt: { $exists: false }, _id: matchId };
            const match = await db.matches.findOne(filter, opt);
            if (!match) throw blocked();
            if (action === 'refund_original') {
                if (!actor.admin) throw blocked();
                if (settings.escrowWithdrawalId) throw conflict('Wait for the pending escrow withdrawal to reconcile.');
                if (!escrowRecoveryOptions(match).canRecheck) throw conflict('The match is not in a recoverable, finished state.');
                const verdict = automaticPaidDecision(match);
                const record = await db.journal.findOne({ _id: key }, { ...opt, projection: { signature: 1, transfers: 1 } });
                const priorStatus = record?.signature && record.signature === examined?.signature ? examined.status : 'unknown';
                if (record && priorStatus !== 'failed') {
                    if (priorStatus === 'settled') throw conflict('Solana confirms the previous settlement. Recheck the match to update its status.');
                    if (priorStatus === 'pending') throw conflict('The previous settlement is still pending. No new transfer was sent.');
                    throw conflict('A settlement is already recorded, but Solana could not confirm what happened. No new transfer was sent.');
                }
                if (verdict === 'payout' || (match.paid.decision != null && match.paid.decision !== 'refund')) {
                    throw conflict(priorStatus === 'failed'
                        ? 'The previous transaction failed, but a different result is recorded. Refund cannot change the recorded result.'
                        : 'A winner or a different settlement is already recorded.');
                }
                if (['completed', 'disputed'].includes(match.state) && verdict !== 'refund'
                    && match.players.some(p => p.id === actor.id)) {
                    throw conflict('A participating admin cannot decide a disputed refund because of a conflict of interest.');
                }
                const attempts = originalRefundFunding(match, actor);
                if (!attempts) throw conflict('At least one deposit must be confirmed and no deposits may still be uncertain.');
                if (record && (match.paid.status !== 'settlement_review' || match.paid.decision !== 'refund'
                    || match.paid.failedRefundSignature || !Array.isArray(record.transfers)
                    || record.transfers.length !== attempts.length || attempts.some(a => !record.transfers.some(t =>
                        t.kind === 'refund' && t.recipientId === a.intent.playerId && t.to === a.intent.source
                        && t.amountLamports === a.intent.amountLamports)))) {
                    throw conflict('The previous transaction failed, but its original refund cannot be retried automatically.');
                }
                const finalized = await Promise.all(attempts.map(a => payments.reconcileFunding(a, false)));
                if (finalized.some((a, i) => a.state !== 'confirmed' || a.hold?.reference !== attempts[i].signature)) {
                    throw conflict('Solana could not re-verify the original deposits.');
                }
                const updated = await db.matches.updateOne({ ...filter, 'paid.status': match.paid.status,
                    'paid.decision': match.paid.decision ?? null }, { $set: { 'paid.closed': false, 'paid.decision': 'refund',
                    'paid.status': 'processing', 'paid.nextCheck': new Date(clock()),
                    ...(record && { 'paid.failedRefundSignature': record.signature }) } }, opt);
                if (updated.matchedCount !== 1) throw conflict('Match status changed. Refresh Clash Escrow.');
                if (record) {
                    // This exact signed refund is finalized with an error on Solana:
                    // its transfers were not executed. Retire it and queue at most
                    // one replacement in the same database transaction.
                    const retired = await db.journal.deleteOne({ _id: key, signature: record.signature }, opt);
                    if (retired.deletedCount !== 1) throw conflict('Settlement changed. Refresh Clash Escrow.');
                }
                await auditEvent(db, opt, actor.id, 'sol_original_stakes_refund', { matchId, signatures: attempts.map(a => a.signature),
                    ...(record && { previousFailedSignature: record.signature }) });
                return { ok: true, recovery: 'refund' };
            }
            if (action === 'owner_test_vault') {
                if (!actor.admin) throw blocked();
                if (settings.escrowWithdrawalId) throw conflict('Wait for the pending escrow withdrawal to reconcile.');
                const proof = await ownerTestProof(match, opt);
                if (!proof || !proof.consented.every(Boolean)) throw conflict('Both original owner accounts must confirm this specific transfer.');
                if (await db.journal.findOne({ _id: `clash:${matchId}` }, { ...opt, projection: { _id: 1 } })) {
                    throw conflict('A settlement is already recorded. Reconcile it before any action.');
                }
                const finalized = await Promise.all(proof.attempts.map(a => payments.reconcileFunding(a, false)));
                if (finalized.some((a, i) => a.state !== 'confirmed' || a.hold?.reference !== proof.attempts[i].signature)) {
                    throw conflict('The original deposits could not be re-verified on Solana.');
                }
                const updated = await db.matches.updateOne({ ...filter, 'paid.decision': null, 'paid.status': match.paid.status },
                    { $set: { 'paid.closed': false, 'paid.decision': 'owner_test_vault', 'paid.status': 'processing',
                        'paid.nextCheck': new Date(clock()), 'paid.ownerTestVault': payments.platformVault } }, opt);
                if (updated.matchedCount !== 1) throw conflict('Match status changed. Refresh Clash Escrow.');
                await auditEvent(db, opt, actor.id, 'sol_owner_test_vault_approved',
                    { matchId, vault: payments.platformVault, signatures: proof.attempts.map(a => a.signature) });
                return { ok: true, recovery: 'owner_test_vault' };
            }
            const { canRecheck, verifiedDecision } = escrowRecoveryOptions(match);
            if (!canRecheck) throw conflict('This match cannot be safely rechecked from the dashboard.');
            const approval = action === 'approve_verified';
            if (approval && !verifiedDecision) throw conflict('Clash logs and funding must verify the result before approval.');
            if (approval && await db.journal.findOne({ _id: `clash:${matchId}` }, { ...opt, projection: { _id: 1 } })) {
                throw conflict('A settlement is already recorded. Recheck it instead of approving it again.');
            }
            // The worker is the only sender. Rechecking never changes a decision,
            // a funding state or a signed transfer, or chooses a new recipient.
            const matchFilter = { ...filter, 'paid.status': match.paid.status,
                ...(approval && { 'paid.decision': null }) };
            const updated = await db.matches.updateOne(matchFilter, { $set: {
                'paid.closed': false, 'paid.nextCheck': new Date(clock()),
                ...(approval && { 'paid.decision': verifiedDecision, 'paid.status': 'processing' }),
            } }, opt);
            if (updated.matchedCount !== 1) throw conflict('Match status changed. Refresh Clash Escrow.');
            await auditEvent(db, opt, actor.id, approval ? 'sol_verified_admin_approval' : 'sol_admin_recheck',
                { matchId, ...(approval && { decision: verifiedDecision }) });
            return { ok: true, recovery: approval ? verifiedDecision : 'recheck' };
        });
    }

    async function reserveEscrowRefundFee(matchId, escrow, fee) {
        return transaction(async (db, opt, settings) => {
            const open = await db.matches.find({ entry: 'sol', 'paid.escrow': escrow, 'paid.closed': false },
                { ...opt, projection: { quote: 1, 'paid.funding': 1, testArchivedAt: 1, 'paid.refundFeeReserved': 1 } }).toArray();
            const current = open.find(row => row._id === matchId);
            if (!current || current.testArchivedAt) return false;
            if ((current.paid.refundFeeReserved || 0) >= fee) return true;
            if (settings.escrowWithdrawalId) return false;
            // Count pending debits too: their SOL may already be visible on-chain.
            // No new signed debits can be recorded while this transaction holds the control lock.
            const obligations = open.reduce((sum, row) => sum + Object.values(row.paid.funding)
                .filter(attempt => attempt.state !== 'failed').length * row.quote.stakeLamports
                + (row._id === matchId ? fee : (row.paid.refundFeeReserved || 0)), 0);
            if (await payments.escrowBalanceAboveRent() < obligations) return false;
            await db.matches.updateOne({ _id: matchId, 'paid.closed': false }, { $set: { 'paid.refundFeeReserved': fee } }, opt);
            return true;
        });
    }

    const escrowMatches = () => ({ entry: 'sol', 'paid.escrow': payments.escrowAddress });
    const openEscrowMatches = () => ({ ...escrowMatches(), 'paid.closed': { $ne: true } });

    // Only completed matches without pending debits or an in-flight settlement
    // are eligible for a surplus quote. Their full confirmed principal remains
    // reserved whether the eventual decision is a payout or a refund.
    function escrowLiability(matches) {
        let total = 0;
        for (const match of matches) {
            const { paid, players, quote } = match;
            const stake = quote?.stakeLamports;
            const fee = paid?.refundFeeReserved ?? 0;
            if (!paid || !sameCustody(match) || match.state !== 'completed' || paid.status !== 'awaiting_review'
                || paid.decision != null || paid.settlementSignature || !Array.isArray(players) || players.length !== 2
                || new Set(players.map(player => player.id)).size !== 2 || !Number.isSafeInteger(stake) || stake <= 0
                || !Number.isSafeInteger(fee) || fee < 0 || !paid.funding || Array.isArray(paid.funding)
                || typeof paid.funding !== 'object') return null;
            const references = new Set();
            for (const [id, attempt] of Object.entries(paid.funding)) {
                if (!players.some(player => player.id === id) || !attempt) return null;
                if (attempt.state === 'failed' && !attempt.hold) continue;
                const hold = attempt.hold;
                if (attempt.state !== 'confirmed' || !hold || hold.state !== 'confirmed' || hold.matchId !== match._id
                    || hold.playerId !== id || hold.amountLamports !== stake || typeof hold.reference !== 'string'
                    || !hold.reference || references.has(hold.reference)) return null;
                references.add(hold.reference);
                total += stake;
            }
            total += fee;
            if (!Number.isSafeInteger(total)) return null;
        }
        return total;
    }

    async function withdrawalLiability(db, opt = {}) {
        // Bound the snapshot; unexpectedly large queues remain locked.
        const rows = await db.matches.find(openEscrowMatches(), { ...opt,
            projection: { players: 1, state: 1, quote: 1, paid: 1 } }).limit(101).toArray();
        if (rows.length > 100) return null;
        const liability = escrowLiability(rows);
        if (liability === null || !rows.length) return liability;
        const settlement = await db.journal.findOne({ _id: { $in: rows.map(row => `clash:${row._id}`) } },
            { ...opt, projection: { _id: 1 } });
        return settlement ? null : liability;
    }

    function ownerTestHistoryCutoff() {
        const configured = env.CLASH_ROYALE_TEST_RESET_CUTOFF;
        if (!configured) return OWNER_TEST_HISTORY_CUTOFF;
        const cutoff = new Date(configured);
        return Number.isFinite(+cutoff) && +cutoff <= clock() ? cutoff : null;
    }

    async function resetOwnerTestHistory(actor, payload) {
        if (!actor.admin) throw blocked();
        if (!payments) throw conflict('Clash Escrow is not configured.');
        if (payload?.phase !== 'preview' && (payload?.phase !== 'apply' || payload.confirmation !== 'RESET OWNER CLASH TESTS'
            || typeof payload.reviewToken !== 'string' || !/^[a-f0-9]{64}$/.test(payload.reviewToken))) {
            throw externalError(400, 'Preview the test reset and confirm before applying it.');
        }
        const cutoff = ownerTestHistoryCutoff();
        if (!cutoff) throw conflict('The confirmed test window is invalid.');
        const admin = { actorId: actor.id, cutoff };
        await prepare();
        if (payload?.phase === 'preview') {
            return connection.getClient().withSession(session => session.withTransaction(
                () => inspectOrArchive(connection.db, session, null, clock, null, admin),
                { readPreference: 'primary', readConcern: { level: 'snapshot' } }));
        }
        try {
            return await transaction((_db, { session }) =>
                inspectOrArchive(connection.db, session, payload.reviewToken, clock, null, admin));
        } catch (error) {
            if (error.summary) throw conflict('The test match records changed. Preview the reset again.');
            throw error;
        }
    }

    async function escrowOverview() {
        if (!payments) return null;
        const db = await prepare();
        const [settings, [totals], matches, withdrawals] = await Promise.all([
            db.control.findOne({ _id: 'control' }), db.matches.aggregate([
                { $match: openEscrowMatches() },
                { $project: { archived: { $ne: [{ $type: '$testArchivedAt' }, 'missing'] },
                    held: { $multiply: ['$quote.stakeLamports', { $size: { $filter: {
                        input: { $objectToArray: { $ifNull: ['$paid.funding', {}] } }, cond: { $eq: ['$$this.v.state', 'confirmed'] },
                    } } }] } } },
                { $group: { _id: null, count: { $sum: 1 }, held: { $sum: '$held' },
                    archivedCount: { $sum: { $cond: ['$archived', 1, 0] } },
                    archivedHeld: { $sum: { $cond: ['$archived', '$held', 0] } } } },
            ]).toArray(),
            db.matches.find({ ...openEscrowMatches(), testArchivedAt: { $exists: false } }, { projection: { players: 1, mode: 1, state: 1, quote: 1, 'paid.status': 1, 'paid.funding': 1, 'paid.escrow': 1, 'paid.feePayer': 1, 'paid.vault': 1,
                'paid.closed': 1, 'paid.decision': 1, 'paid.settlementSignature': 1, 'paid.ownerTestConsent': 1, result: 1, evidence: 1, fingerprint: 1 } })
                .sort({ updatedAt: -1 }).limit(12).toArray(),
            db.journal.find({ kind: 'owner_withdrawal', escrow: payments.escrowAddress },
                { projection: { createdAt: 1, finishedAt: 1, status: 1, actorId: 1, amount: 1, fee: 1, signature: 1 } }).sort({ createdAt: -1 }).limit(8).toArray(),
        ]);
        const openCount = totals?.count || 0;
        let quote = null;
        let liability = null;
        if (!settings?.escrowWithdrawalId) {
            liability = await withdrawalLiability(db);
            if (liability !== null) quote = await payments.quoteWithdrawal(randomUUID()).catch(() => null);
        }
        const ownerProofs = await Promise.all(matches.map(match => ownerTestProof(match)));
        const cutoff = ownerTestHistoryCutoff();
        return { testResetAvailable: Boolean(policy.enabled && cutoff && !dashboardResetUsed(settings, cutoff)), openCount, heldLamports: totals?.held || 0, pendingWithdrawal: Boolean(settings?.escrowWithdrawalId), availableLamports: quote ? Math.max(0, quote.amount - liability) : null,
            archivedPendingCount: totals?.archivedCount || 0, archivedHeldLamports: totals?.archivedHeld || 0,
            reservedMatchLamports: liability, retainedLamports: quote?.retained ?? null, destination: payments.platformVault,
            matches: matches.map((match, index) => ({ id: match._id, mode: match.mode, state: match.state, status: match.paid.status,
                stakeLamports: match.quote.stakeLamports,
                ...escrowRecoveryOptions(match),
                ...(ownerProofs[index] && { ownerTest: { confirmations: ownerProofs[index].consented.filter(Boolean).length } }),
                players: match.players.map(({ id, name }) => ({ id, name, funding: match.paid.funding?.[id]?.state || 'unfunded' })) })),
            withdrawals,
        };
    }

    async function withdrawEscrow(actor, amount) {
        if (!payments) throw externalError(503, 'Clash Escrow or Owner Vault is not configured.');
        if (!Number.isSafeInteger(amount) || amount <= 0) throw externalError(400, 'Invalid withdrawal amount.');
        const id = randomUUID();
        return transaction(async (db, opt, settings) => {
            if (settings.escrowWithdrawalId) throw conflict('An escrow withdrawal is already being reconciled.');
            const liability = await withdrawalLiability(db, opt);
            if (liability === null) throw conflict('Uncertain SOL match obligations prevent a safe surplus quote.');
            const quote = await payments.quoteWithdrawal(id);
            if (quote.amount - liability < amount) throw conflict('Available SOL changed. Refresh the quote.');
            const transfer = payments.signWithdrawal(quote, amount);
            await db.journal.insertOne({ _id: id, kind: 'owner_withdrawal', escrow: payments.escrowAddress,
                destination: payments.platformVault, actorId: actor.id, createdAt: new Date(clock()), status: 'pending', ...transfer }, opt);
            await db.control.updateOne({ _id: 'control' }, { $set: { escrowWithdrawalId: id } }, opt);
            return { signature: transfer.signature, status: 'pending' };
        });
    }

    async function processEscrowWithdrawal(db) {
        if (!payments) return;
        const settings = await db.control.findOne({ _id: 'control' }, { readConcern: { level: 'majority' } });
        if (!settings?.escrowWithdrawalId) return;
        const attempt = await db.journal.findOne({ _id: settings.escrowWithdrawalId, kind: 'owner_withdrawal', status: 'pending' },
            { readConcern: { level: 'majority' } });
        if (!attempt || attempt.escrow !== payments.escrowAddress || attempt.destination !== payments.platformVault) return;
        const status = await payments.reconcileWithdrawal(attempt);
        if (status === 'pending') return;
        await transaction(async (db, opt, latest) => {
            if (latest.escrowWithdrawalId !== attempt._id) return;
            await db.journal.updateOne({ _id: attempt._id }, { $set: { status, finishedAt: new Date(clock()) }, $unset: { wire: '' } }, opt);
            await db.control.updateOne({ _id: 'control' }, { $unset: { escrowWithdrawalId: '' } }, opt);
        });
    }

    async function reconcileArchivedEscrow(db, now) {
        if (!payments || !(await db.control.findOne({ _id: 'control' }, { projection: { adminClashTestResetAt: 1 } }))?.adminClashTestResetAt) return;
        const filter = { entry: 'sol', testArchivedAt: { $exists: true }, 'paid.resetReconciliation': true,
            'paid.closed': { $ne: true }, 'paid.nextCheck': { $lte: new Date(now) } };
        const match = await db.matches.findOneAndUpdate(filter, { $set: { 'paid.nextCheck': new Date(now + 20_000) } },
            { returnDocument: 'after', sort: { 'paid.nextCheck': 1 }, writeConcern: { w: 'majority' } });
        if (!match?.testArchivedAt || !match.paid?.resetReconciliation || !sameCustody(match)) return;
        const settlement = await db.journal.findOne({ _id: `clash:${match._id}` },
            { projection: { signature: 1, blockhash: 1, lastValidBlockHeight: 1, wire: 1 }, readConcern: { level: 'majority' } });
        const resolution = await archivedEscrowResolution({ match, settlement, payments });
        if (!resolution) return;
        await transaction(async (db, opt) => {
            await db.matches.updateOne({ _id: match._id, testArchivedAt: match.testArchivedAt,
                'paid.resetReconciliation': true, 'paid.closed': { $ne: true } }, {
                $set: { 'paid.closed': true, 'paid.status': resolution.status, 'paid.reservationReleasedAt': new Date(clock()),
                    ...(resolution.signature && { 'paid.settlementSignature': resolution.signature }) },
                $unset: { 'paid.resetReconciliation': '', 'paid.refundFeeReserved': '' },
            }, opt);
        });
    }

    async function processPaid(db) {
        if (!payments) return;
        const now = clock();
        // Move the due time atomically. Duplicate work after a lost lease or
        // restart may only resend identical bytes, never generate a new debit.
        const match = await db.matches.findOneAndUpdate({ entry: 'sol', testArchivedAt: { $exists: false }, 'paid.closed': false, 'paid.nextCheck': { $lte: new Date(now) } },
            { $set: { 'paid.nextCheck': new Date(now + 20_000) } },
            { returnDocument: 'after', sort: { 'paid.nextCheck': 1 }, writeConcern: { w: 'majority' } });
        if (!match || !sameCustody(match)) return;
        const filter = { _id: match._id, testArchivedAt: { $exists: false }, 'paid.closed': false };
        const canPrepare = row => row?.paid?.autoFund && row.state === 'ready' && row.joined?.length === 2
            && +row.deadline > clock() && !row.abortVotes?.length && !Object.keys(row.paid.funding).length;
        if (canPrepare(match)) {
            // Prepare both offline, then pin both in one transaction. If a stake
            // is unaffordable, no signed transaction is made available to send.
            const attempts = await Promise.all(match.players.map(player => payments.prepareFunding(match, player.id, clock())));
            await transaction(async (db, opt, settings) => {
                const current = await db.matches.findOne(filter, opt);
                if (!canPrepare(current) || !sameCustody(current)) return;
                if (settings.paused || !await eligiblePlayers(current.players, db, opt)) return finish(db, opt, current, 'cancelled', 'match_unavailable');
                if (attempts.some(attempt => !attempt)) return finish(db, opt, current, 'cancelled', 'stake_unavailable');
                await db.matches.updateOne(filter, { $set: { 'paid.funding': Object.fromEntries(current.players.map((player, index) => [player.id, attempts[index]])),
                    'paid.nextCheck': new Date(clock()) } }, opt);
            });
            return;
        }
        for (const [id, attempt] of Object.entries(match.paid.funding)) {
            if (!['pending', 'review'].includes(attempt.state)) continue;
            const next = await payments.reconcileFunding(attempt, match.state === 'ready' && now < +match.deadline && !match.abortVotes?.length);
            if (next.state !== attempt.state && next.state !== 'pending') {
                await db.matches.updateOne({ ...filter, [`paid.funding.${id}.state`]: attempt.state },
                    { $set: { [`paid.funding.${id}.state`]: next.state, ...(next.hold && { [`paid.funding.${id}.hold`]: next.hold }) } }, { writeConcern: { w: 'majority' } });
            }
        }
        let current = await db.matches.findOne(filter, { readConcern: { level: 'majority' } });
        if (!current || LIVE.includes(current.state) || !current.paid.funding || Array.isArray(current.paid.funding)
            || typeof current.paid.funding !== 'object') return;
        const attempts = Object.values(current.paid.funding);
        if (attempts.some(a => a.state === 'pending' || a.state === 'review')) {
            if (attempts.some(a => a.state === 'review')) await db.matches.updateOne(filter, { $set: { 'paid.status': 'funding_review' } });
            return;
        }
        if (attempts.some(a => !['confirmed', 'failed'].includes(a.state) || (a.state === 'failed' && a.hold))) return;
        const holds = attempts.filter(a => a.state === 'confirmed').map(a => a.hold);
        if (!holds.length && ['completed', 'cancelled', 'expired', 'disputed'].includes(current.state)) {
            if (current.paid.settlementSignature || await db.journal.findOne({ _id: `clash:${current._id}` },
                { projection: { _id: 1 }, readConcern: { level: 'majority' } })) return;
            await db.matches.updateOne(filter, { $set: { 'paid.closed': true, 'paid.status': 'no_funds' } }, { writeConcern: { w: 'majority' } });
            return;
        }
        if (!holds.length || holds.some(hold => !hold)) return;
        if (current.state === 'completed' && !current.paid.decision) {
            // Recover verified matches left in the legacy manual-review queue.
            const decision = ['awaiting_review', 'funding_review'].includes(current.paid.status) && automaticPaidDecision(current);
            if (!decision) {
                if (current.paid.status === 'funding_review') await db.matches.updateOne(
                    { ...filter, 'paid.status': 'funding_review', 'paid.decision': null },
                    { $set: { 'paid.status': 'awaiting_review' } }, { writeConcern: { w: 'majority' } });
                return;
            }
            current = await db.matches.findOneAndUpdate({ ...filter, 'paid.status': current.paid.status, 'paid.decision': null },
                { $set: { 'paid.decision': decision, 'paid.status': 'processing' } },
                { returnDocument: 'after', writeConcern: { w: 'majority' } });
            if (!current) return;
        }
        const ownerTest = current.paid.decision === 'owner_test_vault';
        if (ownerTest && (holds.length !== 2 || current.paid.ownerTestVault !== payments.platformVault
            || current.players.some(p => {
                const consent = current.paid.ownerTestConsent?.[p.id];
                const attempt = current.paid.funding[p.id];
                return !consent || consent.vault !== payments.platformVault || consent.signature !== attempt?.signature
                    || attempt?.state !== 'confirmed' || attempt.hold?.reference !== attempt.signature;
            }))) return;
        const payingWinner = current.state === 'completed' && current.paid.decision === 'payout' && current.result.winnerId !== null;
        const state = payingWinner ? 'completed' : holds.length === 1 ? 'unfunded_refund' : 'cancelled';
        const worker = payments.disbursement(db.journal, current.paid.feePayer);
        const record = await worker.prepare({ matchId: current._id, playerIds: current.players.map(p => p.id),
            quote: current.quote, holds, state, result: payingWinner ? { ...current.result, verifiedByBothLogs: true } : null,
            reserveRefundFee: fee => reserveEscrowRefundFee(current._id, current.paid.escrow, fee),
            // Same control lock as reset: either the durable signature exists
            // before archive or the worker cannot make it eligible to send.
            persistAttempt: (key, attempt) => transaction(async (db, opt) => {
                const live = await db.matches.findOne({ ...filter, 'paid.decision': current.paid.decision ?? null }, opt);
                if (!live || !sameCustody(live)) return null;
                return db.journal.findOneAndUpdate({ _id: key }, { $setOnInsert: attempt },
                    { ...opt, upsert: true, returnDocument: 'after' });
            }),
            payoutWallets: new Map(attempts.map(a => [a.intent.playerId, ownerTest ? current.paid.ownerTestVault : a.intent.source])), platformVault: current.paid.vault });
        if (record.status === 'refund_fee_buffer_required') {
            await db.matches.updateOne(filter, { $set: { 'paid.status': 'refund_fee_buffer_required' } });
        }
        if (!record._id) return;
        const update = await worker.reconcile(record._id, {
            maySend: async () => Boolean(await db.matches.findOne(filter,
                { projection: { _id: 1 }, readConcern: { level: 'majority' } })),
        });
        if (update.status === 'review') {
            await db.matches.updateOne(filter, { $set: { 'paid.status': 'settlement_review' } });
            return;
        }
        if (update.status !== 'settled') return;
        await db.matches.updateOne(filter, { $set: {
            'paid.closed': true, 'paid.status': ownerTest ? 'returned_to_owner_vault' : payingWinner ? 'settled' : 'refunded',
            ...(payingWinner && { 'result.settlement': { status: 'settled', recipientId: current.result.winnerId,
                amountLamports: record.transfers.find(transfer => transfer.kind === 'winner').amountLamports,
                networkFeeLamports: record.networkFeeLamports || 0, signature: update.signature } }),
            'paid.settlementSignature': update.signature, 'paid.settledAt': new Date(clock()),
        } }, { writeConcern: { w: 'majority' } });
    }

    let busy = false;
    async function tick() {
        if ((!policy.enabled && !payments) || busy || connection.readyState !== 1) return;
        busy = true;
        try {
            const db = await prepare();
            if (policy.enabled && await db.seats.findOne({ state: 'queued' }, { projection: { _id: 1 } })) await transaction(async (db, opt, settings) => {
                const now = clock();
                await db.seats.deleteMany({ state: 'queued', expiresAt: { $lte: new Date(now) } }, opt);
                for (const mode of Object.keys(policy.rules)) await pair(db, opt, settings, now, mode);
            });
            if (policy.enabled) await processMatch();
            if (policy.enabled) await processPaid(db);
            await reconcileArchivedEscrow(db, clock());
            await processEscrowWithdrawal(db);
        } finally { busy = false; }
    }

    function registerRoutes(app, { authenticateToken, rateLimit }) {
        const base = '/api/external-games';
        app.use(base, (req, res, next) => {
            res.set('Cache-Control', 'no-store');
            res.set('X-Robots-Tag', 'noindex, nofollow');
            if (!policy.enabled || !req.headers.authorization) return res.sendStatus(404);
            authenticateToken(req, res, next);
        }, async (req, res, next) => {
            try { req.externalActor = await identity(req.user.id); if (!req.externalActor) return res.sendStatus(404); next(); }
            catch { res.sendStatus(503); }
        });
        const route = (verb, path, run, { admin = false, limit = 0 } = {}) => app[verb](base + path,
            ...(limit ? [rateLimit({ limit, windowMs: MIN })] : []), async (req, res) => {
                if (admin && !req.externalActor.admin) return res.sendStatus(404);
                try { return res.json(await run(req, req.externalActor)); }
                catch (error) { return res.status(error.status || 503).json({ code: typeof error.code === 'string' ? error.code : 'EXTERNAL_GAMES_UNAVAILABLE', message: error.status ? error.message : 'Private matchmaking is temporarily unavailable.' }); }
            });
        route('get', '/state', (req, actor) => snapshot(actor, req.query.room, clashMode(req.query.mode)), { limit: 180 });
        route('post', '/profile', req => provider.profile(normalizeTag(req.body?.tag)), { limit: 12 });
        route('post', '/link', (req, actor) => linkAccount(actor, normalizeTag(req.body?.tag)), { limit: 6 });
        route('post', '/unlink', (_req, actor) => transaction(async (db, opt) => {
            if (!await hasAccess(actor.id, actor.admin, opt)) throw blocked();
            if (await db.seats.findOne({ _id: actor.id }, opt)) throw conflict('Leave matchmaking before disconnecting.');
            if (policy.publicDemo) {
                const link = await readLink(db, actor.id, opt);
                if (link?.active) {
                    await db.links.updateOne({ _id: actor.id }, { $set: { profile: link.profile, active: false }, $setOnInsert: { createdAt: link.createdAt || new Date(clock()) } }, { ...opt, upsert: true });
                    await auditEvent(db, opt, actor.id, 'unlinked');
                }
                return { ok: true };
            }
            const result = await db.links.updateOne({ _id: actor.id, active: true }, { $set: { active: false } }, opt);
            if (result.modifiedCount) await auditEvent(db, opt, actor.id, 'unlinked');
            return { ok: true };
        }), { limit: 6 });
        route('post', '/queue', async (req, actor) => {
            const mode = clashMode(req.body?.mode);
            await enqueue(actor, req.body?.entry, mode, req.body?.stakeUsd);
            return snapshot(actor, undefined, mode);
        }, { limit: 12 });
        route('delete', '/queue', async (_req, actor) => {
            await transaction(async (db, opt) => {
                if (!await hasAccess(actor.id, actor.admin, opt)) throw blocked();
                return db.seats.deleteOne({ _id: actor.id, state: 'queued' }, opt);
            });
            return snapshot(actor);
        }, { limit: 12 });
        route('post', '/matches/:matchId/join', (req, actor) => joinMatch(actor, req.params.matchId, req.body?.stakeLamports), { limit: 12 });
        route('post', '/matches/:matchId/fund', (req, actor) => fundMatch(actor, req.params.matchId, req.body?.stakeLamports), { limit: 6 });
        route('post', '/matches/:matchId/start', (req, actor) => startMatch(actor, req.params.matchId), { limit: 12 });
        route('post', '/matches/:matchId/ready', async (req, actor) => {
            if (!roomPattern.test(req.params.matchId)) throw blocked();
            if (typeof req.body?.accept !== 'boolean') throw externalError(400, 'Choose accept or decline.');
            await respond(actor, req.params.matchId, req.body.accept);
            return snapshot(actor);
        }, { limit: 20 });
        route('post', '/matches/:matchId/friend-invite', (req, actor) => updateRoom(actor, req.params.matchId, 'friend-invite', req.body?.url), { limit: 8 });
        route('post', '/matches/:matchId/abort', (req, actor) => updateRoom(actor, req.params.matchId, 'abort', req.body?.requested), { limit: 12 });
        route('post', '/matches/:matchId/chat', (req, actor) => updateRoom(actor, req.params.matchId, 'chat', req.body?.text), { limit: 30 });
        route('get', '/admin/access', async () => {
            const db = await prepare();
            return db.access.find({ active: true }).sort({ changedAt: -1 }).limit(50).toArray();
        }, { admin: true, limit: 20 });
        route('post', '/admin/access', async (req, actor) => {
            const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
            const { active, userId } = req.body || {};
            if (typeof active !== 'boolean' || (active ? !username || username.length > 80 : typeof userId !== 'string' || !idPattern.test(userId))) {
                throw externalError(400, active ? 'Enter the exact Arenifi username.' : 'Select a valid tester.');
            }
            const user = await (active ? User.findOne({ username }) : User.findById(userId)).select('username').lean();
            if (!user) throw externalError(404, 'Arenifi account not found.');
            if (isAdmin(user)) throw conflict('The platform admin already has access.');
            const id = String(user._id);
            return transaction(async (db, opt) => {
                const seat = await db.seats.findOne({ _id: id }, opt);
                if (!active && seat?.matchId) throw conflict('Wait until this player’s active match has finished.');
                const existing = await db.access.findOne({ _id: id }, opt);
                if (active && !existing?.active && await db.access.countDocuments({ active: true }, { ...opt, limit: 50 }) >= 50) throw conflict('The private tester list is full.');
                const changedAt = new Date(clock());
                await db.access.updateOne({ _id: id }, { $set: { username: user.username, active, changedAt } }, { ...opt, upsert: true });
                if (!active) await db.seats.deleteOne({ _id: id, state: 'queued' }, opt);
                await auditEvent(db, opt, actor.id, active ? 'tester_approved' : 'tester_revoked', { targetId: id });
                return { username: user.username, active };
            });
        }, { admin: true, limit: 10 });
        route('get', '/admin', async req => {
            const db = await prepare();
            const state = [...LIVE, 'completed', 'disputed', 'cancelled', 'expired'].includes(req.query.state) ? req.query.state : null;
            const userId = idPattern.test(String(req.query.userId || '')) ? String(req.query.userId).toLowerCase() : null;
            const [matches, queued, links, audit, settings] = await Promise.all([
                db.matches.find({ testArchivedAt: { $exists: false }, ...(state ? { state } : {}), ...(userId ? { 'players.id': userId } : {}),
                    ...(req.query.paid === 'open' && { entry: 'sol', 'paid.closed': false }) }, { projection: { friendInvites: 0, chat: 0 } }).sort({ createdAt: -1 }).limit(40).toArray(),
                db.seats.find({ state: 'queued', ...(userId ? { _id: userId } : {}) }).sort({ joinedAt: 1 }).limit(40).toArray(),
                db.links.find(userId ? { _id: userId } : {}).sort({ createdAt: -1 }).limit(40).toArray(),
                db.audit.find(userId ? { id: userId } : {}).sort({ at: -1 }).limit(40).toArray(), db.control.findOne({ _id: 'control' }),
            ]);
            const safeMatches = matches.map(match => !match.paid ? match : { ...match, paid: publicMatch(match).paid });
            return { matches: safeMatches, queued, links, audit, paused: settings.paused, provider: provider.health(), realStakes: !!payments?.admissionEnabled, realStakesRequested: policy.realStakesRequested };
        }, { admin: true, limit: 20 });
        route('post', '/matches/:matchId/owner-test-consent', (req, actor) => consentOwnerTest(actor, req.params.matchId, req.body?.confirmation), { limit: 5 });
        route('post', '/admin/test-history/reset', (req, actor) => resetOwnerTestHistory(actor, req.body), { admin: true, limit: 6 });
        route('post', '/admin/matches/:matchId/recover', (req, actor) => recoverEscrowMatch(actor, req.params.matchId, req.body?.action, req.body?.confirmation), { admin: true, limit: 5 });
        route('post', '/admin/matches/:matchId/settlement', (req, actor) => reviewPaidMatch(actor, req.params.matchId, req.body?.decision, req.body?.note), { admin: true, limit: 6 });
        route('post', '/admin/pause', (req, actor) => transaction(async (db, opt) => {
            if (typeof req.body?.paused !== 'boolean') throw externalError(400, 'Invalid pause setting.');
            await db.control.updateOne({ _id: 'control' }, { $set: { paused: req.body.paused } }, opt);
            if (req.body.paused) await db.seats.deleteMany({ state: 'queued' }, opt);
            await auditEvent(db, opt, actor.id, req.body.paused ? 'paused' : 'resumed');
            return { ok: true };
        }), { admin: true, limit: 6 });
        route('get', '/admin/own-battles', async (_req, actor) => {
            const db = await prepare();
            const link = await readLink(db, actor.id);
            if (!link?.active) throw conflict('Connect your Clash account first.');
            const battles = await provider.battles(link.profile.tag);
            return battles.slice(0, 20).map(row => ({ battleTime: row.battleTime, type: typeof row.type === 'string' ? row.type.slice(0, 80) : null,
                modeId: Number.isSafeInteger(row.gameMode?.id) ? row.gameMode.id : null, modeName: typeof row.gameMode?.name === 'string' ? row.gameMode.name.slice(0, 80) : null, sizes: [row.team.length, row.opponent.length] }));
        }, { admin: true, limit: 6 });
    }

    return { policy, hasAccess, identity, registerRoutes, tick, snapshot, enqueue, respond, linkAccount, escrowOverview, withdrawEscrow, reviewPaidMatch, recoverEscrowMatch, consentOwnerTest };
}
