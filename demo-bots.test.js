import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceDemoBotCashout, demoCashoutTargetSol, demoCompetitiveBotBalance, demoNormalBotProfile, maintainDemoBots, usesDemoBots } from './demo-bots.js';
import { createCompetitiveSlitherAdminBot, createSlitherBot } from './slither-engine.js';
import { createSurvivPlayer, fundSurvivEntry, maintainSurvivDemoBots, processSurvivRoom } from './surviv-engine.js';

test('the population policy only applies to isolated Free Demo rooms', () => {
    for (const room of [{}, { isSandbox: true }, { isFreeTicketRoom: true },
        { isPersonalFreePlay: true, isBattleRoyale: true },
        { isPersonalFreePlay: true, isTournament: true },
        { isPersonalFreePlay: true, isFreeTicketRoom: true }]) {
        assert.equal(usesDemoBots(room), false);
        assert.equal(maintainDemoBots(room, 'agar', [], () => assert.fail('spawned outside demo')), 0);
    }
});

test('Agar and Slither keep independent demo populations, preserve survivors, and refill gradually', () => {
    const room = { isPersonalFreePlay: true, startTime: 1 };
    const agar = [], slither = [];
    const maintain = (mode, bots, now) => maintainDemoBots(room, mode, bots, () => {
        const bot = { isBot: true, dollarBalance: 1 };
        bots.push(bot);
        return bot;
    }, now);
    assert.equal(maintain('agar', agar, 1000), 30);
    assert.equal(slither.length, 0);
    assert.equal(maintain('slither', slither, 1500), 30);
    const survivor = agar[3];
    survivor.dollarBalance = 9;
    agar.splice(0, 3);
    assert.equal(maintain('agar', agar, 1600), 0);
    assert.equal(maintain('agar', agar, 300_000), 2);
    assert.equal(maintain('agar', agar, 301_000), 1);
    assert.equal(agar.length, 30);
    assert.equal(new Set(agar.map(bot => bot.demoBotSlot)).size, 30);
    assert.ok(agar.includes(survivor));
    assert.equal(survivor.dollarBalance, 9);
    assert.equal(maintain('agar', agar, 900_000), 0);
    room.startTime = 2;
    agar.length = 0;
    assert.equal(maintain('agar', agar, 900_100), 30);
});

test('normal balances use independent bounded rolls, not slot quotas', () => {
    for (const rng of [() => 0, () => 0.599, () => 0.60, () => 0.899, () => 0.90, () => 0.999]) {
        const profiles = Array.from({ length: 30 }, () => demoNormalBotProfile(2, rng));
        assert.equal(new Set(profiles.map(profile => profile.dollars)).size, 1);
        assert.ok(profiles.every(profile => profile.dollars >= 0.8 && profile.dollars <= 3.5));
    }
    {
        const lowProfile = demoNormalBotProfile(2, () => 0);
        const highProfile = demoNormalBotProfile(2, () => 0.999);
        const room = { entryFeeUsd: 10, players: [], slitherBots: [] };
        const low = createSlitherBot(room, lowProfile.dollars, lowProfile);
        const high = createSlitherBot(room, highProfile.dollars, highProfile);
        assert.ok(low.balance < high.balance);
        assert.ok(low.segments.length < high.segments.length);
        assert.ok(low.dollarBalance < high.dollarBalance);
    }
});

test('demo cashout thresholds span different SOL bands and ignore paid or manually spawned bots', () => {
    for (const [roll, min, max] of [[0, 0.9, 1.5], [0.5, 1.5, 2.3], [0.9, 2.3, 3.3]]) {
        const values = [roll, 0.8];
        const target = demoCashoutTargetSol(() => values.shift());
        assert.ok(target > min && target < max);
    }
    const options = { mode: 'agar', solPriceUsd: 100, isUnsafe: () => assert.fail('unchecked bot consulted threat model') };
    const room = { isPersonalFreePlay: true };
    assert.equal(advanceDemoBotCashout({}, { isBot: true, demoBotSlot: 0 }, options), false);
    assert.equal(advanceDemoBotCashout(room, { isBot: true, demoBotSlot: 0, adminSpawned: true }, options), false);
    assert.equal(advanceDemoBotCashout(room, { isBot: true }, options), false);
});

test('a demo bot needs enough SOL, staggers starts, cancels for danger and pauses when the room sleeps', () => {
    const room = { isPersonalFreePlay: true };
    const first = { isBot: true, demoBotSlot: 0, dollarBalance: 80 };
    const second = { isBot: true, demoBotSlot: 1, dollarBalance: 100 };
    let unsafe = false;
    const act = (bot, now) => advanceDemoBotCashout(room, bot, { mode: 'agar', solPriceUsd: 100, now, isUnsafe: () => unsafe, rng: () => 0 });
    for (let now = 0; now <= 8000; now += 1000) act(first, now);
    assert.equal(first.cashoutHoldActive, undefined);
    first.dollarBalance = 100;
    act(first, 8500);
    assert.equal(first.cashOutEndTime, 11_500);

    act(second, 8500);
    Object.assign(second.demoCashout, { nextCheck: 8500 });
    act(second, 8500);
    assert.equal(second.cashoutHoldActive, undefined, 'a room does not start simultaneous holds');
    unsafe = true;
    act(first, 9000);
    assert.equal(first.isCashingOut, false);
    unsafe = false;
    act(second, 10_000);
    assert.equal(second.cashOutEndTime, 13_000);
    assert.equal(act(second, 30_000), false, 'a sleeping room did not finish the hold');
    assert.equal(second.cashOutEndTime, 33_000);
    assert.equal(act(second, 33_000), true);
});

test('competitive independently rolls 60/20/20 without changing snake size', () => {
    for (const [roll, expected] of [[0, 5], [0.599999, 5], [0.60, 10], [0.799999, 10], [0.80, 20], [0.999999, 20]]) {
        assert.equal(demoCompetitiveBotBalance(5, () => roll), expected);
    }
    const counts = { 5: 0, 10: 0, 20: 0 };
    for (let i = 0; i < 1000; i++) {
        counts[demoCompetitiveBotBalance(5, () => (i + 0.5) / 1000)]++;
    }
    assert.deepEqual(counts, { 5: 600, 10: 200, 20: 200 });
    const room = { entryFeeUsd: 5, players: [], isPersonalFreePlay: true };
    assert.equal(maintainDemoBots(room, 'competitive-slither', room.players, slot => {
        const bot = createCompetitiveSlitherAdminBot(room, 5000, null, null, demoCompetitiveBotBalance(5, () => 0.5));
        room.players.push(bot);
        return bot;
    }), 10);
    assert.deepEqual(room.players.map(bot => bot.dollarBalance), Array(10).fill(5));
    assert.equal(new Set(room.players.map(bot => bot.segments.length)).size, 1);
    assert.ok(room.players.every(bot => bot.balance === 1 && bot.isBot && !bot.adminSpawned));
});

test('Surviv demo entries fund only the player and map; active ticks populate the room', () => {
    const makeRoom = () => ({
        entryFeeUsd: 5, players: [], bots: [], loot: [], bullets: [],
        obstacles: [], spawnPoints: [], lootPoolBalance: 0, isPersonalFreePlay: true,
        startTime: Date.now(),
    });
    const room = makeRoom();
    const player = createSurvivPlayer('demo-human', 'demo-account', 'Player', '#ffffff', room);
    assert.deepEqual(fundSurvivEntry(room, player, 20), { total: 20, player: 1, bot: 0, map: 19 });
    assert.equal(room.bots.length, 0);
    room.players.push(player);
    const resetAt = Date.now() + 3_600_000;
    const state = processSurvivRoom(room, { to: () => ({ emit() {} }) }, resetAt);
    assert.equal(state.aliveCount, 31);
    assert.equal(room.bots.length, 30);
    assert.ok(room.bots.every(bot => bot.dollarBalance >= 0.4 && bot.dollarBalance <= 1.75));
    assert.equal(maintainSurvivDemoBots(makeRoom(), Date.now(), { fullyClosed: true }), 0);
    const paid = { ...makeRoom(), isPersonalFreePlay: false };
    assert.deepEqual(fundSurvivEntry(paid, { ...player, _survivEntryAllocated: false }, 5),
        { total: 5, player: 1, bot: 1, map: 3 });
});
