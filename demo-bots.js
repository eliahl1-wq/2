export const DEMO_NORMAL_BOT_COUNT = 30;
export const DEMO_COMPETITIVE_BOT_COUNT = 10;
export const DEMO_AMBIENT_FOOD_MULTIPLIER = 1.12;

// Never select a paid room based on a join request or a global dev flag.
export function usesDemoBots(room) {
    return room.isPersonalFreePlay === true
        && !room.isBattleRoyale && !room.isTournament && !room.isFreeTicketRoom;
}

export function demoNormalBotProfile(startingBalance, rng = Math.random) {
    // Independent category roll per spawn, never a fixed quota per room.
    const roll = rng();
    const balanceRatio = roll < 0.60 ? 0.40 + rng() * 0.50
        : roll < 0.90 ? 0.95 + rng() * 0.30
            : 1.30 + rng() * 0.45;
    return {
        dollars: Math.round(startingBalance * balanceRatio * 100) / 100,
        massRatio: Math.max(0.72, Math.min(1.45, balanceRatio)),
    };
}

export function demoCompetitiveBotBalance(startingBalance, rng = Math.random) {
    const roll = rng();
    return startingBalance * (roll < 0.60 ? 1 : roll < 0.80 ? 2 : 4);
}

const nextCashoutByRoom = new WeakMap();

export function isManagedDemoBot(room, bot) {
    return usesDemoBots(room) && bot.isBot && !bot.adminSpawned && Number.isInteger(bot.demoBotSlot);
}

export function demoCashoutTargetSol(rng = Math.random) {
    const band = rng();
    const [min, max] = band < 0.50 ? [0.9, 1.5] : band < 0.85 ? [1.5, 2.3] : [2.3, 3.3];
    return min + (max - min) * rng();
}

function cancelDemoCashout(bot) {
    bot.isCashingOut = false;
    bot.cashoutHoldActive = false;
    bot.cashoutHoldStartedAt = 0;
    bot.cashOutEndTime = 0;
}

// Cashout is a gameplay action: the normal hold/steering lock still applies,
// and a threat can interrupt it. No wallet, revenue or paid-room path is used.
export function advanceDemoBotCashout(room, bot, { mode, solPriceUsd, isUnsafe, now = Date.now(), rng = Math.random }) {
    if (!isManagedDemoBot(room, bot)) return false;
    const intent = bot.demoCashout ??= { targetSol: demoCashoutTargetSol(rng), nextCheck: now + 8000 + rng() * 12000, activeMs: 0, lastTick: now };
    const elapsed = Math.max(0, now - intent.lastTick);
    intent.lastTick = now;
    intent.activeMs += Math.min(elapsed, 250);
    if (elapsed > 5000) {
        // A paused arena doesn't spend a bot's hold time while nobody's there.
        intent.nextCheck += elapsed;
        if (bot.isCashingOut) {
            bot.cashoutHoldStartedAt += elapsed;
            bot.cashOutEndTime += elapsed;
        }
    }
    if (bot.isCashingOut) {
        if (isUnsafe()) {
            cancelDemoCashout(bot);
            intent.nextCheck = now + 1200 + rng() * 1500;
        } else if (now >= bot.cashOutEndTime) {
            return true;
        }
        return false;
    }

    if (now < intent.nextCheck) return false;
    intent.nextCheck = now + 500 + rng() * 1000;
    const wealthy = Number.isFinite(solPriceUsd) && solPriceUsd > 0
        && (bot.dollarBalance ?? bot.balance ?? 0) >= intent.targetSol * solPriceUsd;
    // In Arena, ordinary food grows the snake without adding dollars.
    // Give exceptionally large, long-lived demo snakes a rotation too.
    const matureArenaSnake = mode === 'competitive-slither'
        && intent.activeMs >= 150_000 + intent.targetSol * 60_000
        && bot.segments?.length >= 150 + intent.targetSol * 27;
    if (!wealthy && !matureArenaSnake) return false;
    let roomStarts = nextCashoutByRoom.get(room);
    if ((roomStarts?.get(mode) ?? 0) > now || isUnsafe()) return false;
    if (!roomStarts) nextCashoutByRoom.set(room, roomStarts = new Map());
    roomStarts.set(mode, now + 1100 + rng() * 1100);
    bot.isCashingOut = true;
    bot.cashoutHoldActive = true;
    bot.cashoutHoldStartedAt = now;
    bot.cashOutEndTime = now + 3000;
    return false;
}

const roomPopulations = new WeakMap();

// A cold room gets a varied starting population. Later losses are filled
// in small batches; a returning player doesn't reset the surviving bots.
export function maintainDemoBots(room, mode, bots, spawn, now = Date.now()) {
    if (!usesDemoBots(room)) return 0;
    const target = mode === 'competitive-slither' ? DEMO_COMPETITIVE_BOT_COUNT : DEMO_NORMAL_BOT_COUNT;
    let populations = roomPopulations.get(room);
    if (!populations) roomPopulations.set(room, populations = new Map());
    const state = populations.get(mode);
    const cold = !state || state.epoch !== room.startTime;
    if (!cold && now < state.nextCheck) return 0;
    populations.set(mode, { epoch: room.startTime, nextCheck: now + 750 });
    const activeSlots = new Set();
    for (const bot of bots) {
        if (bot.isBot && !bot._eliminated && !bot.disconnected && (bot.hp ?? 1) > 0) {
            activeSlots.add(bot.demoBotSlot);
        }
    }
    let spawned = 0;
    for (let slot = 0; slot < target && spawned < (cold ? target : 2); slot++) {
        if (activeSlots.has(slot)) continue;
        const bot = spawn(slot);
        if (!bot) break;
        bot.demoBotSlot = slot;
        spawned++;
    }
    return spawned;
}
