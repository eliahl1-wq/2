export const DEMO_NORMAL_BOT_COUNT = 30;
export const DEMO_COMPETITIVE_BOT_COUNT = 10;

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
