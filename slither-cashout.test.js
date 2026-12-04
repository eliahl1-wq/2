import test from 'node:test';
import assert from 'node:assert/strict';
import { maintainDemoBots } from './demo-bots.js';
import {
    createSegments,
    processSlitherRoom,
    processCompetitiveSlitherRoom,
    runSlitherBotAI,
    runCompetitiveSlitherBotAI,
    flushSlitherBoostReserve,
    trimSlitherBots,
    syncSlitherFood,
    SLITHER,
} from './slither-engine.js';

const io = { to: () => ({ emit() {} }) };

function makeSnake(mode, isBot, overrides = {}) {
    return {
        id: 'snake', username: 'Test', mode, isBot, color: '#fff',
        entryFeeUsd: 10, balance: 4, dollarBalance: 4, fam: 0,
        x: 0, y: 0, angle: 0, inputDx: 0, inputDy: 1, boost: true,
        targetX: 0, targetY: 500, segments: createSegments(0, 0, 4, 0),
        ...overrides,
    };
}

function makeRoom(snake) {
    return {
        id: 'cashout-test', entryFeeUsd: 10, isSandbox: true, sandboxBotAi: true,
        players: snake.mode === 'slither' && snake.isBot ? [] : [snake],
        slitherBots: snake.mode === 'slither' && snake.isBot ? [snake] : [],
        slitherFood: [], foodPoolBalance: 0, aiBudgetBalance: 0,
    };
}

function tick(room, mode) {
    if (mode === 'slither') return processSlitherRoom(room, io, null);
    return processCompetitiveSlitherRoom(room, io, null, null, Date.now() + 600000);
}

for (const mode of ['slither', 'competitive-slither']) {
    test(`${mode}: demo bots exit via cashout, never change owner profit, and their slot refills`, t => {
        let now = 100_000;
        t.mock.method(Date, 'now', () => now);
        const snake = makeSnake(mode, true, { demoBotSlot: 0, dollarBalance: 115,
            demoCashout: { targetSol: 1, nextCheck: 0, activeMs: 20000, lastTick: now } });
        const room = { ...makeRoom(snake), isSandbox: false, isPersonalFreePlay: true, ownerBalance: 7, startTime: now };
        const run = () => mode === 'slither' ? processSlitherRoom(room, io, null, null, 100)
            : processCompetitiveSlitherRoom(room, io, null, null, now + 600_000, 100);
        run();
        assert.equal(snake.cashoutHoldActive, true);
        assert.equal(snake.boost, false);
        now += 3000;
        run();
        const bots = mode === 'slither' ? room.slitherBots : room.players;
        assert.equal(bots.includes(snake), false);
        assert.equal(room.slitherFood.length, 0, 'cashout does not produce a death trail');
        assert.equal(room.ownerBalance, 7);
        assert.equal(room.foodPoolBalance, mode === 'slither' ? 115 : 0);
        maintainDemoBots(room, mode, bots, () => { const replacement = { isBot: true }; bots.push(replacement); return replacement; }, now);
        assert.ok(bots.some(bot => bot.demoBotSlot === 0));
    });
}

test('a large normal demo snake leaves a bounded trail without deleting food or losing value', () => {
    const edge = SLITHER.worldHalf + 100;
    const snake = makeSnake('slither', false, { balance: 150, dollarBalance: 115, boost: false,
        x: edge, segments: createSegments(edge, 0, 150, 0) });
    const room = { ...makeRoom(snake), isSandbox: false, isPersonalFreePlay: true };
    const ambient = { id: 'existing-food', x: 0, y: 0, dollarValue: 1, balance: 1 };
    room.slitherFood.push(ambient);
    processSlitherRoom(room, io, null, null, 100);
    assert.ok(room.slitherFood.includes(ambient));
    const deaths = room.slitherFood.filter(f => f.deathDrop);
    assert.equal(deaths.length, 320);
    assert.ok(Math.abs(deaths.reduce((sum, f) => sum + f.dollarValue, 0) - 115) < 1e-8);
    assert.ok(deaths.at(-1).x < deaths[0].x, 'loot reaches the tail');
});

for (const mode of ['slither', 'competitive-slither']) {
    for (const isBot of [false, true]) {
        for (const flag of ['cashoutHoldActive', 'isCashingOut']) {
            test(`${mode}: ${isBot ? 'bot' : 'human'} ${flag} locks heading/boost but keeps forward movement`, () => {
                const snake = makeSnake(mode, isBot, { [flag]: true });
                const room = makeRoom(snake);
                const initialMass = snake.balance;
                const initialDollars = snake.dollarBalance;
                for (let i = 0; i < 8; i++) {
                    // Stale input cannot bypass the authoritative physics lock.
                    snake.inputDx = -1;
                    snake.inputDy = 1;
                    snake.boost = true;
                    tick(room, mode);
                    assert.equal(snake.angle, 0);
                    assert.equal(snake.boost, false);
                    assert.equal(snake.y, 0);
                }
                assert.ok(snake.x > 0, 'cashout must not freeze the snake in place');
                assert.equal(snake.balance, initialMass, 'no hidden boost mass loss');
                assert.equal(snake.dollarBalance, initialDollars);
                assert.equal(room.slitherFood.length, 0, 'no boost pellets');

                snake[flag] = false;
                snake.inputDx = 0;
                snake.inputDy = 1;
                snake.boost = true;
                tick(room, mode);
                assert.notEqual(snake.angle, 0, 'steering resumes after cancellation');
                if (!isBot) assert.ok(snake.balance < initialMass, 'boost resumes for new input');
            });
        }
    }

    test(`${mode}: bot cashout guard runs before AI decisions, including boundary avoidance`, () => {
        const snake = makeSnake(mode, true, { isCashingOut: true });
        const input = [snake.inputDx, snake.inputDy];
        if (mode === 'slither') {
            runSlitherBotAI(snake, [{ entity: snake }], [], null, makeRoom(snake));
        } else {
            runCompetitiveSlitherBotAI(snake, [{ entity: snake }], [], 1, [], new Set());
        }
        assert.notDeepEqual([snake.inputDx, snake.inputDy], input);
        assert.equal(snake.inputDx, 1);
        assert.equal(snake.inputDy, 0);
        assert.equal(snake.boost, false);
        assert.equal(snake.targetY, 500, 'AI must not choose a new target while holding');
    });
}

test('normal Slither bot starts the same three-second hold and clears it before fleeing', (t) => {
    t.mock.method(Date, 'now', () => 100000);
    const previousFreePlay = process.env.DEV_FREE_PLAY;
    process.env.DEV_FREE_PLAY = 'false';
    t.after(() => {
        if (previousFreePlay === undefined) delete process.env.DEV_FREE_PLAY;
        else process.env.DEV_FREE_PLAY = previousFreePlay;
    });
    const snake = makeSnake('slither', true, { cashOutThreshold: 3 });
    const room = { ...makeRoom(snake), isSandbox: false };
    tick(room, 'slither');
    assert.equal(snake.isCashingOut, true);
    assert.equal(snake.cashoutHoldActive, true);
    assert.equal(snake.cashoutHoldStartedAt, 100000);
    assert.equal(snake.cashOutEndTime, 103000);
    assert.equal(snake.angle, 0);
    assert.equal(snake.boost, false);

    const threat = makeSnake('slither', false, {
        id: 'threat', x: 0, y: 150, dollarBalance: 8,
        segments: createSegments(0, 150, 4, 0),
    });
    room.players.push(threat);
    tick(room, 'slither');
    assert.equal(snake.isCashingOut, false);
    assert.equal(snake.cashoutHoldActive, false);
    assert.equal(snake.cashoutHoldStartedAt, 0);
    assert.equal(snake.cashOutEndTime, 0);
    assert.equal(snake.cashOutRetryAt, 101500);
    assert.notEqual(snake.angle, 0, 'AI can steer only after canceling the hold');
});

test('only manually admin-spawned Slither bots skip automatic cashout', (t) => {
    t.mock.method(Date, 'now', () => 100000);
    const previous = process.env.DEV_FREE_PLAY;
    process.env.DEV_FREE_PLAY = 'false';
    t.after(() => {
        if (previous === undefined) delete process.env.DEV_FREE_PLAY;
        else process.env.DEV_FREE_PLAY = previous;
    });
    for (const adminSpawned of [false, true]) {
        const snake = makeSnake('slither', true, { adminSpawned, cashOutThreshold: 3 });
        const room = { ...makeRoom(snake), isSandbox: false };
        tick(room, 'slither');
        assert.equal(!!snake.isCashingOut, !adminSpawned);
        assert.equal(!!snake.cashoutHoldActive, !adminSpawned);
    }
});

test('Slither cashout does not grant immunity from the arena boundary', () => {
    const snake = makeSnake('competitive-slither', true, {
        cashoutHoldActive: true, dollarBalance: 0,
        segments: createSegments(SLITHER.worldHalf, 0, 4, 0),
    });
    const room = makeRoom(snake);
    tick(room, snake.mode);
    assert.equal(room.players.length, 0);
});

test('normal Slither boost recycles exactly the value removed from the snake', () => {
    const snake = makeSnake('slither', false, { boost: true });
    const room = { ...makeRoom(snake), isSandbox: false };
    const initialUsd = snake.dollarBalance;
    for (let i = 0; i < 80; i++) {
        snake.boost = true;
        tick(room, 'slither');
        const liveUsd = snake.dollarBalance
            + (snake._boostDollarAcc || 0)
            + room.foodPoolBalance
            + room.slitherFood.reduce((sum, food) => sum + (food.dollarValue || 0), 0);
        assert.ok(Math.abs(liveUsd - initialUsd) < 1e-9, `tick ${i} changed funded value`);
    }
});

test('normal Slither boost reserve cannot be spent by the ambient food pool', () => {
    const snake = makeSnake('slither', false, { boost: true });
    const room = { ...makeRoom(snake), isSandbox: false };
    tick(room, 'slither');
    assert.ok((snake._boostDollarAcc || 0) > 0);
    assert.equal(room.foodPoolBalance, 0);

    const reserved = snake._boostDollarAcc;
    assert.equal(flushSlitherBoostReserve(room, snake), reserved);
    assert.equal(snake._boostDollarAcc, 0);
    assert.equal(room.foodPoolBalance, reserved);
});

test('trimming a Slither bot books its full current value as owner profit', () => {
    const room = {
        slitherBots: [{ id: 'grown', dollarBalance: 1.75, botStake: 1, adminSpawned: false }],
        aiBudgetBalance: 0,
        ownerBalance: 0,
    };
    trimSlitherBots(room, 0);
    assert.equal(room.slitherBots.length, 0);
    assert.equal(room.aiBudgetBalance, 0);
    assert.equal(room.ownerBalance, 1.75);
});

test('normal Slither bot cashout books the full bot value as owner profit', (t) => {
    t.mock.method(Date, 'now', () => 100000);
    const previousFreePlay = process.env.DEV_FREE_PLAY;
    process.env.DEV_FREE_PLAY = 'false';
    t.after(() => {
        if (previousFreePlay === undefined) delete process.env.DEV_FREE_PLAY;
        else process.env.DEV_FREE_PLAY = previousFreePlay;
    });
    const snake = makeSnake('slither', true, {
        dollarBalance: 1.75,
        isCashingOut: true,
        cashoutHoldActive: true,
        cashOutEndTime: 99999,
    });
    const room = { ...makeRoom(snake), isSandbox: false, ownerBalance: 0 };
    tick(room, 'slither');
    assert.equal(room.slitherBots.length, 0);
    assert.equal(room.foodPoolBalance, 0);
    assert.equal(room.aiBudgetBalance, 0);
    assert.equal(room.ownerBalance, 1.75);
});

test('clearing zero-dollar boost food never converts visual mass into USD', () => {
    const room = {
        players: [],
        spectators: [],
        slitherFood: [{ id: 'visual-only', balance: 0.02, dollarValue: 0 }],
        foodPoolBalance: 1,
    };
    syncSlitherFood(room, 0.02, 1, 0);
    assert.equal(room.slitherFood.length, 0);
    assert.equal(room.foodPoolBalance, 1);
});
