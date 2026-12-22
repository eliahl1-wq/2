/**
 * Battle Royale — isolated matches for Agar & Slither variants.
 * Queue → countdown → shrinking zone → last player wins prize pool. No cash-out.
 */

import jwt from 'jsonwebtoken';
import { emitGameSnapshot, getAgarSnapshotSchedule, isGameTransportReady, serializeAgarPlayer } from './game-network.js';
import { rebuildAgarSpatialTree } from './agar-spatial.js';
import { emitGameKill } from './game-social.js';
import { decryptWalletSecret } from './wallet-crypto.js';
import { prepareSurvivBRMap, clonePreparedSurvivBRMap } from './surviv-br-map-cache.js';
import { SURVIV_BR, initializeSurvivBRRoom, createSurvivBRPlayer, createSurvivBRZonePlan, getSurvivBRZone, survivBRMeta } from './surviv-battle-royale.js';
import { processSurvivRoom, broadcastSurvivState } from './surviv-engine.js';
import { resolveSignatureSkin, applyValidatedSlitherSkin } from './signature-skins.js';
import * as solanaWeb3 from '@solana/web3.js';
import {
    SLITHER,
    createSlitherPlayer,
    processSlitherRoom,
    broadcastSlitherState,
    syncBRSlitherFood,
} from './slither-engine.js';
import { QuadTree, Rectangle } from './quadtree.js';
import { getBRHouseWallet, isBRWalletConfigured, normalizeBREntryFee } from './br-wallets.js';
import { splitCollectedLamports } from './solana-settlement-safety.js';

export const BR = {
    entryFees: [5, 10],
    defaultEntryFee: 5,
    minPlayers: 5,
    maxPlayers: 10,
    gracePeriodMs: 15_000,
    queueTimeoutMs: 90_000,
    countdownMs: 15_000,
    shrinkIntervalMs: 45_000,
    shrinkFactor: 0.72,
    minZoneRadius: 380,
    houseFeePct: 0.08,
    agarStartBalance: 1.0,
    agarFoodPerPlayer: 140,
    agarFoodMin: 350,
    agarWorld: 6000,
};

export function getBRRules(variant) {
    return variant === 'surviv' ? SURVIV_BR : BR;
}

const pendingQueueJoins = new Set();
const pendingMapQueues = new Set();
const FLAG_SKIN_COLOR_RE = /^flag:(se|us|gb|de|fr|es|it|br|ca|jp|no|fi|dk|nl|pl|ua)$/;
const isFlagSkinColor = (value) => typeof value === 'string' && FLAG_SKIN_COLOR_RE.test(value);
const SPECIAL_SLITHER_SKIN_IDS = new Set(['aurora', 'eclipse']);
const getSpecialSlitherSkinId = (value) => typeof value === 'string' && SPECIAL_SLITHER_SKIN_IDS.has(value) ? value : null;
const isSpecialSlitherSkinColor = (value) => getSpecialSlitherSkinId(value) !== null;

const queues = new Map();
const matches = new Map();
const socketToMatch = new Map();
const mongoToMatch = new Map();
/** @type {Map<string, { readyAt: number, timer: ReturnType<typeof setTimeout> | null }>} */
const queueGrace = new Map();

const MAX_RECENT_BR_VICTORIES = 5;
const recentBRVictories = {
    agar: [],
    slither: [],
    surviv: [],
};

function queueKey(variant, entryFeeUsd, personalFreePlay = false) {
    return `${variant}:${normalizeBREntryFee(entryFeeUsd)}${personalFreePlay ? ':personal' : ''}`;
}

function getQueue(variant, entryFeeUsd, personalFreePlay = false) {
    const key = queueKey(variant, entryFeeUsd, personalFreePlay);
    if (!queues.has(key)) queues.set(key, []);
    return queues.get(key);
}

function recordBRVictory(variant, username, amount) {
    const list = recentBRVictories[variant];
    if (!list) return;
    list.unshift({
        username,
        amount: Number(amount.toFixed(2)),
        at: Date.now(),
    });
    if (list.length > MAX_RECENT_BR_VICTORIES) list.pop();
}

export function getRecentBRVictories(variant = null) {
    if (recentBRVictories[variant]) return recentBRVictories[variant];
    return {
        agar: recentBRVictories.agar,
        slither: recentBRVictories.slither,
        surviv: recentBRVictories.surviv,
    };
}

/** Humans in queue + active BR matches, per variant and entry fee (for pre-game stats). */
export function getBRPlayerCountsByFee() {
    const result = {
        agar: { 5: 0, 10: 0 },
        slither: { 5: 0, 10: 0 },
        surviv: { 5: 0, 10: 0 },
    };
    for (const [key, q] of queues.entries()) {
        if (key.endsWith(':personal')) continue;
        const [variant, feeStr] = key.split(':');
        const fee = Number(feeStr);
        if (result[variant]) result[variant][fee] = (result[variant][fee] || 0) + q.length;
    }
    for (const room of matches.values()) {
        if (room.status === 'ended' || room.personalFreePlay) continue;
        const fee = normalizeBREntryFee(room.entryFeeUsd);
        const variant = room.variant;
        const n = room.players.filter(p => !p.disconnected).length;
        if (result[variant]) result[variant][fee] = (result[variant][fee] || 0) + n;
    }
    return result;
}

function randId() {
    return Math.random().toString(36).substr(2, 9);
}

/** DEV_FREE_PLAY only — pad queue to minPlayers so solo dev can test BR. */
function fillBRQueueWithDevBots(variant, entryFeeUsd, personalFreePlay = false) {
    if (variant === 'surviv' && !personalFreePlay) return;
    const fee = normalizeBREntryFee(entryFeeUsd);
    const q = getQueue(variant, fee, personalFreePlay);
    const humans = q.filter(entry => !entry.isBot);
    if (!humans.length) return;
    if (variant === 'surviv' && Date.now() - Math.max(...humans.map(entry => entry.joinedAt)) < 15_000) return;
    const needed = Math.max(0, getBRRules(variant).minPlayers - q.length);
    for (let i = 0; i < needed; i++) {
        q.push({
            socketId: `br_dev_bot_${variant}_${fee}_${randId()}`,
            mongoId: null,
            username: ' ',
            entryFeeUsd: fee,
            joinedAt: Date.now(),
            socket: null,
            isBot: true,
            personalFreePlay,
        });
    }
    if (needed > 0) {
        console.log(`🤖 [DEV_FREE_PLAY] BR ${variant} $${fee}: added ${needed} AI (${q.length} in queue)`);
    }
}

function clearBRDevBotsFromQueue(variant, entryFeeUsd, personalFreePlay = false) {
    const q = getQueue(variant, entryFeeUsd, personalFreePlay);
    for (let i = q.length - 1; i >= 0; i--) {
        if (q[i].isBot) q.splice(i, 1);
    }
}

function variantMode(variant) {
    return `br-${variant}`;
}

function isBRMode(mode) {
    return mode === 'br-agar' || mode === 'br-slither' || mode === 'br-surviv';
}

function getZoneCenter(variant) {
    if (variant === 'slither') return { cx: 0, cy: 0 };
    return { cx: BR.agarWorld / 2, cy: BR.agarWorld / 2 };
}

function initialZoneRadius(variant) {
    if (variant === 'slither') return SLITHER.worldHalf * 0.92;
    return BR.agarWorld * 0.46;
}

function createMatchRoom(variant, prizePool, entryFeeUsd, personalFreePlay = false) {
    const { cx, cy } = getZoneCenter(variant);
    const half = variant === 'slither' ? SLITHER.worldHalf : BR.agarWorld / 2;
    const room = {
        id: 'br_' + randId(),
        variant,
        isBattleRoyale: true,
        personalFreePlay,
        status: 'countdown',
        players: [],
        bots: [],
        slitherBots: [],
        food: [],
        slitherFood: [],
        viruses: [],
        ejected: [],
        prizePool,
        playerCount: 0,
        entryFeeUsd: normalizeBREntryFee(entryFeeUsd),
        aiBudgetBalance: 0,
        ownerBalance: 0,
        startTime: Date.now(),
        countdownEndsAt: Date.now() + BR.countdownMs,
        zone: {
            cx,
            cy,
            radius: initialZoneRadius(variant),
            phase: 0,
            nextShrinkAt: Date.now() + BR.shrinkIntervalMs,
        },
        qt: new QuadTree(new Rectangle(cx, cy, half, half), 4),
    };
    return room;
}

function removeFromQueue(socketId) {
    for (const [key, q] of queues.entries()) {
        const idx = q.findIndex(e => e.socketId === socketId);
        if (idx >= 0) {
            q.splice(idx, 1);
            if (q.length < getBRRules(key.split(':')[0]).minPlayers) {
                clearQueueGrace(key);
            }
            return key;
        }
    }
    return null;
}

function clearQueueGrace(key) {
    const grace = queueGrace.get(key);
    if (grace?.timer) clearTimeout(grace.timer);
    queueGrace.delete(key);
}

function scheduleGraceLaunch(key, variant, entryFeeUsd, io, deps, personalFreePlay = false) {
    if (queueGrace.has(key)) return;
    const readyAt = Date.now();
    const gracePeriodMs = personalFreePlay ? 3_000 : BR.gracePeriodMs;
    const timer = setTimeout(() => {
        queueGrace.delete(key);
        try {
            launchMatch(variant, entryFeeUsd, io, deps, personalFreePlay);
        } catch (err) {
            console.error('BR launch failed after grace:', err);
            emitQueueStatus(io, variant, entryFeeUsd, deps, personalFreePlay);
        }
    }, gracePeriodMs);
    queueGrace.set(key, { readyAt, gracePeriodMs, timer });
}
function emitQueueStatus(io, variant, entryFeeUsd, deps, personalFreePlay = false) {
    const q = getQueue(variant, entryFeeUsd, personalFreePlay);
    const fee = normalizeBREntryFee(entryFeeUsd);
    const key = queueKey(variant, entryFeeUsd, personalFreePlay);
    const grace = queueGrace.get(key);
    const graceEndsAt = grace ? grace.readyAt + (grace.gracePeriodMs || BR.gracePeriodMs) : null;
    const graceRemainingMs = graceEndsAt ? Math.max(0, graceEndsAt - Date.now()) : null;
    const payload = {
        variant,
        entryFeeUsd: fee,
        playersInQueue: q.length,
        minPlayers: getBRRules(variant).minPlayers,
        maxPlayers: getBRRules(variant).maxPlayers,
        graceEndsAt,
        graceRemainingMs,
        searching: q.length < getBRRules(variant).minPlayers
            || (graceRemainingMs != null && graceRemainingMs > 0 && q.length < getBRRules(variant).maxPlayers),
        devFreePlay: !!deps?.DEV_FREE_PLAY || personalFreePlay,
        botFillRemainingMs: variant === 'surviv' && personalFreePlay && q.some(e => !e.isBot) && q.length < SURVIV_BR.minPlayers
            ? Math.max(0, 15_000 - (Date.now() - Math.max(...q.filter(e => !e.isBot).map(e => e.joinedAt)))) : null,
    };
    q.forEach(e => io.to(e.socketId).emit('brQueueStatus', payload));
}

function launchMatch(variant, entryFeeUsd, io, deps, personalFreePlay = false) {
    const key = queueKey(variant, entryFeeUsd, personalFreePlay);
    const q = getQueue(variant, entryFeeUsd, personalFreePlay);
    if (q.length < getBRRules(variant).minPlayers) return;
    let survivMap = null;
    if (variant === 'surviv') {
        if (pendingMapQueues.has(key)) return;
        survivMap = clonePreparedSurvivBRMap();
        if (!survivMap) {
            pendingMapQueues.add(key);
            prepareSurvivBRMap().then(() => {
                pendingMapQueues.delete(key);
                // Re-check the live queue: players can cancel while terrain loads.
                launchMatch(variant, entryFeeUsd, io, deps, personalFreePlay);
            }).catch(error => {
                pendingMapQueues.delete(key);
                console.error('Surviv BR map preparation failed:', error);
                for (const entry of [...q]) {
                    removeFromQueue(entry.socketId);
                    if (!entry.isBot) refundBREntryFee(entry, variant, entryFeeUsd, deps, 'map_unavailable').then(refunded => {
                        entry.socket?.emit('error', refunded ? 'Map could not load. Your entry was refunded.' : 'Map could not load. Refund needs attention — contact support.');
                    }).catch(() => {});
                }
            });
            return;
        }
    }
    clearQueueGrace(key);
    const take = Math.min(getBRRules(variant).maxPlayers, q.length);
    const batch = q.splice(0, take);
    try {
        startMatch(batch, variant, entryFeeUsd, io, deps, survivMap);
        console.log(`🎯 BR match started: ${variant} $${normalizeBREntryFee(entryFeeUsd)} · ${batch.length} players`);
    } catch (err) {
        console.error('BR startMatch failed:', err);
        batch.forEach(entry => q.unshift(entry));
        throw err;
    }
}

function tryStartMatch(variant, entryFeeUsd, io, deps, personalFreePlay = false) {
    const key = queueKey(variant, entryFeeUsd, personalFreePlay);
    const q = getQueue(variant, entryFeeUsd, personalFreePlay);

    if (q.length < getBRRules(variant).minPlayers) {
        clearQueueGrace(key);
        return;
    }

    if (q.length >= getBRRules(variant).maxPlayers) {
        launchMatch(variant, entryFeeUsd, io, deps, personalFreePlay);
        return;
    }

    // Solo dev testing — skip grace wait once min players (incl. AI) are queued
    if (deps?.DEV_FREE_PLAY && variant !== 'surviv' && q.length >= getBRRules(variant).minPlayers) {
        launchMatch(variant, entryFeeUsd, io, deps, personalFreePlay);
        return;
    }

    scheduleGraceLaunch(key, variant, entryFeeUsd, io, deps, personalFreePlay);
    emitQueueStatus(io, variant, entryFeeUsd, deps, personalFreePlay);
}

/** Safety tick — ensures grace timers / stale queues still progress. */
/** Admin / status — active BR matches (isolated from arena reset). */
export function getBRServerStatus() {
    const activeMatches = [];
    for (const room of matches.values()) {
        if (room.status === 'ended' || room.personalFreePlay) continue;
        activeMatches.push({
            id: room.id,
            variant: room.variant,
            entryFeeUsd: room.entryFeeUsd,
            status: room.status,
            playerCount: room.players.filter(p => !p.disconnected).length,
            prizePool: room.prizePool,
        });
    }
    let queuedPlayers = 0;
    for (const q of queues.values()) queuedPlayers += q.length;
    return {
        activeMatchCount: activeMatches.length,
        queuedPlayers,
        matches: activeMatches,
        playersByFee: getBRPlayerCountsByFee(),
    };
}

export function getActiveBRMatchesRaw() {
    return Array.from(matches.values()).filter(room => room.status !== 'ended');
}

export function processBRQueues(io, deps) {
    for (const [key, q] of queues.entries()) {
        if (!q.length) continue;
        const [variant, feeStr, scope] = key.split(':');
        const entryFeeUsd = Number(feeStr);
        const personalFreePlay = scope === 'personal';
        if ((deps?.DEV_FREE_PLAY || personalFreePlay) && q.some(e => !e.isBot) && q.length < getBRRules(variant).minPlayers) {
            fillBRQueueWithDevBots(variant, entryFeeUsd, personalFreePlay);
            if (variant === 'surviv' && personalFreePlay) emitQueueStatus(io, variant, entryFeeUsd, deps, personalFreePlay);
        }
        if (q.length >= getBRRules(variant).maxPlayers) {
            tryStartMatch(variant, entryFeeUsd, io, deps, personalFreePlay);
            continue;
        }
        if (q.length >= getBRRules(variant).minPlayers) {
            const grace = queueGrace.get(key);
            if (!grace) {
                tryStartMatch(variant, entryFeeUsd, io, deps, personalFreePlay);
            } else if (Date.now() - grace.readyAt >= BR.gracePeriodMs) {
                try {
                    launchMatch(variant, entryFeeUsd, io, deps, personalFreePlay);
                } catch (err) {
                    console.error('BR launch failed in queue tick:', err);
                }
            } else {
                emitQueueStatus(io, variant, entryFeeUsd, deps, personalFreePlay);
            }
        }
    }
}

function findQueueEntryBySocket(socketId) {
    for (const [key, q] of queues.entries()) {
        const entry = q.find(x => x.socketId === socketId);
        if (entry) {
            const [variant, feeStr] = key.split(':');
            return { variant, entryFeeUsd: Number(feeStr), entry, key };
        }
    }
    return null;
}

async function refundBREntryFee(entry, variant, entryFeeUsd, deps, reason) {
    const { DEV_FREE_PLAY, SOL_PRICE_USD, connection, Transaction, ensureUserDepositWallet, User } = deps;
    const fee = normalizeBREntryFee(entryFeeUsd);
    const entryFeeInSol = entry.paidLamports > 0
        ? entry.paidLamports / solanaWeb3.LAMPORTS_PER_SOL
        : fee / (entry.paymentSolPriceUsd || SOL_PRICE_USD);

    if (DEV_FREE_PLAY || entry.personalFreePlay) {
        await Transaction.create({
            userId: entry.mongoId,
            type: 'game',
            amount: entryFeeInSol,
            meta: { event: 'br_refund', entryFeeUsd: fee, variant, reason, simulated: true },
            excludedFromReports: !!entry.personalFreePlay,
            status: 'confirmed',
        });
        return true;
    }

    try {
        const user = await User.findById(entry.mongoId);
        if (!user) return false;
        const userWithWallet = await ensureUserDepositWallet(user);
        if (!userWithWallet.depositAddress) return false;

        const brWallet = getBRHouseWallet(variant, fee);
        const lamports = entry.paidLamports > 0
            ? Math.floor(entry.paidLamports)
            : Math.round(entryFeeInSol * solanaWeb3.LAMPORTS_PER_SOL);
        const brKeypair = solanaWeb3.Keypair.fromSecretKey(
            Uint8Array.from(Buffer.from(brWallet.secret, 'hex'))
        );
        const refundTx = new solanaWeb3.Transaction().add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: brKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(userWithWallet.depositAddress),
                lamports,
            })
        );
        const sig = await solanaWeb3.sendAndConfirmTransaction(connection, refundTx, [brKeypair]);
        await Transaction.create({
            userId: entry.mongoId,
            type: 'withdraw',
            amount: entryFeeInSol,
            meta: { event: 'br_refund', signature: sig, reason, variant, entryFeeUsd: fee },
            status: 'confirmed',
        });
        console.log(`↩️ BR refund $${fee} (${variant}) → ${entry.username}: ${reason}`);
        return true;
    } catch (err) {
        console.error('BR refund failed:', err.message);
        return false;
    }
}

async function refundAllBRPlayers(room, deps, reason) {
    for (const player of [...room.players]) {
        const paidEntry = room.entryParticipants?.find(entry =>
            entry.mongoId?.toString() === player.mongoId?.toString()
        );
        await refundBREntryFee(
            paidEntry || { mongoId: player.mongoId, username: player.username },
            room.variant,
            room.entryFeeUsd,
            deps,
            reason,
        );
    }
}

function processQueueTimeouts(io, deps) {
    const now = Date.now();
    for (const [key, q] of queues.entries()) {
        const [variant, feeStr, scope] = key.split(':');
        const entryFeeUsd = Number(feeStr);
        const personalFreePlay = scope === 'personal';
        for (let i = q.length - 1; i >= 0; i--) {
            const entry = q[i];
            if (entry.isBot) continue;
            if (now - entry.joinedAt <= BR.queueTimeoutMs) continue;
            q.splice(i, 1);
            if (q.length < getBRRules(variant).minPlayers) clearQueueGrace(key);
            if (deps.DEV_FREE_PLAY || personalFreePlay) clearBRDevBotsFromQueue(variant, entryFeeUsd, personalFreePlay);
            refundBREntryFee(entry, variant, entryFeeUsd, deps, 'queue_timeout').catch(err => {
                console.error('Queue timeout refund failed:', err.message);
            });
            entry.socket?.emit('error', 'Queue timed out — entry fee refunded.');
            emitQueueStatus(io, variant, entryFeeUsd, deps, personalFreePlay);
        }
    }
}

function findQueueEntry(mongoId) {
    for (const [key, q] of queues.entries()) {
        const e = q.find(x => x.mongoId === mongoId);
        if (e) {
            const [variant, feeStr] = key.split(':');
            return { variant, entryFeeUsd: Number(feeStr), entry: e, key };
        }
    }
    return null;
}

function addBRAgarFood(room, n) {
    for (let i = 0; i < n; i++) {
        const { x, y } = randomSpawnInZone(room);
        room.food.push({
            id: randId(),
            x,
            y,
            hue: Math.floor(Math.random() * 360),
            radius: 5,
            balance: 0.01,
        });
    }
}

function syncBRAgarFood(room, playerCount) {
    const target = Math.max(BR.agarFoodMin, playerCount * BR.agarFoodPerPlayer);
    if (room.food.length < target) {
        addBRAgarFood(room, Math.min(60, target - room.food.length));
    } else if (room.food.length > target * 1.35) {
        room.food.length = target;
    }
}

function createBRAgarPlayer(socketId, mongoId, username, color, room, deps) {
    const { x, y } = randomSpawnInZone(room);
    const { calculateCellRadius, c } = deps;
    const startBalance = c.playerStartBalance;
    return {
        id: socketId,
        mongoId,
        username,
        mode: 'br-agar',
        isBattleRoyale: true,
        personalFreePlay: !!room.personalFreePlay,
        brMatchId: room.id,
        kills: 0,
        balance: startBalance,
        startTime: Date.now(),
        color,
        x,
        y,
        mouseX: 0,
        mouseY: 0,
        screenWidth: 1920,
        screenHeight: 1080,
        cells: [{
            id: randId(),
            x, y,
            balance: startBalance,
            radius: calculateCellRadius(startBalance, startBalance, 1, startBalance),
            vx: 0, vy: 0,
            lastSplit: Date.now(),
        }],
    };
}

function randomSpawnInZone(room) {
    const { cx, cy, radius } = room.zone;
    for (let i = 0; i < 25; i++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = Math.random() * radius * 0.85;
        const x = cx + Math.cos(angle) * dist;
        const y = cy + Math.sin(angle) * dist;
        if (room.variant === 'slither') {
            if (Math.abs(x) < SLITHER.worldHalf * 0.9 && Math.abs(y) < SLITHER.worldHalf * 0.9) {
                return { x, y };
            }
        } else if (x > 30 && x < BR.agarWorld - 30 && y > 30 && y < BR.agarWorld - 30) {
            return { x, y };
        }
    }
    return { x: cx, y: cy };
}

function createBRSlitherPlayer(socketId, mongoId, username, color, room) {
    const { x, y } = randomSpawnInZone(room);
    const p = createSlitherPlayer(socketId, mongoId, username, color, room);
    p.mode = 'slither';
    p.isBattleRoyale = true;
    p.brMatchId = room.id;
    p.x = x;
    p.y = y;
    const angle = p.angle || 0;
    const spacing = 7;
    p.segments = p.segments.map((s, i) => ({
        x: x - Math.cos(angle) * i * spacing,
        y: y - Math.sin(angle) * i * spacing,
    }));
    return p;
}

function isOutsideZone(room, x, y) {
    const { cx, cy, radius } = room.zone;
    return Math.hypot(x - cx, y - cy) > radius;
}

function eliminateBRPlayer(room, player, io, deps, reason = 'eliminated') {
    const { User, Transaction } = deps;
    const alive = room.players.filter(p => p.id !== player.id && (room.variant === 'surviv' ? p.hp > 0 && !p._eliminated : !p.disconnected));
    const placement = Math.max(room.variant === 'surviv' ? 2 : 1, alive.length + 1);

    io.to(player.id).emit('brEliminated', {
        placement,
        playersRemaining: alive.length,
        reason,
        prizePool: room.prizePool,
        kills: player.kills || 0,
        playerCount: room.playerCount,
    });
    io.to(player.id).emit('RIP');

    if (player.mongoId) {
        User.findByIdAndUpdate(player.mongoId, {
            $inc: { playtime: Date.now() - (player.startTime || Date.now()) },
        }).catch(() => {});
        Transaction.create({
            userId: player.mongoId,
            type: 'game',
            amount: 0,
            meta: {
                reason: 'BR Eliminated',
                event: 'death',
                ...(deps.DEV_FREE_PLAY || room.personalFreePlay ? { simulated: true, freePlay: true } : {}),
                mode: player.mode,
                variant: room.variant,
                entryFeeUsd: room.entryFeeUsd,
                placement,
                matchId: room.id,
            },
            excludedFromReports: !!room.personalFreePlay,
            status: 'confirmed',
        }).catch(() => {});
    }

    room.players = room.players.filter(p => p.id !== player.id);
    socketToMatch.delete(player.id);
    if (player.mongoId) mongoToMatch.delete(player.mongoId.toString());

    if (room.variant !== 'surviv') tryDeclareBRWinner(room, io, deps);
}

function tryDeclareBRWinner(room, io, deps) {
    if (room.status !== 'active') return;
    const connected = room.players.filter(p =>
        room.variant === 'surviv' ? p.hp > 0 && !p._eliminated : !p.disconnected && (p.isBot || socketToMatch.has(p.id)),
    );

    if (connected.length === 1) {
        const winner = connected[0];
        if (winner.isBot || !winner.mongoId) {
            endMatchNoWinner(room, io);
            return;
        }
        finishMatch(room, winner, io, deps);
    } else if (room.players.length === 0) {
        if (room.variant === 'surviv' && room.entryParticipants?.length) {
            room.status = 'ended'; // Lock settlement before awaiting any refund.
            Promise.all(room.entryParticipants.filter(entry => !entry.isBot).map(entry =>
                refundBREntryFee(entry, room.variant, room.entryFeeUsd, deps, 'simultaneous_elimination'),
            )).then(refunds => {
                io.to(`br:${room.id}`).emit('brMatchEnd', { cancelled: true, refunded: refunds.every(Boolean), reason: 'simultaneous_elimination', playerCount: room.playerCount });
                matches.delete(room.id);
            }).catch(error => {
                console.error('Surviv BR draw refund failed:', error);
                io.to(`br:${room.id}`).emit('error', 'Match refund needs attention — contact support.');
                matches.delete(room.id);
            });
        } else endMatchNoWinner(room, io);
    } else if (connected.length === 0) {
        if (!room._allDisconnectedSince) {
            room._allDisconnectedSince = Date.now();
        } else if (Date.now() - room._allDisconnectedSince >= 90_000) {
            refundAllBRPlayers(room, deps, 'all_disconnected').finally(() => {
                room.players.forEach(p => io.to(p.id).emit('brMatchEnd', { cancelled: true, reason: 'all_disconnected' }));
                endMatchNoWinner(room, io);
            });
        }
    } else {
        room._allDisconnectedSince = null;
    }
}

async function sweepBROwnerCut(room, deps) {
    const { DEV_FREE_PLAY, SOL_PRICE_USD, connection, Transaction, OWNER_VAULT_ADDRESS } = deps;
    const totalPotUsd = room.playerCount * room.entryFeeUsd;
    const ownerCutUsd = totalPotUsd * BR.houseFeePct;

    if (DEV_FREE_PLAY || room.personalFreePlay || !OWNER_VAULT_ADDRESS) {
        if (DEV_FREE_PLAY) {
            await Transaction.create({
                type: 'withdraw',
                amount: ownerCutUsd,
                meta: {
                    event: 'br_owner_sweep',
                    simulated: true,
                    matchId: room.id,
                    variant: room.variant,
                    entryFeeUsd: room.entryFeeUsd,
                    playerCount: room.playerCount,
                    ownerCutPct: BR.houseFeePct,
                    reason: 'BR Owner Cut Sweep',
                },
                status: 'confirmed',
            });
        }
        return;
    }

    try {
        const brWallet = getBRHouseWallet(room.variant, room.entryFeeUsd);
        // Real matches reserve their split from the exact lamports collected at
        // entry. Repricing a USD owner cut after the match could consume part of
        // the winner's already-funded pot when SOL moves.
        let lamports = Math.max(0, Math.floor(Number(room.ownerCutLamports) || 0));
        if (!lamports) {
            const livePrice = typeof deps.getSettlementSolPrice === 'function'
                ? await deps.getSettlementSolPrice()
                : SOL_PRICE_USD;
            lamports = Math.round((ownerCutUsd / livePrice) * solanaWeb3.LAMPORTS_PER_SOL);
        }

        const brPubKey = new solanaWeb3.PublicKey(brWallet.address);
        const walletLamports = await connection.getBalance(brPubKey);
        const feeBuffer = Math.round(0.0005 * solanaWeb3.LAMPORTS_PER_SOL);
        lamports = Math.min(lamports, Math.max(0, walletLamports - feeBuffer));
        if (lamports <= 0) {
            console.warn(`BR owner sweep skipped (${room.variant} $${room.entryFeeUsd}): insufficient BR wallet balance`);
            return;
        }

        const brKeypair = solanaWeb3.Keypair.fromSecretKey(
            Uint8Array.from(Buffer.from(brWallet.secret, 'hex'))
        );
        const sweepTx = new solanaWeb3.Transaction().add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: brKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports,
            })
        );
        const sig = await solanaWeb3.sendAndConfirmTransaction(connection, sweepTx, [brKeypair]);
        const solAmount = lamports / solanaWeb3.LAMPORTS_PER_SOL;

        await Transaction.create({
            type: 'withdraw',
            amount: ownerCutUsd,
            currency: 'SOL',
            meta: {
                event: 'br_owner_sweep',
                signature: sig,
                solAmount,
                from: brWallet.address,
                destination: OWNER_VAULT_ADDRESS,
                matchId: room.id,
                variant: room.variant,
                entryFeeUsd: room.entryFeeUsd,
                playerCount: room.playerCount,
                ownerCutPct: BR.houseFeePct,
                collectedLamports: room.collectedLamports || null,
                reservedOwnerCutLamports: room.ownerCutLamports || null,
                reason: 'BR Owner Cut Sweep',
            },
            status: 'confirmed',
        });
        console.log(`💸 BR Owner Sweep: ${solAmount.toFixed(6)} SOL (${room.variant} $${room.entryFeeUsd}, ${room.playerCount} players) → owner vault`);
    } catch (err) {
        console.error('BR owner sweep failed:', err.message);
        await Transaction.create({
            type: 'game',
            amount: 0,
            meta: {
                event: 'failure',
                reason: 'br_owner_sweep_failed',
                matchId: room.id,
                variant: room.variant,
                error: err.message,
            },
        }).catch(() => {});
    }
}

async function finishMatch(room, winner, io, deps) {
    if (room.status === 'ended') return;
    room.status = 'ended';

    const payout = room.prizePool;

    io.to(`br:${room.id}`).emit('brMatchEnd', { winnerId: winner.id, winnerName: winner.username, prizePool: room.prizePool, playerCount: room.playerCount });

    try {
        const { User, Transaction, DEV_FREE_PLAY, SOL_PRICE_USD, connection, ensureUserDepositWallet } = deps;

        if (DEV_FREE_PLAY || room.personalFreePlay) {
            const user = await User.findById(winner.mongoId);
            if (user) {
                user.playtime += Date.now() - winner.startTime;
                await user.save();
            }
            await Transaction.create({
                userId: winner.mongoId,
                type: 'withdraw',
                amount: payout,
                meta: { simulated: true, freePlay: true, reason: 'BR Victory', matchId: room.id, mode: winner.mode, entryFeeUsd: room.entryFeeUsd, variant: room.variant },
                excludedFromReports: !!room.personalFreePlay,
                status: 'confirmed',
            });
            console.log(`🎮 [FREE PLAY] BR victory: ${winner.username} won $${payout.toFixed(2)} (simulated)`);
            if (!room.personalFreePlay) recordBRVictory(room.variant, winner.username, payout);
            io.to(winner.id).emit('brVictory', { amount: payout, signature: 'simulated', placement: 1 });
            await sweepBROwnerCut(room, deps);
        } else {
            const brWallet = getBRHouseWallet(room.variant, room.entryFeeUsd);
            let user = await User.findById(winner.mongoId);
            user = await ensureUserDepositWallet(user);
            let lamports = Math.max(0, Math.floor(Number(room.prizeLamports) || 0));
            let payoutSolPriceUsd = null;
            if (!lamports) {
                // Compatibility for a match object created by an older process.
                // New matches always use the exact funded lamport reserve.
                payoutSolPriceUsd = typeof deps.getSettlementSolPrice === 'function'
                    ? await deps.getSettlementSolPrice()
                    : SOL_PRICE_USD;
                lamports = Math.ceil((payout / payoutSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);
            }
            if (lamports <= 0) throw new Error('BR winner reserve is empty');
            const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
                Uint8Array.from(Buffer.from(brWallet.secret, 'hex'))
            );
            const walletLamports = await connection.getBalance(houseKeypair.publicKey);
            if (walletLamports < lamports + 15_000) {
                throw new Error('BR wallet no longer contains its reserved winner payout');
            }
            const transaction = new solanaWeb3.Transaction().add(
                solanaWeb3.SystemProgram.transfer({
                    fromPubkey: houseKeypair.publicKey,
                    toPubkey: new solanaWeb3.PublicKey(user.depositAddress),
                    lamports,
                })
            );
            const sig = await solanaWeb3.sendAndConfirmTransaction(connection, transaction, [houseKeypair]);
            user.playtime += Date.now() - winner.startTime;
            await user.save();
            await Transaction.create({
                userId: winner.mongoId,
                type: 'withdraw',
                amount: payout,
                currency: 'SOL',
                meta: {
                    signature: sig,
                    reason: 'BR Victory',
                    matchId: room.id,
                    mode: winner.mode,
                    variant: room.variant,
                    entryFeeUsd: room.entryFeeUsd,
                    brHouseWallet: brWallet.address,
                    solAmount: lamports / solanaWeb3.LAMPORTS_PER_SOL,
                    payoutSolPriceUsd,
                    collectedLamports: room.collectedLamports || null,
                    reservedPrizeLamports: room.prizeLamports || null,
                },
                status: 'confirmed',
            });
            if (!room.personalFreePlay) recordBRVictory(room.variant, winner.username, payout);
            io.to(winner.id).emit('brVictory', { amount: payout, signature: sig, placement: 1 });
            await sweepBROwnerCut(room, deps);
        }
    } catch (err) {
        console.error('BR payout failed:', err.message);
        io.to(winner.id).emit('error', 'Victory payout failed — contact support.');
    }

    room.players.forEach(p => {
        socketToMatch.delete(p.id);
        if (p.mongoId) mongoToMatch.delete(p.mongoId.toString());
    });
    matches.delete(room.id);
}

function endMatchNoWinner(room, io) {
    room.status = 'ended';
    io.to(`br:${room.id}`).emit('brMatchEnd', { noWinner: true, playerCount: room.playerCount });
    for (const player of room.players) {
        socketToMatch.delete(player.id);
        if (player.mongoId) mongoToMatch.delete(player.mongoId.toString());
    }
    matches.delete(room.id);
}

function rebuildBRQuadTree(room, allUsers) {
    // BR bots participate in the same 'player' collision path as humans.
    // Pass the original protocol's ownership here rather than changing game rules.
    rebuildAgarSpatialTree(room.qt, room, allUsers, true);
}

function cellBalance(cell) {
    return cell.balance ?? cell.mass ?? 1;
}

function playerTotalMass(player) {
    return player.cells.reduce((s, cl) => s + cellBalance(cl), 0);
}

function runBRAgarBotAI(player, allUsers, room, eaten) {
    const head = player.cells[0];
    if (!head) return;
    // The movement loop consumes an offset from the cell, just like mouse input.
    const { cx, cy, radius } = room.zone;
    const toCenterX = cx - head.x;
    const toCenterY = cy - head.y;
    if (Math.hypot(toCenterX, toCenterY) > radius - Math.min(90, radius * .2)) {
        player.mouseX = toCenterX;
        player.mouseY = toCenterY;
        return;
    }
    const totalMass = playerTotalMass(player);
    let threat = null;
    let prey = null;
    let threatDist = 500;
    let preyDist = 400;

    for (const other of allUsers) {
        if (other.id === player.id || other.disconnected) continue;
        const oh = other.cells[0];
        if (!oh) continue;
        const d = Math.hypot(oh.x - head.x, oh.y - head.y);
        const otherMass = playerTotalMass(other);
        if (otherMass > totalMass * 1.1 && d < threatDist) {
            threatDist = d;
            threat = oh;
        } else if (totalMass > otherMass * 1.1 && d < preyDist) {
            preyDist = d;
            prey = oh;
        }
    }

    if (threat) {
        player.mouseX = (head.x - threat.x) * 3;
        player.mouseY = (head.y - threat.y) * 3;
    } else if (prey) {
        player.mouseX = prey.x - head.x;
        player.mouseY = prey.y - head.y;
    } else {
        let nearest = null;
        let nearestD = Infinity;
        for (const f of room.food) {
            if (eaten.has(f)) continue;
            const d = (f.x - head.x) ** 2 + (f.y - head.y) ** 2;
            if (d < nearestD) {
                if (isOutsideZone(room, f.x, f.y)) continue;
                nearestD = d;
                nearest = f;
            }
        }
        player.mouseX = nearest ? nearest.x - head.x : toCenterX;
        player.mouseY = nearest ? nearest.y - head.y : toCenterY;
    }
}

export function processBRAgarMatch(room, io, deps) {
    const { c, calculateCellRadius } = deps;
    const startBal = c.playerStartBalance;
    const participants = room.players.filter(p => !p.disconnected);
    const userMap = new Map(participants.map(u => [u.id, u]));
    // The quadtree is immutable during collision checks. Claim each pellet
    // once, then compact the food array once for the next snapshot.
    const eaten = new Set();

    rebuildBRQuadTree(room, participants);

    participants.forEach(player => {
        if (!room.players.includes(player)) return;
        if (player.isBot) {
            runBRAgarBotAI(player, room.players, room, eaten);
        }
        for (const cell of player.cells) {
            const bal = cellBalance(cell);
            const speed = (6 / Math.pow(Math.max(bal, 1), 0.449)) * c.speedMult;
            const angle = Math.atan2(player.mouseY, player.mouseX);
            const distToMouse = Math.hypot(player.mouseX, player.mouseY);
            const moveSpeed = distToMouse < 50 ? (speed * distToMouse / 50) : speed;
            cell.x += Math.cos(angle) * moveSpeed + (cell.vx || 0);
            cell.y += Math.sin(angle) * moveSpeed + (cell.vy || 0);
            cell.vx = (cell.vx || 0) * 0.85;
            cell.vy = (cell.vy || 0) * 0.85;
            const r = cell.radius;
            cell.x = Math.max(r, Math.min(c.worldWidth - r, cell.x));
            cell.y = Math.max(r, Math.min(c.worldHeight - r, cell.y));

            if (isOutsideZone(room, cell.x, cell.y)) {
                eliminateBRPlayer(room, player, io, deps, 'zone');
                return;
            }

            const range = new Rectangle(cell.x, cell.y, r * 2, r * 2);
            for (const item of room.qt.query(range)) {
                if (item.type === 'food') {
                    if (!eaten.has(item.data) && Math.hypot(cell.x - item.data.x, cell.y - item.data.y) < r) {
                        eaten.add(item.data);
                        cell.balance = cellBalance(cell) + (item.data.balance || c.foodBlobValue);
                        cell.radius = calculateCellRadius(cell.balance, playerTotalMass(player), player.cells.length, startBal);
                    }
                } else if (item.type === 'player' && item.socketId !== player.id) {
                    const other = userMap.get(item.socketId);
                    const otherCell = item.cell;
                    if (!other?.cells.some(cell => cell.id === otherCell.id) || !room.players.includes(other)) continue;
                    const d = Math.hypot(cell.x - otherCell.x, cell.y - otherCell.y);
                    if (cellBalance(cell) > cellBalance(otherCell) * 1.05 && d < (r + otherCell.radius) * 0.1) {
                        cell.balance = cellBalance(cell) + cellBalance(otherCell);
                        cell.radius = calculateCellRadius(cell.balance, playerTotalMass(player), player.cells.length, startBal);
                        player.kills = (player.kills || 0) + 1;
                        other.cells = other.cells.filter(cl => cl.id !== otherCell.id);
                        if (other.cells.length === 0) {
                            emitGameKill(io, room, 'br-agar', player, other);
                            eliminateBRPlayer(room, other, io, deps, 'killed');
                        }
                    }
                }
            }
        }
        player.balance = playerTotalMass(player);
        if (player.cells.length) {
            player.x = player.cells.reduce((s, cl) => s + cl.x, 0) / player.cells.length;
            player.y = player.cells.reduce((s, cl) => s + cl.y, 0) / player.cells.length;
        }
    });

    if (eaten.size) room.food = room.food.filter(food => !eaten.has(food));
    const allUsers = room.players.filter(p => !p.disconnected);
    rebuildBRQuadTree(room, allUsers);

    const lb = allUsers
        .map(p => ({
            id: p.id,
            name: p.username,
            kills: p.kills || 0,
            mass: Math.round(playerTotalMass(p)),
        }))
        .sort((a, b) => b.kills - a.kills || b.mass - a.mass);

    const serializedUsers = new Map(allUsers.map(player => [player.id, serializeAgarPlayer(player)]));
    const snapshotNow = Date.now();
    const zone = {
        ...room.zone,
        targetX: room.zone.cx,
        targetY: room.zone.cy,
        targetRadius: Math.max(BR.minZoneRadius, room.zone.radius * BR.shrinkFactor),
    };
    allUsers.forEach(p => {
        if (!isGameTransportReady(io, p.id)) return;
        const schedule = getAgarSnapshotSchedule(room, p, snapshotNow);
        const pad = 400;
        const foodPad = 600;
        const rangeX = (p.screenWidth || 1920) / 2 + pad;
        const rangeY = (p.screenHeight || 1080) / 2 + pad;
        const visibleItems = room.qt.query(new Rectangle(p.x, p.y, rangeX, rangeY));
        const foodItems = schedule.food ? room.qt.query(new Rectangle(p.x, p.y, rangeX + foodPad, rangeY + foodPad)) : [];
        const visibleUsersSet = new Set([p]);
        const visibleFood = [];
        visibleItems.forEach(item => {
            if (item.type === 'player') {
                const found = userMap.get(item.socketId);
                if (found) visibleUsersSet.add(found);
            }
        });
        foodItems.forEach(item => {
            if (item.type === 'food') visibleFood.push(item.data);
        });
        const minimapHalf = Math.max((p.screenWidth || 1920) / 2, (p.screenHeight || 1080) / 2) * 2.35;
        const threatHalf = minimapHalf * 1.55;
        const minimapItems = schedule.minimap ? room.qt.query(new Rectangle(p.x, p.y, minimapHalf, minimapHalf)) : [];

        const minimapPlayers = allUsers
            .filter(u => u.id === p.id)
            .filter(u => {
                const dx = u.x - p.x;
                const dy = u.y - p.y;
                return dx * dx + dy * dy <= threatHalf * threatHalf;
            })
            .map(u => ({
                x: Math.round(u.x),
                y: Math.round(u.y),
                you: u.id === p.id,
            }));

        const minimapFood = [];
        minimapItems.forEach(item => {
            if (item.type === 'food') {
                minimapFood.push({
                    x: Math.round(item.data.x),
                    y: Math.round(item.data.y),
                    g: !!item.data.golden,
                    h: item.data.hue,
                });
            }
        });
        if (minimapFood.length > 220) minimapFood.length = 220;

        const minimap = {
            players: minimapPlayers,
            food: minimapFood,
            viruses: [],
            ejected: [],
        };

        emitGameSnapshot(io, p.id, 'serverTellPlayerMove', [serializedUsers.get(p.id),
            Array.from(visibleUsersSet, user => serializedUsers.get(user.id)),
            schedule.food ? visibleFood : null, [], [], {
            snapshotAt: snapshotNow,
            unlocked: false,
            unlockTime: 0,
            playerCount: allUsers.length,
            resetTime: null,
            solPrice: deps.SOL_PRICE_USD,
            battleRoyale: true,
            zone,
            prizePool: room.prizePool,
            aliveCount: allUsers.length,
            ...(schedule.minimap ? { minimap } : {}),
        }]);
        if (schedule.leaderboard) io.to(p.id).emit('leaderboard', { leaderboard: lb, battleRoyale: true });
    });
}

function applyZoneDamageSlither(room, io, deps) {
    for (const player of [...room.players]) {
        if (player.disconnected || !player.isBattleRoyale) continue;
        const head = player.segments?.[0];
        if (!head) continue;
        if (isOutsideZone(room, head.x, head.y)) {
            eliminateBRPlayer(room, player, io, deps, 'zone');
        }
    }
}

function updateZone(room, io) {
    const now = Date.now();
    if (now < room.zone.nextShrinkAt || room.status !== 'active') return;
    room.zone.phase += 1;
    room.zone.radius = Math.max(BR.minZoneRadius, room.zone.radius * BR.shrinkFactor);
    room.zone.nextShrinkAt = now + BR.shrinkIntervalMs;

    const payload = {
        matchId: room.id,
        ...room.zone,
        shrinkIn: BR.shrinkIntervalMs,
    };
    room.players.forEach(p => io.to(p.id).emit('brZoneUpdate', payload));
}

function startMatch(queuedPlayers, variant, entryFeeUsd, io, deps, survivMap = null) {
    const fee = normalizeBREntryFee(entryFeeUsd ?? queuedPlayers[0]?.entryFeeUsd);
    const prizePool = queuedPlayers.length * fee * (1 - BR.houseFeePct);
    const personalFreePlay = queuedPlayers.some(entry => entry.personalFreePlay);
    const room = createMatchRoom(variant, prizePool, fee, personalFreePlay);
    room.playerCount = queuedPlayers.length;
    room.entryParticipants = queuedPlayers.map(({
        mongoId, username, personalFreePlay, isBot,
        paidLamports, paymentSolPriceUsd, paymentSignature,
    }) => ({
        mongoId, username, personalFreePlay, isBot,
        paidLamports, paymentSolPriceUsd, paymentSignature,
    }));
    if (!personalFreePlay) {
        room.collectedLamports = room.entryParticipants.reduce(
            (sum, entry) => sum + Math.max(0, Math.floor(Number(entry.paidLamports) || 0)),
            0,
        );
        const fundedSplit = splitCollectedLamports(room.collectedLamports, Math.round(BR.houseFeePct * 10_000));
        room.prizeLamports = fundedSplit.prizeLamports;
        room.ownerCutLamports = fundedSplit.ownerLamports;
    }
    const countdownMs = (deps.DEV_FREE_PLAY || personalFreePlay) ? 3000 : BR.countdownMs;
    room.countdownEndsAt = Date.now() + countdownMs;
    if (variant === 'surviv') {
        initializeSurvivBRRoom(room, survivMap);
        room.onBattleRoyaleEliminated = (player, info) => eliminateBRPlayer(room, player, io, deps, info.attacker ? 'eliminated' : 'red_zone');
    }

    queuedPlayers.forEach(entry => {
        removeFromQueue(entry.socketId);
        let player;
        if (variant === 'surviv') {
            player = createSurvivBRPlayer(entry, room);
        } else if (variant === 'slither') {
            const color = entry.skinColor || deps.util.randomSlitherColor();
            player = createBRSlitherPlayer(entry.socketId, entry.mongoId, entry.username, color, room);
        } else {
            const color = (() => {
                if (entry.skinColor === 'random') {
                    return { fill: 'rainbow', border: 'rainbow' };
                }
                if (isFlagSkinColor(entry.skinColor) || entry.skinColor === 'prism') {
                    return { fill: entry.skinColor, border: '#16161d' };
                }
                if (entry.skinColor) {
                    const c = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(entry.skinColor);
                    if (c) {
                        const r = (parseInt(c[1], 16) - 32) > 0 ? (parseInt(c[1], 16) - 32) : 0;
                        const g = (parseInt(c[2], 16) - 32) > 0 ? (parseInt(c[2], 16) - 32) : 0;
                        const b = (parseInt(c[3], 16) - 32) > 0 ? (parseInt(c[3], 16) - 32) : 0;
                        return {
                            fill: entry.skinColor,
                            border: '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)
                        };
                    }
                }
                return deps.util.randomColor();
            })();
            player = createBRAgarPlayer(entry.socketId, entry.mongoId, entry.username, color, room, deps);
        }
        player.personalFreePlay = !!room.personalFreePlay;
        if (entry.isBot) player.isBot = true;
        room.players.push(player);
        if (!entry.isBot && entry.socket) {
            socketToMatch.set(entry.socketId, room.id);
            mongoToMatch.set(entry.mongoId, room.id);
            entry.socket.brMatchId = room.id;
            entry.socket.join(`br:${room.id}`);
        }
    });

    room.countdownEndsAt = Date.now() + countdownMs;
    if (variant === 'surviv') {
        room.zonePlan = createSurvivBRZonePlan(room.countdownEndsAt);
        room.zone = getSurvivBRZone(room.zonePlan, Date.now());
    }
    matches.set(room.id, room);
    room.players.filter(p => !p.isBot).forEach(p => {
        io.to(p.id).emit('brMatchCountdown', {
            matchId: room.id,
            seconds: countdownMs / 1000,
            prizePool: room.prizePool,
            playerCount: room.players.length,
            variant,
            zone: room.zone,
        });
    });

    setTimeout(() => {
        if (!matches.has(room.id)) return;
        room.status = 'active';
        room.zone.nextShrinkAt = Date.now() + BR.shrinkIntervalMs;
        if (variant === 'surviv') {
            room.zonePlan = createSurvivBRZonePlan(Date.now());
            room.zone = getSurvivBRZone(room.zonePlan, Date.now());
        }
        if (variant === 'agar') {
            addBRAgarFood(room, Math.max(BR.agarFoodMin, room.players.length * BR.agarFoodPerPlayer));
            rebuildBRQuadTree(room, room.players);
        }
        room.players.filter(p => !p.isBot).forEach(p => {
            const meta = {
                width: variant === 'slither' ? SLITHER.worldHalf * 2 : BR.agarWorld,
                height: variant === 'slither' ? SLITHER.worldHalf * 2 : BR.agarWorld,
                mode: variantMode(variant),
                rejoin: false,
                solPrice: deps.SOL_PRICE_USD,
                battleRoyale: true,
                prizePool: room.prizePool,
                playerCount: room.playerCount,
                entryFeeUsd: room.entryFeeUsd,
                zone: room.zone,
                cashOutRemaining: 0,
                ...(variant === 'surviv' ? survivBRMeta(room) : {}),
            };
            io.to(p.id).emit('welcome', p, meta);
            io.to(p.id).emit('brMatchStart', {
                matchId: room.id,
                variant,
                prizePool: room.prizePool,
                playerCount: room.playerCount,
                entryFeeUsd: room.entryFeeUsd,
                zone: room.zone,
            });
        });
    }, countdownMs);
}

async function chargeEntryFee(user, deps, variant, entryFeeUsd, personalFreePlay = false) {
    const { DEV_FREE_PLAY, SOL_PRICE_USD, connection, Transaction } = deps;
    const fee = normalizeBREntryFee(entryFeeUsd);

    if (DEV_FREE_PLAY || personalFreePlay) {
        const entryFeeInSol = fee / SOL_PRICE_USD;
        await Transaction.create({
            userId: user._id,
            type: 'game',
            amount: entryFeeInSol,
            meta: { event: 'br_join', entryFeeUsd: fee, variant, simulated: true, freePlay: true },
            excludedFromReports: personalFreePlay,
            status: 'confirmed',
        });
        console.log(`🎮 [FREE PLAY] ${user.username} joined BR ${variant} $${fee} (simulated)`);
        return { paid: true, paidLamports: 0, paymentSolPriceUsd: SOL_PRICE_USD, paymentSignature: 'simulated' };
    }

    const paymentSolPriceUsd = typeof deps.getSettlementSolPrice === 'function'
        ? await deps.getSettlementSolPrice()
        : SOL_PRICE_USD;
    const entryFeeInSol = fee / paymentSolPriceUsd;

    const brWallet = getBRHouseWallet(variant, entryFeeUsd);
    const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
    const currentLamports = await connection.getBalance(userPubKey);
    const feeLamports = Math.round(entryFeeInSol * solanaWeb3.LAMPORTS_PER_SOL);
    if (currentLamports < feeLamports + 5000) return null;

    const userKeypair = solanaWeb3.Keypair.fromSecretKey(
        decryptWalletSecret(user.depositSecret)
    );
    const joinTx = new solanaWeb3.Transaction().add(
        solanaWeb3.SystemProgram.transfer({
            fromPubkey: userPubKey,
            toPubkey: new solanaWeb3.PublicKey(brWallet.address),
            lamports: feeLamports,
        })
    );
    const paymentSignature = await solanaWeb3.sendAndConfirmTransaction(connection, joinTx, [userKeypair]);
    await Transaction.create({
        userId: user._id,
        type: 'game',
        amount: entryFeeInSol,
        meta: {
            event: 'br_join',
            entryFeeUsd: fee,
            variant,
            brHouseWallet: brWallet.address,
            paymentSolPriceUsd,
            signature: paymentSignature,
        },
        status: 'confirmed',
    });
    return { paid: true, paidLamports: feeLamports, paymentSolPriceUsd, paymentSignature };
}

/** Tick all active BR matches — call at 40Hz from server loop. */
export function processBattleRoyaleMatches(io, deps) {
    processQueueTimeouts(io, deps);

    for (const room of matches.values()) {
        if (room.status === 'ended') continue;
        if (room.variant === 'surviv') {
            if (room.status === 'active') room.zone = getSurvivBRZone(room.zonePlan, Date.now());
            const state = room.status === 'active'
                ? processSurvivRoom(room, io, undefined)
                : { leaderboard: [], aliveCount: room.players.length, zone: room.zone };
            broadcastSurvivState(room, io, state, { ...survivBRMeta(room), solPrice: deps.SOL_PRICE_USD });
            tryDeclareBRWinner(room, io, deps);
            continue;
        }
        if (room.status === 'countdown') continue;
        updateZone(room, io);

        if (room.variant === 'slither') {
            const humanCount = room.players.filter(p => !p.disconnected).length;
            syncBRSlitherFood(room, humanCount);
            processSlitherRoom(room, io, deps.User, deps.Transaction);
            applyZoneDamageSlither(room, io, deps);
            const lb = room.players
                .filter(p => !p.disconnected)
                .map(p => ({
                    id: p.id,
                    name: p.username,
                    kills: p.kills || 0,
                    length: p.segments?.length || 0,
                }))
                .sort((a, b) => b.kills - a.kills || b.length - a.length);
            broadcastSlitherState(room, io, lb, {
                resetTime: null,
                solPrice: deps.SOL_PRICE_USD,
                isResetting: false,
                battleRoyale: true,
                zone: room.zone,
                prizePool: room.prizePool,
                aliveCount: room.players.filter(p => !p.disconnected).length,
            });
        } else {
            const humanCount = room.players.filter(p => !p.disconnected).length;
            syncBRAgarFood(room, humanCount);
            processBRAgarMatch(room, io, deps);
        }

        tryDeclareBRWinner(room, io, deps);
    }
}

export function getBRMatchForMongo(mongoId) {
    const id = mongoToMatch.get(mongoId?.toString());
    return id ? matches.get(id) : null;
}

export function isPlayerInBR(mongoId) {
    const id = mongoId?.toString();
    return mongoToMatch.has(id) || pendingQueueJoins.has(id) || !!findQueueEntry(id);
}

export function findBRPlayerBySocket(socketId) {
    const matchId = socketToMatch.get(socketId);
    if (!matchId) return null;
    const room = matches.get(matchId);
    if (!room) return null;
    const player = room.players.find(p => p.id === socketId);
    return player ? { room, player } : null;
}

export function findBRPlayerByMongo(mongoId) {
    const matchId = mongoToMatch.get(mongoId?.toString());
    if (!matchId) return null;
    const room = matches.get(matchId);
    if (!room) return null;
    const player = room.players.find(p => p.mongoId?.toString() === mongoId?.toString());
    return player ? { room, player } : null;
}

export function setupBattleRoyale(io, deps) {
    const verifyToken = async (token) => {
        if (typeof deps.verifyAccountToken === 'function') {
            return deps.verifyAccountToken(token);
        }
        // Isolated tests provide only JWT_SECRET; production always injects
        // verifyAccountToken so deleted accounts and authVersion revocations
        // are enforced consistently with the HTTP and normal-game paths.
        return jwt.verify(token, deps.JWT_SECRET || 'fallback_hemlighet_byt_ut_mig');
    };
    io.on('connection', (socket) => {
        socket.on('brJoinQueue', async ({ variant, token, username, entryFeeUsd: rawEntryFee, skinColor, skinId, publicFreeMode } = {}) => {
            let joiningId = null;
            let walletOperationId = null;
            let walletOperationLocked = false;
            try {
                if (!['agar', 'slither', 'surviv'].includes(variant)) {
                    socket.emit('error', 'Invalid battle royale variant.');
                    return;
                }
                let entryFeeUsd = normalizeBREntryFee(rawEntryFee);
                const decoded = await verifyToken(token);
                if (pendingQueueJoins.has(String(decoded.id))) return;
                joiningId = String(decoded.id);
                pendingQueueJoins.add(joiningId);
                const user = await deps.User.findById(decoded.id);
                if (!user) return;
                if (typeof deps.acquireWalletOperation === 'function') {
                    walletOperationId = `br_entry:${Date.now()}:${randId()}`;
                    walletOperationLocked = await deps.acquireWalletOperation(
                        user._id,
                        'br_entry',
                        walletOperationId,
                        180_000,
                    );
                    if (!walletOperationLocked) {
                        socket.emit('error', 'Another wallet operation is already processing for this account.');
                        return;
                    }
                }
                if (deps.isNewGameJoinLocked?.()) {
                    socket.emit('error', 'New game entries are temporarily locked while active matches finish.');
                    return;
                }
                const wantsRainbow = variant !== 'surviv' && (skinId === 'rainbow' || skinColor === 'random');
                if (wantsRainbow && !await deps.hasSkinEntitlement?.(user, variant, 'rainbow')) {
                    socket.emit('error', 'Rainbow for ' + (variant === 'slither' ? 'Slither' : 'Agar') + ' must be purchased in the AGAR shop first.');
                    return;
                }
                const wantsFlags = skinId === 'flags' || isFlagSkinColor(skinColor);
                if (wantsFlags && !await deps.hasSkinEntitlement?.(user, variant, 'flags')) {
                    socket.emit('error', 'Flag Pack must be purchased in the AGAR shop first.');
                    return;
                }
                const specialSlitherSkinId = getSpecialSlitherSkinId(skinId) || getSpecialSlitherSkinId(skinColor);
                if (specialSlitherSkinId && (variant !== 'slither' || !await deps.hasSkinEntitlement?.(user, 'slither', specialSlitherSkinId))) {
                    socket.emit('error', (specialSlitherSkinId === 'aurora' ? 'Aurora Veil' : 'Solar Eclipse') + ' must be purchased in the AGAR shop first.');
                    return;
                }
                // The explicit free choice selects an isolated simulated queue,
                // never a fee exemption inside a paid pool.
                const personalFreePlay = !!(await deps.isPersonalFreePlayUser?.(user))
                    || (variant === 'surviv' && publicFreeMode === true);
                const signatureSkin = await resolveSignatureSkin({ mode: variant, skinId, skinColor, hasAccess: (gameMode, id) => deps.hasSkinEntitlement?.(user, gameMode, id) });
                const freePlay = !!deps.DEV_FREE_PLAY || personalFreePlay;
                if (variant === 'surviv' && freePlay) entryFeeUsd = 10;

                if (mongoToMatch.has(user._id.toString())) {
                    socket.emit('error', 'You are already in a battle royale match.');
                    return;
                }
                if (findQueueEntry(user._id.toString())) {
                    socket.emit('error', 'Already in queue.');
                    return;
                }
                for (const room of deps.rooms) {
                    const inNormal = room.players.find(p => p.mongoId?.toString() === user._id.toString());
                    if (inNormal) {
                        socket.emit('error', 'Leave the normal arena before joining battle royale.');
                        return;
                    }
                }

                if (!freePlay && !isBRWalletConfigured(variant, entryFeeUsd)) {
                    socket.emit('error', `Battle Royale (${variant} $${entryFeeUsd}) is not configured yet. Contact support.`);
                    return;
                }

                if (variant === 'surviv') await prepareSurvivBRMap();
                if (!socket.connected) return;

                const paymentUser = freePlay ? user : await deps.ensureUserDepositWallet(user);
                const payment = await chargeEntryFee(paymentUser, deps, variant, entryFeeUsd, personalFreePlay);
                if (!payment?.paid) {
                    socket.emit('error', `Insufficient balance for $${entryFeeUsd} BR entry.`);
                    return;
                }

                if (!socket.connected) {
                    await refundBREntryFee({
                        mongoId: user._id,
                        username: user.username,
                        personalFreePlay,
                        ...payment,
                    }, variant, entryFeeUsd, deps, 'disconnected_during_join');
                    return;
                }
                let validatedSkinColor = null;
                if (skinColor && typeof skinColor === 'string' && (skinColor === 'random' || isFlagSkinColor(skinColor) || isSpecialSlitherSkinColor(skinColor) || /^#[0-9a-fA-F]{6}$/.test(skinColor))) {
                    validatedSkinColor = skinColor;
                }
                if (specialSlitherSkinId) validatedSkinColor = specialSlitherSkinId;
                if (signatureSkin) validatedSkinColor = signatureSkin;

                removeFromQueue(socket.id);
                getQueue(variant, entryFeeUsd, personalFreePlay).push({
                    socketId: socket.id,
                    mongoId: user._id.toString(),
                    username: username || user.username,
                    entryFeeUsd,
                    joinedAt: Date.now(),
                    socket,
                    skinColor: validatedSkinColor,
                    personalFreePlay,
                    ...payment,
                });
                socket.brQueueVariant = variant;
                socket.brQueueEntryFee = entryFeeUsd;
                if (freePlay) {
                    fillBRQueueWithDevBots(variant, entryFeeUsd, personalFreePlay);
                }
                tryStartMatch(variant, entryFeeUsd, io, deps, personalFreePlay);
                emitQueueStatus(io, variant, entryFeeUsd, deps, personalFreePlay);
            } catch (err) {
                console.error('brJoinQueue failed:', err.message);
                socket.emit('error', 'Failed to join battle royale queue.');
            } finally {
                if (walletOperationLocked && walletOperationId && joiningId
                    && typeof deps.releaseWalletOperation === 'function') {
                    await deps.releaseWalletOperation(joiningId, walletOperationId).catch(() => {});
                }
                if (joiningId) pendingQueueJoins.delete(joiningId);
            }
        });

        socket.on('brLeaveQueue', async () => {
            const found = findQueueEntryBySocket(socket.id);
            if (!found) return;
            removeFromQueue(socket.id);
            if (deps.DEV_FREE_PLAY || found.entry.personalFreePlay) clearBRDevBotsFromQueue(found.variant, found.entryFeeUsd, !!found.entry.personalFreePlay);
            await refundBREntryFee(found.entry, found.variant, found.entryFeeUsd, deps, 'queue_leave');
            emitQueueStatus(io, found.variant, found.entryFeeUsd, deps, !!found.entry.personalFreePlay);
        });

        socket.on('brRejoinMatch', async ({ token, skinId, skinColor }) => {
            try {
                const decoded = await verifyToken(token);
                const found = findBRPlayerByMongo(decoded.id);
                if (!found || found.room.status === 'ended') {
                    socket.emit('error', 'Battle royale match is no longer active.');
                    return;
                }
                const { room, player } = found;
                if (room.variant === 'slither' && (skinId || skinColor)) {
                    const user = await deps.User.findById(decoded.id);
                    if (!user) throw new Error('Account unavailable.');
                    const validatedSkin = await resolveSignatureSkin({ mode: 'slither', skinId, skinColor, hasAccess: (mode, id) => deps.hasSkinEntitlement?.(user, mode, id) });
                    applyValidatedSlitherSkin(player, 'slither', validatedSkin);
                }
                const previousId = player.id;
                socketToMatch.delete(previousId);
                if (previousId !== socket.id) {
                    const previousSocket = io.sockets.sockets.get(previousId);
                    previousSocket?.leave(`br:${room.id}`);
                    previousSocket?.emit('forcedDisconnect');
                }
                player.id = socket.id;
                player.disconnected = false;
                if (room.variant === 'surviv') {
                    for (const bullet of room.bullets) if (bullet.ownerId === previousId) bullet.ownerId = socket.id;
                    room._survivFullMapSent?.delete(socket.id);
                    room._survivViewerPayloadCache?.delete(socket.id);
                }
                socketToMatch.set(socket.id, room.id);
                socket.brMatchId = room.id;
                socket.join(`br:${room.id}`);

                const variant = room.variant;
                socket.emit('welcome', player, {
                    width: variant === 'slither' ? SLITHER.worldHalf * 2 : BR.agarWorld,
                    height: variant === 'slither' ? SLITHER.worldHalf * 2 : BR.agarWorld,
                    mode: variantMode(variant),
                    rejoin: true,
                    solPrice: deps.SOL_PRICE_USD,
                    battleRoyale: true,
                    prizePool: room.prizePool,
                    playerCount: room.playerCount,
                    entryFeeUsd: room.entryFeeUsd,
                    zone: room.zone,
                    cashOutRemaining: 0,
                    ...(variant === 'surviv' ? survivBRMeta(room) : {}),
                });
                if (room.status === 'active') socket.emit('brMatchStart', {
                    matchId: room.id,
                    variant,
                    prizePool: room.prizePool,
                    playerCount: room.playerCount,
                    entryFeeUsd: room.entryFeeUsd,
                    zone: room.zone,
                });
            } catch {
                socket.emit('error', 'Failed to rejoin battle royale match.');
            }
        });

        socket.on('disconnect', () => {
            const found = findQueueEntryBySocket(socket.id);
            if (found) {
                removeFromQueue(socket.id);
                if (deps.DEV_FREE_PLAY || found.entry.personalFreePlay) clearBRDevBotsFromQueue(found.variant, found.entryFeeUsd, !!found.entry.personalFreePlay);
                refundBREntryFee(found.entry, found.variant, found.entryFeeUsd, deps, 'queue_disconnect').catch(() => {});
                emitQueueStatus(io, found.variant, found.entryFeeUsd, deps, !!found.entry.personalFreePlay);
            }
            const matchId = socketToMatch.get(socket.id);
            if (!matchId) return;
            const room = matches.get(matchId);
            const player = room?.players.find(p => p.id === socket.id);
            if (!player || room?.status === 'ended') return;
            player.disconnected = true;
            socketToMatch.delete(socket.id);
        });
    });
}
