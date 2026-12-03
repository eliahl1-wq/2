import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { createClashRoyaleAdapter, mergeEvidence, normalizeBattle, normalizeTag, parseBattleRule } from './clash-royale.js';
import { canAbortRoom, friendInvite, roomAbortVote, roomChatText } from './room.js';
import { choosePair, createExternalGames, getExternalPolicy, nextMatchState, resultConfirmation } from './service.js';
import { quoteClashStake } from './sol-settlement-plan.js';

const A = '000000000000000000000001', B = '000000000000000000000002', C = '000000000000000000000003';
const a = '#P0Y', b = '#Q2L', c = '#R2G';
// Synthetic mode tuple. Never a production allowlist or purported capture.
const rule = { type: 'friendly', modeId: 123456, modeName: 'SyntheticTripleDraft' };
const env = { EXTERNAL_GAMES_ENABLED: 'true', EXTERNAL_GAMES_ADMIN_ONLY: 'true', CLASH_ROYALE_ENABLED: 'true',
    EXTERNAL_GAMES_TESTER_IDS: B, CLASH_ROYALE_REAL_STAKES_ENABLED: 'true', CLASH_ROYALE_TRIPLE_DRAFT_RULE: JSON.stringify(rule) };
const publicEnv = { ...env, EXTERNAL_GAMES_ADMIN_ONLY: 'false', CLASH_ROYALE_PUBLIC_DEMO_ENABLED: 'true' };
const dates = {
    start: Date.parse('2026-11-20T12:00:00Z'), end: Date.parse('2026-11-20T12:12:00Z'),
};
const battle = ({ tag = a, other = b, crowns = 2, opponentCrowns = 1, battleTime = '20261120T120300.000Z', type = 'friendly', gameMode = { id: rule.modeId, name: rule.modeName } } = {}) => ({
    type, gameMode, battleTime, team: [{ tag, crowns }], opponent: [{ tag: other, crowns: opponentCrowns }],
});
const reverse = params => battle({ tag: b, other: a, crowns: 1, opponentCrowns: 2, ...params });
const match = { players: [{ tag: a }, { tag: b }], opensAt: dates.start, battleUntil: dates.end, baseline: [], rule };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

test('a verified match can settle before the 30-minute window ends, but only with fresh agreement', () => {
    const match = { battleUntil: new Date(30 * 60_000) };
    const first = resultConfirmation(match, true, 60_000);
    assert.equal(+first.confirmedAt, 60_000);
    assert.equal(first.ready, false);
    const pending = { ...match, confirmedAt: first.confirmedAt };
    assert.equal(resultConfirmation(pending, true, 74_999).ready, false);
    assert.equal(resultConfirmation(pending, false, 75_000).ready, false);
    assert.equal(resultConfirmation(pending, true, 75_000).ready, true);
    assert.equal(resultConfirmation(match, true, +match.battleUntil + 120_000).ready, true);
});

test('public demo is explicit, never grants admin access, and cannot enable SOL', () => {
    assert.equal(getExternalPolicy({}).enabled, false);
    assert.equal(getExternalPolicy({ ...env, EXTERNAL_GAMES_ADMIN_ONLY: 'false' }).enabled, false);
    const policy = getExternalPolicy(env);
    assert.ok(policy.enabled && policy.allow(A, true) && policy.allow(B, false));
    assert.equal(policy.requireTrophyBand, false);
    assert.equal(policy.allow(C, false), false);
    assert.equal(policy.realStakesRequested, true);
    assert.equal(policy.realStakes, false);
    assert.equal(getExternalPolicy({ ...publicEnv, EXTERNAL_GAMES_ADMIN_ONLY: 'true' }).publicDemo, false);
    assert.equal(getExternalPolicy({ ...publicEnv, CLASH_ROYALE_ENABLED: 'false' }).enabled, false);
    const publicPolicy = getExternalPolicy(publicEnv);
    assert.ok(publicPolicy.enabled && publicPolicy.publicDemo && publicPolicy.allow(C, false));
    assert.equal(publicPolicy.realStakes, false);
    const adminOnly = getExternalPolicy({ ...env, EXTERNAL_GAMES_TESTER_IDS: '' });
    assert.equal(adminOnly.allow(B, false), false);
    assert.equal(parseBattleRule('{"modeId":72000194}'), null);
    assert.equal(parseBattleRule(JSON.stringify({ ...rule, type: 'ladder' })), null);
});

test('tag validation, replay identity and provider-perspective independent crown score', () => {
    assert.equal(normalizeTag(' p0y '), a);
    for (const input of ['#P0Y/battlelog', 'https://api.clashroyale.com/a', '<svg>', ['P0Y']]) assert.throws(() => normalizeTag(input));
    const first = normalizeBattle(battle(), [a, b], rule);
    assert.equal(first.winnerTag, a);
    assert.deepEqual(first, normalizeBattle(reverse(), [b, a], rule));
    assert.equal(first.fingerprint, normalizeBattle(battle({ crowns: 0, opponentCrowns: 3 }), [a, b], rule).fingerprint);
    assert.equal(normalizeBattle(battle({ crowns: 1, opponentCrowns: 1 }), [a, b], rule).winnerTag, null);
    for (const candidate of [battle({ other: c }), battle({ type: 'ladder' }), battle({ gameMode: { id: rule.modeId, name: 'Draft' } }),
        battle({ battleTime: '20260230T120300.000Z' }), { ...battle(), team: [{ tag: a }, { tag: c }] }]) assert.equal(normalizeBattle(candidate, [a, b], rule), null);
});

test('evidence rejects historical results and detects late rematches and contradictory logs', () => {
    const one = mergeEvidence([], [[battle(), battle()], []], match);
    assert.equal(one.evidence.length, 1);
    assert.equal(one.evidence[0].sources, 1);
    const confirmed = mergeEvidence(one.evidence, [[], [reverse()]], match);
    assert.equal(confirmed.evidence[0].sources, 3);
    assert.equal(confirmed.ambiguous, false);
    assert.equal(mergeEvidence(one.evidence, [[], [reverse({ crowns: 3 })]], match).ambiguous, true);
    assert.equal(mergeEvidence(confirmed.evidence, [[battle({ battleTime: '20261120T120200.000Z' })], []], match).ambiguous, true);
    const excluded = mergeEvidence([], [[battle(), battle({ battleTime: '20261120T115959.000Z' }), battle({ battleTime: '20261120T121201.000Z' })], []],
        { ...match, baseline: [one.evidence[0].fingerprint] });
    assert.equal(excluded.evidence.length, 0);
    assert.equal(mergeEvidence([], [[battle({ crowns: '2' })], [reverse()]], match).evidence[0].sources, 2);
});

test('public queue prefers a close match and drops all trophy restrictions after 15 seconds', () => {
    const seat = (id, tag, trophies, at = 0) => ({ _id: id, profile: { tag, trophies }, joinedAt: new Date(at) });
    const first = seat(A, a, 800), second = seat(B, b, 13000, 14000), close = seat(C, c, 1300, 14999);
    const policy = getExternalPolicy(publicEnv);
    assert.equal(choosePair([first, second], 14999, policy), null);
    assert.deepEqual(choosePair([first, second], 15000, policy), [first, second]);
    assert.deepEqual(choosePair([first, second, close], 14999, policy), [first, close]);
    assert.deepEqual(choosePair([first, second, close], 15000, policy), [first, close]);
    assert.equal(choosePair([{ ...first, stakeLamports: 1_000_000 }, second], 300_000, policy), null);
    assert.equal(choosePair([{ ...first, stakeLamports: 1_000_000 }, { ...second, stakeLamports: 10_000_000 }], 300_000, policy), null);
    const usdFirst = { ...first, stakeUsd: 2, stakeLamports: 10_000_000 };
    const usdSecond = { ...second, stakeUsd: 2, stakeLamports: 20_000_000 };
    assert.deepEqual(choosePair([usdFirst, usdSecond], 300_000, policy), [usdFirst, usdSecond]);
    assert.equal(choosePair([usdFirst, { ...usdSecond, stakeUsd: 5 }], 300_000, policy), null);
    assert.equal(choosePair([first, { ...second, mode: 'classic-1v1' }], 300_000), null);
    assert.deepEqual(choosePair([{ ...first, mode: 'classic-1v1' }, { ...second, mode: 'classic-1v1' }], 300_000)
        .map(row => row._id), [A, B]);
    assert.deepEqual(choosePair([first, seat(C, a, 810), second], 30_000), [first, second]);
});

test('terminal and active battle states cannot be cancelled', () => {
    assert.throws(() => nextMatchState({ state: 'battle', audit: [] }, 'cancelled', 1));
    assert.throws(() => nextMatchState({ state: 'completed', audit: [] }, 'completed', 1));
});

test('private Clash preview ignores trophy gaps but not mode or identity', () => {
    const policy = getExternalPolicy(env);
    for (const mode of ['classic-1v1', 'triple-draft']) {
        const first = { _id: A, mode, profile: { tag: a, trophies: 13000 }, joinedAt: new Date(0) };
        const second = { _id: B, mode, profile: { tag: b, trophies: 100 }, joinedAt: new Date(0) };
        assert.deepEqual(choosePair([first, second], 0, policy), [first, second]);
        assert.equal(choosePair([first, second], 0), null);
        assert.equal(choosePair([first, { ...second, mode: mode === 'classic-1v1' ? 'triple-draft' : 'classic-1v1' }], 0, policy), null);
        assert.equal(choosePair([first, { ...second, profile: first.profile }], 0, policy), null);
    }
});

test('provider client only reads from the fixed official origin and supports fresh profile reads', async () => {
    const calls = [];
    const api = createClashRoyaleAdapter({ apiKey: 'fixture-key', fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return json({ tag: a, name: 'A', trophies: 800, clan: { name: 'Clan' } });
    } });
    const [first, second] = await Promise.all([api.profile(a), api.profile(a)]);
    assert.deepEqual(first, second);
    await api.profile(a);
    await api.profile(a, { fresh: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.clashroyale.com/v1/players/%23P0Y');
    assert.equal(calls[1].url, calls[0].url);
    assert.equal(calls[1].init.redirect, 'error');
    assert.ok(calls.every(({ init }) => init.method === 'GET' && init.body === undefined));
    assert.equal(JSON.stringify(api.health()).includes('fixture-key'), false);
});

test('provider rejects denied reads and schema errors and backs off on rate limits', async () => {
    const create = response => createClashRoyaleAdapter({ apiKey: 'fixture', fetchImpl: async () => response(), sleep: async () => {} });
    await assert.rejects(create(() => json({}, 403)).profile(a), { code: 'PROVIDER_ACCESS_DENIED' });
    await assert.rejects(create(() => json([{ foo: 'bar' }])).battles(a), { code: 'PROVIDER_BAD_BATTLE_LOG' });
    let attempts = 0;
    const rateLimited = create(() => { attempts++; return json({}, 429, { 'Retry-After': '20' }); });
    await assert.rejects(rateLimited.battles(a), { code: 'PROVIDER_RATE_LIMIT' });
    await assert.rejects(rateLimited.battles(b), { code: 'PROVIDER_BUSY' });
    assert.equal(attempts, 1);
    let retries = 0;
    const outage = create(() => ++retries === 1 ? json({}, 502) : json([battle()]));
    assert.equal((await outage.battles(a)).length, 1);
});


test('only official friend links for the linked tag can be shared; reposting does not renew expiry', () => {
    const url = 'https://link.clashroyale.com/invite/friend/en?tag=P0Y&token=testonly&platform=iOS&m=0';
    const invite = friendInvite(url, a, 0);
    assert.equal(invite.url, url);
    assert.equal(+invite.expiresAt, 12 * 60 * 60_000);
    assert.deepEqual(friendInvite(url, a, 9_000, invite), invite);
    assert.throws(() => friendInvite(url, b, 0), { code: 'FRIEND_LINK_TAG_MISMATCH' });
    for (const invalid of [url.replace('https:', 'http:'), url.replace('/friend/', '/clan/'), url.replace('.com/', '.com.example/'),
        url.replace('https://', 'https://user@'), url + '&tag=P0Y', url + '&next=https://example.com', url + '#redirect']) {
        assert.throws(() => friendInvite(invalid, a, 0), { code: 'INVALID_FRIEND_LINK' });
    }
});

test('mutual abort is available before battle, requires distinct participants, and supports withdrawal', () => {
    const room = { state: 'ready', deadline: new Date(5000), players: [{ id: A }, { id: B }] };
    assert.equal(canAbortRoom(room, 4999), true);
    assert.equal(canAbortRoom(room, 5000), false);
    assert.equal(canAbortRoom({ ...room, state: 'baseline' }, 4999), true);
    assert.equal(canAbortRoom({ ...room, state: 'battle' }, 4999), false);
    assert.deepEqual(roomAbortVote(room, A, true), { votes: [A], unanimous: false });
    const requested = { ...room, abortVotes: [A] };
    assert.deepEqual(roomAbortVote(requested, A, true), { votes: [A], unanimous: false });
    assert.deepEqual(roomAbortVote(requested, A, false), { votes: [], unanimous: false });
    assert.deepEqual(roomAbortVote(requested, B, true), { votes: [A, B], unanimous: true });
    assert.throws(() => roomAbortVote(requested, C, true), { status: 404 });
    assert.equal(roomChatText('  Hey! 😀  '), 'Hey! 😀');
    for (const invalid of ['', 'a'.repeat(301), 'line\nbreak']) assert.throws(() => roomChatText(invalid), { code: 'INVALID_ROOM_MESSAGE' });
});

const users = { [A]: 'admin', [B]: 'tester', [C]: 'ordinary' };
const User = { findById: id => ({ select: () => ({ lean: async () => users[id] ? { _id: id, username: users[id] } : null }) }),
    findOne: ({ username }) => User.findById(Object.keys(users).find(id => users[id] === username)) };
const isAdmin = user => user.username === 'admin';
const authenticateToken = (req, res, next) => { req.user = { id: req.headers.authorization?.split(' ')[1] }; next(); };
const limiter = () => (_req, _res, next) => next();

async function withHttp(service, run) {
    const app = express(); app.use(express.json());
    service.registerRoutes(app, { authenticateToken, rateLimit: limiter });
    const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
    const url = `http://127.0.0.1:${server.address().port}/api/external-games`;
    const call = (id, path, method = 'GET', body) => fetch(url + path, { method,
        headers: { ...(id ? { Authorization: `Bearer ${id}` } : {}), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    try { return await run(call); } finally { await new Promise(resolve => server.close(resolve)); }
}

test('direct API denies guests, ordinary users, tester admin calls and stake requests before touching the DB', async () => {
    const service = createExternalGames({ User, isAdmin, env, connection: { readyState: 1, db: { collection: name => {
        assert.equal(name, 'external_game_access'); return { findOne: async () => null };
    } } } });
    await withHttp(service, async call => {
        for (const id of [null, C]) for (const [path, method] of [['/state', 'GET'], ['/profile', 'POST'], ['/link', 'POST'], ['/queue', 'POST'], ['/matches/any/ready', 'POST'], ['/admin', 'GET']]) {
            assert.equal((await call(id, path, method)).status, 404);
        }
        assert.equal((await call(B, '/admin')).status, 404);
        assert.equal((await call(B, '/admin/pause', 'POST', { paused: true })).status, 404);
        assert.equal((await call(B, '/admin/access', 'POST', { username: 'ordinary', active: true })).status, 404);
        assert.equal((await call(A, '/queue', 'POST', { entry: 'sol', amount: 2 })).status, 403);
    });
});

test('admin grants and revokes access without giving the tester admin privileges', async () => {
    const settings = { paused: false };
    const grants = new Map(), events = [];
    const collections = {
        external_game_seats: { findOne: async () => null, deleteOne: async () => {} },
        external_game_control: { updateOne: async () => {}, findOne: async () => settings, findOneAndUpdate: async () => settings },
        external_game_access: { findOne: async ({ _id }) => grants.get(_id), countDocuments: async () => grants.size,
            updateOne: async ({ _id }, { $set }) => grants.set(_id, $set) },
        external_game_audit: { insertOne: async event => events.push(event) },
    };
    const db = { collection: name => ({ createIndex: async () => {}, ...collections[name] }) };
    const connection = { db, readyState: 1, getClient: () => ({ withSession: fn => fn({ withTransaction: work => work() }) }) };
    const service = createExternalGames({ User, isAdmin, env: { ...env, EXTERNAL_GAMES_TESTER_IDS: '' }, connection, clock: () => dates.start });
    await withHttp(service, async call => {
        assert.equal(await service.hasAccess(B, false), false);
        assert.equal((await call(B, '/admin/access', 'POST', { username: 'tester', active: true })).status, 404);
        assert.equal((await call(A, '/admin/access', 'POST', { username: 'tester', active: true })).status, 200);
        assert.equal(await service.hasAccess(B, false), true);
        assert.equal((await service.identity(B)).admin, false);
        assert.equal((await call(B, '/admin/access')).status, 404);
        assert.equal((await call(A, '/admin/access', 'POST', { userId: B, active: false })).status, 200);
        assert.equal(await service.hasAccess(B, false), false);
        assert.deepEqual(events.map(evt => evt.event), ['tester_approved', 'tester_revoked']);
    });
});

test('public Free Demo uses public tags without tokens or permanent tag claims and still rejects SOL', async () => {
    const stored = new Map(), queued = new Map();
    const privateLink = { active: true, profile: { tag: c } };
    const settings = { paused: false };
    const emptyCursor = () => ({ sort() { return this; }, limit() { return this; }, toArray: async () => [] });
    const collections = {
        external_game_links: { findOne: async ({ _id }) => _id === A ? privateLink : null },
        external_game_public_links: { findOne: async ({ _id }) => stored.get(_id), updateOne: async ({ _id }, { $set }) => stored.set(_id, $set) },
        external_game_seats: { findOne: async ({ _id }) => queued.get(_id), insertOne: async row => queued.set(row._id, row), find: emptyCursor },
        external_game_matches: { countDocuments: async () => 0, find: emptyCursor, findOne: async () => null },
        external_game_control: { updateOne: async () => {}, findOneAndUpdate: async () => settings },
        external_game_access: { findOne: async ({ _id }) => _id === B ? { active: false } : null },
        external_game_audit: { insertOne: async event => assert.equal(event.token, undefined) },
    };
    const db = { collection: name => ({ createIndex: async () => {}, ...collections[name] }) };
    const connection = { db, readyState: 1, getClient: () => ({ withSession: fn => fn({ withTransaction: work => work() }) }) };
    const adapter = { health: () => ({ configured: true }), profile: async tag => ({ tag }) };
    const service = createExternalGames({ User, isAdmin, env: publicEnv, connection, adapter });
    await withHttp(service, async call => {
        assert.equal(await service.hasAccess(C, false), true);
        assert.equal(await service.hasAccess(B, false), false);
        assert.equal((await call(null, '/profile', 'POST', { tag: c })).status, 404);
        assert.equal((await call(C, '/admin')).status, 404);
        assert.equal((await call(C, '/queue', 'POST', { entry: 'sol' })).status, 403);
        assert.equal((await call(C, '/queue', 'POST', { entry: 'free' })).status, 409);
        await service.enqueue(await service.identity(A), 'free');
        assert.equal(queued.get(A).profile.tag, c); // reuse private link without relinking
        assert.equal((await call(C, '/link', 'POST', { tag: c })).status, 200);
        assert.equal((await call(C, '/unlink', 'POST', {})).status, 200);
        assert.equal(stored.get(C).active, false);
        assert.equal((await call(C, '/link', 'POST', { tag: a })).status, 200);
        await service.enqueue(await service.identity(C), 'free');
        assert.equal(queued.get(C).profile.tag, a);
        assert.equal(privateLink.active, true);
    });
    queued.delete(C);
    let enoughSol = false;
    const paidService = createExternalGames({ User, isAdmin, env: publicEnv, connection, adapter,
        payments: { admissionEnabled: true, tiers: [2], quoteTiers: () => [{ stakeUsd: 2, ...quoteClashStake(20_000_000) }],
            hasStakeBalance: async (_id, lamports) => lamports === 20_000_000 && enoughSol } });
    await assert.rejects(paidService.enqueue(await paidService.identity(C), 'sol', 'triple-draft', 2), { status: 409 });
    assert.equal(queued.has(C), false);
    enoughSol = true;
    await paidService.enqueue(await paidService.identity(C), 'sol', 'triple-draft', 2);
    assert.equal(queued.get(C).stakeUsd, 2);
    assert.equal(queued.get(C).stakeLamports, 20_000_000, 'ordinary public account can queue without a second approval or token');
});

test('paid rooms require two confirmed stakes and automatically settle only a verified result', async () => {
    let now = dates.start;
    const id = '00000000-0000-4000-8000-000000000001';
    const quote = quoteClashStake(10_000_000, 800);
    const match = { _id: id, entry: 'sol', state: 'ready', quote, players: [{ id: B, tag: b }, { id: C, tag: c }], joined: [], ready: [], audit: [],
        paid: { autoFund: true, funding: {}, escrow: 'escrow', feePayer: 'fees', vault: 'vault', closed: false, nextCheck: new Date(now) }, deadline: new Date(now + 600_000) };
    const settings = { paused: false };
    const set = (doc, path, value) => {
        const keys = path.split('.'), field = keys.pop();
        const container = keys.reduce((record, key) => (record[key] ??= {}), doc);
        container[field] = value;
    };
    const matches = {
        find: () => ({ sort() { return this; }, limit() { return this; }, toArray: async () => [] }),
        aggregate: () => ({ toArray: async () => [] }),
        findOne: async filter => filter['players.id'] && !match.players.some(p => p.id === filter['players.id']) ? null : structuredClone(match),
        findOneAndUpdate: async (filter, update) => {
            if (filter['paid.status'] === 'awaiting_review') {
                if (match.paid.closed || match.paid.status !== 'awaiting_review' || match.paid.decision != null) return null;
                await matches.updateOne(filter, update);
                return structuredClone(match);
            }
            if (filter.entry !== 'sol' || match.paid.closed || +match.paid.nextCheck > +filter['paid.nextCheck'].$lte) return null;
            await matches.updateOne(filter, update);
            return structuredClone(match);
        },
        updateOne: async (_filter, update) => {
            for (const [path, value] of Object.entries(update.$set || {})) set(match, path, value);
            if (update.$addToSet?.joined && !match.joined.includes(update.$addToSet.joined)) match.joined.push(update.$addToSet.joined);
        },
        replaceOne: async (_filter, next) => Object.assign(match, next),
    };
    const collections = {
        external_game_access: { findOne: async () => null }, external_game_links: { findOne: async () => null },
        external_game_public_links: { findOne: async ({ _id }) => ({ active: true, profile: { tag: _id === B ? b : c } }) },
        external_game_matches: matches, external_game_seats: { findOne: async () => null },
        external_game_control: { updateOne: async () => {}, findOne: async () => settings, findOneAndUpdate: async () => settings },
        external_game_audit: { insertOne: async () => {} },
    };
    const db = { collection: name => ({ createIndex: async () => {}, ...collections[name] }) };
    const connection = { db, readyState: 1, getClient: () => ({ withSession: fn => fn({ withTransaction: work => work() }) }) };
    let planned = null;
    const payments = { admissionEnabled: true, tiers: [2], quoteTiers: () => [{ stakeUsd: 2, ...quote }],
        escrowAddress: 'escrow', feePayerAddress: 'fees', platformVault: 'vault',
        prepareFunding: async (_match, playerId) => ({ state: 'pending', intent: { playerId, source: playerId }, wire: 'NEVER_EXPOSE' }),
        reconcileFunding: async attempt => ({ state: 'confirmed', hold: { matchId: id, playerId: attempt.intent.playerId, state: 'confirmed', amountLamports: quote.stakeLamports } }),
        disbursement: () => ({ prepare: async input => {
            planned = input;
            return { _id: id, transfers: [{ kind: 'winner', amountLamports: 18_395_000 }], networkFeeLamports: 5000 };
        }, reconcile: async () => ({ status: 'settled', signature: 'fixture-signature' }) }),
    };
    const service = createExternalGames({ connection, User, isAdmin, env: publicEnv, payments, clock: () => now, adapter: { health: () => ({ configured: true }) } });
    const room = `/matches/${id}`;
    const review = `/admin/matches/${id}/settlement`;
    await withHttp(service, async call => {
        assert.equal((await call(B, `${room}/ready`, 'POST', { accept: true })).status, 409);
        assert.equal((await call(A, `${room}/fund`, 'POST', { stakeLamports: quote.stakeLamports })).status, 404);
        assert.equal((await call(B, `${room}/join`, 'POST', { stakeLamports: 1 })).status, 409);
        assert.equal((await call(B, `${room}/join`, 'POST', { stakeLamports: quote.stakeLamports })).status, 200);
        await service.tick();
        assert.deepEqual(match.paid.funding, {}, 'only one acceptance does not start funding');
        assert.equal((await call(B, `${room}/ready`, 'POST', { accept: true })).status, 409);
        assert.equal((await call(C, `${room}/join`, 'POST', { stakeLamports: quote.stakeLamports })).status, 200);
        await service.tick();
        assert.equal(match.paid.funding[B].state, 'pending');
        assert.equal(match.paid.funding[C].state, 'pending');
        const before = await (await call(B, `/state?room=${id}`)).text();
        assert.ok(!before.includes('NEVER_EXPOSE'));
        await service.tick();
        assert.equal(match.paid.funding[B].state, 'confirmed');
        assert.equal(match.paid.funding[C].state, 'confirmed');
        assert.equal((await call(A, review, 'POST', { decision: 'payout', note: 'Not completed yet.' })).status, 409);
        const evidence = { sources: 3, fingerprint: 'verified', score: [2, 1], winnerTag: b };
        Object.assign(match, { state: 'completed', fingerprint: 'verified', evidence: [{ ...evidence, sources: 1 }],
            result: { winnerId: B, scores: { [B]: 2, [C]: 1 }, verifiedAt: new Date(now) } });
        match.paid.status = 'awaiting_review';
        now += 20_001;
        await service.tick();
        assert.equal(planned, null, 'one official log cannot move funds');
        assert.equal((await call(B, review, 'POST', { decision: 'payout', note: 'Attempt to self review.' })).status, 404);
        assert.equal((await call(A, review, 'POST', { decision: 'payout', note: 'Only one official record.' })).status, 409);

        match.evidence = [evidence, { ...evidence, fingerprint: 'rematch' }];
        now += 20_001;
        await service.tick();
        assert.equal(planned, null, 'an ambiguous rematch cannot move funds to a winner');
        match.evidence = [evidence];
        now += 20_001;
        await service.tick();
        assert.equal(planned.result.winnerId, B);
        assert.equal(match.result.settlement.amountLamports, 18_395_000);
        assert.equal(match.result.settlement.networkFeeLamports, 5000);
        assert.equal(match.paid.closed, true);
    });
});

// Opt-in actual MongoDB integration. Only a dedicated loopback replica set is
// accepted. Creates a random isolated database and drops only that database.
const mongoUri = process.env.EXTERNAL_TEST_MONGO_URI;
test('replica-set integration: linking, concurrent matchmaking, restart, replay and kill switch', { skip: !mongoUri, timeout: 45_000 }, async () => {
    assert.match(mongoUri, /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[a-zA-Z0-9_-]+$/);
    const client = await new MongoClient(mongoUri, { serverSelectionTimeoutMS: 3000 }).connect();
    const db = client.db('external_test_' + randomUUID().replaceAll('-', ''));
    const connection = { db, readyState: 1, getClient: () => client };
    let now = dates.start, logs = {};
    const provider = createClashRoyaleAdapter({ apiKey: 'fixture', clock: () => now, fetchImpl: async (url, init) => {
        assert.equal(init.method, 'GET');
        const tag = decodeURIComponent(url.match(/players\/([^/]+)/)[1]);
        if (url.endsWith('battlelog')) return json(logs[tag] || []);
        return json({ tag, name: tag, trophies: tag === a ? 13000 : 100 });
    } });
    const build = (settings = env) => createExternalGames({ connection, User, isAdmin, env: settings, clock: () => now, adapter: provider });
    const state = async (call, id) => (await call(id, '/state')).json();
    try {
        const service = build({ ...env, EXTERNAL_GAMES_TESTER_IDS: '' });
        await withHttp(service, async call => {
            const link = (id, tag) => call(id, '/link', 'POST', { tag });
            assert.equal((await link(B, b)).status, 404);
            assert.equal((await call(A, '/admin/access', 'POST', { username: 'tester', active: true })).status, 200);
            assert.equal((await link(A, '#INVALID')).status, 400);
            assert.equal((await link(A, a)).status, 200);
            assert.equal((await link(B, a)).status, 409);
            assert.equal((await link(B, b)).status, 200);
            const queue = id => call(id, '/queue', 'POST', { entry: 'free' });
            for (const response of await Promise.all([queue(A), queue(A), queue(B), queue(B)])) assert.equal(response.status, 200);
            const [left, right] = await Promise.all([state(call, A), state(call, B)]);
            assert.equal(left.match.id, right.match.id);
            const room = `/state?room=${left.match.id}`;
            assert.equal((await (await call(B, room)).json()).match.id, left.match.id);
            assert.equal((await call(C, room)).status, 404);
            assert.equal((await call(A, '/admin/access', 'POST', { username: 'ordinary', active: true })).status, 200);
            assert.equal((await call(C, room)).status, 404); // approved but not a participant
            assert.equal((await call(C, `/matches/${left.match.id}/ready`, 'POST', { accept: true })).status, 404);
            assert.equal((await call(A, '/admin/access', 'POST', { userId: B, active: false })).status, 409);
            assert.equal(await db.collection('external_game_matches').countDocuments(), 1);
            assert.equal((await link(A, a)).status, 409);
            const ready = `/matches/${left.match.id}/ready`;
            const join = `/matches/${left.match.id}/join`;
            const invite = `/matches/${left.match.id}/friend-invite`;
            const url = 'https://link.clashroyale.com/invite/friend/en?tag=P0Y&token=testonly&platform=iOS';
            assert.equal((await call(C, join, 'POST', {})).status, 404);
            assert.equal((await call(A, invite, 'POST', { url })).status, 409);
            assert.equal((await call(A, join, 'POST', {})).status, 200);
            assert.equal((await call(A, ready, 'POST', { accept: true })).status, 409);
            assert.equal((await call(A, invite, 'POST', { url })).status, 200);
            assert.equal((await (await call(B, room)).json()).match.room, undefined);
            assert.equal((await call(B, join, 'POST', {})).status, 200);
            assert.equal((await state(call, B)).match.room, undefined);
            assert.equal((await (await call(B, room)).json()).match.room.friendInvites[0].url, url);
            assert.equal((await call(C, invite, 'POST', { url })).status, 404);
            const chat = `/matches/${left.match.id}/chat`;
            assert.equal((await call(A, chat, 'POST', { text: 'Ready when you are' })).status, 200);
            assert.equal((await (await call(B, room)).json()).match.room.chat[0].text, 'Ready when you are');
            for (const response of await Promise.all([A, B].map(id => call(id, ready, 'POST', { accept: true })))) assert.equal(response.status, 200);
            assert.equal((await state(call, A)).match.state, 'baseline');
            const restarted = build();
            await restarted.tick();
            const start = `/matches/${left.match.id}/start`;
            assert.equal((await state(call, A)).match.state, 'armed');
            assert.equal((await call(C, start, 'POST', {})).status, 404);
            assert.equal((await call(A, start, 'POST', {})).status, 200);
            assert.equal((await call(A, start, 'POST', {})).status, 200);
            const armed = (await state(call, A)).match;
            assert.equal(armed.state, 'armed');
            assert.equal(armed.opensAt, undefined);
            assert.deepEqual(armed.startVotes, [A]);
            assert.equal((await call(B, start, 'POST', {})).status, 200);
            const opened = (await state(call, A)).match;
            assert.equal(opened.state, 'battle');
            assert.equal(+new Date(opened.battleUntil) - +new Date(opened.opensAt), 30 * 60_000);
            assert.equal((await call(A, ready, 'POST', { accept: false })).status, 409);
            logs = { [a]: [battle()], [b]: [] };
            now += 3 * 60_000;
            await restarted.tick();
            assert.equal((await state(call, A)).match.resultSeen, true);
            assert.equal((await state(call, A)).match.resultPending, false);
            logs[b] = [reverse()];
            now += 15_000;
            await restarted.tick();
            assert.equal((await state(call, A)).match.resultPending, true);
            now += 15_000;
            assert.ok(now < +new Date(opened.battleUntil));
            await Promise.all([service.tick(), restarted.tick()]);
            const after = await state(call, A);
            assert.equal(after.stats.wins, 1);
            assert.ok(after.history[0].players.every(player => !('playerId' in player)));
            assert.equal(after.history[0].room, undefined);
            assert.equal((await db.collection('external_game_matches').findOne({ _id: left.match.id })).friendInvites, undefined);
            assert.equal(after.match, null);
            assert.equal((await (await call(B, room)).json()).match.state, 'completed');
            assert.equal((await state(call, B)).stats.losses, 1);
            const { _id, ...completed } = await db.collection('external_game_matches').findOne({ state: 'completed' });
            await assert.rejects(db.collection('external_game_matches').insertOne({ ...completed, _id: 'replay-test' }), { code: 11000 });
            assert.equal((await call(A, '/admin/pause', 'POST', { paused: true })).status, 200);
            assert.equal((await queue(B)).status, 503);
            assert.equal(await db.collection('external_game_seats').countDocuments(), 0);
            assert.equal((await call(A, '/admin/pause', 'POST', { paused: false })).status, 200);
            await queue(A); await queue(B);
            const declined = (await state(call, A)).match;
            const abort = `/matches/${declined.id}/abort`;
            for (const id of [A, B]) assert.equal((await call(id, `/matches/${declined.id}/join`, 'POST', {})).status, 200);
            assert.equal((await call(B, abort, 'POST', { requested: true })).status, 200);
            assert.equal((await state(call, A)).match.state, 'ready');
            assert.equal((await call(A, abort, 'POST', { requested: true })).status, 200);
            assert.equal((await state(call, A)).history[0].state, 'cancelled');
            await queue(A); await queue(B);
            const expires = (await state(call, A)).match;
            assert.equal(+new Date(expires.deadline) - +new Date(expires.createdAt), 20 * 60_000);
            now += 20 * 60_000 + 1000;
            await restarted.tick();
            assert.equal((await state(call, A)).history.find(row => row.id === expires.id).state, 'expired');

            now += 1000;
            await queue(A); await queue(B);
            const next = (await state(call, A)).match;
            for (const id of [A, B]) assert.equal((await call(id, `/matches/${next.id}/join`, 'POST', {})).status, 200);
            for (const id of [A, B]) assert.equal((await call(id, `/matches/${next.id}/ready`, 'POST', { accept: true })).status, 200);
            await restarted.tick();
            for (const id of [A, B]) assert.equal((await call(id, `/matches/${next.id}/start`, 'POST', {})).status, 200);
            now += 30_000;
            const timestamp = new Date(now).toISOString().replace(/-|:/g, '');
            logs = { [a]: [battle({ battleTime: timestamp })], [b]: [reverse({ battleTime: timestamp, crowns: 3 })] };
            await restarted.tick();
            const disputed = await state(call, A);
            assert.equal(disputed.history.find(row => row.id === next.id).state, 'disputed');
            assert.equal(disputed.stats.wins, 1);
            assert.equal(disputed.match, null);
            assert.equal((await call(A, '/admin/access', 'POST', { userId: B, active: false })).status, 200);
            assert.equal((await call(B, room)).status, 404);
        });
    } finally { await db.dropDatabase(); await client.close(); }
});
