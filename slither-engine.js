import * as util from './utils.js';
import { slitherDropTint, tintHue } from './slither-drop-colors.js';
import { emitGameKill } from './game-social.js';
import { emitGameSnapshot, isGameTransportReady, packSlitherSnake, usesCompactSlitherSnapshots } from './game-network.js';
import {
    getEconomy,
    DEFAULT_ENTRY_FEE,
    wealthTaxDecayAmount,
    getCompetitiveEconomy,
    cappedAmbientFoodTarget,
} from './economy.js';
import {
    FREE_TICKET_MAX_BOTS_PER_MODE,
    getFreeTicketBotTarget,
} from './free-ticket-bots.js';
import { getFundedBotSpawnCount } from './funded-bots.js';
import { advanceDemoBotCashout, DEMO_AMBIENT_FOOD_MULTIPLIER, isManagedDemoBot, usesDemoBots } from './demo-bots.js';
import { ageDemoDeathFood, demoDeathPelletCount, demoDropExpiry } from './demo-food.js';
import { getArenaResetZone, isResetZoneLethal, RESET_ZONE_DURATION_MS, sampleZoneSpawn,
    isInsideSpawnZone, NO_SAFE_SPAWN_MESSAGE } from './arena-reset-zone.js';

export const SLITHER = {
    // A 2400-radius circle is approximately half the playable area of the old
    // 6000x6000 square while still leaving enough room for long snakes.
    worldHalf: 2400,
    speedReferenceHalf: 3000,
    // Slither.io protocol reference (ClitherProject Protocol v11, scaled to our arena)
    slitherGameRadius: 21600,
    spawnSegments: 12,
    maxSegments: 1200,
    segmentsPerCent: 0.125,
    // Length comes mainly from more body points. Spacing stays bounded while
    // width continues logarithmically, including after the point budget fills.
    maxScale: 1.65,
    scaleDivisor: 106,
    radiusScaleDivisor: 90,
    radiusGrowthLogFactor: 0.59,
    spacingGrowthFactor: 0.32,
    baseRadius: 6.2,
    segmentSepFactor: 3.6,
    nsp1: 5.39,
    nsp2: 0.4,
    nsp3: 14,
    slitherTickRate: 125,
    serverTickRate: 40,
    speedMultiplier: 1.2,
    turnRate: 9.0,
    maxInput: 4,
    boostMultiplier: 1.55,
    boostCostPerTick: 0.00125, // $0.05/s at 40Hz
    foodRadius: 2.0,
    /** Extra pickup generosity — mouth point + swept path (see food pickup helpers). */
    foodPickupReachMult: 1.55,
    foodPickupReachPad: 14,
    foodMouthForward: 0.8,
    segmentSpacing: 6,
    baseSegments: 12,
    segmentsPerCentLegacy: 0.1,
    foodBlobValue: 0.04, // legacy doc; use getEconomy(entryFee).foodBlobValue per room
    botStartBalance: 2.0,
    botMaxBalance: 500.0,
    // Fast human-like reactions. Decisions are intentionally not made every
    // 25 ms server tick, which made several bots move in perfect lockstep.
    botReactionMinMs: 115,
    botReactionMaxMs: 190,
    viewRange: 520,
    minimapRange: 1050,
    minimapThreatRange: 1700,
    selfCollisionSkip: 4,
    // The lethal body core is slightly narrower than the rendered snake.
    bodyCollisionScale: 0.75,
    headCollisionScale: 0.81,
    // The renderer trails the authoritative server head by roughly one movement
    // step. Pull only the forward-facing edge inward so the nose visually
    // reaches a body before the server declares a hit; side collisions stay firm.
    headFrontCollisionInsetScale: 0.28,
    // Ignore body points still visually inside the head/neck.
    lethalBodyStartRadius: 1.8,
};

// Agar arena is 18000×18000 — scale food count so Slither has the same visual density
const AGAR_WORLD_SIDE = 6000;

// Agar bot AI ranges (px in 18000 world) — scaled for slither arena
const AGAR_BOT_THREAT_RANGE = 800;
const AGAR_BOT_PREY_RANGE = 500;
const AGAR_BOT_FOOD_RANGE = 500;
const AGAR_BOT_FLEE_DISTANCE = 500;
const BOT_FOOD_SCAN_MIN_MS = 280;
const BOT_FOOD_SCAN_MAX_MS = 460;

function slitherFoodDensityScale() {
    const slitherSide = SLITHER.worldHalf * 2;
    return (slitherSide * slitherSide) / (AGAR_WORLD_SIDE * AGAR_WORLD_SIDE);
}

function scaleAgarBotDistance(agarDistance) {
    const worldScale = (SLITHER.worldHalf * 2) / AGAR_WORLD_SIDE;
    return Math.max(
        SLITHER.viewRange * (agarDistance / AGAR_BOT_THREAT_RANGE),
        agarDistance * worldScale,
    );
}

function slitherFoodDollarValue(f) {
    // Explicit zero is real: boost can create visual-mass pellets after the
    // snake's USD balance reaches its floor. Falling back to mass here minted
    // USD when those pellets were trimmed or cleared.
    if (f.dollarValue != null) return Math.max(0, Number(f.dollarValue) || 0);
    return Math.max(0, Number(f.balance) || 0);
}

const isAmbientSlitherFood = f => !f.golden && !f.deathDrop && !f.adminSpawned;

function getSlitherFoodValue(room) {
    const demo = usesDemoBots(room);
    return room.slitherFood.reduce((sum, f) => sum + (demo && f.deathDrop ? 0 : slitherFoodDollarValue(f)), 0);
}

function clearSlitherFood(room) {
    for (const f of room.slitherFood) {
        room.foodPoolBalance += slitherFoodDollarValue(f);
    }
    room.slitherFood.length = 0;
}

export function trimSlitherFood(room, targetCount) {
    const protectedFood = room.slitherFood.filter(f => !isAmbientSlitherFood(f));
    const normal = room.slitherFood.filter(isAmbientSlitherFood);

    // Remove farthest pellets first so visible/nearby food stays stable
    const heads = [];
    for (const p of room.players) {
        if (p.mode === 'slither' && p.segments?.[0]) heads.push(p.segments[0]);
    }
    for (const b of room.slitherBots || []) {
        if (b.segments?.[0]) heads.push(b.segments[0]);
    }

    while (normal.length > targetCount) {
        let worstIdx = 0;
        let worstScore = -1;
        for (let i = 0; i < normal.length; i++) {
            const f = normal[i];
            let minDist = Infinity;
            for (const h of heads) {
                const d = dist(f.x, f.y, h.x, h.y);
                if (d < minDist) minDist = d;
            }
            if (minDist > worstScore) {
                worstScore = minDist;
                worstIdx = i;
            }
        }
        const removed = normal.splice(worstIdx, 1)[0];
        room.foodPoolBalance += slitherFoodDollarValue(removed);
    }
    room.slitherFood = normal.concat(protectedFood);
}

/** Trim only pool-spawned pellets when total count is high — never removes deathDrop or golden loot. */
export function enforceSlitherFoodCap(room, maxTotal = slitherFoodCap(room)) {
    if (!room.slitherFood?.length || room.slitherFood.length <= maxTotal) return;

    const demo = usesDemoBots(room);
    const protectedCount = room.slitherFood.filter(f => !isAmbientSlitherFood(f) && !(demo && f.deathDrop)).length;
    const maxNormal = Math.max(0, maxTotal - protectedCount);
    const normalCount = room.slitherFood.filter(isAmbientSlitherFood).length;
    if (normalCount > maxNormal) {
        trimSlitherFood(room, maxNormal);
    }
}

function slitherFoodCap(room) {
    return usesDemoBots(room) ? Math.ceil(MAX_SLITHER_FOOD_TOTAL * DEMO_AMBIENT_FOOD_MULTIPLIER) : MAX_SLITHER_FOOD_TOTAL;
}

function unsafeDemoSnakeCashout(snake, snakes, radius) {
    const head = snake.segments[0];
    if (!head || Math.hypot(head.x, head.y) + headRadiusForSnake(snake) + 115 >= radius) return true;
    return snakes.some(({ entity: other }) => other !== snake && other.segments?.[0]
        && dist(head.x, head.y, other.segments[0].x, other.segments[0].y) < 125);
}

function randId() {
    return Math.random().toString(36).substr(2, 9);
}

function dist(x1, y1, x2, y2) {
    const dx = x1 - x2;
    const dy = y1 - y2;
    return Math.sqrt(dx * dx + dy * dy);
}

export function segmentCountForBalance(balance, referenceBalance = 1.0) {
    const cents = Math.max(0, (balance - referenceBalance) * 100);
    const extra = Math.floor(cents * SLITHER.segmentsPerCent);
    return Math.min(SLITHER.maxSegments, SLITHER.spawnSegments + extra);
}

export function scaleForSegmentCount(sct) {
    const radiusSc = radiusScaleForSegmentCount(sct);
    return Math.min(SLITHER.maxScale, 1 + (radiusSc - 1) * SLITHER.spacingGrowthFactor);
}

/** Width grows more slowly than body length as segment count increases. */
export function radiusScaleForSegmentCount(sct) {
    const normalized = Math.max(2, sct);
    const baseSegments = Math.min(normalized, SLITHER.spawnSegments);
    const extraSegments = Math.max(0, normalized - SLITHER.spawnSegments);
    return 1 + (baseSegments - 2) / SLITHER.scaleDivisor
        + Math.log1p(extraSegments / SLITHER.radiusScaleDivisor) * SLITHER.radiusGrowthLogFactor;
}

/** Slither.io angular speed scale - thick snakes turn slower, but not too sluggishly. */
export function scangForSegmentCount(sct) {
    const sc = radiusScaleForSegmentCount(sct);
    return Math.max(0.34, 1 / Math.pow(sc, 0.78));
}

export function balanceToSegmentCount(balance, referenceBalance = 1.0) {
    return segmentCountForBalance(balance, referenceBalance);
}

export function headRadiusForBalance(balance, referenceBalance = 1.0) {
    const sc = radiusScaleForSegmentCount(segmentCountForBalance(balance, referenceBalance));
    return SLITHER.baseRadius * sc;
}

export function segmentSpacingForSegmentCount(sct) {
    return SLITHER.segmentSepFactor * scaleForSegmentCount(sct);
}

export function headRadiusForSegmentCount(sct) {
    return SLITHER.baseRadius * radiusScaleForSegmentCount(sct);
}

function headRadiusForSnake(snake) {
    const visualSegments = (snake?.segments?.length || SLITHER.spawnSegments) + Math.max(0, snake?.fam || 0);
    return headRadiusForSegmentCount(visualSegments);
}

export function segmentSpacingForBalance(balance, referenceBalance = 1.0) {
    const sc = scaleForSegmentCount(segmentCountForBalance(balance, referenceBalance));
    return SLITHER.segmentSepFactor * sc;
}

export function speedForBalance(balance, boosting = false, referenceBalance = 1.0) {
    const sc = scaleForSegmentCount(segmentCountForBalance(balance, referenceBalance));
    const worldScale = (SLITHER.speedReferenceHalf * 2) / (SLITHER.slitherGameRadius * 2);
    const slitherUnitsPerFrame = boosting
        ? SLITHER.nsp3
        : SLITHER.nsp1 + SLITHER.nsp2 * sc;
    const ourUnitsPerSec = slitherUnitsPerFrame * SLITHER.slitherTickRate * worldScale;
    return (ourUnitsPerSec / SLITHER.serverTickRate) * SLITHER.speedMultiplier;
}

export function createSegments(x, y, balance, angle = 0, bend = 0) {
    const count = balanceToSegmentCount(balance);
    const spacing = segmentSpacingForBalance(balance);
    const segs = [{ x, y }];
    for (let i = 1; i < count; i++) {
        const segAngle = angle + bend * (i - 1);
        const prev = segs[i - 1];
        segs.push({
            x: prev.x - Math.cos(segAngle) * spacing,
            y: prev.y - Math.sin(segAngle) * spacing,
        });
    }
    return segs;
}

/** Random point inside the active play area (sandbox zone, sandbox world, or default arena). */
export function randomCoordInRoom(room) {
    if (room?.isSandbox && room.sandboxZone) {
        const z = room.sandboxZone;
        const maxR = Math.max(40, z.radius * 0.82);
        const ang = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * maxR;
        return {
            x: (z.cx ?? 0) + Math.cos(ang) * r,
            y: (z.cy ?? 0) + Math.sin(ang) * r,
        };
    }
    const radius = (room?.sandboxWorldHalf ?? SLITHER.worldHalf) * 0.85;
    const angle = Math.random() * Math.PI * 2;
    const distance = Math.sqrt(Math.random()) * radius;
    return {
        x: Math.cos(angle) * distance,
        y: Math.sin(angle) * distance,
    };
}

export function isSpawnClear(room, x, y, minDist = 200) {
    for (const { entity: s } of getAllSlitherSnakes(room)) {
        const r = headRadiusForSnake(s);
        const spacing = segmentSpacingForSegmentCount(s.segments?.length || SLITHER.spawnSegments);
        const bodyLen = (s.segments?.length ?? 1) * spacing;
        for (let i = 0; i < (s.segments?.length ?? 0); i++) {
            const seg = s.segments[i];
            const segR = i === 0 ? r : r * 0.75;
            const need = minDist + segR + (i === 0 ? 0 : bodyLen * 0.15);
            if (dist(x, y, seg.x, seg.y) < need) return false;
        }
    }
    return true;
}

function slitherSpawnGenerator(room, mass, worldHalf, base) {
    const resetAt = Number.isFinite(room.arenaDurationMs)
        ? room.startTime + room.arenaDurationMs : room.resetAt;
    const zone = room.isSandbox ? room.sandboxZone : (room.isTournament || room.isBattleRoyale
        ? null : getArenaResetZone(resetAt, Date.now(), { radius: worldHalf }));
    if (!zone || (zone.resetZone && zone.progress <= 0)) return base;
    // Keep the entire initial trail and head inside the safe circle,
    // regardless of the initial facing direction.
    const margin = (balanceToSegmentCount(mass) - 1) * segmentSpacingForBalance(mass)
        + headRadiusForBalance(mass) + 18;
    if (!isInsideSpawnZone(zone, zone.cx ?? zone.x, zone.cy ?? zone.y, margin)) return null;
    return () => sampleZoneSpawn(zone, margin);
}

export function pickSlitherSpawn(room, nextCoordinate = () => randomCoordInRoom(room)) {
    let bestX = 0;
    let bestY = 0;
    let maxMinDist = -1;

    for (let i = 0; i < 100; i++) {
        const { x, y } = nextCoordinate();
        let minDistToAnySegment = Infinity;

        for (const { entity: s } of getAllSlitherSnakes(room)) {
            const r = headRadiusForSnake(s);
            for (let j = 0; j < (s.segments?.length ?? 0); j += (j === 0 ? 1 : 8)) {
                const seg = s.segments[j];
                const segR = j === 0 ? r : r * 0.75;
                const d = dist(x, y, seg.x, seg.y) - segR;
                if (d < minDistToAnySegment) {
                    minDistToAnySegment = d;
                }
            }
            const last = s.segments?.[s.segments.length - 1];
            if (last) {
                const d = dist(x, y, last.x, last.y) - (r * 0.75);
                if (d < minDistToAnySegment) minDistToAnySegment = d;
            }
        }

        if (minDistToAnySegment > 180) {
            return { x, y };
        }

        if (minDistToAnySegment > maxMinDist) {
            maxMinDist = minDistToAnySegment;
            bestX = x;
            bestY = y;
        }
    }

    if (maxMinDist > 30) {
        return { x: bestX, y: bestY };
    }

    return nextCoordinate();
}

function clampInput(dx, dy) {
    const mag = Math.hypot(dx, dy);
    if (mag > SLITHER.maxInput) {
        const s = SLITHER.maxInput / mag;
        return { dx: dx * s, dy: dy * s };
    }
    return { dx, dy };
}


export function addSlitherFood(room, n, foodBlobValue, maxBudgetValue = Infinity) {
    const eco = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
    const massPerPellet = room.isTournament ? 0.02 : eco.massPerPellet;
    let currentValue = getSlitherFoodValue(room);
    for (let i = 0; i < n; i++) {
        if (currentValue + foodBlobValue > maxBudgetValue + 1e-9) break;
        if (room.foodPoolBalance < foodBlobValue) break;
        room.foodPoolBalance -= foodBlobValue;
        currentValue += foodBlobValue;
        const { x, y } = randomCoordInRoom(room);
        room.slitherFood.push({
            id: randId(),
            x,
            y,
            balance: massPerPellet,
            dollarValue: foodBlobValue,
            hue: Math.floor(Math.random() * 360),
            radius: SLITHER.foodRadius,
        });
    }
}

/** One high-value blob per human join — value already deducted from food allocation. */
export function spawnGoldenSlitherBlob(room, dollarValue) {
    if (dollarValue <= 1e-9 || room.foodPoolBalance < dollarValue - 1e-9) return;
    room.foodPoolBalance -= dollarValue;
    const eco = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
    const { x, y } = pickSlitherSpawn(room);
    room.slitherFood.push({
        id: randId(),
        x,
        y,
        balance: eco.goldenBlobMass,
        dollarValue,
        hue: 48,
        golden: true,
        radius: SLITHER.foodRadius * 2.4,
    });
}

/** BR-only pellets: growth mass only, not tied to prize pool or house wallet. */
export function addBRSlitherFood(room, n, massPerPellet = 0.012) {
    for (let i = 0; i < n; i++) {
        const { x, y } = randomCoordInRoom(room);
        room.slitherFood.push({
            id: randId(),
            x,
            y,
            balance: massPerPellet,
            hue: Math.floor(Math.random() * 360),
            radius: SLITHER.foodRadius,
        });
    }
}

export function syncBRSlitherFood(room, playerCount) {
    const target = Math.max(50, playerCount * 70);
    if (room.slitherFood.length < target) {
        addBRSlitherFood(room, Math.min(35, target - room.slitherFood.length));
    } else if (room.slitherFood.length > target * 1.4) {
        trimSlitherFood(room, target);
    }
}

export function createSlitherBot(room, botBalance = SLITHER.botStartBalance, demo = null) {
    const baselineMass = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE).massStartBalance;
    // Slither's segment curve floors at player spawn size. Spread the demo
    // profiles over that floor and the first few growth steps.
    const startMass = baselineMass * (demo ? 1 + Math.max(0, demo.massRatio - 0.72) * 0.52 : 1);
    const coordinate = slitherSpawnGenerator(room, startMass, SLITHER.worldHalf, demo?.nextCoordinate || (() => randomCoordInRoom(room)));
    if (!coordinate) return null;
    const { x, y } = pickSlitherSpawn(room, coordinate);
    const angle = Math.random() * Math.PI * 2;
    return {
        id: 'slither_bot_' + randId(),
        username: ' ',
        isBot: true,
        balance: startMass,
        dollarBalance: botBalance,
        botStake: botBalance,
        kills: 0,
        color: util.randomSlitherColor(),
        segments: createSegments(x, y, startMass, angle),
        inputDx: Math.cos(angle),
        inputDy: Math.sin(angle),
        boost: false,
        lastTargetUpdate: 0,
        targetX: x,
        targetY: y,
        angle,
        fam: 0,
    };
}

export function addSlitherBots(room, n, botStake = SLITHER.botStartBalance) {
    const isRewardFunded = room.isFreeTicketRoom === true;
    const automaticBotCount = room.slitherBots.filter(bot => !bot.adminSpawned).length;
    const requestedCount = isRewardFunded
        ? Math.min(n, Math.max(0, FREE_TICKET_MAX_BOTS_PER_MODE - automaticBotCount))
        : n;
    const spawnCount = isRewardFunded
        ? requestedCount
        : Math.min(requestedCount, Math.floor(room.aiBudgetBalance / botStake));
    for (let i = 0; i < spawnCount; i++) {
        const bot = createSlitherBot(room, botStake);
        if (!bot) break;
        if (!isRewardFunded) room.aiBudgetBalance -= botStake;
        bot.freeTicketRewardFunded = isRewardFunded;
        room.slitherBots.push(bot);
    }
}

/** Remove excess paid bots and book their complete current value as owner profit. */
export function trimSlitherBots(room, targetCount) {
    while (room.slitherBots.length > targetCount) {
        const index = room.slitherBots.findIndex(b => !b.adminSpawned);
        if (index === -1) break; // Only admin-spawned bots left
        const [removed] = room.slitherBots.splice(index, 1);
        if (!removed?.freeTicketRewardFunded) {
            flushSlitherBoostReserve(room, removed);
            const removedValue = removed?.dollarBalance
                ?? removed?.botStake
                ?? removed?.balance
                ?? SLITHER.botStartBalance;
            room.ownerBalance = (Number(room.ownerBalance) || 0) + Math.max(0, Number(removedValue) || 0);
        }
    }
}

export function getSlitherTargetBots(humanCount) {
    if (humanCount <= 0) return 0;
    
    // Desired population only. The caller and addSlitherBots separately enforce
    // the funded AI budget before any bot value can enter the room.
    const targetEntities = 8;
    if (humanCount >= targetEntities) return 0;
    
    return Math.min(5, targetEntities - humanCount);
}

function getAllSlitherSnakes(room) {
    const humans = room.players
        .filter(p => p.mode === 'slither' && !p.cashoutSettling && p.segments?.length)
        .map(p => ({ entity: p, isHuman: true }));
    const bots = room.slitherBots.map(b => ({ entity: b, isHuman: false }));
    const statics = (room.sandboxStaticWorms || []).map(s => ({ entity: s, isHuman: false }));
    return [...humans, ...bots, ...statics];
}

function normalizeSnakeInput(snake) {
    let { dx, dy } = clampInput(snake.inputDx || 0, snake.inputDy || 0);
    if (dx === 0 && dy === 0) {
        dx = Math.cos(snake.angle || 0);
        dy = Math.sin(snake.angle || 0);
    } else {
        const mag = Math.hypot(dx, dy) || 1;
        dx /= mag;
        dy /= mag;
    }
    return { dx, dy };
}

function minBalanceForSnake(snake) {
    if (snake.isBot) {
        return getEconomy(snake.entryFeeUsd ?? DEFAULT_ENTRY_FEE).massStartBalance;
    }
    return getEconomy(snake.entryFeeUsd ?? DEFAULT_ENTRY_FEE).massStartBalance;
}

function minDollarsForSnake(snake) {
    if (snake.isBot) {
        return snake.botStake ?? getEconomy(snake.entryFeeUsd ?? DEFAULT_ENTRY_FEE).botStartBalance;
    }
    return getEconomy(snake.entryFeeUsd ?? DEFAULT_ENTRY_FEE).playerStartBalance;
}

/** Normal slither: HUD dollars and snake mass move together. Arena / BR keep them separate. */
function isCoupledSlitherRoom(room) {
    return !!room && !room.isBattleRoyale && !room.isCompetitiveSlither && !room.isSandbox;
}

/**
 * Return boost value that has been debited from a normal Slither player but
 * has not yet accumulated into a full pellet. Keeping this reserve outside
 * foodPoolBalance prevents the same dollars being spent as ambient food and
 * then emitted again as a boost pellet.
 */
export function flushSlitherBoostReserve(room, snake) {
    const pendingUsd = Math.max(0, Number(snake?._boostDollarAcc) || 0);
    if (pendingUsd > 0 && room) {
        room.foodPoolBalance = (Number(room.foodPoolBalance) || 0) + pendingUsd;
    }
    if (snake) snake._boostDollarAcc = 0;
    return pendingUsd;
}

function applySlitherFoodPickup(snake, food, room) {
    const eco = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
    let massGain = food.balance;
    let dollarGain = food.dollarValue ?? 0;

    if (food.dollarValue == null) {
        dollarGain = food.balance;
        if (food.golden) {
            massGain = eco.goldenBlobMass;
        } else if (food.deathDrop) {
            const blob = eco.foodBlobValue;
            massGain = blob > 1e-9 ? eco.massPerPellet * (food.balance / blob) : eco.massPerPellet;
        } else {
            massGain = eco.massPerPellet;
        }
    }

    if (snake.dollarBalance != null) {
        snake.balance += massGain;
        snake.dollarBalance = (snake.dollarBalance || 0) + dollarGain;
    } else {
        if (room.isBattleRoyale) {
            snake.balance += massGain;
        } else {
            snake.balance += dollarGain;
        }
    }
    
    snake.fam = (snake.fam || 0) + (room.isBattleRoyale ? massGain : dollarGain) / famVolumeForSegment(snake.segments.length);
    applyFamGrowth(snake);
}

/** Slither.io-style gradual length growth via fam fullness before adding a segment. */
function famVolumeForSegment(sct) {
    // Always grow the same amount in length, independent of current width/scale or segment count.
    // We use the initial volume at spawn to keep growth rate consistent.
    const spawnSc = scaleForSegmentCount(SLITHER.spawnSegments);
    return 0.09 + spawnSc * 0.022 + SLITHER.spawnSegments * 0.0016;
}

/** Free-play admin grant, expressed in the same fullness units as pickups. */
export function grantAdminSlitherGrowth(snake, room, segments = 100) {
    const count = Math.max(0, Math.min(100, Math.floor(segments)));
    const fullness = count * famVolumeForSegment(snake.segments.length);
    let massGain;
    let dollarGain;
    if (snake.mode === 'competitive-slither') {
        // Arena's ordinary food has no dollars. For this explicit practice
        // grant, pair growth with the starting stake/mass ratio.
        const eco = getCompetitiveEconomy(room.entryFeeUsd);
        massGain = fullness;
        dollarGain = massGain * eco.dollarStart / eco.playerStartBalance;
        snake.balance += massGain;
        snake.dollarBalance = (snake.dollarBalance || 0) + dollarGain;
        snake.fam = (snake.fam || 0) + fullness / famVolumeForSegment(snake.segments.length);
        applyFamGrowth(snake, count);
    } else {
        const eco = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
        dollarGain = fullness;
        massGain = dollarGain * eco.massPerPellet / eco.foodBlobValue;
        applySlitherFoodPickup(snake, { balance: massGain, dollarValue: dollarGain }, room);
        applyFamGrowth(snake, Math.max(0, count - 1));
    }
    if (snake.cells?.[0]) snake.cells[0].balance = snake.balance;
    return { massGain, dollarGain };
}

function applyFamGrowth(snake, maxAdd = 1) {
    if (snake.fam == null) snake.fam = 0;
    let added = 0;
    while (snake.fam >= 1 && snake.segments.length < SLITHER.maxSegments && added < maxAdd) {
        snake.fam -= 1;
        const spacing = segmentSpacingForSegmentCount(snake.segments.length);
        growSnakeSegments(snake.segments, snake.segments.length + 1, spacing);
        added++;
    }
}

function applyFamShrink(snake, massLost) {
    if (snake.fam == null) snake.fam = 0;
    const sct = snake.segments.length;
    const vol = famVolumeForSegment(sct);
    snake.fam -= massLost / vol;
    while (snake.fam < 0 && snake.segments.length > SLITHER.spawnSegments) {
        snake.fam += 1;
        const spacing = segmentSpacingForSegmentCount(snake.segments.length);
        growSnakeSegments(snake.segments, snake.segments.length - 1, spacing);
    }
}

function pathArcLength(path) {
    let arc = 0;
    for (let i = 0; i < path.length - 1; i++) {
        arc += dist(path[i].x, path[i].y, path[i + 1].x, path[i + 1].y);
    }
    return arc;
}

const MAX_SNAKE_PATH_POINTS = 3600;
const MIN_HEAD_PATH_DIST = 0.38;

/** Trim oldest path points once the trail is longer than we need for the spine. */
function trimSnakePath(path, maxArcLength) {
    if (path.length <= 2) return;
    let arc = pathArcLength(path);
    while (path.length > 2 && (arc > maxArcLength || path.length > MAX_SNAKE_PATH_POINTS)) {
        const last = path.pop();
        const prev = path[path.length - 1];
        arc -= dist(prev.x, prev.y, last.x, last.y);
    }
}

/** Extend the path tail when the snake outgrows its recorded history (e.g. after eating). */
function ensurePathArcLength(path, segments, spacing, angle = 0) {
    const required = Math.max(spacing, (segments.length - 1) * spacing);
    let arc = pathArcLength(path);
    if (arc >= required) return;

    let dirX = 0;
    let dirY = 0;
    if (path.length >= 2) {
        const tail = path[path.length - 1];
        const prev = path[path.length - 2];
        dirX = tail.x - prev.x;
        dirY = tail.y - prev.y;
    } else if (segments.length >= 2) {
        const tail = segments[segments.length - 1];
        const prev = segments[segments.length - 2];
        dirX = tail.x - prev.x;
        dirY = tail.y - prev.y;
    }
    let d = Math.hypot(dirX, dirY);
    if (d < 1e-6) {
        dirX = -Math.cos(angle);
        dirY = -Math.sin(angle);
        d = 1;
    } else {
        dirX /= d;
        dirY /= d;
    }

    let last = path[path.length - 1];
    while (arc < required) {
        const add = Math.min(spacing, required - arc);
        last = { x: last.x + dirX * add, y: last.y + dirY * add };
        path.push(last);
        arc += add;
    }
}

export function growSnakeSegments(segments, targetCount, spacing) {
    while (segments.length < targetCount) {
        const tail = segments[segments.length - 1];
        const prev = segments.length >= 2 ? segments[segments.length - 2] : tail;
        let dx = tail.x - prev.x;
        let dy = tail.y - prev.y;
        const d = Math.hypot(dx, dy);
        if (d > 1e-6) {
            dx /= d;
            dy /= d;
        } else {
            dx = 1;
            dy = 0;
        }
        // tail - prev already points away from the head, so extend in that
        // direction. Subtracting it spawned the new segment back on top of the
        // previous body segment until the next movement tick corrected it.
        segments.push({ x: tail.x + dx * spacing, y: tail.y + dy * spacing });
    }
    while (segments.length > targetCount) {
        segments.pop();
    }
}

/**
 * Slither.io-style body: each segment sits a fixed spacing behind the previous
 * one along the head's traveled path, so circles stay round and growth does
 * not collapse the tail when history is still catching up.
 */
export function updateSnakeBodyFromPath(snake, spacing) {
    const segments = snake.segments;
    const head = segments[0];
    let path = snake.path;

    if (!path || path.length < 2) {
        path = segments.map(s => ({ x: s.x, y: s.y }));
        snake.path = path;
    }

    const minRecord = Math.max(0.4, spacing * MIN_HEAD_PATH_DIST);
    if (dist(path[0].x, path[0].y, head.x, head.y) > minRecord) {
        path.unshift({ x: head.x, y: head.y });
    } else {
        path[0].x = head.x;
        path[0].y = head.y;
    }

    // Very gentle curvature relaxation of old trail points. Each point drifts
    // inward a fraction per tick; the head/neck stay exact and straight trails
    // are unchanged. This is authoritative, so the collision body follows it.
    relaxSnakeTrail(path);
    ensurePathArcLength(path, segments, spacing, snake.angle || 0);

    let pathIndex = 0;
    let pathOffset = 0;

    for (let i = 1; i < segments.length; i++) {
        let need = spacing;
        let placed = false;

        while (need > 1e-6 && pathIndex < path.length - 1) {
            const ax = path[pathIndex].x;
            const ay = path[pathIndex].y;
            const bx = path[pathIndex + 1].x;
            const by = path[pathIndex + 1].y;
            const edgeLen = dist(ax, ay, bx, by);

            if (edgeLen < 1e-6) {
                pathIndex++;
                pathOffset = 0;
                continue;
            }

            const avail = edgeLen - pathOffset;

            if (avail >= need) {
                const t = (pathOffset + need) / edgeLen;
                segments[i].x = ax + (bx - ax) * t;
                segments[i].y = ay + (by - ay) * t;
                pathOffset += need;
                placed = true;
                need = 0;
            } else {
                need -= avail;
                pathIndex++;
                pathOffset = 0;
            }
        }

        if (!placed) {
            // Never stack an uncovered tail at one point. Besides looking rigid,
            // that produced an invisible lethal collision pile on very long snakes.
            const pathTail = path[path.length - 1];
            const pathPrev = path[Math.max(0, path.length - 2)];
            let dx = pathTail.x - pathPrev.x;
            let dy = pathTail.y - pathPrev.y;
            let d = Math.hypot(dx, dy);
            if (d < 1e-6) {
                dx = -Math.cos(snake.angle || 0);
                dy = -Math.sin(snake.angle || 0);
                d = 1;
            }
            const prev = segments[i - 1];
            segments[i].x = prev.x + (dx / d) * spacing;
            segments[i].y = prev.y + (dy / d) * spacing;
        }
    }

    alignSnakeNeck(snake, spacing);
    trimSnakePath(path, segments.length * spacing + spacing * 4);
}

// Keep about one radius behind the eyes rigid. Leave the recorded path alone
// so the rest of the body follows the actual turn, even after rapid reversals.
function alignSnakeNeck(snake, spacing) {
    const { segments, angle } = snake;
    if (!Number.isFinite(angle) || spacing <= 0) return;
    const head = segments[0];
    const rigidSteps = Math.max(2, Math.min(4, headRadiusForSnake(snake) * 1.1 / spacing));
    const dx = Math.cos(angle) * spacing;
    const dy = Math.sin(angle) * spacing;
    for (let i = 1; i < segments.length; i++) {
        const point = segments[i];
        // Blend the hinge continuously as the snake grows.
        const weight = Math.min(1, Math.max(0, 1 - (i - rigidSteps) / 2));
        if (weight > 0) {
            point.x += (head.x - dx * i - point.x) * weight;
            point.y += (head.y - dy * i - point.y) * weight;
        }
        if (weight === 1) continue;
        // Rejoin the curved trail without stretching the joint behind the neck.
        const prev = segments[i - 1];
        const vx = point.x - prev.x;
        const vy = point.y - prev.y;
        const gap = Math.hypot(vx, vy);
        if (gap <= spacing * 1.00001) {
            if (weight === 0) break;
            continue;
        }
        point.x = prev.x + vx * spacing / gap;
        point.y = prev.y + vy * spacing / gap;
    }
}

function hueFromColor(color) {
    const raw = typeof color === 'object' && color !== null ? color.fill : color;
    if (!raw || typeof raw !== 'string') return Math.floor(Math.random() * 360);
    const hex = raw.replace('#', '');
    let r = 128, g = 128, b = 128;
    if (hex.length === 3) {
        r = parseInt(hex[0] + hex[0], 16);
        g = parseInt(hex[1] + hex[1], 16);
        b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length >= 6) {
        r = parseInt(hex.slice(0, 2), 16);
        g = parseInt(hex.slice(2, 4), 16);
        b = parseInt(hex.slice(4, 6), 16);
    }
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d > 0.0001) {
        if (max === rn) h = ((gn - bn) / d) % 6;
        else if (max === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }
    return Math.floor(h);
}

// Apply at both AI and physics boundaries: bots do not pass through socket input
// guards, and stale steering/boost must not survive the start of a cashout hold.
function lockSnakeCashoutInput(snake) {
    if (!snake.cashoutHoldActive && !snake.isCashingOut) return false;
    const angle = snake.angle ?? Math.atan2(snake.inputDy || 0, snake.inputDx || 0);
    snake.angle = angle;
    snake.inputDx = Math.cos(angle);
    snake.inputDy = Math.sin(angle);
    snake.boost = false;
    return true;
}

function updateSnakeMovement(snake, room = null) {
    const cashoutLocked = lockSnakeCashoutInput(snake);
    const head = snake.segments[0];
    rememberSnakeMouthBeforeMove(snake);
    snake._prevHeadX = head.x;
    snake._prevHeadY = head.y;
    const { dx, dy } = normalizeSnakeInput(snake);

    // slither.io-style turn-rate limit: heading rotates toward the cursor
    // instead of snapping. Bigger snakes turn slower.
    const desired = cashoutLocked ? snake.angle : Math.atan2(dy, dx);
    const scang = scangForSegmentCount(snake.segments.length);
    const maxTurn = (SLITHER.turnRate * scang) / SLITHER.serverTickRate;
    const current = snake.angle ?? desired;
    let da = desired - current;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    if (da > maxTurn) da = maxTurn;
    else if (da < -maxTurn) da = -maxTurn;
    snake.angle = current + da;

    // Boost only works above min balance ($1 size) — at the floor it shuts off entirely
    const minBal = minBalanceForSnake(snake);
    const canBoost = !!snake.boost && snake.balance > minBal * 1.01;

    const mx = Math.cos(snake.angle);
    const my = Math.sin(snake.angle);
    const speedMult = room?.sandboxSpeedMultiplier ?? 1;
    const step = speedForBalance(snake.balance, canBoost) * speedMult;
    head.x += mx * step;
    head.y += my * step;

    if (canBoost && room) {
        const cost = Math.min(SLITHER.boostCostPerTick, snake.balance - minBal);
        snake.balance -= cost;
        applyFamShrink(snake, cost);

        let poolCredit = cost;
        let dollarCost = 0;
        // Normal mode: boost spends HUD balance too (size and dollars stay linked).
        if (isCoupledSlitherRoom(room) && snake.dollarBalance != null) {
            const eco = getEconomy(snake.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
            const conversionRatio = eco.foodBlobValue / eco.massPerPellet;
            const targetDollarCost = cost * conversionRatio;

            const dollarFloor = minDollarsForSnake(snake);
            dollarCost = Math.min(targetDollarCost, Math.max(0, snake.dollarBalance - dollarFloor));
            if (dollarCost > 1e-9) {
                snake.dollarBalance -= dollarCost;
            }
            poolCredit = dollarCost;
            if (snake.cells?.[0]) snake.cells[0].balance = snake.balance;
        }
        // Coupled normal-mode dollars remain reserved on the snake until a
        // pellet is actually emitted. Other modes retain their visual-mass
        // pool behavior and are excluded from the paid normal-room ledger.
        if (!isCoupledSlitherRoom(room)) room.foodPoolBalance += poolCredit;

        // Accumulate boost loss and drop food pellets behind the tail
        snake._boostMassAcc = (snake._boostMassAcc || 0) + cost;
        snake._boostDollarAcc = (snake._boostDollarAcc || 0) + dollarCost;

        const eco = getEconomy(snake.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
        const massPerPellet = eco.massPerPellet || 0.02;
        const foodBlobValue = eco.foodBlobValue || 0.02;

        if (snake._boostMassAcc >= massPerPellet) {
            const dropMass = massPerPellet;
            const dropDollar = Math.min(snake._boostDollarAcc, foodBlobValue);

            snake._boostMassAcc -= dropMass;
            snake._boostDollarAcc -= dropDollar;

            // Spawn pellet at the tail
            const tail = snake.segments[snake.segments.length - 1];
            if (tail) {
                const jitter = 5;
                room.slitherFood.push({
                    id: randId(),
                    x: tail.x + (Math.random() - 0.5) * jitter,
                    y: tail.y + (Math.random() - 0.5) * jitter,
                    balance: dropMass,
                    dollarValue: dropDollar,
                    hue: tintHue(slitherDropTint(snake.color, 1, snake.segments.length - 1)),
                    tint: slitherDropTint(snake.color, 1, snake.segments.length - 1),
                    radius: SLITHER.foodRadius * (1 + Math.random() * 0.4),
                    // boost pellets render exactly like normal food, just colored
                });
            }
        }
    }

    const spacing = segmentSpacingForSegmentCount(snake.segments.length);
    updateSnakeBodyFromPath(snake, spacing);

    if (snake.x !== undefined) {
        snake.x = head.x;
        snake.y = head.y;
    }

    // Compute bounding box for fast collision culling
    if (snake.segments && snake.segments.length > 0) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (let i = 0; i < snake.segments.length; i++) {
            const seg = snake.segments[i];
            if (seg.x < minX) minX = seg.x;
            if (seg.x > maxX) maxX = seg.x;
            if (seg.y < minY) minY = seg.y;
            if (seg.y > maxY) maxY = seg.y;
        }
        snake.minX = minX;
        snake.maxX = maxX;
        snake.minY = minY;
        snake.maxY = maxY;
    }
}

function applyWallAvoidance(snake, room) {
    const head = snake.segments[0];
    const r = headRadiusForSnake(snake);
    const limit = (room?.sandboxWorldHalf ?? SLITHER.worldHalf) - r - 20;
    const margin = 120;
    const distance = Math.hypot(head.x, head.y);
    if (distance < limit - margin || distance < 1e-6) return false;

    const safeDistance = Math.max(0, limit - margin);
    const inwardScale = safeDistance / distance;
    const steerX = head.x * inwardScale - head.x;
    const steerY = head.y * inwardScale - head.y;

    snake.targetX = head.x + steerX * 4;
    snake.targetY = head.y + steerY * 4;
    snake.inputDx = snake.targetX - head.x;
    snake.inputDy = snake.targetY - head.y;
    snake.boost = false;
    return true;
}

/** Bot AI aligned with agar mode: flee → chase → food → wander, plus wall avoidance. */
function findNearestFoodForBot(head, food, foodGrid, minDistFood, predicate = null, scoreFood = null) {
    let nearestFood = null;
    const maxFoodDist2 = minDistFood * minDistFood;
    let bestScore = Infinity;

    const tryFood = (f) => {
        if (predicate && !predicate(f)) return;
        const fdx = head.x - f.x;
        if (fdx > minDistFood || fdx < -minDistFood) return;
        const fdy = head.y - f.y;
        if (fdy > minDistFood || fdy < -minDistFood) return;
        const d2 = fdx * fdx + fdy * fdy;
        const score = scoreFood ? scoreFood(f, d2) : d2;
        if (d2 < maxFoodDist2 && score < bestScore) {
            bestScore = score;
            nearestFood = f;
        }
    };

    if (foodGrid) {
        const minCx = Math.floor((head.x - minDistFood) / SLITHER_FOOD_CELL);
        const maxCx = Math.floor((head.x + minDistFood) / SLITHER_FOOD_CELL);
        const minCy = Math.floor((head.y - minDistFood) / SLITHER_FOOD_CELL);
        const maxCy = Math.floor((head.y + minDistFood) / SLITHER_FOOD_CELL);
        for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cy = minCy; cy <= maxCy; cy++) {
                const key = (cx + 2000) + (cy + 2000) * 10000;
                const bucket = foodGrid.get(key);
                if (!bucket) continue;
                for (const f of bucket) tryFood(f);
            }
        }
    } else {
        for (const f of food) tryFood(f);
    }
    return nearestFood;
}

function ensureSlitherBotBrain(snake) {
    if (snake._botBrain) return snake._botBrain;

    const reactionRange = SLITHER.botReactionMaxMs - SLITHER.botReactionMinMs;
    const styleRoll = Math.random();
    const style = styleRoll < 0.30
        ? 'forager'
        : styleRoll < 0.58
            ? 'hunter'
            : styleRoll < 0.80
                ? 'ambusher'
                : 'survivor';
    const stylePreyChance = {
        forager: 0.025,
        hunter: 0.20,
        ambusher: 0.12,
        survivor: 0.045,
    }[style];
    const styleCaution = {
        forager: 1.00,
        hunter: 0.90,
        ambusher: 0.96,
        survivor: 1.12,
    }[style];
    snake._botBrain = {
        style,
        reactionMs: SLITHER.botReactionMinMs + Math.random() * reactionRange,
        reflexMs: 90 + Math.random() * 55,
        foodScanMs: BOT_FOOD_SCAN_MIN_MS + Math.random() * (BOT_FOOD_SCAN_MAX_MS - BOT_FOOD_SCAN_MIN_MS),
        foodValueBias: 0.7 + Math.random() * 0.8,
        preyChance: stylePreyChance * (0.72 + Math.random() * 0.56),
        bigGameDrive: 0.55 + Math.random() * 0.3,
        caution: styleCaution * (0.92 + Math.random() * 0.16),
        aimOffset: 4 + Math.random() * 13,
        weaveSpeed: 0.0025 + Math.random() * 0.0025,
        phase: Math.random() * Math.PI * 2,
        wanderDirection: Math.random() < 0.5 ? -1 : 1,
        wanderTurn: 0.3 + Math.random() * 0.85,
        wanderDistance: 240 + Math.random() * 260,
        boostGreed: Math.random(),
        maneuverSide: Math.random() < 0.5 ? -1 : 1,
        maneuverStrength: 0.72 + Math.random() * 0.62,
        nextManeuverAt: 0,
        preyTargetId: null,
        preyCommitUntil: 0,
        wanderMode: Math.floor(Math.random() * 3),
        nextWanderModeAt: 0,
        nextDecisionAt: 0,
        nextSafetyScanAt: 0,
        nextFoodScanAt: 0,
        foodTarget: null,
    };
    return snake._botBrain;
}

function scheduleNextBotDecision(brain, now) {
    brain.nextDecisionAt = now + brain.reactionMs * (0.88 + Math.random() * 0.24);
}

function stableBotFoodNoise(snakeId, foodId) {
    const key = String(snakeId) + ':' + String(foodId ?? '');
    let hash = 2166136261;
    for (let i = 0; i < key.length; i++) {
        hash ^= key.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return ((hash >>> 0) % 1000) / 1000;
}

function preferredFoodScore(snake, brain, foodItem, distance2) {
    const value = Math.max(0.001, Number(foodItem.dollarValue ?? foodItem.balance) || 0.001);
    let valueWeight = 1 + Math.log1p(value * 18) * brain.foodValueBias;
    if (foodItem.deathDrop || foodItem.competitiveDeathDrop) valueWeight *= 2.8;
    if (foodItem.golden) valueWeight *= 1.9;

    // A small stable per-bot preference prevents every bot from selecting the
    // exact same pellet while still keeping distance and value dominant.
    const individuality = 0.86 + stableBotFoodNoise(snake.id, foodItem.id) * 0.28;
    return (distance2 * individuality) / valueWeight;
}


function chooseLargeSnakeHuntTarget(snake, allSnakes, brain, huntRange) {
    const head = snake.segments[0];
    const ownSegments = Math.max(1, snake.segments?.length || 1);
    const ownBalance = Math.max(0.01, Number(snake.balance) || 0.01);
    let best = null;
    let bestScore = -Infinity;

    for (const { entity: other } of allSnakes) {
        if (other.id === snake.id || other.isStatic || !other.segments?.length) continue;

        const otherHead = other.segments[0];
        const distance = dist(head.x, head.y, otherHead.x, otherHead.y);
        if (distance > huntRange) continue;

        const segmentRatio = other.segments.length / ownSegments;
        const balanceRatio = Math.max(0.01, Number(other.balance) || 0.01) / ownBalance;
        const sizeRatio = Math.max(segmentRatio, balanceRatio);
        if (sizeRatio < 1.55 || other.segments.length < 24) continue;

        // Most, but not every, bot joins a hunt. Bigger targets attract a larger
        // share of the bots, making group pressure emerge without perfect swarms.
        const participation = Math.min(
            1,
            (brain.bigGameDrive ?? 0.7) + Math.min(0.2, (sizeRatio - 1.55) * 0.09),
        );
        const joinRoll = stableBotFoodNoise(snake.id, 'hunt:' + String(other.id));
        if (joinRoll > participation) continue;

        // Size dominates this score, so nearby bots independently converge on
        // the same standout snake instead of scattering across small prey.
        const score = Math.log1p(sizeRatio) * 4.2
            - distance / Math.max(1, huntRange)
            + Math.min(0.7, other.segments.length / 900);
        if (score > bestScore) {
            bestScore = score;
            best = { snake: other, distance, sizeRatio };
        }
    }

    return best;
}

function aimBotAtLargeSnake(snake, hunt, brain, now) {
    const target = hunt.snake;
    const targetHead = target.segments[0];
    const targetAngle = Number.isFinite(target.angle)
        ? target.angle
        : Math.atan2(target.inputDy || 0, target.inputDx || 1);
    const leadDistance = Math.min(210, 90 + Math.sqrt(target.segments.length) * 4.5);
    const sideNoise = stableBotFoodNoise(snake.id, 'side:' + String(target.id));
    const side = sideNoise < 0.5 ? -1 : 1;
    const lateral = 36 + brain.aimOffset * 1.8;

    const leadX = targetHead.x + Math.cos(targetAngle) * leadDistance;
    const leadY = targetHead.y + Math.sin(targetAngle) * leadDistance;
    snake.targetX = leadX - Math.sin(targetAngle) * lateral * side;
    snake.targetY = leadY + Math.cos(targetAngle) * lateral * side;
    snake.boost = hunt.distance > 135;
    brain.huntTargetId = target.id;
    brain.huntSide = side;
    brain.huntUntil = now + 650;
}
function aimBotAtFood(snake, head, target, brain, now) {
    const dx = target.x - head.x;
    const dy = target.y - head.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 1e-6) {
        snake.targetX = target.x;
        snake.targetY = target.y;
        return;
    }

    // Individual, gentle approach arcs make bots look less scripted without
    // steering far enough away to miss the pellet.
    const offset = Math.min(brain.aimOffset, distance * 0.11)
        * Math.sin(now * brain.weaveSpeed + brain.phase);
    snake.targetX = target.x - (dy / distance) * offset;
    snake.targetY = target.y + (dx / distance) * offset;
}

function chooseBotWanderTarget(snake, head, brain, now) {
    if (!Number.isFinite(brain.wanderMode) || now >= (brain.nextWanderModeAt || 0)) {
        brain.wanderMode = Math.floor(Math.random() * 3);
        brain.nextWanderModeAt = now + 1800 + Math.random() * 3200;
        if (Math.random() < 0.34) brain.wanderDirection *= -1;
    }
    const currentAngle = Number.isFinite(snake.angle)
        ? snake.angle
        : Math.atan2(snake.inputDy || 0, snake.inputDx || 1);
    const modeTurnScale = [0.34, 0.78, 1.25][brain.wanderMode];
    const distanceScale = [1.35, 1.0, 0.72][brain.wanderMode];
    const angle = currentAngle + brain.wanderDirection * brain.wanderTurn * modeTurnScale
        + (Math.random() - 0.5) * (brain.wanderMode === 2 ? 0.48 : 0.22);
    const travel = brain.wanderDistance * distanceScale * (0.86 + Math.random() * 0.28);
    snake.targetX = head.x + Math.cos(angle) * travel;
    snake.targetY = head.y + Math.sin(angle) * travel;
}

function aimBotAtPrey(snake, prey, distance, brain, now, fleeDistance) {
    const targetHead = prey.segments[0];
    const targetAngle = Number.isFinite(prey.angle)
        ? prey.angle
        : Math.atan2(prey.inputDy || 0, prey.inputDx || 1);

    if (brain.maneuverSide !== -1 && brain.maneuverSide !== 1) {
        brain.maneuverSide = Math.random() < 0.5 ? -1 : 1;
    }
    if (now >= (brain.nextManeuverAt || 0)) {
        if (Math.random() < 0.44) brain.maneuverSide *= -1;
        brain.maneuverStrength = 0.72 + Math.random() * 0.62;
        brain.nextManeuverAt = now + 520 + Math.random() * 1150;
    }

    const style = brain.style || 'forager';
    const leadScale = style === 'hunter' ? 1.18 : style === 'ambusher' ? 1.42 : 0.92;
    const lateralScale = style === 'ambusher' ? 1.55 : style === 'survivor' ? 0.58 : 1;
    const lead = Math.min(145, (30 + distance * 0.30) * leadScale);
    const lateral = Math.min(62, (12 + brain.aimOffset * 1.45) * lateralScale)
        * (brain.maneuverSide || 1) * (brain.maneuverStrength || 1);

    snake.targetX = targetHead.x + Math.cos(targetAngle) * lead - Math.sin(targetAngle) * lateral;
    snake.targetY = targetHead.y + Math.sin(targetAngle) * lead + Math.cos(targetAngle) * lateral;
    snake.boost = brain.boostGreed > (style === 'hunter' ? 0.42 : 0.68)
        && distance < fleeDistance * (style === 'hunter' ? 0.62 : 0.35);
    brain.preyTargetId = prey.id;
    brain.preyCommitUntil = now + 650 + brain.maneuverStrength * 620;
}

function keepBotSteering(snake, head, room) {
    if (!applyWallAvoidance(snake, room)) {
        snake.inputDx = snake.targetX - head.x;
        snake.inputDy = snake.targetY - head.y;
    }
}


function botRouteClearance(snake, allSnakes, angle, lookAhead) {
    const head = snake.segments[0];
    const ownRadius = headRadiusForSnake(snake);
    const samples = [0.28, 0.5, 0.72, 0.9, 1];
    let minClearance = lookAhead;

    for (const { entity: other } of allSnakes) {
        if (other.id === snake.id || !other.segments?.length) continue;

        const otherRadius = headRadiusForSnake(other);
        const collisionPadding = bodyCollisionThreshold(ownRadius, otherRadius) + 7;
        const first = firstLethalBodySegment(other, otherRadius);
        const stride = other.segments.length > 180 ? 3 : 2;

        for (let i = first; i < other.segments.length; i += stride) {
            const a = other.segments[i];
            const b = other.segments[Math.min(other.segments.length - 1, i + stride)];
            const midX = (a.x + b.x) * 0.5;
            const midY = (a.y + b.y) * 0.5;
            const halfChord = dist(a.x, a.y, b.x, b.y) * 0.5;
            if (dist(head.x, head.y, midX, midY) > lookAhead + collisionPadding + halfChord) continue;

            for (const fraction of samples) {
                const px = head.x + Math.cos(angle) * lookAhead * fraction;
                const py = head.y + Math.sin(angle) * lookAhead * fraction;
                const clearance = distPointToSegment(px, py, a.x, a.y, b.x, b.y)
                    - collisionPadding;
                if (clearance < minClearance) minClearance = clearance;
                if (minClearance < -collisionPadding * 0.5) return minClearance;
            }
        }
    }

    return minClearance;
}

function applyBotBodyAvoidance(snake, allSnakes, brain, now) {
    const head = snake.segments[0];
    const currentAngle = Number.isFinite(snake.angle)
        ? snake.angle
        : Math.atan2(snake.inputDy || 0, snake.inputDx || 1);
    const desiredAngle = Math.atan2(snake.targetY - head.y, snake.targetX - head.x);
    let desiredDelta = Math.atan2(
        Math.sin(desiredAngle - currentAngle),
        Math.cos(desiredAngle - currentAngle),
    );

    const turnPerTick = (SLITHER.turnRate * scangForSegmentCount(snake.segments.length))
        / SLITHER.serverTickRate;
    const planningTurn = Math.min(0.82, Math.max(0.34, turnPerTick * 4.5));
    desiredDelta = Math.max(-planningTurn, Math.min(planningTurn, desiredDelta));

    const lookAhead = Math.min(210, 112 + Math.sqrt(snake.segments.length) * 2.9);
    const plannedAngle = currentAngle + desiredDelta;
    const plannedClearance = botRouteClearance(snake, allSnakes, plannedAngle, lookAhead);
    if (plannedClearance > 24) {
        if ((brain.avoidBodyUntil || 0) <= now) brain.avoidDirection = 0;
        return false;
    }

    const wideTurn = Math.min(1.18, planningTurn * 1.75);
    const survivalGoalAngle = brain.survivalGoal ? Math.atan2(brain.survivalGoal.y - head.y, brain.survivalGoal.x - head.x) : null;
    const candidates = [
        { angle: currentAngle - planningTurn, direction: -1 },
        { angle: currentAngle + planningTurn, direction: 1 },
        { angle: currentAngle - wideTurn, direction: -1 },
        { angle: currentAngle + wideTurn, direction: 1 },
    ];

    let best = null;
    for (const candidate of candidates) {
        const clearance = botRouteClearance(snake, allSnakes, candidate.angle, lookAhead);
        const continuityBonus = brain.avoidDirection === candidate.direction
            && (brain.avoidBodyUntil || 0) > now
            ? 10
            : 0;
        const goalAlignmentBonus = survivalGoalAngle == null ? 0 : Math.cos(candidate.angle - survivalGoalAngle) * 12;
        const score = clearance + continuityBonus + goalAlignmentBonus;
        if (!best || score > best.score) best = { ...candidate, clearance, score };
    }

    if (!best) return false;

    brain.avoidDirection = best.direction;
    brain.avoidBodyUntil = now + 420;
    snake.targetX = head.x + Math.cos(best.angle) * lookAhead * 2.4;
    snake.targetY = head.y + Math.sin(best.angle) * lookAhead * 2.4;
    snake.inputDx = snake.targetX - head.x;
    snake.inputDy = snake.targetY - head.y;
    snake.boost = false;
    return true;
}

function runBotSafetyReflex(snake, allSnakes, brain, now) {
    if (now < (brain.nextSafetyScanAt || 0)) return false;
    const reflexMs = Number.isFinite(brain.reflexMs) ? brain.reflexMs : 82;
    brain.nextSafetyScanAt = now + reflexMs * (0.82 + Math.random() * 0.36);
    return applyBotBodyAvoidance(snake, allSnakes, brain, now);
}

function aimBotAwayFromThreat(snake, head, threat, fleeDistance, nearestThreatDist, brain) {
    const awayAngle = Math.atan2(head.y - threat.y, head.x - threat.x);
    let steerX = Math.cos(awayAngle); let steerY = Math.sin(awayAngle);
    if (brain.survivalGoal) {
        const goalDx = brain.survivalGoal.x - head.x; const goalDy = brain.survivalGoal.y - head.y;
        const goalDistance = Math.hypot(goalDx, goalDy);
        if (goalDistance > 1e-6) {
            const urgency = Math.max(0, Math.min(1, 1 - nearestThreatDist / Math.max(1, fleeDistance * 0.42)));
            const goalWeight = 0.12 + (1 - urgency) * 0.20;
            steerX += goalDx / goalDistance * goalWeight; steerY += goalDy / goalDistance * goalWeight;
        }
    }
    const steerLength = Math.hypot(steerX, steerY) || 1;
    snake.targetX = head.x + steerX / steerLength * fleeDistance;
    snake.targetY = head.y + steerY / steerLength * fleeDistance;
    snake.boost = nearestThreatDist < fleeDistance * 0.3;
}
export function runSlitherBotAI(
    snake,
    allSnakes,
    food,
    foodGrid = null,
    room = null,
    now = Date.now(),
    deathDrops = null,
    deathDropIds = null,
) {
    if (lockSnakeCashoutInput(snake)) return;
    const head = snake.segments[0];
    const brain = ensureSlitherBotBrain(snake);
    const availableDeathDrops = deathDrops ?? food.filter(f => f.deathDrop);
    const availableDeathDropIds = deathDropIds ?? new Set(availableDeathDrops.map(f => f.id));
    const cachedDeathDropIsLive = snake._deathDropTarget?.id != null
        && availableDeathDropIds.has(snake._deathDropTarget.id);
    if (availableDeathDrops.length > 0 && !cachedDeathDropIsLive && !brain.deathRushPending) {
        brain.deathRushPending = true;
        brain.nextDecisionAt = Math.min(brain.nextDecisionAt, now + 95);
    } else if (availableDeathDrops.length === 0) {
        brain.deathRushPending = false;
    }
    if (now < brain.nextDecisionAt) {
        runBotSafetyReflex(snake, allSnakes, brain, now);
        keepBotSteering(snake, head, room);
        return;
    }
    scheduleNextBotDecision(brain, now);
    brain.deathRushPending = false;

    const minDistThreat = scaleAgarBotDistance(AGAR_BOT_THREAT_RANGE);
    const minDistPrey = scaleAgarBotDistance(AGAR_BOT_PREY_RANGE);
    const minDistFood = scaleAgarBotDistance(AGAR_BOT_FOOD_RANGE);
    const fleeDistance = scaleAgarBotDistance(AGAR_BOT_FLEE_DISTANCE);

    let threat = null;
    let targetPrey = null;
    let nearestThreatDist = minDistThreat * brain.caution;
    let nearestPreyDist = minDistPrey;
    let bestPreyScore = minDistPrey;

    for (const { entity: other } of allSnakes) {
        if (other.id === snake.id) continue;
        const oh = other.segments[0];
        const d = dist(head.x, head.y, oh.x, oh.y);

        if (other.balance > snake.balance * 1.10 && d < nearestThreatDist) {
            nearestThreatDist = d;
            threat = oh;
        } else if (snake.balance > other.balance * 1.10) {
            const retained = other.id === brain.preyTargetId && now < (brain.preyCommitUntil || 0);
            const preyScore = d * (retained ? 0.72 : 1);
            if (d > minDistPrey * (retained ? 1.30 : 1) || preyScore >= bestPreyScore) continue;
            bestPreyScore = preyScore;
            nearestPreyDist = d;
            targetPrey = other;
        }
    }
    const largeHunt = chooseLargeSnakeHuntTarget(
        snake, allSnakes, brain, Math.max(minDistPrey * 2.2, SLITHER.viewRange * 1.65),
    );
    const urgentThreat = threat && nearestThreatDist < fleeDistance * 0.42;
    brain.huntTargetId = null;

    // Death food is scanned across the full map and always beats ambient food
    // and prey. The short cache avoids a full food scan on every server tick.
    let deathDrop = snake._deathDropTarget;
    const deathDropStillExists = deathDrop?.id != null && availableDeathDropIds.has(deathDrop.id);
    if (!deathDropStillExists || now - (snake._lastDeathDropScan || 0) >= 120) {
        deathDrop = findNearestFoodForBot(
            head,
            availableDeathDrops,
            null,
            (room?.sandboxWorldHalf ?? SLITHER.worldHalf) * 2,
            null,
            (f, d2) => preferredFoodScore(snake, brain, f, d2),
        );
        snake._deathDropTarget = deathDrop;
        snake._lastDeathDropScan = now;
    }

    brain.survivalGoal = deathDrop || null;

    if (urgentThreat) {
        aimBotAwayFromThreat(snake, head, threat, fleeDistance, nearestThreatDist, brain);
    } else if (deathDrop) {
        aimBotAtFood(snake, head, deathDrop, brain, now);
        snake.lastTargetUpdate = now;
        snake.boost = dist(head.x, head.y, deathDrop.x, deathDrop.y) > 45;
    } else if (largeHunt) {
        aimBotAtLargeSnake(snake, largeHunt, brain, now);
        snake.lastTargetUpdate = now;
    } else if (threat) {
        const angle = Math.atan2(head.y - threat.y, head.x - threat.x);
        snake.targetX = head.x + Math.cos(angle) * fleeDistance;
        snake.targetY = head.y + Math.sin(angle) * fleeDistance;
        snake.boost = nearestThreatDist < fleeDistance * 0.3;
    } else {
        const targetReached = brain.foodTarget
            && dist(head.x, head.y, brain.foodTarget.x, brain.foodTarget.y) < 34;
        if (!brain.foodTarget || targetReached || now >= brain.nextFoodScanAt) {
            brain.foodTarget = findNearestFoodForBot(
                head,
                food,
                foodGrid,
                minDistFood,
                f => !f.deathDrop,
                (f, d2) => preferredFoodScore(snake, brain, f, d2),
            );
            brain.nextFoodScanAt = now + brain.foodScanMs;
        }

        // Ambient food is still preferred over hunting, but never over death food.
        if (brain.foodTarget && (!targetPrey || Math.random() >= brain.preyChance)) {
            aimBotAtFood(snake, head, brain.foodTarget, brain, now);
            snake.boost = false;
        } else if (targetPrey) {
            aimBotAtPrey(snake, targetPrey, nearestPreyDist, brain, now, fleeDistance);
        } else if (!Number.isFinite(snake.targetX)
            || dist(head.x, head.y, snake.targetX, snake.targetY) < 50) {
            chooseBotWanderTarget(snake, head, brain, now);
            snake.boost = false;
        }
        snake.lastTargetUpdate = now;
    }

    applyBotBodyAvoidance(snake, allSnakes, brain, now);
    brain.nextSafetyScanAt = now + (Number.isFinite(brain.reflexMs) ? brain.reflexMs : 82);
    keepBotSteering(snake, head, room);
}

function applyCompetitiveZoneAvoidance(snake, effectiveRadius, brain, now) {
    const head = snake.segments[0];
    const headDistance = Math.hypot(head.x, head.y);
    if (headDistance < 1e-6) {
        brain.zoneAvoiding = false;
        return false;
    }

    const snakeRadius = headRadiusForSnake(snake);
    const radialAngle = Math.atan2(head.y, head.x);
    const inwardAngle = radialAngle + Math.PI;
    const currentAngle = Number.isFinite(snake.angle) ? snake.angle : inwardAngle;
    const maxTurn = (SLITHER.turnRate * scangForSegmentCount(snake.segments.length))
        / SLITHER.serverTickRate;
    const turnDelta = Math.abs(Math.atan2(
        Math.sin(inwardAngle - currentAngle),
        Math.cos(inwardAngle - currentAngle),
    ));
    const turnTravel = speedForBalance(
        snake.balance,
        false,
        competitiveMinMass(snake.entryFeeUsd),
    ) * Math.min(20, turnDelta / Math.max(0.01, maxTurn));

    // Start the rescue early enough to finish a human-speed turn. Keep extra
    // room while the zone shrinks, but scale down gracefully near the reset.
    const baseMargin = Math.max(110, effectiveRadius * 0.3);
    const maxUsefulMargin = Math.max(35, effectiveRadius * 0.58);
    const safetyMargin = Math.min(260, maxUsefulMargin, baseMargin + turnTravel + 22);
    const safeRadius = Math.max(0, effectiveRadius - snakeRadius - safetyMargin);
    const releaseRadius = Math.max(0, safeRadius - Math.min(55, safetyMargin * 0.28));

    if (!brain.zoneAvoiding && headDistance < safeRadius) return false;
    if (brain.zoneAvoiding && headDistance <= releaseRadius) {
        brain.zoneAvoiding = false;
        brain.zoneTurnDirection = 0;
        return false;
    }

    if (!brain.zoneAvoiding) {
        let delta = Math.atan2(
            Math.sin(inwardAngle - currentAngle),
            Math.cos(inwardAngle - currentAngle),
        );
        if (Math.abs(delta) > Math.PI - 0.08) {
            delta = (brain.wanderDirection || 1) * Math.PI;
        }
        brain.zoneTurnDirection = Math.sign(delta) || brain.wanderDirection || 1;
    }
    brain.zoneAvoiding = true;
    brain.zoneAvoidingSince = brain.zoneAvoidingSince || now;

    // A slight personal tangent prevents every arena bot from stacking on the
    // same radial line, while retaining a very strong inward component.
    const rescueAngle = inwardAngle + brain.zoneTurnDirection * 0.16;
    const rescueDistance = Math.max(260, safetyMargin * 1.8);
    snake.targetX = head.x + Math.cos(rescueAngle) * rescueDistance;
    snake.targetY = head.y + Math.sin(rescueAngle) * rescueDistance;
    snake.inputDx = snake.targetX - head.x;
    snake.inputDy = snake.targetY - head.y;
    snake.boost = false;
    return true;
}
export function runCompetitiveSlitherBotAI(
    snake,
    allSnakes,
    food,
    effectiveRadius,
    paidDeathDrops,
    paidDeathDropIds,
    now = Date.now(),
) {
    if (lockSnakeCashoutInput(snake)) return;
    const head = snake.segments[0];
    const brain = ensureSlitherBotBrain(snake);
    brain.survivalGoal = snake._paidDeathDropTarget?.id != null && paidDeathDropIds.has(snake._paidDeathDropTarget.id) ? snake._paidDeathDropTarget : null;
    if (applyCompetitiveZoneAvoidance(snake, effectiveRadius, brain, now)) {
        snake.inputDx = snake.targetX - head.x;
        snake.inputDy = snake.targetY - head.y;
        return;
    }

    const cachedPaidDropIsLive = snake._paidDeathDropTarget?.id != null
        && paidDeathDropIds.has(snake._paidDeathDropTarget.id);
    if (paidDeathDrops.length > 0 && !cachedPaidDropIsLive && !brain.deathRushPending) {
        brain.deathRushPending = true;
        brain.nextDecisionAt = Math.min(brain.nextDecisionAt, now + 95);
    } else if (paidDeathDrops.length === 0) {
        brain.deathRushPending = false;
    }

    if (now < brain.nextDecisionAt) {
        runBotSafetyReflex(snake, allSnakes, brain, now);
        snake.inputDx = snake.targetX - head.x;
        snake.inputDy = snake.targetY - head.y;
        return;
    }
    scheduleNextBotDecision(brain, now);
    brain.deathRushPending = false;

    const minDistThreat = scaleAgarBotDistance(AGAR_BOT_THREAT_RANGE);
    const minDistPrey = scaleAgarBotDistance(AGAR_BOT_PREY_RANGE);
    const minDistFood = scaleAgarBotDistance(AGAR_BOT_FOOD_RANGE);
    const fleeDistance = scaleAgarBotDistance(AGAR_BOT_FLEE_DISTANCE);
    let threat = null;
    let targetPrey = null;
    let nearestThreatDist = minDistThreat * brain.caution;
    let nearestPreyDist = minDistPrey;
    let bestPreyScore = minDistPrey;

    for (const { entity: other } of allSnakes) {
        if (other.id === snake.id) continue;
        const otherHead = other.segments[0];
        const d = dist(head.x, head.y, otherHead.x, otherHead.y);
        if (other.balance > snake.balance * 1.10 && d < nearestThreatDist) {
            nearestThreatDist = d;
            threat = otherHead;
        } else if (snake.balance > other.balance * 1.10) {
            const retained = other.id === brain.preyTargetId && now < (brain.preyCommitUntil || 0);
            const preyScore = d * (retained ? 0.72 : 1);
            if (d > minDistPrey * (retained ? 1.30 : 1) || preyScore >= bestPreyScore) continue;
            bestPreyScore = preyScore;
            nearestPreyDist = d;
            targetPrey = other;
        }
    }
    const largeHunt = chooseLargeSnakeHuntTarget(
        snake, allSnakes, brain, Math.max(minDistPrey * 2.2, effectiveRadius * 1.35),
    );
    const urgentThreat = threat && nearestThreatDist < fleeDistance * 0.42;
    brain.huntTargetId = null;

    // Paid death drops stay the strongest food target in arena mode. Scanning is
    // cached, while each bot's route and boost appetite remain individual.
    const deathDropRange = Math.max(minDistFood, effectiveRadius * 2);
    let paidDeathDrop = snake._paidDeathDropTarget;
    const targetStillExists = paidDeathDrop?.id != null && paidDeathDropIds.has(paidDeathDrop.id);
    if (!targetStillExists || now - (snake._lastPaidDeathDropScan || 0) >= 120) {
        paidDeathDrop = findNearestFoodForBot(
            head,
            paidDeathDrops,
            null,
            deathDropRange,
            null,
            (f, d2) => preferredFoodScore(snake, brain, f, d2),
        );
        snake._paidDeathDropTarget = paidDeathDrop;
        snake._lastPaidDeathDropScan = now;
    }
    brain.survivalGoal = paidDeathDrop || null;

    if (urgentThreat) {
        aimBotAwayFromThreat(snake, head, threat, fleeDistance, nearestThreatDist, brain);
    } else if (paidDeathDrop) {
        aimBotAtFood(snake, head, paidDeathDrop, brain, now);
        snake.lastTargetUpdate = now;
        snake.boost = dist(head.x, head.y, paidDeathDrop.x, paidDeathDrop.y) > 45;
    } else if (largeHunt) {
        aimBotAtLargeSnake(snake, largeHunt, brain, now);
        snake.lastTargetUpdate = now;
    } else if (threat) {
        const angle = Math.atan2(head.y - threat.y, head.x - threat.x);
        snake.targetX = head.x + Math.cos(angle) * fleeDistance;
        snake.targetY = head.y + Math.sin(angle) * fleeDistance;
        snake.boost = nearestThreatDist < fleeDistance * 0.3;
    } else {
        const targetReached = brain.foodTarget
            && dist(head.x, head.y, brain.foodTarget.x, brain.foodTarget.y) < 34;
        if (!brain.foodTarget || targetReached || now >= brain.nextFoodScanAt) {
            brain.foodTarget = findNearestFoodForBot(
                head,
                food,
                null,
                minDistFood,
                f => !f.competitiveDeathDrop,
                (f, d2) => preferredFoodScore(snake, brain, f, d2),
            );
            brain.nextFoodScanAt = now + brain.foodScanMs;
        }

        if (brain.foodTarget && (!targetPrey || Math.random() >= brain.preyChance)) {
            aimBotAtFood(snake, head, brain.foodTarget, brain, now);
            snake.boost = false;
        } else if (targetPrey) {
            aimBotAtPrey(snake, targetPrey, nearestPreyDist, brain, now, fleeDistance);
        } else if (!Number.isFinite(snake.targetX)
            || dist(head.x, head.y, snake.targetX, snake.targetY) < 50) {
            const maxTargetRadius = Math.max(0, effectiveRadius - 220);
            chooseBotWanderTarget(snake, head, brain, now);
            const targetDistance = Math.hypot(snake.targetX, snake.targetY);
            if (targetDistance > maxTargetRadius && targetDistance > 1e-6) {
                snake.targetX *= maxTargetRadius / targetDistance;
                snake.targetY *= maxTargetRadius / targetDistance;
            }
            snake.boost = false;
        }
        snake.lastTargetUpdate = now;
    }

    applyBotBodyAvoidance(snake, allSnakes, brain, now);
    brain.nextSafetyScanAt = now + (Number.isFinite(brain.reflexMs) ? brain.reflexMs : 82);
    snake.inputDx = snake.targetX - head.x;
    snake.inputDy = snake.targetY - head.y;
}

function checkWallCollision(snake, room) {
    const head = snake.segments[0];
    const r = headRadiusForSnake(snake);
    const limit = (room?.sandboxWorldHalf ?? SLITHER.worldHalf) - r;
    return Math.hypot(head.x, head.y) > limit;
}

function distPointToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-6) return dist(px, py, ax, ay);
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return dist(px, py, ax + t * dx, ay + t * dy);
}
function closestPointsBetweenSegments(headA, headB, bodyA, bodyB) {
    const headDx = headB.x - headA.x;
    const headDy = headB.y - headA.y;
    const bodyDx = bodyB.x - bodyA.x;
    const bodyDy = bodyB.y - bodyA.y;
    const offsetX = headA.x - bodyA.x;
    const offsetY = headA.y - bodyA.y;
    const headLengthSq = headDx * headDx + headDy * headDy;
    const bodyLengthSq = bodyDx * bodyDx + bodyDy * bodyDy;
    const bodyOffsetDot = bodyDx * offsetX + bodyDy * offsetY;
    let headT = 0;
    let bodyT = 0;

    if (headLengthSq <= 1e-9) {
        bodyT = bodyLengthSq > 1e-9
            ? Math.max(0, Math.min(1, bodyOffsetDot / bodyLengthSq))
            : 0;
    } else {
        const headOffsetDot = headDx * offsetX + headDy * offsetY;
        if (bodyLengthSq <= 1e-9) {
            headT = Math.max(0, Math.min(1, -headOffsetDot / headLengthSq));
        } else {
            const directionsDot = headDx * bodyDx + headDy * bodyDy;
            const denominator = headLengthSq * bodyLengthSq - directionsDot * directionsDot;
            if (Math.abs(denominator) > 1e-9) {
                headT = Math.max(0, Math.min(1,
                    (directionsDot * bodyOffsetDot - headOffsetDot * bodyLengthSq) / denominator));
            }
            bodyT = (directionsDot * headT + bodyOffsetDot) / bodyLengthSq;
            if (bodyT < 0) {
                bodyT = 0;
                headT = Math.max(0, Math.min(1, -headOffsetDot / headLengthSq));
            } else if (bodyT > 1) {
                bodyT = 1;
                headT = Math.max(0, Math.min(1,
                    (directionsDot - headOffsetDot) / headLengthSq));
            }
        }
    }

    return {
        headX: headA.x + headDx * headT,
        headY: headA.y + headDy * headT,
        bodyT,
        bodyX: bodyA.x + bodyDx * bodyT,
        bodyY: bodyA.y + bodyDy * bodyT,
    };
}


function snakeMouthPoint(snake) {
    const head = snake.segments[0];
    const r = headRadiusForSnake(snake);
    const angle = snake.angle ?? 0;
    const fwd = r * SLITHER.foodMouthForward;
    return {
        x: head.x + Math.cos(angle) * fwd,
        y: head.y + Math.sin(angle) * fwd,
        r,
    };
}

function rememberSnakeMouthBeforeMove(snake) {
    const mouth = snakeMouthPoint(snake);
    snake._prevMouthX = mouth.x;
    snake._prevMouthY = mouth.y;
}

function foodPickupReach(snakeRadius, foodRadius) {
    return snakeRadius + foodRadius + 6;
}

function foodWithinPickup(snake, fx, fy, foodRadius, mouth = null) {
    const pick = mouth || snakeMouthPoint(snake);
    const reach = foodPickupReach(pick.r, foodRadius);
    if (dist(pick.x, pick.y, fx, fy) <= reach) return true;

    const px = snake._prevMouthX;
    const py = snake._prevMouthY;
    if (px == null || py == null) return false;
    return distPointToSegment(fx, fy, px, py, pick.x, pick.y) <= reach;
}

function checkSelfCollision(_snake) {
    // Self-overlap is allowed — crossing your own body does not kill you.
    return false;
}

function lethalBodyStart(snake, radius) {
    const spacing = segmentSpacingForSegmentCount(snake.segments?.length || SLITHER.spawnSegments);
    return Math.max(2, (radius * SLITHER.lethalBodyStartRadius) / Math.max(1, spacing));
}

function firstLethalBodySegment(snake, radius) {
    return Math.ceil(lethalBodyStart(snake, radius));
}

/** Proportional lethal core: grows with both snakes but stays inside the rendered edges. */
export function bodyCollisionThreshold(headRadius, bodyRadius) {
    return (Math.max(0, headRadius) + Math.max(0, bodyRadius)) * SLITHER.bodyCollisionScale;
}

export function bodyCollisionThresholdForApproach(headRadius, bodyRadius, forwardAlignment = 0) {
    const base = bodyCollisionThreshold(headRadius, bodyRadius);
    const forward = Math.max(0, Math.min(1, forwardAlignment));
    // Square the alignment so a shallow diagonal/graze remains close to the
    // normal side hitbox. The full inset applies only straight ahead.
    const frontInset = Math.max(0, headRadius) * SLITHER.headFrontCollisionInsetScale * forward * forward;
    return Math.max(0, base - frontInset);
}

// A collision with the first radius of lethal neck can be reciprocal on a
// tight turn. A hit farther down either trail is an independent body hit.
const NECK_HIT = 1;
const BODY_HIT = 2;

function bodyHit(attacker, blocker) {
    const { head, previous, radius, ux, uy } = attacker;
    const { snake: other, radius: otherRadius } = blocker;
    if (attacker.fixed) return 0;
    const reach = bodyCollisionThreshold(radius, otherRadius);
    const minX = Math.min(previous.x, head.x) - reach;
    const maxX = Math.max(previous.x, head.x) + reach;
    const minY = Math.min(previous.y, head.y) - reach;
    const maxY = Math.max(previous.y, head.y) + reach;
    if (other.minX !== undefined && (maxX < other.minX || minX > other.maxX
        || maxY < other.minY || minY > other.maxY)) return 0;

    const segments = other.segments;
    const start = blocker.bodyStart;
    if (start > segments.length - 1) return 0;
    const first = Math.floor(start);
    for (let i = first; i < segments.length; i++) {
        const from = segments[i];
        const b = segments[Math.min(segments.length - 1, i + 1)];
        if ((from.x < minX && b.x < minX) || (from.x > maxX && b.x > maxX)
            || (from.y < minY && b.y < minY) || (from.y > maxY && b.y > maxY)) continue;
        // The lethal body starts partway along this chord. Rounding up to the
        // next whole segment opened a gap that grew with segment spacing.
        const t = i === first ? start - first : 0;
        const a = t ? { x: from.x + (b.x - from.x) * t, y: from.y + (b.y - from.y) * t } : from;
        const closest = closestPointsBetweenSegments(previous, head, a, b);
        const dx = closest.bodyX - closest.headX;
        const dy = closest.bodyY - closest.headY;
        const distance = Math.hypot(dx, dy);
        const alignment = distance > 1e-6 ? (ux * dx + uy * dy) / distance : 1;
        if (distance < bodyCollisionThresholdForApproach(radius, otherRadius, alignment)) {
            const depth = (i + t + (1 - t) * closest.bodyT - start) * blocker.spacing;
            return depth < otherRadius ? NECK_HIT : BODY_HIT;
        }
    }
    return 0;
}

function snakeCollider(snake) {
    const head = snake.segments[0];
    const fixed = !!(snake.frozen || snake.isStatic);
    const previous = fixed ? head : { x: snake._prevHeadX ?? head.x, y: snake._prevHeadY ?? head.y };
    const dx = head.x - previous.x;
    const dy = head.y - previous.y;
    const speed = Math.hypot(dx, dy);
    const angle = snake.angle ?? Math.atan2(dy, dx);
    const radius = headRadiusForSnake(snake);
    return {
        snake, head, previous, fixed, radius, dx, dy, speed,
        ux: Math.cos(angle), uy: Math.sin(angle),
        bodyStart: lethalBodyStart(snake, radius),
        spacing: segmentSpacingForSegmentCount(snake.segments.length),
    };
}

// Solve |relative position + t * relative movement| = reach. Use the
// entry normal, not the closest point (which loses who cut across whom).
function headContactTime(a, b) {
    const x = b.previous.x - a.previous.x;
    const y = b.previous.y - a.previous.y;
    const dx = b.dx - a.dx;
    const dy = b.dy - a.dy;
    const reach = SLITHER.headCollisionScale * (a.radius + b.radius);
    const gap = x * x + y * y - reach * reach;
    if (gap < 0) return 0;
    const approach = -(x * dx + y * dy);
    if (approach <= 0) return null;
    const discriminant = approach * approach - (dx * dx + dy * dy) * gap;
    if (discriminant <= 0) return null;
    const time = gap / (approach + Math.sqrt(discriminant));
    return time < 1 ? time : null;
}

function resolveHeadContact({ a, b, time, mutualNeck }, dead) {
    if (dead.has(a.snake.id) || dead.has(b.snake.id)) return;
    const killA = () => dead.set(a.snake.id, b.snake);
    const killB = () => dead.set(b.snake.id, a.snake);
    if (a.fixed) return killB();
    if (b.fixed) return killA();

    let x = b.previous.x - a.previous.x + time * (b.dx - a.dx);
    let y = b.previous.y - a.previous.y + time * (b.dy - a.dy);
    if (Math.hypot(x, y) < 1e-6) {
        x = a.ux - b.ux;
        y = a.uy - b.uy;
    }
    const distance = Math.hypot(x, y) || 1;
    const facingA = (a.ux * x + a.uy * y) / distance;
    const facingB = -(b.ux * x + b.uy * y) / distance;
    const closing = a.speed || b.speed
        ? (a.dx - b.dx) * x + (a.dy - b.dy) * y
        : facingA + facingB;
    // Allow parallel brushes and separation. Two real neck hits still need
    // a verdict even if the heads have already passed one another.
    if (!mutualNeck && (closing <= 1e-8 || Math.max(facingA, facingB) < 0.18)) return;

    // Reserve double deaths for two noses aimed almost exactly at each other.
    if (facingA > 0.994 && facingB > 0.994 && a.ux * b.ux + a.uy * b.uy < -0.995) {
        killA();
        killB();
        return;
    }
    // The more directly aimed nose runs into the other snake's flank.
    // Equal-angle crossings yield to the right (screen Y increases downward).
    if (Math.abs(facingA - facingB) > 1e-6) return facingA > facingB ? killA() : killB();
    const cross = a.ux * b.uy - a.uy * b.ux;
    if (Math.abs(cross) > 1e-6) return cross < 0 ? killA() : killB();
    if (Math.abs(a.speed - b.speed) > 1e-6) return a.speed > b.speed ? killA() : killB();
    // Exactly opposite, equally fast and equally angled: neither has the
    // cutoff. Resolve a mirrored crash now instead of letting the heads
    // cross and killing both on the next neck check. Allow a clean skim.
    const laneGap = Math.abs(a.ux * y - a.uy * x);
    if (mutualNeck || laneGap < bodyCollisionThreshold(a.radius, b.radius)) {
        killA();
        killB();
    }
}

export function resolveAllSnakeCollisions(allSnakes) {
    const dead = new Map();
    const now = Date.now();
    const colliders = [];
    const contacts = [];
    for (const { entity } of allSnakes) {
        if (entity.segments?.[0] && !(entity.spawnGraceUntil > now)) colliders.push(snakeCollider(entity));
    }

    for (let i = 0; i < colliders.length; i++) {
        const a = colliders[i];
        for (let j = i + 1; j < colliders.length; j++) {
            const b = colliders[j];
            if (a.snake.id === b.snake.id || (a.fixed && b.fixed)) continue;
            const hitA = bodyHit(a, b);
            const hitB = bodyHit(b, a);
            const mutualNeck = hitA === NECK_HIT && hitB === NECK_HIT;
            if ((hitA || hitB) && !mutualNeck) {
                if (hitA && hitA >= hitB && !dead.has(a.snake.id)) dead.set(a.snake.id, b.snake);
                if (hitB && hitB >= hitA && !dead.has(b.snake.id)) dead.set(b.snake.id, a.snake);
                continue;
            }
            const time = headContactTime(a, b);
            if (time !== null || mutualNeck) contacts.push({ a, b, time: time ?? 1, mutualNeck });
        }
    }

    // Established cutoffs take priority. A head knocked out earlier this
    // tick cannot eliminate another head later in the same sweep.
    contacts.sort((a, b) => a.time - b.time);
    for (const contact of contacts) resolveHeadContact(contact, dead);
    return dead;
}


const SLITHER_FOOD_CELL = 64;

function buildSlitherFoodGrid(food, existingGrid) {
    const grid = existingGrid || new Map();
    if (existingGrid) {
        for (const bucket of grid.values()) {
            bucket.length = 0;
        }
    }
    for (let i = 0; i < food.length; i++) {
        const f = food[i];
        const cx = Math.floor(f.x / SLITHER_FOOD_CELL);
        const cy = Math.floor(f.y / SLITHER_FOOD_CELL);
        const key = (cx + 2000) + (cy + 2000) * 10000;
        let bucket = grid.get(key);
        if (!bucket) {
            bucket = [];
            grid.set(key, bucket);
        }
        bucket.push(f);
    }
    return grid;
}

function serializeVisibleSlitherFood(f, radius = SLITHER.foodRadius) {
    return {
        id: f.id,
        x: f.x,
        y: f.y,
        hue: f.hue,
        tint: f.tint,
        radius: f.radius || radius,
        golden: !!f.golden,
        deathDrop: !!f.deathDrop,
    };
}

/** Spatial query for network culling — avoids scanning all pellets per player. */
export function collectSlitherFoodInView(food, foodGrid, hx, hy, range, maxCount, radius = SLITHER.foodRadius, deathDropBudget = 0) {
    const inRange = [];
    if (foodGrid) {
        const minCx = Math.floor((hx - range) / SLITHER_FOOD_CELL);
        const maxCx = Math.floor((hx + range) / SLITHER_FOOD_CELL);
        const minCy = Math.floor((hy - range) / SLITHER_FOOD_CELL);
        const maxCy = Math.floor((hy + range) / SLITHER_FOOD_CELL);
        for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cy = minCy; cy <= maxCy; cy++) {
                const key = (cx + 2000) + (cy + 2000) * 10000;
                const bucket = foodGrid.get(key);
                if (!bucket) continue;
                for (let i = 0; i < bucket.length; i++) {
                    const f = bucket[i];
                    const dx = f.x - hx;
                    if (Math.abs(dx) > range) continue;
                    const dy = f.y - hy;
                    if (Math.abs(dy) > range) continue;
                    inRange.push(f);
                }
            }
        }
    } else {
        for (let i = 0; i < food.length; i++) {
            const f = food[i];
            if (isInView(hx, hy, f.x, f.y, range)) inRange.push(f);
        }
    }

    const nearestFirst = (a, b) => {
        const da = (a.x - hx) ** 2 + (a.y - hy) ** 2;
        const db = (b.x - hx) ** 2 + (b.y - hy) ** 2;
        return da - db;
    };
    const limit = (items, count) => items.length <= count ? items : items.sort(nearestFirst).slice(0, count);
    // Even in a very dense viewport, new death trails don't evict the
    // ambient pellets already being sent to the client.
    const visible = deathDropBudget
        ? limit(inRange.filter(f => !f.deathDrop), maxCount).concat(limit(inRange.filter(f => f.deathDrop), deathDropBudget))
        : limit(inRange, maxCount);
    return visible.map(f => serializeVisibleSlitherFood(f, radius));
}

function checkFoodCollisions(snake, room, foodGrid = null) {
    const mouth = snakeMouthPoint(snake);
    const sweep = (snake._prevMouthX != null)
        ? dist(snake._prevMouthX, snake._prevMouthY, mouth.x, mouth.y)
        : 0;
    const maxReach = foodPickupReach(mouth.r, SLITHER.foodRadius) + sweep + 8;

    const tryPickup = (f) => {
        const idx = room.slitherFood.indexOf(f);
        if (idx < 0) return false;
        const foodR = f.radius || SLITHER.foodRadius;
        const reach = foodPickupReach(mouth.r, foodR) + sweep;
        const fdx = mouth.x - f.x;
        if (Math.abs(fdx) > reach) return false;
        const fdy = mouth.y - f.y;
        if (Math.abs(fdy) > reach) return false;
        if (!foodWithinPickup(snake, f.x, f.y, foodR, mouth)) return false;
        applySlitherFoodPickup(snake, f, room);
        room.slitherFood.splice(idx, 1);
        return true;
    };

    if (foodGrid) {
        const minCx = Math.floor((mouth.x - maxReach) / SLITHER_FOOD_CELL);
        const maxCx = Math.floor((mouth.x + maxReach) / SLITHER_FOOD_CELL);
        const minCy = Math.floor((mouth.y - maxReach) / SLITHER_FOOD_CELL);
        const maxCy = Math.floor((mouth.y + maxReach) / SLITHER_FOOD_CELL);
        for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cy = minCy; cy <= maxCy; cy++) {
                const key = (cx + 2000) + (cy + 2000) * 10000;
                const bucket = foodGrid.get(key);
                if (!bucket) continue;
                for (let i = bucket.length - 1; i >= 0; i--) {
                    tryPickup(bucket[i]);
                }
            }
        }
        return;
    }

    for (let i = room.slitherFood.length - 1; i >= 0; i--) {
        tryPickup(room.slitherFood[i]);
    }
}

/** Drop a dead snake's mass as pick-up food along its body (slither.io style). */
function dropSnakeAsFood(room, snake) {
    const mass = Math.max(0, snake.balance || 0);
    const dollars = Math.max(0, snake.dollarBalance ?? snake.balance ?? 0);
    const segs = snake.segments;
    if (mass <= 1e-9 || !segs?.length) return;

    const demo = usesDemoBots(room);
    const pelletCount = demo ? demoDeathPelletCount(room.slitherFood, segs.length) : segs.length;
    const massEach = mass / pelletCount;
    const dollarEach = dollars / pelletCount;

    for (let i = 0; i < pelletCount; i++) {
        const seg = segs[demo ? Math.round(i * (segs.length - 1) / Math.max(1, pelletCount - 1)) : i];
        const jitter = 4; // Very small jitter to retain snake shape
        room.slitherFood.push({
            id: randId(),
            x: seg.x + (Math.random() - 0.5) * jitter,
            y: seg.y + (Math.random() - 0.5) * jitter,
            balance: massEach,
            dollarValue: dollarEach,
            hue: tintHue(slitherDropTint(snake.color, i / Math.max(1, pelletCount - 1), i)),
            tint: slitherDropTint(snake.color, i / Math.max(1, pelletCount - 1), i),
            radius: SLITHER.foodRadius + 0.5,
            deathDrop: true,
            ...(demo && { demoDropExpiresAt: demoDropExpiry(room) }),
        });
    }
}

function eliminateSnake(room, snake, killer, io, User, isHuman, returnToPool = true, Transaction = null) {
    const lostDollars = snake.dollarBalance ?? snake.balance ?? 0;

    // Any sub-pellet boost remainder was already debited from the snake. Put
    // it back in the funded food pool before the entity disappears.
    if (isCoupledSlitherRoom(room)) flushSlitherBoostReserve(room, snake);

    if (killer && killer.id !== snake.id) {
        killer.kills = (killer.kills || 0) + 1;
        emitGameKill(io, room, 'slither', killer, snake);
    }

    // slither.io: victim mass drops as pellets; killer does not absorb balance
    if (snake.balance > 0 || lostDollars > 0) {
        if (killer || isHuman) {
            dropSnakeAsFood(room, snake);
        } else if (returnToPool) {
            room.foodPoolBalance += lostDollars;
        }
    }

    if (isHuman) {
        const socketId = snake.id;
        if (snake.removeTimeout) {
            clearTimeout(snake.removeTimeout);
            delete snake.removeTimeout;
        }
        if (!snake.disconnected) {
            if (!room.spectators) room.spectators = [];
            room.spectators = room.spectators.filter(s => s.id !== socketId);
            const head = snake.segments?.[0];
            room.spectators.push({
                id: socketId,
                x: head?.x ?? snake.x ?? 0,
                y: head?.y ?? snake.y ?? 0,
            });

            if (snake.isBattleRoyale) {
                const placement = room.players.filter(p => p.id !== snake.id).length + 1;
                io.to(socketId).emit('brEliminated', {
                    placement,
                    playersRemaining: placement - 1,
                    reason: killer ? 'killed' : 'eliminated',
                    prizePool: room.prizePool,
                });
            }
            io.to(socketId).emit('RIP');
        }
        room.players = room.players.filter(p => p.id !== snake.id);
        if (snake.mongoId && !snake.personalFreePlay) {
            User.findByIdAndUpdate(snake.mongoId, { $inc: { playtime: Date.now() - snake.startTime } }).catch(() => {});
        }
        if (Transaction && snake.mongoId) {
            Transaction.create({
                userId: snake.mongoId,
                type: 'game',
                amount: lostDollars,
                meta: {
                    reason: snake.isBattleRoyale
                        ? 'BR Eliminated'
                        : snake.isTournament ? 'Tournament Death' : 'Arena Death',
                    event: 'death',
                    mode: 'slither',
                    entryFeeUsd: snake.isTournament ? 1 : (snake.entryFeeUsd ?? DEFAULT_ENTRY_FEE),
                    isFreeTicketPlay: !!snake.isFreeTicketPlay,
                    gameSessionId: snake.gameSessionId || null,
                    ...(snake.isTournament ? { tournamentId: snake.tournamentId, attempt: snake.tournamentAttempt } : {}),
                },
                excludedFromReports: !!snake.personalFreePlay,
                status: 'confirmed',
            }).catch(err => console.error('Error logging slither death:', err));
        }
    } else {
        room.slitherBots = room.slitherBots.filter(b => b.id !== snake.id);
    }

    return lostDollars;
}

const MAX_NETWORK_SEGMENTS = 120;

/** Slight inward settling, independent of total snake length. */
export function relaxSnakeTrail(path) {
    if (path.length < 4) return;
    let prevX = path[1].x;
    let prevY = path[1].y;
    for (let i = 2; i < path.length - 1; i++) {
        const p = path[i];
        const next = path[i + 1];
        const oldX = p.x;
        const oldY = p.y;
        p.x += ((prevX + next.x) * 0.5 - p.x) * 0.012;
        p.y += ((prevY + next.y) * 0.5 - p.y) * 0.012;
        prevX = oldX;
        prevY = oldY;
    }
}
const MAX_VISIBLE_FOOD = 800;
// Keep normal Slither lighter than before while retaining a larger cap than
// Agar. Removed pellet value is returned to the room's food pool.
const MAX_SLITHER_FOOD_TOTAL = Math.max(
    200,
    Math.floor(Number(process.env.NORMAL_SLITHER_MAX_FOOD || 1000)),
);
const TOURNAMENT_SLITHER_FOOD_TOTAL = 4000;
const SLITHER_FOOD_SYNC_INTERVAL_MS = 375;
const SLITHER_FOOD_REFILL_BATCH = 24;
const TOURNAMENT_SLITHER_FOOD_REFILL_BATCH = 120;
const SLITHER_MINIMAP_BROADCAST_INTERVAL = 4;
/** Extra beyond snake viewRange — tuned to client viewport (~W/2/zoom + margin), not whole arena. */
const SLITHER_FOOD_VIEW_EXTRA = 200;
const SLITHER_FOOD_BROADCAST_INTERVAL = 3;

export function downsampleSegmentsForNetwork(segments, maxPoints = MAX_NETWORK_SEGMENTS) {
    // A fixed 72-point spine can reduce a tightly coiled giant to a polygon,
    // or skip an entire loop. Bound sample separation relative to body radius.
    // Quantized sample counts avoid constantly changing interpolation topology.
    const radius = headRadiusForSegmentCount(segments.length);
    const arc = pathArcLength(segments);
    const required = Math.ceil((arc / Math.max(2.4, radius * 0.6) + 1) / 16) * 16;
    maxPoints = Math.min(segments.length, Math.max(maxPoints, required));
    if (segments.length <= maxPoints) {
        return segments.map(s => ({ x: Math.round(s.x * 10) / 10, y: Math.round(s.y * 10) / 10 }));
    }
    const slim = [];
    for (let i = 0; i < maxPoints; i++) {
        const idx = Math.round((i * (segments.length - 1)) / (maxPoints - 1));
        const s = segments[idx];
        if (s) {
            slim.push({ x: Math.round(s.x * 10) / 10, y: Math.round(s.y * 10) / 10 });
        }
    }
    return slim;
}

function serializeSnake(snake, isYou) {
    const sct = snake.segments.length;
    const sc = radiusScaleForSegmentCount(sct + Math.max(0, snake.fam || 0));
    const lengthSc = scaleForSegmentCount(sct);
    const segments = downsampleSegmentsForNetwork(snake.segments, isYou ? MAX_NETWORK_SEGMENTS : 72);
    return {
        id: snake.id,
        name: snake.username,
        balance: snake.balance,
        dollarBalance: snake.dollarBalance,
        color: snake.color,
        isBot: !!snake.isBot,
        isYou,
        segments,
        sct,
        angle: snake.angle || 0,
        sc,
        fam: snake.fam ?? 0,
        wsep: SLITHER.segmentSepFactor * lengthSc,
        radius: SLITHER.baseRadius * sc,
        boost: !!snake.boost,
        ...(snake.spawnGraceUntil > Date.now() ? { spawnGraceUntil: snake.spawnGraceUntil } : {}),
        cashoutHoldActive: !!snake.cashoutHoldActive,
        cashoutHoldStartedAt: snake.cashoutHoldStartedAt || 0,
        isCashingOut: !!snake.isCashingOut,
        cashOutEndTime: snake.cashOutEndTime || 0,
        ...(isYou ? { kills: snake.kills || 0 } : {}),
    };
}

function isInView(cx, cy, x, y, range) {
    return Math.abs(x - cx) <= range && Math.abs(y - cy) <= range;
}

export function syncSlitherFood(room, foodBlobValue, budget, humansInArena, densityPerHuman = 250.0) {
    if (humansInArena <= 0) {
        // A dead player remains in this room as a spectator. Keep the current
        // pellets visible until the room is genuinely empty.
        if ((room.spectators?.length || 0) > 0) {
            enforceSlitherFoodCap(room);
            return;
        }
        clearSlitherFood(room);
        return;
    }

    const now = Date.now();
    if (!room._lastSlitherFoodSync) room._lastSlitherFoodSync = 0;
    if (now - room._lastSlitherFoodSync < SLITHER_FOOD_SYNC_INTERVAL_MS) return;
    room._lastSlitherFoodSync = now;

    const demo = usesDemoBots(room);
    const densityScale = slitherFoodDensityScale() * (demo ? DEMO_AMBIENT_FOOD_MULTIPLIER : 1);
    let goldenValueOnMap = 0;
    let normalCount = 0;
    let protectedCount = 0;
    for (const f of room.slitherFood) {
        if (f.golden) goldenValueOnMap += slitherFoodDollarValue(f);
        if (demo ? isAmbientSlitherFood(f) : !f.golden && !f.deathDrop) normalCount++;
        else if (!demo || !f.deathDrop) protectedCount++;
    }
    const extraTarget = Math.max(0, room.adminFoodExtraTargets?.slither || 0);
    const foodValueTarget = Math.max(0, Math.min(humansInArena * densityPerHuman * densityScale
        + extraTarget * foodBlobValue, budget) - goldenValueOnMap);
    const rawTargetFoodCount = Math.floor(foodValueTarget / foodBlobValue);
    const maxFoodTotal = room.isTournament ? TOURNAMENT_SLITHER_FOOD_TOTAL : slitherFoodCap(room);
    const targetFoodCount = cappedAmbientFoodTarget(
        rawTargetFoodCount,
        protectedCount,
        maxFoodTotal,
    );

    const addThreshold = Math.floor(targetFoodCount * 0.94);
    const trimThreshold = Math.ceil(targetFoodCount * 1.12);

    if (normalCount < addThreshold) {
        addSlitherFood(
            room,
            Math.min(
                room.isTournament ? TOURNAMENT_SLITHER_FOOD_REFILL_BATCH : SLITHER_FOOD_REFILL_BATCH,
                addThreshold - normalCount,
            ),
            foodBlobValue,
            foodValueTarget + goldenValueOnMap,
        );
    } else if (normalCount > trimThreshold) {
        trimSlitherFood(room, targetFoodCount);
    }
    enforceSlitherFoodCap(room, maxFoodTotal);
}

/**
 * Run one slither physics tick. Returns leaderboard entries for slither mode.
 */
export function processSlitherRoom(room, io, User, Transaction = null, solPriceUsd = 0) {
    const isBR = room.isBattleRoyale === true;
    const demo = usesDemoBots(room);
    if (demo) ageDemoDeathFood(room, Date.now(), true);
    const resetZone = !isBR && !room.isSandbox && !room.isTournament && Number.isFinite(room.resetAt)
        ? getArenaResetZone(room.resetAt, Date.now(), { radius: SLITHER.worldHalf }) : null;
    const slitherHumans = room.players.filter(p => !p.disconnected && p.mode === 'slither');
    const humanCount = slitherHumans.length;

    const allSnakes = getAllSlitherSnakes(room);
    const toRemove = [];
    const sandboxSkipDeathCollisions = room.isSandbox && room.sandboxInvincible;
    const sandboxSkipFoodCollisions = sandboxSkipDeathCollisions && !room.sandboxBotAi;
    room._sharedFoodGrid = room.slitherFood.length > 80 ? buildSlitherFoodGrid(room.slitherFood, room._sharedFoodGrid) : null;
    const foodGrid = room._sharedFoodGrid;
    const deathDrops = room.slitherFood.filter(f => f.deathDrop);
    const deathDropIds = new Set(deathDrops.map(f => f.id));

    // Update golden food blobs movement: float gently and flee from nearby snakes
    const nowTicks = room._slitherBroadcastTick || 0;
    for (const f of room.slitherFood) {
        if (!f.golden) continue;
        
        // Float logic: drift using a wave motion
        if (f.vx === undefined) {
            f.vx = (Math.random() - 0.5) * 0.4;
            f.vy = (Math.random() - 0.5) * 0.4;
            f.floatAngle = Math.random() * Math.PI * 2;
        }
        
        f.floatAngle += 0.04;
        let driftX = Math.cos(f.floatAngle) * 0.16 + f.vx;
        let driftY = Math.sin(f.floatAngle) * 0.16 + f.vy;
        
        // Flee logic: check if any snake head is nearby and flee from it
        let nearestSnake = null;
        let minDist2 = 14400; // 120 units reach
        for (const { entity: snake } of allSnakes) {
            const head = snake.segments?.[0];
            if (!head) continue;
            const dx = f.x - head.x;
            const dy = f.y - head.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < minDist2) {
                minDist2 = d2;
                nearestSnake = head;
            }
        }
        
        if (nearestSnake) {
            // Run away: calculate flee angle and add to speed
            const fleeAngle = Math.atan2(f.y - nearestSnake.y, f.x - nearestSnake.x);
            // Move speed matches the non-boosting speed (~1.3 units per tick at 40Hz)
            const fleeSpeed = 1.25;
            driftX = Math.cos(fleeAngle) * fleeSpeed;
            driftY = Math.sin(fleeAngle) * fleeSpeed;
        }
        
        f.x += driftX;
        f.y += driftY;
        
        // Keep inside arena boundaries
        const limit = (room.sandboxWorldHalf ?? SLITHER.worldHalf) - 40;
        const distance = Math.hypot(f.x, f.y);
        if (distance > limit && distance > 1e-6) {
            const scale = limit / distance;
            f.x *= scale;
            f.y *= scale;
        }
    }

    for (const { entity: snake, isHuman } of allSnakes) {
        if (snake.frozen || snake.isStatic) continue;

        if (snake.isBot && (isBR || !room.isSandbox || room.sandboxBotAi)) {
            if (!isBR && !room.isSandbox) {
                const botMax = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE).botMaxBalance;
                const botWealth = snake.dollarBalance ?? snake.balance;
                if (demo && advanceDemoBotCashout(room, snake, { mode: 'slither', solPriceUsd,
                    isUnsafe: () => unsafeDemoSnakeCashout(snake, allSnakes, resetZone?.radius ?? SLITHER.worldHalf) })) {
                    toRemove.push({ snake, isHuman, killer: null, returnToPool: true });
                    continue;
                }
                if (!isManagedDemoBot(room, snake) && botWealth > botMax && !snake.adminSpawned) {
                    toRemove.push({ snake, isHuman, killer: null, returnToPool: room.isPersonalFreePlay === true, botRemovedForProfit: !room.isPersonalFreePlay });
                    continue;
                }

                // BOT CASHOUT LOGIC (Only in real rooms, not sandbox/freeplay)
                const isFreePlay = room.isSandbox || room.isPersonalFreePlay || room.isFreeTicketRoom || process.env.DEV_FREE_PLAY === 'true';
                if (!isFreePlay && !snake.adminSpawned) {
                    const head = snake.segments?.[0];
                    const cashoutThreat = !!head && allSnakes.some(({ entity: other }) => {
                        if (other.id === snake.id || !other.segments?.[0]) return false;
                        const otherBalance = other.dollarBalance ?? other.balance ?? 0;
                        if (otherBalance <= botWealth * 1.10) return false;
                        return dist(head.x, head.y, other.segments[0].x, other.segments[0].y)
                            < scaleAgarBotDistance(AGAR_BOT_THREAT_RANGE);
                    });

                    if (snake.isCashingOut) {
                        if (cashoutThreat) {
                            snake.isCashingOut = false;
                            snake.cashoutHoldActive = false;
                            snake.cashoutHoldStartedAt = 0;
                            snake.cashOutEndTime = 0;
                            snake.cashOutRetryAt = Date.now() + 1500;
                        } else if (Date.now() >= snake.cashOutEndTime) {
                            toRemove.push({ snake, isHuman, killer: null, respawnBot: true, returnToPool: false, botCashedOut: true });
                            continue;
                        }
                    } else {
                        if (snake.cashOutThreshold === undefined) {
                            const entryFee = room.entryFeeUsd ?? DEFAULT_ENTRY_FEE;
                            snake.cashOutThreshold = entryFee * (1.0 + Math.random() * 0.8);
                        }
                        if (botWealth >= snake.cashOutThreshold
                            && !cashoutThreat
                            && Date.now() >= (snake.cashOutRetryAt || 0)) {
                            snake.isCashingOut = true;
                            snake.cashoutHoldActive = true;
                            snake.cashoutHoldStartedAt = Date.now();
                            snake.cashOutEndTime = snake.cashoutHoldStartedAt + 3000;
                            console.log(`⏱️ Slither Bot ${snake.username} started cashout timer (threshold: $${snake.cashOutThreshold.toFixed(2)})`);
                        }
                    }
                }
            }
            runSlitherBotAI(
                snake,
                allSnakes,
                room.slitherFood,
                foodGrid,
                room,
                Date.now(),
                deathDrops,
                deathDropIds,
            );
        }

        // Physics enforces the same cashout lock for humans and bots while the
        // snake still moves forward and remains vulnerable to collisions.
        updateSnakeMovement(snake, room);
        if (!sandboxSkipFoodCollisions) {
            checkFoodCollisions(snake, room, foodGrid);
        }

        if (isHuman && !isBR && !room.isSandbox) {
            const minMass = minBalanceForSnake(snake);
            const minDollars = minDollarsForSnake(snake);
            // wealthTaxDecayAmount removed here so you don't lose size and balance over time

            if (snake.dollarBalance != null) {
                snake.dollarBalance = Math.max(minDollars, snake.dollarBalance);
            } else {
                snake.balance = Math.max(minDollars, snake.balance);
            }
            snake.balance = Math.max(minMass, snake.balance);
            if (snake.cells?.[0]) snake.cells[0].balance = snake.balance;
        }
    }

    const deadSnakes = sandboxSkipDeathCollisions ? new Map() : resolveAllSnakeCollisions(allSnakes);

    for (const { entity: snake, isHuman } of allSnakes) {
        if (snake.frozen || snake.isStatic) continue;

        // Skip check if the snake was already marked for removal (e.g. over-wealthy bot)
        if (toRemove.some(item => item.snake.id === snake.id)) continue;

        if (!sandboxSkipDeathCollisions) {
            if (isResetZoneLethal(snake, snake.segments[0].x, snake.segments[0].y, resetZone, Date.now())
                || checkWallCollision(snake, room) || checkSelfCollision(snake)) {
                toRemove.push({ snake, isHuman, killer: null });
                continue;
            }

            const killer = deadSnakes.get(snake.id);
            if (killer) {
                toRemove.push({ snake, isHuman, killer });
            }
        }
    }

    for (const { snake, isHuman, killer, respawnBot, returnToPool = true, botCashedOut, botRemovedForProfit } of toRemove) {
        const lostDollars = eliminateSnake(room, snake, killer, io, User, isHuman, isBR ? false : returnToPool, Transaction);
        if (botCashedOut || botRemovedForProfit) {
            room.ownerBalance = (Number(room.ownerBalance) || 0) + lostDollars;
            console.log(`🤖 Slither Bot ${snake.username} ${botCashedOut ? 'cashed out' : 'was removed'}: $${lostDollars.toFixed(2)} to owner profit.`);
            if (botCashedOut) {
                room.botCashoutCount = (Number(room.botCashoutCount) || 0) + 1;
                room.botCashoutUsd = (Number(room.botCashoutUsd) || 0) + lostDollars;
            }
        } else if (!isBR && !room.isPersonalFreePlay && respawnBot) {
            const humansInArena = room.players.filter(p => p.mode === 'slither').length;
            const effectiveHumans = humansInArena > 0 ? humansInArena : (room.slitherBots.length > 0 ? 1 : 0);
            const targetBots = room.isFreeTicketRoom
                ? getFreeTicketBotTarget(room, 'slither')
                : getSlitherTargetBots(effectiveHumans);
            const activeSlitherBots = room.slitherBots.length + (room.pendingSlitherBotSpawns || 0);
            if (activeSlitherBots < targetBots) {
                const botStake = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE).botStartBalance;
                const spawnCount = room.isFreeTicketRoom
                    ? targetBots - activeSlitherBots
                    : getFundedBotSpawnCount({
                        targetCount: targetBots,
                        activeCount: room.slitherBots.length,
                        pendingCount: room.pendingSlitherBotSpawns,
                        aiBudget: room.aiBudgetBalance,
                        botStake,
                    });
                if (spawnCount > 0) addSlitherBots(room, spawnCount, botStake);
            }
        }
    }

    const slitherLeaderboard = getAllSlitherSnakes(room)
        .map(({ entity: s }) => ({
            id: s.id,
            name: s.username,
            massTotal: (s.dollarBalance ?? s.balance).toFixed(2),
            balance: (s.dollarBalance ?? s.balance).toFixed(2),
        }))
        .sort((a, b) => parseFloat(b.balance) - parseFloat(a.balance))
        .slice(0, 10);

    // Demo caps apply during the ambient refill; death pellets never cause
    // a trim or extra full-map pass immediately after a collision.
    if (!demo) enforceSlitherFoodCap(room);

    return slitherLeaderboard;
}

export function isSlitherSnakeVisibleToViewer(snake, {
    viewX,
    viewY,
    range,
    viewerId = null,
    spectating = false,
    buffer = 400,
} = {}) {
    if (!snake?.segments?.[0]) return false;
    if (!spectating && snake.id === viewerId) return true;
    for (let index = 0; index < snake.segments.length; index += 8) {
        const segment = snake.segments[index];
        if (isInView(viewX, viewY, segment.x, segment.y, range + buffer)) return true;
    }
    const last = snake.segments[snake.segments.length - 1];
    return !!last && isInView(viewX, viewY, last.x, last.y, range + buffer);
}

export function shouldExposeExactSlitherMinimapPlayer(entityId, viewerId, spectating = false) {
    return !!spectating || entityId === viewerId;
}

export function broadcastSlitherState(room, io, slitherLeaderboard, meta) {
    const allSnakes = getAllSlitherSnakes(room);
    const range = 1800; // Increased view range for normal slither culling
    const foodRange = range + 500;
    const now = Date.now();
    const sendLeaderboard = !room._lastLbAt || now - room._lastLbAt >= 500;
    if (sendLeaderboard) room._lastLbAt = now;

    room._slitherBroadcastTick = (room._slitherBroadcastTick || 0) + 1;
    const sendFoodThisTick = room._slitherBroadcastTick % SLITHER_FOOD_BROADCAST_INTERVAL === 0;
    const sendMinimapThisTick = room._slitherBroadcastTick % SLITHER_MINIMAP_BROADCAST_INTERVAL === 0;

    const slitherPlayers = room.players.filter(p => p.mode === 'slither' && !p.disconnected && isGameTransportReady(io, p.id));
    const spectators = (room.spectators || []).filter(p => isGameTransportReady(io, p.id));
    if (!slitherPlayers.length && !spectators.length) return;

    const serializedSnakesNotYou = new Map();
    for (const { entity: s } of allSnakes) {
        serializedSnakesNotYou.set(s.id, serializeSnake(s, false));
    }
    const serializedSnakesYou = new Map();
    for (const p of slitherPlayers) {
        serializedSnakesYou.set(p.id, serializeSnake(p, true));
    }
    const packedSnakes = new Map();

    const needsFoodRefresh = sendFoodThisTick || slitherPlayers.some(p => !room._lastSlitherFoodByPlayer?.[p.id]) || spectators.length > 0;
    const broadcastFoodGrid = needsFoodRefresh && room.slitherFood.length > 80
        ? buildSlitherFoodGrid(room.slitherFood, room._sharedFoodGrid)
        : null;
    if (broadcastFoodGrid) room._sharedFoodGrid = broadcastFoodGrid;

    // Collect all receivers (active players + spectators)
    const receivers = [];
    slitherPlayers.forEach(p => {
        const head = p.segments?.[0];
        if (head) {
            receivers.push({
                id: p.id,
                x: head.x,
                y: head.y,
                isSpectator: false,
                playerObj: p
            });
        }
    });
    spectators.forEach(s => {
        receivers.push({
            id: s.id,
            x: s.x,
            y: s.y,
            isSpectator: true,
            playerObj: null
        });
    });

    receivers.forEach(r => {
        const head = { x: r.x, y: r.y };

        const visibleSnakes = allSnakes
            // Never send the complete room to an active client. Checking
            // sampled body segments keeps large snakes from popping while
            // preventing modified clients from reading off-screen players.
            .filter(({ entity: s }) => isSlitherSnakeVisibleToViewer(s, {
                viewX: head.x,
                viewY: head.y,
                range,
                viewerId: r.id,
                spectating: r.isSpectator,
            }))
            .map(({ entity: s }) => {
                const isYou = !r.isSpectator && s.id === r.id;
                const snapshot = isYou ? serializedSnakesYou.get(s.id) : serializedSnakesNotYou.get(s.id);
                if (!usesCompactSlitherSnapshots(io, r.id)) return snapshot;
                const key = `${s.id}:${isYou}`;
                if (!packedSnakes.has(key)) packedSnakes.set(key, packSlitherSnake(snapshot));
                return packedSnakes.get(key);
            });

        let visibleFood = null;
        const refreshFood = r.isSpectator || sendFoodThisTick || !room._lastSlitherFoodByPlayer?.[r.id];
        if (refreshFood) {
            visibleFood = collectSlitherFoodInView(
                room.slitherFood,
                broadcastFoodGrid,
                head.x,
                head.y,
                foodRange,
                MAX_VISIBLE_FOOD,
                SLITHER.foodRadius,
                usesDemoBots(room) ? 320 : 0,
            );
            if (!r.isSpectator) {
                if (!room._lastSlitherFoodByPlayer) room._lastSlitherFoodByPlayer = {};
                room._lastSlitherFoodByPlayer[r.id] = visibleFood;
            }
        }

        let minimap = null;
        const refreshMinimap = r.isSpectator || sendMinimapThisTick || !room._lastSlitherMinimapByPlayer?.[r.id];
        if (refreshMinimap) {
            const minimapPlayers = allSnakes.map(({ entity: s }) => {
                const h = s.segments[0];
                if (!h) return null;
                if (!shouldExposeExactSlitherMinimapPlayer(s.id, r.id, r.isSpectator)) return null;
                if (!isInView(head.x, head.y, h.x, h.y, SLITHER.minimapThreatRange)) return null;
                return {
                    x: Math.round(h.x),
                    y: Math.round(h.y),
                    you: !r.isSpectator && s.id === r.id,
                };
            }).filter(Boolean);

            const minimapFood = room.slitherFood
                .filter(f => isInView(head.x, head.y, f.x, f.y, SLITHER.minimapRange))
                .map(f => ({
                    x: Math.round(f.x),
                    y: Math.round(f.y),
                    g: !!f.golden,
                    h: f.hue,
                }));
            if (minimapFood.length > 200) {
                minimapFood.sort((a, b) => {
                    const da = (a.x - head.x) ** 2 + (a.y - head.y) ** 2;
                    const db = (b.x - head.x) ** 2 + (b.y - head.y) ** 2;
                    return da - db;
                });
                minimapFood.length = 200;
            }

            minimap = {
                players: minimapPlayers,
                food: minimapFood,
                warnings: directionalWarnings({ id: r.id, x: head.x, y: head.y },
                    allSnakes.map(({ entity: s }) => ({ id: s.id, x: s.segments[0]?.x, y: s.segments[0]?.y })),
                    { minDistance: SLITHER.viewRange, maxDistance: SLITHER.minimapThreatRange }),
            };
            if (!r.isSpectator) {
                if (!room._lastSlitherMinimapByPlayer) room._lastSlitherMinimapByPlayer = {};
                room._lastSlitherMinimapByPlayer[r.id] = minimap;
            }
        }

        const tickPayload = {
            you: r.isSpectator ? null : r.id,
            snakes: visibleSnakes,
            worldHalf: room.sandboxWorldHalf ?? SLITHER.worldHalf,
            circularMap: true,
            ...meta,
            ...(meta.battleRoyale || r.isSpectator ? {} : { balance: r.playerObj.dollarBalance ?? r.playerObj.balance }),
        };
        if (visibleFood) tickPayload.food = visibleFood;
        if (minimap) tickPayload.minimap = minimap;

        // State snapshots supersede older snapshots. Volatile delivery prevents
        // a slow client/transport from building an ever-growing latency queue.
        emitGameSnapshot(io, r.id, 'slitherTick', [tickPayload]);
        if (sendLeaderboard) {
            io.to(r.id).emit('leaderboard', { leaderboard: slitherLeaderboard, battleRoyale: !!meta.battleRoyale });
        }
    });
}

export function createSlitherPlayer(socketId, mongoId, username, color, room, startMass = 1.0, dollarStart = 1.0) {
    const coordinate = slitherSpawnGenerator(room, startMass, SLITHER.worldHalf, () => randomCoordInRoom(room));
    if (!coordinate) throw new Error(NO_SAFE_SPAWN_MESSAGE);
    const { x, y } = pickSlitherSpawn(room, coordinate);
    const balance = startMass;
    const angle = Math.random() * Math.PI * 2;
    return {
        id: socketId,
        mongoId,
        username,
        mode: 'slither',
        kills: 0,
        balance: startMass,
        dollarBalance: dollarStart,
        entryFeeUsd: room.entryFeeUsd ?? DEFAULT_ENTRY_FEE,
        startTime: Date.now(),
        color,
        x,
        y,
        inputDx: Math.cos(angle),
        inputDy: Math.sin(angle),
        boost: false,
        angle,
        fam: 0,
        segments: createSegments(x, y, balance, angle),
        screenWidth: 1920,
        screenHeight: 1080,
        cells: [{
            id: randId(),
            x,
            y,
            balance: startMass,
            radius: headRadiusForBalance(startMass),
            vx: 0,
            vy: 0,
            lastSplit: Date.now(),
        }],
    };
}

// ─── Competitive Slither ───────────────────────────────────────────────────
// Snake mass (balance) and dollar balance are fully independent systems.

export const COMPETITIVE_SLITHER = {
    worldHalf: SLITHER.worldHalf * 0.3,
    shrinkBeforeResetMs: RESET_ZONE_DURATION_MS,
    foodRadius: SLITHER.foodRadius,
    deathFoodRadius: SLITHER.foodRadius * 1.35,
    foodDensityPerHuman: 125,
};

function competitiveFoodDensityScale() {
    const side = COMPETITIVE_SLITHER.worldHalf * 2;
    return (side * side) / (AGAR_WORLD_SIDE * AGAR_WORLD_SIDE);
}

function randomCompetitiveSpawnCoord() {
    const maxR = COMPETITIVE_SLITHER.worldHalf * 0.85;
    const r = maxR * Math.sqrt(Math.random());
    const a = Math.random() * Math.PI * 2;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

export function isCompetitiveSpawnClear(room, x, y, minDist = 120) {
    for (const { entity: s } of getCompetitiveSnakes(room)) {
        const r = headRadiusForSnake(s);
        const spacing = segmentSpacingForSegmentCount(s.segments?.length || SLITHER.spawnSegments);
        const bodyLen = (s.segments?.length ?? 1) * spacing;
        for (let i = 0; i < (s.segments?.length ?? 0); i++) {
            const seg = s.segments[i];
            const segR = i === 0 ? r : r * 0.75;
            const need = minDist + segR + (i === 0 ? 0 : bodyLen * 0.15);
            if (dist(x, y, seg.x, seg.y) < need) return false;
        }
    }
    return true;
}

function pickCompetitiveSpawn(room, nextCoordinate = randomCompetitiveSpawnCoord) {
    let bestX = 0;
    let bestY = 0;
    let maxMinDist = -1;

    for (let i = 0; i < 100; i++) {
        const { x, y } = nextCoordinate();
        let minDistToAnySegment = Infinity;

        for (const { entity: s } of getCompetitiveSnakes(room)) {
            const r = headRadiusForSnake(s);
            for (let j = 0; j < (s.segments?.length ?? 0); j += (j === 0 ? 1 : 8)) {
                const seg = s.segments[j];
                const segR = j === 0 ? r : r * 0.75;
                const d = dist(x, y, seg.x, seg.y) - segR;
                if (d < minDistToAnySegment) {
                    minDistToAnySegment = d;
                }
            }
            const last = s.segments?.[s.segments.length - 1];
            if (last) {
                const d = dist(x, y, last.x, last.y) - (r * 0.75);
                if (d < minDistToAnySegment) minDistToAnySegment = d;
            }
        }

        if (minDistToAnySegment > 180) {
            return { x, y };
        }

        if (minDistToAnySegment > maxMinDist) {
            maxMinDist = minDistToAnySegment;
            bestX = x;
            bestY = y;
        }
    }

    if (maxMinDist > 30) {
        return { x: bestX, y: bestY };
    }

    return nextCoordinate();
}

export function getCompetitiveEffectiveRadius(resetTime) {
    return getArenaResetZone(resetTime, Date.now(), { radius: COMPETITIVE_SLITHER.worldHalf })?.radius ?? COMPETITIVE_SLITHER.worldHalf;
}

export function clampCompetitiveSpawnToZone(x, y, effectiveRadius, balance) {
    const distanceFromCenter = Math.hypot(x, y);
    const safeRadius = Math.max(0, effectiveRadius - Math.max(160, headRadiusForBalance(balance) * 6));
    if (distanceFromCenter <= safeRadius || distanceFromCenter < 1e-6) return { x, y };
    const scale = safeRadius / distanceFromCenter;
    return { x: x * scale, y: y * scale };
}

export function createCompetitiveSlitherAdminBot(room, effectiveRadius, nearX = null, nearY = null, demoBalance = null) {
    const eco = getCompetitiveEconomy(room.entryFeeUsd);
    const startMass = eco.playerStartBalance;
    let spawn;

    if (demoBalance != null) {
        spawn = pickCompetitiveSpawn(room, () => {
            const radius = Math.sqrt(Math.random()) * Math.max(0, effectiveRadius * 0.78 - 180);
            const angle = Math.random() * Math.PI * 2;
            return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
        });
    } else if (Number.isFinite(nearX) && Number.isFinite(nearY)) {
        spawn = clampCompetitiveSpawnToZone(nearX, nearY, effectiveRadius, startMass);
    } else {
        const maxRadius = Math.max(0, effectiveRadius - Math.max(180, headRadiusForBalance(startMass) * 6));
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.sqrt(Math.random()) * maxRadius * 0.78;
        spawn = { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
    }

    const { x, y } = spawn;
    const angle = Math.hypot(x, y) > 1
        ? Math.atan2(-y, -x)
        : Math.random() * Math.PI * 2;
    return {
        id: 'bot_' + randId(),
        mongoId: null,
        username: ' ',
        mode: 'competitive-slither',
        kills: 0,
        balance: startMass,
        dollarBalance: demoBalance ?? eco.dollarStart,
        entryFeeUsd: eco.entryFeeUsd,
        botStake: demoBalance ?? eco.dollarStart,
        startTime: Date.now(),
        color: util.randomSlitherColor(),
        x,
        y,
        inputDx: Math.cos(angle),
        inputDy: Math.sin(angle),
        boost: false,
        targetX: 0,
        targetY: 0,
        lastTargetUpdate: 0,
        angle,
        fam: 0,
        segments: createSegments(x, y, startMass, angle),
        screenWidth: 1920,
        screenHeight: 1080,
        isBot: true,
        adminSpawned: demoBalance == null,
    };
}

export function getCompetitiveZone(resetTime) {
    return getArenaResetZone(resetTime, Date.now(), { radius: COMPETITIVE_SLITHER.worldHalf });
}

function getCompetitiveSnakes(room) {
    return room.players
        .filter(p => p.mode === 'competitive-slither' && !p.cashoutSettling && p.segments?.length)
        .map(p => ({ entity: p, isHuman: true }));
}

function competitiveMinMass(entryFeeUsd) {
    return getCompetitiveEconomy(entryFeeUsd).playerStartBalance;
}

function updateCompetitiveSnakeMovement(snake) {
    const cashoutLocked = lockSnakeCashoutInput(snake);
    const head = snake.segments[0];
    rememberSnakeMouthBeforeMove(snake);
    snake._prevHeadX = head.x;
    snake._prevHeadY = head.y;
    const { dx, dy } = normalizeSnakeInput(snake);
    const massRef = competitiveMinMass(snake.entryFeeUsd);

    const desired = cashoutLocked ? snake.angle : Math.atan2(dy, dx);
    const scang = scangForSegmentCount(snake.segments.length);
    const maxTurn = (SLITHER.turnRate * scang) / SLITHER.serverTickRate;
    const current = snake.angle ?? desired;
    let da = desired - current;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    if (da > maxTurn) da = maxTurn;
    else if (da < -maxTurn) da = -maxTurn;
    snake.angle = current + da;

    const minMass = massRef;
    const canBoost = !!snake.boost && snake.balance > minMass * 1.01;

    const mx = Math.cos(snake.angle);
    const my = Math.sin(snake.angle);
    const step = speedForBalance(snake.balance, canBoost, massRef);
    head.x += mx * step;
    head.y += my * step;

    if (canBoost) {
        const cost = Math.min(SLITHER.boostCostPerTick, snake.balance - minMass);
        snake.balance -= cost;
        applyFamShrink(snake, cost);
    }

    const spacing = segmentSpacingForSegmentCount(snake.segments.length);
    updateSnakeBodyFromPath(snake, spacing);

    snake.x = head.x;
    snake.y = head.y;
    snake.balance = Math.max(minMass, snake.balance);
}

function checkCompetitiveBoundary(snake, effectiveRadius) {
    const head = snake.segments[0];
    const r = headRadiusForSnake(snake);
    return Math.hypot(head.x, head.y) + r > effectiveRadius;
}

function checkCompetitiveFoodCollisions(snake, room) {
    const mouth = snakeMouthPoint(snake);
    const sweep = (snake._prevMouthX != null)
        ? dist(snake._prevMouthX, snake._prevMouthY, mouth.x, mouth.y)
        : 0;

    for (let i = room.slitherFood.length - 1; i >= 0; i--) {
        const f = room.slitherFood[i];
        const foodR = f.radius || COMPETITIVE_SLITHER.foodRadius;
        const reach = foodPickupReach(mouth.r, foodR) + sweep;
        const fdx = mouth.x - f.x;
        if (Math.abs(fdx) > reach) continue;
        const fdy = mouth.y - f.y;
        if (Math.abs(fdy) > reach) continue;
        if (foodWithinPickup(snake, f.x, f.y, foodR, mouth)) {
            const gain = f.balance;
            snake.balance += gain;
            if (f.dollarValue > 1e-9) {
                snake.dollarBalance = (snake.dollarBalance || 0) + f.dollarValue;
            }
            snake.fam = (snake.fam || 0) + gain / famVolumeForSegment(snake.segments.length);
            applyFamGrowth(snake);
            room.slitherFood.splice(i, 1);
        }
    }
}

function dropCompetitiveSnakeAsFood(room, snake) {
    const mass = Math.max(0, snake.balance || 0);
    const dollars = Math.max(0, snake.dollarBalance || 0);
    const segs = snake.segments;
    if (mass <= 1e-9 || !segs?.length) return;

    const blob = getCompetitiveEconomy(room.entryFeeUsd).massPerPellet;
    const maxPellets = Math.min(segs.length * 4, 150, Math.max(segs.length, Math.floor(mass / blob)));
    const demo = usesDemoBots(room);
    const pelletCount = demo ? demoDeathPelletCount(room.slitherFood, maxPellets) : Math.max(1, maxPellets);
    const massEach = mass / pelletCount;
    const dollarEach = dollars / pelletCount;

    for (let i = 0; i < pelletCount; i++) {
        const sample = demo && pelletCount < segs.length ? Math.round(i * (segs.length - 1) / Math.max(1, pelletCount - 1)) : i % segs.length;
        const seg = segs[sample];
        const jitter = 14;
        room.slitherFood.push({
            id: randId(),
            x: seg.x + (Math.random() - 0.5) * jitter,
            y: seg.y + (Math.random() - 0.5) * jitter,
            balance: massEach,
            dollarValue: dollarEach,
            hue: tintHue(slitherDropTint(snake.color, (i % segs.length) / Math.max(1, segs.length - 1), i)),
            tint: slitherDropTint(snake.color, (i % segs.length) / Math.max(1, segs.length - 1), i),
            deathDrop: true,
            competitiveDeathDrop: true,
            ...(demo && { demoDropExpiresAt: demoDropExpiry(room) }),
            radius: COMPETITIVE_SLITHER.deathFoodRadius,
        });
    }
}

export function eliminateCompetitiveSnake(room, snake, killer, io, User, Transaction) {
    if (killer && killer.id !== snake.id) {
        killer.kills = (killer.kills || 0) + 1;
        emitGameKill(io, room, 'competitive-slither', killer, snake);
    }

    if (snake.removeTimeout) {
        clearTimeout(snake.removeTimeout);
        delete snake.removeTimeout;
    }
    dropCompetitiveSnakeAsFood(room, snake);
    room.players = room.players.filter(p => p.id !== snake.id);

    // Admin bots are server-owned entities: never turn them into spectators or
    // run account writes for their null mongoId.
    if (snake.isBot) return;

    const socketId = snake.id;
    if (!snake.disconnected) {
        const head = snake.segments?.[0];
        if (!room.competitiveSpectators) room.competitiveSpectators = [];
        room.competitiveSpectators = room.competitiveSpectators.filter(s => s.id !== socketId);
        room.competitiveSpectators.push({
            id: socketId,
            mongoId: snake.mongoId,
            x: head?.x ?? snake.x ?? 0,
            y: head?.y ?? snake.y ?? 0,
            dollarBalance: snake.dollarBalance,
        });
    }
    if (room._lastCompFoodByPlayer) {
        delete room._lastCompFoodByPlayer[socketId];
    }

    if (!snake.disconnected) io.to(socketId).emit('RIP');
    if (snake.mongoId && !snake.personalFreePlay) {
        User.findByIdAndUpdate(snake.mongoId, { $inc: { playtime: Date.now() - snake.startTime } }).catch(() => {});
    }
    if (Transaction && snake.mongoId) {
        Transaction.create({
            userId: snake.mongoId,
            type: 'game',
            amount: snake.dollarBalance || 0,
            meta: {
                reason: 'Competitive Slither Death',
                event: 'death',
                mode: 'competitive-slither',
                entryFeeUsd: snake.entryFeeUsd ?? room.entryFeeUsd,
            },
            excludedFromReports: !!snake.personalFreePlay,
            status: 'confirmed',
        }).catch(err => console.error('Error logging competitive slither death:', err));
    }
}

export function addCompetitiveSlitherFood(room, n) {
    const massPerPellet = getCompetitiveEconomy(room.entryFeeUsd).massPerPellet;
    for (let i = 0; i < n; i++) {
        const { x, y } = randomCompetitiveSpawnCoord();
        room.slitherFood.push({
            id: randId(),
            x,
            y,
            balance: massPerPellet,
            hue: Math.floor(Math.random() * 360),
            radius: COMPETITIVE_SLITHER.foodRadius,
        });
    }
}

export function syncCompetitiveSlitherFood(room, playerCount) {
    if (playerCount <= 0) {
        // Spectators still need the existing arena state after the last snake dies.
        if ((room.competitiveSpectators?.length || 0) > 0) return;
        const protectedFood = room.slitherFood.filter(f => f.competitiveDeathDrop);
        room.slitherFood = protectedFood;
        return;
    }

    const now = Date.now();
    if (!room._lastCompetitiveFoodSync) room._lastCompetitiveFoodSync = 0;
    if (now - room._lastCompetitiveFoodSync < SLITHER_FOOD_SYNC_INTERVAL_MS) return;
    room._lastCompetitiveFoodSync = now;

    const scale = usesDemoBots(room) ? DEMO_AMBIENT_FOOD_MULTIPLIER : 1;
    const densityScale = competitiveFoodDensityScale() * scale;
    const target = Math.min(Math.ceil(5000 * scale), Math.max(80, Math.floor(playerCount * COMPETITIVE_SLITHER.foodDensityPerHuman * densityScale * 2))
        + Math.max(0, room.adminFoodExtraTargets?.['competitive-slither'] || 0));
    const normalCount = room.slitherFood.filter(f => !f.competitiveDeathDrop).length;

    if (normalCount < target * 0.94) {
        addCompetitiveSlitherFood(room, Math.min(SLITHER_FOOD_REFILL_BATCH, Math.floor(target * 0.94) - normalCount));
    } else if (normalCount > target * 1.12) {
        trimSlitherFood(room, target);
    }
}

export function createCompetitiveSlitherPlayer(socketId, mongoId, username, color, room) {
    const eco = getCompetitiveEconomy(room.entryFeeUsd);
    const startMass = eco.playerStartBalance;
    const coordinate = slitherSpawnGenerator(room, startMass, COMPETITIVE_SLITHER.worldHalf, randomCompetitiveSpawnCoord);
    if (!coordinate) throw new Error(NO_SAFE_SPAWN_MESSAGE);
    const { x, y } = pickCompetitiveSpawn(room, coordinate);
    const angle = Math.random() * Math.PI * 2;
    return {
        id: socketId,
        mongoId,
        username,
        mode: 'competitive-slither',
        kills: 0,
        balance: startMass,
        dollarBalance: eco.dollarStart,
        entryFeeUsd: eco.entryFeeUsd,
        startTime: Date.now(),
        color,
        x,
        y,
        inputDx: Math.cos(angle),
        inputDy: Math.sin(angle),
        boost: false,
        angle,
        fam: 0,
        segments: createSegments(x, y, startMass, angle),
        screenWidth: 1920,
        screenHeight: 1080,
    };
}

function serializeCompetitiveSnake(snake, isYou) {
    const sct = snake.segments.length;
    const sc = radiusScaleForSegmentCount(sct + Math.max(0, snake.fam || 0));
    const lengthSc = scaleForSegmentCount(sct);
    const segments = downsampleSegmentsForNetwork(snake.segments, isYou ? MAX_NETWORK_SEGMENTS : 72);
    return {
        id: snake.id,
        name: snake.username,
        balance: snake.balance,
        dollarBalance: snake.dollarBalance,
        color: snake.color,
        isBot: false,
        isYou,
        segments,
        sct,
        angle: snake.angle || 0,
        sc,
        fam: snake.fam ?? 0,
        wsep: SLITHER.segmentSepFactor * lengthSc,
        radius: SLITHER.baseRadius * sc,
        boost: !!snake.boost,
        ...(snake.spawnGraceUntil > Date.now() ? { spawnGraceUntil: snake.spawnGraceUntil } : {}),
        cashoutHoldActive: !!snake.cashoutHoldActive,
        cashoutHoldStartedAt: snake.cashoutHoldStartedAt || 0,
        isCashingOut: !!snake.isCashingOut,
        cashOutEndTime: snake.cashOutEndTime || 0,
        ...(isYou ? { kills: snake.kills || 0 } : {}),
    };
}

export function processCompetitiveSlitherRoom(room, io, User, Transaction, resetTime, solPriceUsd = 0) {
    const demo = usesDemoBots(room);
    if (demo) ageDemoDeathFood(room, Date.now(), false);
    const effectiveRadius = getCompetitiveEffectiveRadius(resetTime);
    const allSnakes = getCompetitiveSnakes(room);
    const toRemove = [];
    const paidDeathDrops = room.slitherFood.filter(
        f => f.competitiveDeathDrop && (f.dollarValue || 0) > 0
    );
    const paidDeathDropIds = new Set(paidDeathDrops.map(f => f.id));

    for (const { entity: snake } of allSnakes) {
        if (snake.isBot) {
            if (demo && advanceDemoBotCashout(room, snake, { mode: 'competitive-slither', solPriceUsd,
                isUnsafe: () => unsafeDemoSnakeCashout(snake, allSnakes, effectiveRadius) })) {
                toRemove.push({ snake, demoCashout: true });
                continue;
            }
            runCompetitiveSlitherBotAI(
                snake,
                allSnakes,
                room.slitherFood,
                effectiveRadius,
                paidDeathDrops,
                paidDeathDropIds,
            );
        }
        updateCompetitiveSnakeMovement(snake);
        checkCompetitiveFoodCollisions(snake, room);
    }

    const deadSnakes = resolveAllSnakeCollisions(allSnakes);

    for (const { entity: snake } of allSnakes) {
        if (toRemove.some(item => item.snake.id === snake.id)) continue;

        if (effectiveRadius <= 0 || checkCompetitiveBoundary(snake, effectiveRadius) || checkSelfCollision(snake)) {
            toRemove.push({ snake, killer: null });
            continue;
        }

        const killer = deadSnakes.get(snake.id);
        if (killer) {
            toRemove.push({ snake, killer });
        }
    }

    for (const { snake, killer, demoCashout } of toRemove) {
        if (demoCashout) {
            // Competitive growth pellets carry no cash value. A cashout leaves
            // no death trail or owner profit; the demo spawner fills the slot.
            room.players = room.players.filter(player => player !== snake);
            continue;
        }
        const respawnAdminBot = false; // Disable infinite automatic respawning of admin-spawned bots
        eliminateCompetitiveSnake(room, snake, killer, io, User, Transaction);
        if (respawnAdminBot) {
            room.players.push(createCompetitiveSlitherAdminBot(room, effectiveRadius));
        }
    }

    return getCompetitiveSnakes(room)
        .map(({ entity: s }) => ({
            id: s.id,
            name: s.username,
            massTotal: (s.dollarBalance || 0).toFixed(2),
            balance: (s.dollarBalance || 0).toFixed(2),
        }))
        .sort((a, b) => parseFloat(b.balance) - parseFloat(a.balance))
        .slice(0, 10);
}

export function broadcastCompetitiveSlitherState(room, io, leaderboard, meta) {
    const demo = usesDemoBots(room);
    const allSnakes = getCompetitiveSnakes(room);
    const range = SLITHER.viewRange * 0.65;
    const foodRange = range + SLITHER_FOOD_VIEW_EXTRA * 0.65;
    const now = Date.now();
    const sendLeaderboard = !room._lastCompLbAt || now - room._lastCompLbAt >= 500;
    if (sendLeaderboard) room._lastCompLbAt = now;

    room._compSlitherBroadcastTick = (room._compSlitherBroadcastTick || 0) + 1;
    const sendFoodThisTick = room._compSlitherBroadcastTick % SLITHER_FOOD_BROADCAST_INTERVAL === 0;
    const sendMinimapThisTick = room._compSlitherBroadcastTick % SLITHER_MINIMAP_BROADCAST_INTERVAL === 0;

    // Bots have fake IDs, not sockets. Never build or emit viewer payloads for them.
    const compPlayers = room.players.filter(
        p => p.mode === 'competitive-slither' && !p.isBot && !p.disconnected && isGameTransportReady(io, p.id)
    );
    const compSpecs = (room.competitiveSpectators || []).filter(p => isGameTransportReady(io, p.id));
    if (!compPlayers.length && !compSpecs.length) return;
    const serializedCompetitiveSnakes = new Map();
    const needsCompFoodRefresh = sendFoodThisTick
        || compPlayers.some(p => !room._lastCompFoodByPlayer?.[p.id])
        || compSpecs.some(s => !room._lastCompFoodByPlayer?.[s.id]);
    const compFoodGrid = !demo && needsCompFoodRefresh && room.slitherFood.length > 80
        ? buildSlitherFoodGrid(room.slitherFood, room._sharedCompFoodGrid)
        : null;
    if (compFoodGrid) room._sharedCompFoodGrid = compFoodGrid;
    let demoFoodSnapshot;

    const emitTickToViewer = (viewer) => {
        const { socketId, viewX, viewY, youId, dollarBalance, spectating } = viewer;
        const head = { x: viewX, y: viewY };

        const visibleSnakes = allSnakes
            .filter(({ entity: s }) => isSlitherSnakeVisibleToViewer(s, {
                viewX: head.x,
                viewY: head.y,
                range,
                viewerId: youId,
                spectating,
            }))
            .map(({ entity: s }) => {
                const isYou = s.id === youId;
                const packed = usesCompactSlitherSnapshots(io, socketId);
                const key = `${s.id}:${isYou}:${packed}`;
                if (!serializedCompetitiveSnakes.has(key)) {
                    const snapshot = serializeCompetitiveSnake(s, isYou);
                    serializedCompetitiveSnakes.set(key, packed ? packSlitherSnake(snapshot) : snapshot);
                }
                return serializedCompetitiveSnakes.get(key);
            });

        let visibleFood = null;
        const refreshFood = sendFoodThisTick
            || !room._lastCompFoodByPlayer?.[socketId];
        if (refreshFood) {
            const serializeFood = () => room.slitherFood.map(f => serializeVisibleSlitherFood(f, COMPETITIVE_SLITHER.foodRadius));
            visibleFood = demo ? (demoFoodSnapshot ??= serializeFood()) : serializeFood();
            if (!room._lastCompFoodByPlayer) room._lastCompFoodByPlayer = {};
            room._lastCompFoodByPlayer[socketId] = visibleFood;
        }

        let minimap = null;
        if (sendMinimapThisTick || !room._lastCompMinimapByPlayer?.[socketId]) {
            const minimapPlayers = allSnakes.map(({ entity: s }) => {
                const h = s.segments[0];
                if (!h) return null;
                if (!shouldExposeExactSlitherMinimapPlayer(s.id, youId, spectating)) return null;
                if (!isInView(head.x, head.y, h.x, h.y, SLITHER.minimapThreatRange * 0.65)) return null;
                return { x: Math.round(h.x), y: Math.round(h.y), you: s.id === youId };
            }).filter(Boolean);

            const minimapFood = room.slitherFood
                .filter(f => isInView(head.x, head.y, f.x, f.y, SLITHER.minimapRange * 0.65))
                .map(f => ({
                    x: Math.round(f.x),
                    y: Math.round(f.y),
                    g: !!f.golden,
                    h: f.hue,
                }));
            if (minimapFood.length > 200) {
                minimapFood.sort((a, b) => {
                    const da = (a.x - head.x) ** 2 + (a.y - head.y) ** 2;
                    const db = (b.x - head.x) ** 2 + (b.y - head.y) ** 2;
                    return da - db;
                });
                minimapFood.length = 200;
            }

            minimap = { players: minimapPlayers, food: minimapFood };
            if (!room._lastCompMinimapByPlayer) room._lastCompMinimapByPlayer = {};
            room._lastCompMinimapByPlayer[socketId] = minimap;
        }

        const tickPayload = {
            you: youId,
            spectating: !!spectating,
            snakes: visibleSnakes,
            worldHalf: COMPETITIVE_SLITHER.worldHalf,
            competitiveSlither: true,
            circularMap: true,
            dollarBalance,
            ...meta,
        };
        if (visibleFood) tickPayload.food = visibleFood;
        if (minimap) tickPayload.minimap = minimap;

        emitGameSnapshot(io, socketId, 'slitherTick', [tickPayload]);
        if (sendLeaderboard) {
            io.to(socketId).emit('leaderboard', { leaderboard, competitiveSlither: true });
        }
    };

    compPlayers.forEach(p => {
        const head = p.segments?.[0];
        if (!head) return;
        emitTickToViewer({
            socketId: p.id,
            viewX: head.x,
            viewY: head.y,
            youId: p.id,
            dollarBalance: p.dollarBalance,
            spectating: false,
        });
    });

    compSpecs.forEach(spec => {
        emitTickToViewer({
            socketId: spec.id,
            viewX: spec.x,
            viewY: spec.y,
            youId: null,
            dollarBalance: spec.dollarBalance,
            spectating: true,
        });
    });
}
import { directionalWarnings } from './directional-warnings.js';
