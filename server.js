import { parseResetIds, planRewardReset, resetBlockReason } from './admin-reward-reset.js';
import express from 'express';
import { cashoutBreakdown } from './cashout-breakdown.js';
import { createExternalGames } from './external-games/service.js';
import { createClashPaidRuntime, readClashEscrowAddress, readClashWalletBalances } from './external-games/sol-paid-runtime.js';
import { describeWalletMovement } from './admin-wallet-activity.js';
import { queueAdminFood } from './admin-food-pool.js';
import { resolveSignatureSkin, applyValidatedSlitherSkin } from './signature-skins.js';
import { applySurvivInputPayload } from './surviv-input.js';
import { applyAgarResetZone, getArenaResetZone, getArenaEntryWindow, pickRectangularArenaSpawn,
    ARENA_ENTRY_CLOSED_MESSAGE, NO_SAFE_SPAWN_MESSAGE, RESET_ZONE_DURATION_MS } from './arena-reset-zone.js';
import { directionalWarnings } from './directional-warnings.js';
import { createAntiCheatSession } from './anti-cheat.js';
import mongoose from 'mongoose';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import bs58 from 'bs58';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { createServer } from 'http';
import 'dotenv/config';
import * as util from './utils.js';
import { QuadTree, Rectangle } from './quadtree.js';
import { emitGameSnapshot, getAgarSnapshotSchedule, isGameTransportReady, serializeAgarPlayer } from './game-network.js';
import { rebuildAgarSpatialTree } from './agar-spatial.js';
import { createSurvivMapGenerator } from './surviv-map-generation.js';
import { loadSplFeeSponsor, createSplFeeBudget, prepareSponsoredSplTransaction } from './spl-fee-sponsor.js';
import { createSplScanCache } from './spl-scan-cache.js';
import { sendAndConfirmEntryTransaction } from './entry-confirmation.js';
import { createJoinWaiters, requireResumeTarget } from './join-waiters.js';
import { visitorKey, createVisitorTracker, depositGrowthPipeline, summarizeDepositGrowth, getVisitorAnalytics } from './platform-analytics.js';
import { buildAdminOverviewBreakdowns, overviewMoneyBandStages } from './admin-overview-breakdowns.js';
import { clashOverviewCashoutsUnion, clashOverviewEntriesUnion, NOT_CLASH_OVERVIEW_ROW, overviewModeExpression } from './admin-overview-modes.js';
import { adminBehaviorWindow, classifyAdminDevice, observedDeviceDaysPipeline, summarizeAdminPlayerBehavior, userStatsScopeKey } from './admin-player-insights.js';
import * as solanaWeb3 from '@solana/web3.js';
import {
    TOKEN_2022_PROGRAM_ID,
    TOKEN_PROGRAM_ID,
    createAssociatedTokenAccountIdempotentInstruction,
    createTransferCheckedInstruction,
    getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import passport from 'passport';
import { randomBytes, randomUUID } from 'crypto';
import fetch from 'node-fetch'; // Se till att du kör 'npm install node-fetch'
import {
    createEmailVerificationRequiredError,
    createEmailVerificationService,
    getEmailVerificationStatus,
    normalizeEmail,
    serializeEmailVerification,
} from './email-verification.js';
import { createTokenLaunchService } from './token-launch-service.js';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { PUBLIC_FREE_PLAY_ROOM_OWNER, getPublicFreePlayEntryFee } from './public-free-mode.js';
import { createGuestDemoAuth, guestDemoJoinMode, isGuestDemoRoom } from './guest-demo.js';
import { advanceDemoBotCashout, DEMO_AMBIENT_FOOD_MULTIPLIER, demoCompetitiveBotBalance, demoNormalBotProfile,
    isManagedDemoBot, maintainDemoBots, usesDemoBots } from './demo-bots.js';
import { REPORTED_TRANSACTION_MATCH, isFreePlayTransaction } from './reporting-filters.js';
import {
    RELEASE_PHASES,
    createRailwayDeployer,
    currentReleaseSha,
    normalizeCommitSha,
    secretsMatch,
} from './release-coordinator.js';
import {
    SLITHER,
    COMPETITIVE_SLITHER,
    createSlitherPlayer,
    createSlitherBot,
    createCompetitiveSlitherPlayer,
    createCompetitiveSlitherAdminBot,
    eliminateCompetitiveSnake,
    addSlitherBots,
    getSlitherTargetBots,
    trimSlitherBots,
    processSlitherRoom,
    processCompetitiveSlitherRoom,
    broadcastSlitherState,
    broadcastCompetitiveSlitherState,
    syncSlitherFood,
    syncCompetitiveSlitherFood,
    spawnGoldenSlitherBlob,
    getCompetitiveEffectiveRadius,
    getCompetitiveZone,
    addSlitherFood,
    createSegments,
    grantAdminSlitherGrowth,
    isSpawnClear,
    isCompetitiveSpawnClear,
    pickSlitherSpawn,
    flushSlitherBoostReserve,
} from './slither-engine.js';
import { emitGameKill, emitGameSocial, gameChatPlayerName, readGameChat } from './game-social.js';
import {
    ALLOWED_ENTRY_FEES,
    DEFAULT_ENTRY_FEE,
    COMPETITIVE_SLITHER_ENTRY_FEES,
    DEFAULT_COMPETITIVE_ENTRY_FEE,
    SURVIV_ENTRY_FEES,
    DEFAULT_SURVIV_ENTRY_FEE,
    NORMAL_CASHOUT_FEE_PCT,
    normalizeEntryFee,
    normalizeCompetitiveEntryFee,
    normalizeSurvivEntryFee,
    getEconomy,
    getCompetitiveEconomy,
    getSurvivEconomy,
    getSurvivJoinLootFunding,
    getJoinPoolSplit,
    getAdminNormalEntryFunding,
    getRewardPoolSplit,
    getGoldenBlobValue,
    wealthTaxDecayAmount,
    cappedAmbientFoodTarget,
} from './economy.js';
import {
    SURVIV,
    createSurvivPlayer,
    eliminateSurvivPlayer,
    getSurvivZone,
    processSurvivRoom,
    resetSurvivRoomRuntime,
    broadcastSurvivState,
    spawnLootFromPool,
    fundSurvivEntry,
    spawnSurvivBotNear,
} from './surviv-engine.js';
import {
    setupBattleRoyale,
    processBattleRoyaleMatches,
    processBRQueues,
    findBRPlayerBySocket,
    getBRMatchForMongo,
    isPlayerInBR,
    getBRPlayerCountsByFee,
    getRecentBRVictories,
    getBRServerStatus,
    BR,
    getActiveBRMatchesRaw,
} from './battle-royale.js';
import {
    RewardClaim,
    RewardPoolState,
    RewardSecurityAlert,
    addRewardFundingUsd,
    addRewardFundingUsdOnce,
    completeRewardClaim,
    failAndReleaseRewardClaim,
    getCachedPendingRewardUsd,
    hydrateRewardPoolState,
    markClaimBroadcast,
    recordDepositSource,
    recordRewardWalletTopUpUsd,
    reducePendingRewardUsd,
    rollbackRewardFundingUsd,
    reserveRewardClaim,
    resetRewardPoolAccounting,
    restoreAutomaticSharedWalletBlocks,
    resolveRewardSecurityAlert,
    setOwnerAccountStatus,
} from './reward-system.js';
import { createCreditService, claimView } from './reward-credit-service.js';
import { validateBRWalletsOnStartup, listBRHouseWallets } from './br-wallets.js';
import {
    Tournament,
    TournamentRewardClaim,
    TOURNAMENT_DURATION_MS,
    TOURNAMENT_ENDED_VISIBLE_MS,
    calculateTournamentPrizes,
    getTournamentFormat,
    serializeTournament,
    tournamentSettings,
} from './tournament-system.js';
import {
    calculateAffordableSolanaPayout,
    calculateCashoutMoney,
    calculateRewardTopUpCapacity,
    microsToUsd,
    usdToMicros,
} from './affiliate-money.js';
import {
    AffiliatePayout,
    activateAffiliateProfile,
    createAffiliateCommissionForCashout,
    createReferralAttribution,
    ensureAffiliateProfile,
    ensureAffiliateTiers,
    factoryResetAffiliateProgram,
    getAdminAffiliateOverview,
    getAffiliateStatus,
    getAffiliateCommissionHistory,
    getAffiliateDashboard,
    getAffiliatePayoutHistory,
    getOutstandingAffiliateLiabilityUsdMicros,
    hashReferralSignal,
    recordReferralClick,
    reconcileAffiliateCommissions,
    rejectAffiliatePayout,
    requestAffiliatePayout,
    releaseMatureAffiliateCommissions,
    resolveAffiliateRiskFlag,
    resolveReferralCode,
    reverseAffiliateCommission,
    scanAffiliateWalletRisk,
    beginAffiliatePayout,
    completeAffiliatePayout,
    updateAffiliateProfileAdmin,
} from './affiliate-system.js';
import { getAffiliatePublicConfig } from './affiliate-config.js';
import { createAgarCommerceService } from './agar-commerce-service.js';
import { acquireWalletOperation, releaseWalletOperation } from './agar-commerce-models.js';
import { createCachedBalanceReader } from './solana-rpc-cache.js';
import { isQualifyingFreeTicketCompletion } from './free-ticket-challenge.js';
import { getStarterRewardFundingRequirements } from './free-ticket-funding.js';
import { getFundedBotSpawnCount } from './funded-bots.js';
import {
    calculatePermanentRewardAllocation,
    getStarterRewardLiabilityUsd,
    permanentProgressReserveUsd,
    serializePermanentRewards,
} from './permanent-rewards.js';
import {
    FREE_TICKET_MAX_BOTS_PER_MODE,
    getFreeTicketBotTarget,
    registerFreeTicketBotJoin,
    resetFreeTicketBotTargets,
} from './free-ticket-bots.js';
import { getAgarBotCellCenter, planAgarBotEscapeSplit, planAgarBotSplit } from './agar-bot-ai.js';
import { createSerialOperationQueue } from './serial-operation-queue.js';
import { calculateRoomCashoutReservation } from './cashout-accounting.js';
import { waitForActiveSetToDrain } from './reset-safety.js';
import { calculateReferredCashoutFeeRouting } from './affiliate-fee-routing.js';
import {
    agarEconomicVisualMass,
    allocateAgarEjectionValue,
    calculateNormalRoomValue,
    calculateSurvivRoomValue,
    canAgarCellEat,
    proportionalAgarCellUsd,
} from './game-value-accounting.js';
import {
    DEFAULT_MISSING_BROADCAST_TIMEOUT_MS,
    shouldReleaseMissingBroadcastClaim,
} from './reward-claim-reconciliation.js';
import {
    DEFAULT_SETTLEMENT_STALE_MS,
    calculateRewardWalletTopUp,
    classifyCashoutTransferReadiness,
    classifySettlement,
    isFreshPositivePrice,
} from './solana-settlement-safety.js';
import {
    decryptWalletSecret,
    encryptWalletSecret,
} from './wallet-crypto.js';

// --- SOLANA KONFIGURATION ---
const HOUSE_WALLET_ADDRESS = process.env.HOUSE_WALLET_ADDRESS;
const HOUSE_WALLET_SECRET = process.env.HOUSE_WALLET_SECRET;
const OWNER_VAULT_ADDRESS = process.env.OWNER_VAULT_ADDRESS; // Din personliga plånbok för vinst
const REWARD_WALLET_ADDRESS = process.env.REWARD_WALLET_ADDRESS;
const REWARD_WALLET_SECRET = process.env.REWARD_WALLET_SECRET;
const TOURNAMENT_WALLET_ADDRESS = process.env.TOURNAMENT_WALLET_ADDRESS;
const TOURNAMENT_WALLET_SECRET = process.env.TOURNAMENT_WALLET_SECRET;
const SOLANA_RPC_URL = process.env.SOLANA_RPC_URL || solanaWeb3.clusterApiUrl('mainnet-beta');
const connection = new solanaWeb3.Connection(SOLANA_RPC_URL, 'confirmed');
const fallbackRpcConnection = new solanaWeb3.Connection('https://api.mainnet-beta.solana.com', 'confirmed');
const ACCOUNT_BALANCE_RPC_CACHE_MS = Math.max(1_000, Number(process.env.ACCOUNT_BALANCE_RPC_CACHE_MS || 12_000));
const balanceReader = createCachedBalanceReader({
    primaryConnection: connection,
    fallbackConnection: fallbackRpcConnection,
    shouldUseFallback: error => /429|too many requests|rate/i.test(String(error?.message || error)),
});
const DEV_FREE_PLAY = process.env.DEV_FREE_PLAY === 'true';
const JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');
const guestDemoAuth = createGuestDemoAuth(JWT_SECRET);
const guestDemoIdentity = Symbol('guestDemoIdentity');
const guestDemoJoins = new Set();
const guestDemoSockets = new Set();
const guestDemoEvents = new Set([
    'joinGame', '0', '1', '2', 'slitherInput', 'survivInput',
    'cashOutHold', 'cashOut', 'agarSpectateCam', 'slitherSpectateCam', 'survivSpectateCam',
    'gameChatSend', 'gameChatHistory', 'gameEmote',
]);
if (!process.env.JWT_SECRET) {
    if (process.env.NODE_ENV === 'production') {
        throw new Error('JWT_SECRET must be configured in production');
    }
    console.warn('JWT_SECRET is not configured; using a process-local development secret. Sessions will reset on restart.');
} else if (process.env.NODE_ENV === 'production' && process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters in production');
}
let SOL_PRICE_USD = 57; // Display-only bootstrap value until a live source succeeds.
let SOL_PRICE_UPDATED_AT = 0;
let SOL_PRICE_SOURCE = 'bootstrap';
let solPriceRefreshInFlight = null;
const SOL_PRICE_MAX_AGE_MS = Math.max(60_000, Number(process.env.SOL_PRICE_MAX_AGE_MS || 15 * 60_000));
const SOL_PRICE_FETCH_TIMEOUT_MS = Math.max(2_000, Number(process.env.SOL_PRICE_FETCH_TIMEOUT_MS || 8_000));
const SOL_PRICE_SOURCES = [
    ['CoinGecko', 'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd', data => data?.solana?.usd],
    ['Coinbase', 'https://api.coinbase.com/v2/prices/SOL-USD/spot', data => data?.data?.amount],
    ['Kraken', 'https://api.kraken.com/0/public/Ticker?pair=SOLUSD', data => data?.result?.SOLUSD?.c?.[0]],
    ['Binance', 'https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT', data => data?.price],
];

if (DEV_FREE_PLAY) {
    console.warn('⚠️ DEV_FREE_PLAY is ON — join/cashout/reset use simulated money (no real Solana).');
}

function logGameLoopError(label, err) {
    const message = err?.stack || err?.message || err;
    console.error(`[GAME LOOP ERROR] ${label}:`, message);
}

async function logSolanaTransactionError(label, err) {
    let logs = err?.logs || null;
    if (!logs && typeof err?.getLogs === 'function') {
        try {
            logs = await err.getLogs(connection);
        } catch {
            // The original error remains the useful fallback.
        }
    }
    console.error(label, err?.message || err, logs ? { logs } : '');
}

function storeSolPrice(value, source) {
    const price = Number(value);
    if (!Number.isFinite(price) || price <= 0 || price > 100_000) {
        throw new Error(`${source} returned an invalid SOL price`);
    }
    SOL_PRICE_USD = price;
    SOL_PRICE_UPDATED_AT = Date.now();
    SOL_PRICE_SOURCE = source;
    console.log(`[PRICE SCANNER] Live SOL price updated from ${source}: $${SOL_PRICE_USD} USD`);
}

async function fetchJsonWithTimeout(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SOL_PRICE_FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } finally {
        clearTimeout(timeout);
    }
}

async function updateSolPrice() {
    if (solPriceRefreshInFlight) return solPriceRefreshInFlight;
    solPriceRefreshInFlight = (async () => {
        for (const [source, url, readPrice] of SOL_PRICE_SOURCES) {
            try {
                storeSolPrice(readPrice(await fetchJsonWithTimeout(url)), source);
                return true;
            } catch (error) {
                console.warn(`[PRICE SCANNER] ${source} failed: ${error.message}`);
            }
        }
        return false;
    })().finally(() => {
        solPriceRefreshInFlight = null;
    });
    return solPriceRefreshInFlight;
}

async function getSettlementSolPrice() {
    if (!isFreshPositivePrice(SOL_PRICE_USD, SOL_PRICE_UPDATED_AT, Date.now(), SOL_PRICE_MAX_AGE_MS)) {
        await updateSolPrice();
    }
    if (!isFreshPositivePrice(SOL_PRICE_USD, SOL_PRICE_UPDATED_AT, Date.now(), SOL_PRICE_MAX_AGE_MS)) {
        const error = new Error('Live SOL price is temporarily unavailable; no USD-denominated transfer was sent');
        error.status = 503;
        error.code = 'SOL_PRICE_UNAVAILABLE';
        throw error;
    }
    return SOL_PRICE_USD;
}
function getLiveSolPrice() {
    return isFreshPositivePrice(SOL_PRICE_USD, SOL_PRICE_UPDATED_AT, Date.now(), SOL_PRICE_MAX_AGE_MS)
        ? SOL_PRICE_USD
        : null;
}

async function pollSolPrice() {
    const updated = await updateSolPrice();
    setTimeout(pollSolPrice, updated ? 300_000 : 30_000).unref();
}

void pollSolPrice();

// Kontrollera att kritiska miljövariabler finns
if (!HOUSE_WALLET_ADDRESS || !HOUSE_WALLET_SECRET) {
    console.warn("⚠️ VARNING: HOUSE_WALLET_ADDRESS eller HOUSE_WALLET_SECRET saknas i miljövariablerna!");
    console.warn("Transaktioner och cashouts kommer inte att fungera.");
} else {
    console.log("✅ Solana House Wallet konfigurerad: " + HOUSE_WALLET_ADDRESS);
}

validateBRWalletsOnStartup({ devFreePlay: DEV_FREE_PLAY });

// Reward wallet startup validation
if (REWARD_WALLET_ADDRESS && REWARD_WALLET_SECRET) {
    console.log('✅ Reward Wallet configured:', REWARD_WALLET_ADDRESS);
} else if (REWARD_WALLET_ADDRESS || REWARD_WALLET_SECRET) {
    console.warn('⚠️  Reward Wallet incomplete — set BOTH REWARD_WALLET_ADDRESS and REWARD_WALLET_SECRET.');
} else {
    console.warn('⚠️  Reward Wallet not configured — reward pool contributions tracked in-memory only (no on-chain transfers).');
}

if (TOURNAMENT_WALLET_ADDRESS && TOURNAMENT_WALLET_SECRET) {
    console.log('Tournament Wallet configured:', TOURNAMENT_WALLET_ADDRESS);
} else if (TOURNAMENT_WALLET_ADDRESS || TOURNAMENT_WALLET_SECRET) {
    console.warn('Tournament Wallet incomplete - set BOTH TOURNAMENT_WALLET_ADDRESS and TOURNAMENT_WALLET_SECRET.');
} else {
    console.warn('Tournament Wallet not configured - real-money tournament entries and claims are disabled.');
}

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const CANONICAL_PRODUCTION_FRONTEND_URL = 'https://arenifi.fun';
const LEGACY_FRONTEND_HOSTS = new Set(['agararena.space', 'www.agararena.space']);

function resolvePublicFrontendUrl() {
    const configuredUrl = (process.env.FRONTEND_URL || (IS_PRODUCTION
        ? CANONICAL_PRODUCTION_FRONTEND_URL
        : 'http://localhost:5173')).replace(/\/$/, '');

    // Railway can retain the previous FRONTEND_URL after a domain migration.
    // Never send OAuth credentials back to the retired AgarArena frontend:
    // the query token must land directly on Arenifi so AuthContext can consume it.
    if (IS_PRODUCTION) {
        try {
            if (LEGACY_FRONTEND_HOSTS.has(new URL(configuredUrl).hostname.toLowerCase())) {
                console.warn(`FRONTEND_URL still points to legacy host ${configuredUrl}; using ${CANONICAL_PRODUCTION_FRONTEND_URL} for public redirects.`);
                return CANONICAL_PRODUCTION_FRONTEND_URL;
            }
        } catch {
            console.warn(`Invalid FRONTEND_URL ${JSON.stringify(configuredUrl)}; using ${CANONICAL_PRODUCTION_FRONTEND_URL}.`);
            return CANONICAL_PRODUCTION_FRONTEND_URL;
        }
    }

    return configuredUrl;
}

const PUBLIC_FRONTEND_URL = resolvePublicFrontendUrl();
const PUBLIC_BACKEND_URL = (process.env.BACKEND_URL || (IS_PRODUCTION
    ? 'https://2-production-9e74.up.railway.app'
    : 'http://localhost:5000')).replace(/\/$/, '');

const allowedOrigins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://arenifi.fun",
    "https://www.arenifi.fun",
    // Keep the legacy hosts during the migration so cached clients can still
    // reach the API before Vercel's path-preserving redirect takes effect.
    "https://www.agararena.space",
    "https://agararena.space",
    "https://2-production-9e74.up.railway.app",
    /^https:\/\/(?:www\.)?arenifi\.fun$/i,
    /^https:\/\/(?:www\.)?agararena\.space$/i,
    PUBLIC_FRONTEND_URL,
    ...(process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
];

function isOriginAllowed(origin) {
    if (!origin) return true;
    return allowedOrigins.some(o => (typeof o === 'string' ? o === origin : o.test(origin)));
}

function applyCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (origin && isOriginAllowed(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
    }
}

const corsOptions = {
    origin(origin, callback) {
        if (!origin || isOriginAllowed(origin)) callback(null, true);
        else {
            console.warn(`CORS blocked origin: ${origin}`);
            callback(null, false);
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'bypass-tunnel-reminders', 'Cache-Control', 'Pragma', 'X-Presence-Id', 'X-Presence-Timezone', 'X-Presence-Page', 'X-Presence-Gamemode', 'X-Presence-Guest'],
};

const app = express();
app.disable('x-powered-by');
// Railway is the single trusted reverse-proxy hop. This makes per-IP rate
// limits use the real client IP instead of globally throttling every visitor.
app.set('trust proxy', 1);
app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    next();
});

// Always answer preflight + attach ACAO even if a route throws (e.g. during Railway restarts)
app.use((req, res, next) => {
    applyCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS,PATCH');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, bypass-tunnel-reminders, Cache-Control, Pragma, X-Presence-Id, X-Presence-Timezone, X-Presence-Page, X-Presence-Gamemode, X-Presence-Guest');
        return res.sendStatus(204);
    }
    next();
});

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));
app.use(express.json());

// --- 1. MODELLER & KONFIGURATION (Flyttade till toppen för att undvika krascher) ---

const UserSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    email: { type: String, unique: true, sparse: true },
    emailVerifiedAt: { type: Date, default: null, index: true },
    emailChange: { type: mongoose.Schema.Types.Mixed, select: false },
    emailVerificationTokenHash: { type: String, default: null, select: false, index: true },
    emailVerificationExpiresAt: { type: Date, default: null, select: false },
    emailVerificationLastSentAt: { type: Date, default: null, select: false },
    googleId: { type: String, unique: true, sparse: true },
    password: { type: String, required: true },
    authVersion: { type: Number, default: 0 },
    balance: { type: Number, default: 0 }, // Tracked in raw SOL
    visualBalanceOverrideUsd: { type: Number, default: null }, // UI-only admin override; never used for payments or gameplay
    walletAddress: { type: String },
    depositAddress: { type: String },
    depositSecret: { type: String },
    playtime: { type: Number, default: 0 },
    lastActiveAt: { type: Date, default: null, index: true },
    analyticsVisitorKey: { type: String, default: null, select: false },
    excludedFromReports: { type: Boolean, default: false },
    isOwnerAccount: { type: Boolean, default: false, index: true },
    personalFreePlay: { type: Boolean, default: false },
    sponsoredRewardsCompleted: { type: Boolean, default: false },
    hasFreeTicket: { type: Boolean, default: false },
    freeTicketUsed: { type: Boolean, default: false },
    freeTicketChallengeCompleted: { type: Boolean, default: false },
    freeTicketChallengeCompletedAt: { type: Date, default: null },
    freeTicketChallengeCheckedAt: { type: Date, default: null },
    completedFiveDollarNormalGames: { type: Number, default: 0 },
    completedTenDollarNormalGames: { type: Number, default: 0 },
    sponsoredRewardsUnlocked: { type: Boolean, default: false },
    sponsoredRewardsBalance: { type: Number, default: 0 }, // Potential starter reward; not a liability until funded by challenge entries
    fundedRewardsUsd: { type: Number, default: 0 }, // Amount currently earned/funded by the player's challenge entries
    permanentRewardProgressVolumeUsdMicros: { type: Number, default: 0 },
    permanentRewardProgressEarnedUsdMicros: { type: Number, default: 0 },
    permanentRewardModelVersion: { type: Number, default: 4 },
    permanentRewardsBalanceUsdMicros: { type: Number, default: 0 },
    permanentRewardLifetimeVolumeUsdMicros: { type: Number, default: 0 },
    permanentRewardLifetimeEarnedUsdMicros: { type: Number, default: 0 },
    permanentRewardCyclesCompleted: { type: Number, default: 0 },
    rentFallbackBalanceUsd: { type: Number, default: 0 }, // Real cashouts retained because the destination was below rent minimum
    rewardsDisabled: { type: Boolean, default: false },
    rewardsDisabledReason: { type: String, default: '' },
    rewardClaimInProgress: { type: Boolean, default: false },
    rewardClaimReservedUsd: { type: Number, default: 0 },
    activeRewardClaimId: { type: mongoose.Schema.Types.ObjectId, default: null },
    rewardCreditVersion: { type: Number, default: 0 },
    tournamentRewardsBalance: { type: Number, default: 0 },
    tournamentRewardsLamports: { type: Number, default: 0 },
    tournamentRewardClaimInProgress: { type: Boolean, default: false },
    tournamentRewardClaimReservedUsd: { type: Number, default: 0 },
    tournamentRewardClaimReservedLamports: { type: Number, default: 0 },
    activeTournamentRewardClaimId: { type: mongoose.Schema.Types.ObjectId, default: null },
    tournamentRewardCreditIds: { type: [String], default: [] },
    releasedWithdrawalIds: { type: [mongoose.Schema.Types.ObjectId], default: [], select: false },
    releasedTournamentClaimIds: { type: [mongoose.Schema.Types.ObjectId], default: [], select: false },
    retainedCashoutSettlementIds: { type: [mongoose.Schema.Types.ObjectId], default: [], select: false },
    lastDepositSourceSignature: { type: String, default: null },
    depositHistoryBackfilledAt: { type: Date, default: null },
    // Privacy-preserving account-link signals. Raw IP addresses, browser ids
    // and user agents are never stored; these hashes are review context only.
    securityIpHashes: { type: [String], default: [], select: false },
    securityDeviceHashes: { type: [String], default: [], select: false },
    securityUserAgentHashes: { type: [String], default: [], select: false },
    securityLastSeenAt: { type: Date, default: null, select: false },
}, { timestamps: true });
UserSchema.index({ excludedFromReports: 1, isOwnerAccount: 1, createdAt: -1 });
UserSchema.index({ depositAddress: 1 }, { sparse: true });

const User = mongoose.model('User', UserSchema);
const SiteVisitSchema = new mongoose.Schema({
    _id: String,
    day: { type: Date, required: true, index: true },
    visitorKey: { type: String, required: true },
    firstSeenAt: Date, lastSeenAt: Date, device: String,
    userIds: [{ type: mongoose.Schema.Types.ObjectId }],
    expiresAt: { type: Date, expires: 0 },
}, { versionKey: false });
SiteVisitSchema.index({ day: 1, visitorKey: 1 }, { unique: true });
SiteVisitSchema.index({ userIds: 1, day: -1 });
const SiteVisit = mongoose.model('SiteVisit', SiteVisitSchema);
const AnalyticsState = mongoose.model('AnalyticsState', new mongoose.Schema({ _id: String, since: Date }, { versionKey: false }));
const trackVisitor = createVisitorTracker({ Visit: SiteVisit, State: AnalyticsState, secret: JWT_SECRET });
const SplScanCache = mongoose.model('SplScanCache', new mongoose.Schema({
    _id: String, tokens: { type: [mongoose.Schema.Types.Mixed], default: [] },
    checkedAt: Date, attemptedAt: Date, error: String,
}, { versionKey: false }));
const emailVerificationService = createEmailVerificationService({
    User,
    fetchImpl: fetch,
    frontendUrl: PUBLIC_FRONTEND_URL,
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM,
    replyTo: process.env.EMAIL_REPLY_TO,
});
if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
    console.warn('[Email Verification] Delivery is disabled until RESEND_API_KEY and EMAIL_FROM are configured.');
}

function sendEmailVerificationError(res, error) {
    return res.status(error?.status || 500).json({
        message: error?.status ? error.message : 'Email verification failed',
        code: error?.code || 'EMAIL_VERIFICATION_FAILED',
        ...(error?.details || {}),
        ...(error?.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
    });
}

function requireVerifiedEmail(user) {
    const error = createEmailVerificationRequiredError(user);
    if (error) throw error;
}

async function getPersonalFreePlayContext(user) {
    if (!user || (!process.env.ADMIN_USER_ID && !process.env.ADMIN_USERNAME)) {
        return { enabled: false, ownerId: null };
    }
    if (isAdminUserRecord(user)) {
        return {
            enabled: !!user.personalFreePlay,
            ownerId: user.personalFreePlay ? user._id.toString() : null,
        };
    }
    if (!user.isOwnerAccount) return { enabled: false, ownerId: null };
    const adminSelector = process.env.ADMIN_USER_ID
        ? { _id: process.env.ADMIN_USER_ID }
        : { username: process.env.ADMIN_USERNAME };
    const admin = await User.findOne({ ...adminSelector, personalFreePlay: true }).select('_id').lean();
    return {
        enabled: !!admin,
        ownerId: admin?._id?.toString() || null,
    };
}

async function isPersonalFreePlayUser(user) {
    return (await getPersonalFreePlayContext(user)).enabled;
}
const SiteDisplaySettingsSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    pregamePlayingOverride: { type: Number, default: null },
    newGameJoinsLocked: { type: Boolean, default: false },
    newGameJoinsLockedAt: { type: Date, default: null },
    newGameJoinsLockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    pregamePlayingOffsets: {
        agar: { type: Number, default: 0 },
        slither: { type: Number, default: 0 },
        competitiveSlither: { type: Number, default: 0 },
        surviv: { type: Number, default: 0 },
        brAgar: { type: Number, default: 0 },
        brSlither: { type: Number, default: 0 },
        brSurviv: { type: Number, default: 0 },
    },
}, { timestamps: true });

const SiteDisplaySettings = mongoose.model('SiteDisplaySettings', SiteDisplaySettingsSchema);

const ScheduledReleaseSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true, default: 'production' },
    pendingSha: { type: String, default: null },
    pendingAt: { type: Date, default: null },
    deployingSha: { type: String, default: null },
    deployedSha: { type: String, default: null },
    deploymentId: { type: String, default: null },
    phase: { type: String, enum: Object.values(RELEASE_PHASES), default: RELEASE_PHASES.IDLE },
    maintenanceStartedAt: { type: Date, default: null },
    maintenanceDeadlineAt: { type: Date, default: null },
    lastError: { type: String, default: null },
}, { timestamps: true });

const ScheduledRelease = mongoose.model('ScheduledRelease', ScheduledReleaseSchema);

const BugReportSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    username: { type: String, required: true, trim: true, maxlength: 80 },
    message: { type: String, required: true, trim: true, maxlength: 2000 },
    page: { type: String, default: '/pre-game', trim: true, maxlength: 240 },
    gamemode: { type: String, default: '', trim: true, maxlength: 80 },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
    resolvedAt: { type: Date, default: null },
    resolutionMessage: { type: String, default: '', trim: true, maxlength: 1000 },
    resolvedNotificationAt: { type: Date, default: null },
    resolvedNotificationReadAt: { type: Date, default: null },
}, { timestamps: true });

BugReportSchema.index({ status: 1, createdAt: -1 });
const BugReport = mongoose.model('BugReport', BugReportSchema);

const AdminIssueSchema = new mongoose.Schema({
    fingerprint: { type: String, required: true, trim: true, maxlength: 240, index: true },
    activeKey: { type: String, trim: true, maxlength: 240 },
    severity: { type: String, enum: ['critical', 'error', 'warning'], default: 'error', index: true },
    category: { type: String, enum: ['anticheat', 'rewards', 'cashout', 'economy', 'wallet', 'solana', 'system'], default: 'system', index: true },
    code: { type: String, required: true, trim: true, maxlength: 100, index: true },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    message: { type: String, required: true, trim: true, maxlength: 1200 },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    username: { type: String, default: '', trim: true, maxlength: 80 },
    roomId: { type: String, default: '', trim: true, maxlength: 160 },
    gameSessionId: { type: String, default: '', trim: true, maxlength: 160 },
    mode: { type: String, default: '', trim: true, maxlength: 80 },
    expectedUsd: { type: Number, default: null },
    actualUsd: { type: Number, default: null },
    differenceUsd: { type: Number, default: null },
    context: { type: Object, default: {} },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
    occurrences: { type: Number, default: 0, min: 0 },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now, index: true },
    resolvedAt: { type: Date, default: null },
}, { timestamps: true });

AdminIssueSchema.index({ activeKey: 1 }, { unique: true, sparse: true });
AdminIssueSchema.index({ status: 1, severity: 1, lastSeenAt: -1 });
const AdminIssue = mongoose.model('AdminIssue', AdminIssueSchema);

function finiteIssueNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

async function recordAdminIssue(details = {}) {
    if (mongoose.connection.readyState !== 1) return null;
    const code = String(details.code || 'unknown_error').slice(0, 100);
    const fingerprint = String(details.fingerprint || `${code}:${details.userId || ''}:${details.gameSessionId || details.roomId || ''}`).slice(0, 240);
    const now = new Date();
    const update = {
        severity: ['critical', 'error', 'warning'].includes(details.severity) ? details.severity : 'error',
        category: ['anticheat', 'rewards', 'cashout', 'economy', 'wallet', 'solana', 'system'].includes(details.category) ? details.category : 'system',
        code,
        title: String(details.title || 'Backend issue').slice(0, 180),
        message: String(details.message || 'No details available').slice(0, 1200),
        status: 'open',
        resolvedAt: null,
        lastSeenAt: now,
    };
    // Repeated reports must never erase identity or evidence already attached
    // to an issue just because a later event arrived with a partial payload.
    const username = String(details.username || '').trim().slice(0, 80);
    const roomId = String(details.roomId || '').trim().slice(0, 160);
    const gameSessionId = String(details.gameSessionId || '').trim().slice(0, 160);
    const mode = String(details.mode || '').trim().slice(0, 80);
    if (details.userId) update.userId = details.userId;
    if (username) update.username = username;
    if (roomId) update.roomId = roomId;
    if (gameSessionId) update.gameSessionId = gameSessionId;
    if (mode) update.mode = mode;
    if (finiteIssueNumber(details.expectedUsd) != null) update.expectedUsd = finiteIssueNumber(details.expectedUsd);
    if (finiteIssueNumber(details.actualUsd) != null) update.actualUsd = finiteIssueNumber(details.actualUsd);
    if (finiteIssueNumber(details.differenceUsd) != null) update.differenceUsd = finiteIssueNumber(details.differenceUsd);
    if (details.context && typeof details.context === 'object' && Object.keys(details.context).length > 0) update.context = details.context;
    try {
        return await AdminIssue.findOneAndUpdate(
            { activeKey: fingerprint },
            {
                $set: update,
                $setOnInsert: { fingerprint, firstSeenAt: now },
                $inc: { occurrences: 1 },
            },
            { new: true, upsert: true, setDefaultsOnInsert: false },
        );
    } catch (error) {
        // A simultaneous report may win the unique-key upsert. Update that row
        // once instead of allowing issue logging to affect gameplay.
        if (error?.code === 11000) {
            return AdminIssue.findOneAndUpdate(
                { activeKey: fingerprint },
                { $set: update, $inc: { occurrences: 1 } },
                { new: true },
            ).catch(() => null);
        }
        console.error('[Admin Issues] Could not persist issue:', error.message);
        return null;
    }
}

async function resolveAdminIssue(fingerprint, resolution = {}) {
    if (!fingerprint || mongoose.connection.readyState !== 1) return;
    const set = { status: 'resolved', resolvedAt: new Date() };
    if (resolution.message) set.message = String(resolution.message).slice(0, 1200);
    if (resolution.actualUsd != null) set.actualUsd = finiteIssueNumber(resolution.actualUsd);
    if (resolution.differenceUsd != null) set.differenceUsd = finiteIssueNumber(resolution.differenceUsd);
    if (resolution.context && typeof resolution.context === 'object') set.context = resolution.context;
    await AdminIssue.updateOne(
        { activeKey: String(fingerprint), status: 'open' },
        { $set: set, $unset: { activeKey: 1 } },
    ).catch(error => console.error('[Admin Issues] Could not auto-resolve issue:', error.message));
}

const TransactionSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    type: { type: String, enum: ['deposit', 'withdraw', 'game'], required: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'USD' },
    meta: { type: Object, default: {} },
    status: { type: String, enum: ['pending', 'confirmed', 'failed'], default: 'confirmed' },
    excludedFromReports: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now }
});
TransactionSchema.index({ 'meta.cashoutSettlementKey': 1 }, { unique: true, sparse: true });
TransactionSchema.index({ 'meta.refundSettlementKey': 1 }, { unique: true, sparse: true });
TransactionSchema.index({ status: 1, 'meta.event': 1, createdAt: 1 });
TransactionSchema.index({ userId: 1, createdAt: -1 });
TransactionSchema.index({ type: 1, status: 1, 'meta.event': 1, userId: 1 });
TransactionSchema.index({ createdAt: -1, userId: 1 });
TransactionSchema.index({ 'meta.signature': 1 }, { sparse: true });

TransactionSchema.post('save', async function(doc) {
    if (doc.status !== 'confirmed' || doc.excludedFromReports || doc.meta?.simulated) return;
    const TransactionMod = mongoose.model('Transaction');
    const UserMod = mongoose.model('User');
    const userId = doc.userId;

    if (userId && isQualifyingFreeTicketCompletion(doc)) {
        try {
            const ticketMarker = await TransactionMod.updateOne(
                { _id: doc._id, 'meta.freeTicketChallengeApplied': { $ne: true } },
                { $set: { 'meta.freeTicketChallengeApplied': true, 'meta.freeTicketChallengeAppliedAt': new Date().toISOString() } },
            );
            if (ticketMarker.modifiedCount) {
                const currentTicketState = await UserMod.findById(userId)
                    .select('freeTicketUsed freeTicketChallengeCompleted rewardsDisabled')
                    .lean();
                if (currentTicketState && !currentTicketState.freeTicketChallengeCompleted) {
                    await UserMod.updateOne(
                        { _id: userId, freeTicketChallengeCompleted: { $ne: true } },
                        { $set: {
                            freeTicketChallengeCompleted: true,
                            freeTicketChallengeCompletedAt: new Date(),
                            freeTicketChallengeCheckedAt: new Date(),
                            ...(!currentTicketState.freeTicketUsed && !currentTicketState.rewardsDisabled ? { hasFreeTicket: true } : {}),
                        } },
                    );
                }
            }
        } catch (error) {
            await TransactionMod.updateOne(
                { _id: doc._id },
                { $unset: { 'meta.freeTicketChallengeApplied': 1, 'meta.freeTicketChallengeAppliedAt': 1 } },
            ).catch(() => {});
            console.error('Error unlocking free-ticket challenge:', error.message);
        }
    }

    const isNormalGameDeath = doc.type === 'game' && doc.meta?.event === 'death' && doc.meta?.reason === 'Arena Death';
    const isNormalGameCashout = doc.type === 'withdraw'
        && (doc.meta?.reason === 'Arena Cashout' || doc.meta?.reason === 'Auto Room Reset to Account Address');
    if (!isNormalGameDeath && !isNormalGameCashout) return;

    const entryFeeUsd = Number(doc.meta?.entryFeeUsd);
    const mode = doc.meta?.mode;
    if (!userId || !['agar', 'slither'].includes(mode) || doc.meta?.isFreeTicketPlay || ![5, 10].includes(entryFeeUsd)) return;

    const challengeMarker = await TransactionMod.updateOne(
        { _id: doc._id, 'meta.challengeProgressApplied': { $ne: true } },
        { $set: { 'meta.challengeProgressApplied': true, 'meta.challengeProgressAppliedAt': new Date().toISOString() } },
    );
    if (!challengeMarker.modifiedCount) return;

    try {
        const current = await UserMod.findOne({
            _id: userId,
            sponsoredRewardsUnlocked: { $ne: true },
            freeTicketUsed: true,
            rewardsDisabled: { $ne: true },
        }).lean();
        if (!current) return;

        const reqs = getStarterRewardFundingRequirements(current.sponsoredRewardsBalance);
        const progressField = entryFeeUsd === 5
            ? 'completedFiveDollarNormalGames'
            : 'completedTenDollarNormalGames';
        const required = entryFeeUsd === 5 ? reqs.req5 : reqs.req10;
        const updated = await UserMod.findOneAndUpdate(
            {
                _id: userId,
                sponsoredRewardsUnlocked: { $ne: true },
                freeTicketUsed: true,
                rewardsDisabled: { $ne: true },
                [progressField]: { $lt: required },
            },
            { $inc: { [progressField]: 1 } },
            { new: true },
        );
        if (!updated) return;

        console.log(`[Challenge Progress] User ${updated.username} completed a $${entryFeeUsd} normal game. `
            + `${updated[progressField]}/${required}`);

        const unlocked = await UserMod.findOneAndUpdate(
            {
                _id: userId,
                sponsoredRewardsUnlocked: { $ne: true },
                completedFiveDollarNormalGames: { $gte: reqs.req5 },
                completedTenDollarNormalGames: { $gte: reqs.req10 },
                $expr: { $gte: [
                    { $add: [{ $ifNull: ['$fundedRewardsUsd', 0] }, 0.000001] },
                    { $ifNull: ['$sponsoredRewardsBalance', 0] },
                ] },
            },
            { $set: { sponsoredRewardsUnlocked: true, sponsoredRewardsCompleted: true } },
            { new: true },
        );
        if (!unlocked) return;

        await TransactionMod.updateOne(
            { _id: doc._id },
            { $set: {
                'meta.starterRewardCompleted': true,
                'meta.starterRewardCompletedAt': new Date().toISOString(),
                'meta.starterRewardAmountUsd': Number(unlocked.sponsoredRewardsBalance) || 0,
            } },
        );

        console.log(`[Challenge Unlocked] User ${unlocked.username} completed all sponsored reward challenges!`);
    } catch (err) {
        await TransactionMod.updateOne(
            { _id: doc._id },
            { $unset: { 'meta.challengeProgressApplied': 1, 'meta.challengeProgressAppliedAt': 1 } },
        ).catch(() => {});
        console.error('Error in Transaction post-save challenge processing:', err.message);
    }
});

TransactionSchema.post('save', async function applyPermanentCashoutRewardHook(doc) {
    const meta = doc.meta || {};
    const grossCashoutUsd = Number.isSafeInteger(meta.grossCashoutUsdMicros)
        ? meta.grossCashoutUsdMicros / 1_000_000
        : Number(meta.dollarBalance) || 0;
    const ownerCutUsd = Number.isSafeInteger(meta.platformFeeUsdMicros)
        ? meta.platformFeeUsdMicros / 1_000_000
        : Number(meta.platformFee) || 0;
    const eligible = doc.status === 'confirmed'
        && doc.type === 'withdraw'
        && !!doc.userId
        && !doc.excludedFromReports
        && !meta.simulated
        && !meta.isFreeTicketPlay
        && grossCashoutUsd > 0
        && ownerCutUsd > 0
        && /Arena Cashout|Auto Room Reset|Admin Forced Cashout/i.test(String(meta.reason || ''));
    if (!eligible) return;

    const TransactionMod = mongoose.model('Transaction');
    const UserMod = mongoose.model('User');
    let allocation = null;
    let poolFunded = false;
    try {
        const marker = await TransactionMod.updateOne(
            { _id: doc._id, 'meta.permanentRewardApplied': { $ne: true } },
            { $set: { 'meta.permanentRewardApplied': true, 'meta.permanentRewardAppliedAt': new Date().toISOString() } },
        );
        if (!marker.modifiedCount) return;

        // Old partial progress came from entry volume and cannot be mixed with
        // fee-based cashout progress. Preserve already unlocked balances while
        // starting the new cashout cycle cleanly once per existing account.
        await UserMod.updateOne(
            { _id: doc.userId, permanentRewardModelVersion: { $ne: 4 } },
            { $set: {
                permanentRewardProgressVolumeUsdMicros: 0,
                permanentRewardProgressEarnedUsdMicros: 0,
                permanentRewardModelVersion: 4,
            } },
        );
        const user = await UserMod.findOne({ _id: doc.userId, rewardsDisabled: { $ne: true } })
            .select('permanentRewardProgressVolumeUsdMicros permanentRewardProgressEarnedUsdMicros')
            .lean();
        if (!user) {
            await TransactionMod.updateOne(
                { _id: doc._id },
                { $set: { 'meta.permanentRewardSkipped': true, 'meta.permanentRewardSkipReason': 'rewards_disabled' } },
            );
            return;
        }

        allocation = calculatePermanentRewardAllocation({
            grossCashoutUsd,
            ownerCutUsd,
            progressVolumeUsdMicros: Number(user.permanentRewardProgressVolumeUsdMicros) || 0,
            progressRewardUsdMicros: Number(user.permanentRewardProgressEarnedUsdMicros) || 0,
        });

        await addRewardFundingUsd(allocation.poolFundingUsd, {
            ownerSurplusUsd: allocation.ownerSurplusUsd,
        });
        poolFunded = allocation.poolFundingUsd > 0;

        const rewardUpdate = await UserMod.updateOne(
            { _id: doc.userId, rewardsDisabled: { $ne: true } },
            {
                $inc: {
                    permanentRewardsBalanceUsdMicros: allocation.unlockedRewardUsdMicros,
                    permanentRewardLifetimeVolumeUsdMicros: allocation.cashoutVolumeUsdMicros,
                    permanentRewardLifetimeEarnedUsdMicros: allocation.unlockedRewardUsdMicros,
                    permanentRewardCyclesCompleted: allocation.cyclesCompleted,
                },
                $set: {
                    permanentRewardProgressVolumeUsdMicros: allocation.nextProgressVolumeUsdMicros,
                    permanentRewardProgressEarnedUsdMicros: allocation.nextProgressRewardUsdMicros,
                },
            },
        );
        if (!rewardUpdate.modifiedCount) throw new Error('Reward account became unavailable during cashout processing');

        await TransactionMod.updateOne(
            { _id: doc._id },
            { $set: {
                'meta.permanentCashoutVolumeUsd': allocation.cashoutVolumeUsd,
                'meta.permanentOwnerCutUsd': allocation.ownerCutUsd,
                'meta.permanentPoolFundingUsd': allocation.poolFundingUsd,
                'meta.permanentOwnerSurplusUsd': allocation.ownerSurplusUsd,
                'meta.permanentRewardContributionUsd': allocation.rewardContributionUsd,
                'meta.permanentRewardUnlockedUsd': allocation.unlockedRewardUsd,
                'meta.permanentRewardCyclesCompleted': allocation.cyclesCompleted,
            } },
        ).catch(error => console.error('[Permanent Rewards] Audit metadata update failed:', error.message));
    } catch (error) {
        if (poolFunded && allocation) {
            await rollbackRewardFundingUsd(allocation.poolFundingUsd, {
                ownerSurplusUsd: allocation.ownerSurplusUsd,
            }).catch(() => {});
        }
        await TransactionMod.updateOne(
            { _id: doc._id },
            {
                $unset: { 'meta.permanentRewardApplied': 1, 'meta.permanentRewardAppliedAt': 1 },
                $set: {
                    'meta.permanentRewardError': String(error.message || error).slice(0, 500),
                    'meta.permanentRewardErrorAt': new Date().toISOString(),
                },
            },
        ).catch(() => {});
        console.error('[Permanent Rewards] Cashout processing failed:', error.message);
    }
});

TransactionSchema.post('save', async function createAffiliateCommissionHook(doc) {
    try {
        const result = await createAffiliateCommissionForCashout(doc);
        if (result.commission && result.commission.status !== 'reversed') {
            // Referred cashouts are fully moved to the Reward Wallet. The
            // permanent-reward hook above already reserved 55% of the fee, so
            // only reserve the remainder here. Affiliate liabilities and the
            // player's permanent reward stay protected; everything left over
            // is explicitly tracked as owner surplus.
            const freshCashout = await mongoose.model('Transaction').findById(doc._id).select('meta').lean();
            const routing = calculateReferredCashoutFeeRouting({
                platformFeeUsdMicros: result.commission.platformFeeUsdMicros,
                affiliateCommissionUsdMicros: result.commission.commissionUsdMicros,
                permanentPoolFundingUsdMicros: usdToMicros(freshCashout?.meta?.permanentPoolFundingUsd),
                permanentRewardContributionUsdMicros: usdToMicros(freshCashout?.meta?.permanentRewardContributionUsd),
                permanentOwnerSurplusUsdMicros: usdToMicros(freshCashout?.meta?.permanentOwnerSurplusUsd),
            });
            const platformFeeUsd = microsToUsd(routing.platformFeeUsdMicros);
            const affiliateCommissionUsd = microsToUsd(routing.affiliateCommissionUsdMicros);
            const additionalFundingUsd = microsToUsd(routing.additionalFundingUsdMicros);
            const totalOwnerSurplusUsd = microsToUsd(routing.totalOwnerSurplusUsdMicros);
            const additionalOwnerSurplusUsd = microsToUsd(routing.additionalOwnerSurplusUsdMicros);
            const funding = await addRewardFundingUsdOnce(
                additionalFundingUsd,
                `referred-cashout-fee:${doc._id}`,
                { ownerSurplusUsd: additionalOwnerSurplusUsd },
            );
            await mongoose.model('Transaction').updateOne(
                { _id: doc._id },
                {
                    $set: {
                        'meta.affiliateCommissionId': result.commission._id,
                        ...(result.created ? { 'meta.affiliateCommissionCreatedAt': new Date().toISOString() } : {}),
                        'meta.referredFeeRoutedToRewardWallet': true,
                        'meta.referredFeeRoutedAt': new Date().toISOString(),
                        'meta.referredFeeUsd': platformFeeUsd,
                        'meta.referredFeeAdditionalFundingUsd': additionalFundingUsd,
                        'meta.referredFeeAffiliateLiabilityUsd': affiliateCommissionUsd,
                        'meta.referredFeeOwnerSurplusUsd': totalOwnerSurplusUsd,
                        'meta.referredFeeFundingApplied': funding.applied,
                    },
                },
            );
        }
    } catch (error) {
        console.error('[Affiliate Commission] Cashout processing failed:', error.message);
        await mongoose.model('Transaction').updateOne(
            { _id: doc._id },
            {
                $set: {
                    'meta.affiliateCommissionError': String(error.message || error).slice(0, 500),
                    'meta.affiliateCommissionErrorAt': new Date().toISOString(),
                },
            },
        ).catch(() => {});
    }
});
const Transaction = mongoose.model('Transaction', TransactionSchema);

async function ensureFreeTicketChallengeState(user) {
    if (!user || user.freeTicketChallengeCompleted || user.freeTicketChallengeCheckedAt) return user;
    const priorCompletion = await Transaction.findOne({
        userId: user._id,
        status: 'confirmed',
        excludedFromReports: { $ne: true },
        'meta.simulated': { $ne: true },
        'meta.isFreeTicketPlay': { $ne: true },
        'meta.mode': { $in: ['agar', 'slither', 'surviv'] },
        $or: [
            { type: 'game', 'meta.event': 'death', 'meta.reason': { $in: ['Arena Death', 'Surviv Death'] } },
            { type: 'withdraw', 'meta.reason': { $in: ['Arena Cashout', 'Auto Room Reset', 'Auto Room Reset to Account Address'] } },
        ],
    }).select('_id createdAt').lean();

    user.freeTicketChallengeCheckedAt = new Date();
    user.freeTicketChallengeCompleted = !!priorCompletion;
    user.freeTicketChallengeCompletedAt = priorCompletion?.createdAt || null;
    user.hasFreeTicket = !!priorCompletion && !user.freeTicketUsed && !user.rewardsDisabled;
    await user.save();
    return user;
}

/** In-game cashouts only — excludes account withdrawals to external wallets. */
const GAME_CASHOUT_REASON_RE = /Arena Cashout|Admin Forced Cashout|Auto Room Reset|BR Victory/i;
const ADMIN_GAME_JOIN_EVENTS = ['join', 'br_join', 'free_ticket_join'];
const ADMIN_FREE_TICKET_CASHOUT_EVENT = 'free_ticket_cashout';
const GAME_DEATH_REASONS = ['Arena Death', 'Surviv Death', 'BR Eliminated', 'Competitive Slither Death'];

// Free play remains excluded from reports, rewards, challenges and leaderboards.
// This narrow matcher only lets its match events appear in activity feeds.
const FREE_PLAY_ACTIVITY_MATCH = {
    'meta.simulated': true,
    $or: [
        { type: 'game', 'meta.event': 'join' },
        { type: 'game', 'meta.reason': { $in: GAME_DEATH_REASONS } },
        { type: 'withdraw', 'meta.reason': { $regex: GAME_CASHOUT_REASON_RE } },
    ],
};

function buildGameCashoutTxFilter() {
    return {
        type: 'withdraw',
        $or: [
            { 'meta.event': ADMIN_FREE_TICKET_CASHOUT_EVENT },
            { 'meta.reason': { $regex: GAME_CASHOUT_REASON_RE } },
        ],
        'meta.destination': { $exists: false },
        'meta.event': { $nin: ['pool_sweep', 'br_owner_sweep', 'reward_owner_surplus_sweep', 'reward_pool_factory_reset', 'affiliate_pool_factory_reset'] },
    };
}

const c = {
    worldWidth: 6000,
    worldHeight: 6000,
    foodCount: 0,
    virusCount: 40,
    playerStartBalance: 1.0,
    maxCells: 16,
    minMassSplit: 2.0,
    minMassEject: 1.5,
    ejectMass: 0.05,
    ejectMassGain: 0.05,
    massLossRate: 1.0,
    mergeTimer: 2,
    speedMult: 1.45,
    houseFee: 0.0,
    targetPopulation: 30,
    botStartBalance: 2.0,
    botMaxBalance: 500.0,
    sizeMult: 18,
    growthBoost: 2,
    foodValuePerPlayer: 6.0,
    foodBlobValue: 0.04, // legacy doc; use foodBlobValueForRoom(room) per arena tier
    roomDuration: process.env.DEV_ROOM_DURATION_MS
        ? parseInt(process.env.DEV_ROOM_DURATION_MS, 10)
        : 3 * 60 * 60 * 1000,
};

const BOT_CASHOUT_DURATION_MS = 3_000;
const BOT_CASHOUT_RETRY_MS = 1_500;
const CASHOUT_HOLD_MS = 3_000;
// Ordinary Agar pellets only. Golden join blobs remain protected and consume
// part of this total; trimmed dollars are returned to foodPoolBalance.
const NORMAL_AGAR_MAX_FOOD = Math.max(
    100,
    Math.floor(Number(process.env.NORMAL_AGAR_MAX_FOOD || 500)),
);
const joiningUsers = new Set();
const joinWaiters = createJoinWaiters(joiningUsers);
function isUserJoining(userId) {
    const id = String(userId || '');
    return [...joiningUsers].some(key => key === id || String(key).endsWith(`:${id}`));
}
let rewardPoolAdminResetting = false;
let affiliatePoolAdminResetting = false;
let newGameJoinsLocked = false;
let releaseMaintenanceActive = false;
let releasePhase = RELEASE_PHASES.IDLE;
let serverReady = false;
let releaseStateLoaded = false;
let gameSystemsInitialized = false;
let releaseFailureTimer = null;
const RELEASE_MAINTENANCE_TIMEOUT_MS = Math.max(
    5 * 60_000,
    Number(process.env.RELEASE_MAINTENANCE_TIMEOUT_MS || 20 * 60_000),
);

function publicReleaseState(extra = {}) {
    return {
        updating: releaseMaintenanceActive,
        phase: releasePhase,
        ...extra,
    };
}

function emitReleaseState(extra = {}) {
    io.emit('serverUpdateState', publicReleaseState(extra));
    io.emit('gameJoinLockChanged', {
        locked: isNewGameJoinLocked(),
        reason: releaseMaintenanceActive ? 'server_update' : (newGameJoinsLocked ? 'admin' : null),
    });
}

function isNewGameJoinLocked() {
    return newGameJoinsLocked || releaseMaintenanceActive || !serverReady;
}

const deployRailwayCommit = createRailwayDeployer({
    fetchImpl: fetch,
    verifyStatus: true,
    token: process.env.RAILWAY_API_TOKEN,
    projectToken: process.env.RESET_DEPLOY_PROJECT_TOKEN || process.env.RAILWAY_PROJECT_TOKEN,
    serviceId: process.env.RAILWAY_SERVICE_ID,
    environmentId: process.env.RAILWAY_ENVIRONMENT_ID,
});
// Log presence only; deployment credentials must never appear in logs.
console.info('[Release] Runtime deployment configuration:', JSON.stringify({
    hasApiToken: !!String(process.env.RAILWAY_API_TOKEN || '').trim(),
    hasProjectToken: !!String(process.env.RESET_DEPLOY_PROJECT_TOKEN || process.env.RAILWAY_PROJECT_TOKEN || '').trim(),
    hasServiceId: !!String(process.env.RAILWAY_SERVICE_ID || '').trim(),
    hasEnvironmentId: !!String(process.env.RAILWAY_ENVIRONMENT_ID || '').trim(),
}));

async function loadReleaseStateOnStartup() {
    const release = await ScheduledRelease.findOne({ key: 'production' }).lean();
    const runningSha = currentReleaseSha();
    const deployingSha = normalizeCommitSha(release?.deployingSha);
    const deadlineExpired = release?.maintenanceDeadlineAt
        && new Date(release.maintenanceDeadlineAt).getTime() <= Date.now();

    if (release && deployingSha && runningSha === deployingSha) {
        const nextPhase = release.pendingSha ? RELEASE_PHASES.PENDING : RELEASE_PHASES.IDLE;
        await ScheduledRelease.updateOne({ key: 'production', deployingSha }, { $set: {
            deployedSha: deployingSha,
            deployingSha: null,
            deploymentId: null,
            phase: nextPhase,
            maintenanceStartedAt: null,
            maintenanceDeadlineAt: null,
            lastError: null,
        } });
        releasePhase = nextPhase;
    } else if (release && [RELEASE_PHASES.RESETTING, RELEASE_PHASES.DEPLOYING].includes(release.phase)) {
        if (deadlineExpired) {
            await ScheduledRelease.updateOne({ key: 'production' }, { $set: {
                pendingSha: release.pendingSha || deployingSha,
                deployingSha: null,
                deploymentId: null,
                phase: RELEASE_PHASES.PENDING,
                maintenanceStartedAt: null,
                maintenanceDeadlineAt: null,
                lastError: 'Previous deployment did not become ready before its maintenance deadline.',
            } });
            releasePhase = RELEASE_PHASES.PENDING;
        } else {
            releaseMaintenanceActive = true;
            releasePhase = release.phase;
            const remainingMs = Math.max(
                1_000,
                new Date(release.maintenanceDeadlineAt).getTime() - Date.now(),
            );
            armReleaseFailureRecovery(
                deployingSha || normalizeCommitSha(release.pendingSha),
                remainingMs,
                'Recovered deployment did not become ready before its maintenance deadline.',
            );
        }
    } else {
        releasePhase = release?.phase || RELEASE_PHASES.IDLE;
    }
    releaseStateLoaded = true;
}

async function beginScheduledReleaseReset() {
    if (mongoose.connection.readyState !== 1) return null;
    const pending = await ScheduledRelease.findOneAndUpdate(
        { key: 'production', phase: RELEASE_PHASES.PENDING, pendingSha: { $type: 'string' } },
        { $set: {
            phase: RELEASE_PHASES.RESETTING,
            maintenanceStartedAt: new Date(),
            maintenanceDeadlineAt: new Date(Date.now() + RELEASE_MAINTENANCE_TIMEOUT_MS),
            lastError: null,
        } },
        { new: true },
    ).lean();
    const sha = normalizeCommitSha(pending?.pendingSha);
    if (!sha) {
        if (pending) {
            await ScheduledRelease.updateOne({ _id: pending._id }, { $set: {
                pendingSha: null,
                phase: RELEASE_PHASES.FAILED,
                maintenanceStartedAt: null,
                maintenanceDeadlineAt: null,
                lastError: 'Pending release contained an invalid commit SHA.',
            } });
            releasePhase = RELEASE_PHASES.FAILED;
        }
        return null;
    }
    releaseMaintenanceActive = true;
    releasePhase = RELEASE_PHASES.RESETTING;
    emitReleaseState({ phase: RELEASE_PHASES.RESETTING });
    return sha;
}

async function releaseScheduledMaintenance(commitSha, error) {
    const current = await ScheduledRelease.findOne({ key: 'production' }).lean();
    const retrySha = normalizeCommitSha(current?.pendingSha) || normalizeCommitSha(commitSha)
        || normalizeCommitSha(current?.deployingSha);
    await ScheduledRelease.updateOne({ key: 'production' }, { $set: {
        pendingSha: retrySha,
        pendingAt: retrySha ? new Date() : null,
        deployingSha: null,
        deploymentId: null,
        phase: retrySha ? RELEASE_PHASES.PENDING : RELEASE_PHASES.FAILED,
        maintenanceStartedAt: null,
        maintenanceDeadlineAt: null,
        lastError: String(error?.message || error || 'Scheduled deployment failed').slice(0, 1000),
    } }, { upsert: true });
    releaseMaintenanceActive = false;
    releasePhase = retrySha ? RELEASE_PHASES.PENDING : RELEASE_PHASES.FAILED;
    emitReleaseState({ phase: retrySha ? RELEASE_PHASES.PENDING : RELEASE_PHASES.FAILED });
}

function armReleaseFailureRecovery(
    commitSha,
    delayMs = RELEASE_MAINTENANCE_TIMEOUT_MS,
    reason = 'Railway deployment readiness timed out; release was queued for the next reset.',
) {
    clearTimeout(releaseFailureTimer);
    releaseFailureTimer = setTimeout(async () => {
        if (!releaseMaintenanceActive) return;
        try {
            await releaseScheduledMaintenance(
                commitSha,
                reason,
            );
        } catch (error) {
            console.error('[Release] Timeout recovery failed; retrying:', error.message);
            armReleaseFailureRecovery(commitSha, 30_000, reason);
        }
    }, delayMs);
    releaseFailureTimer.unref?.();
}

async function triggerScheduledRailwayDeploy(commitSha) {
    const runningSha = currentReleaseSha();
    if (runningSha && runningSha === commitSha) {
        await ScheduledRelease.updateOne({ key: 'production' }, { $set: {
            pendingSha: null,
            deployingSha: null,
            deployedSha: commitSha,
            phase: RELEASE_PHASES.IDLE,
            maintenanceStartedAt: null,
            maintenanceDeadlineAt: null,
            lastError: null,
        } });
        releaseMaintenanceActive = false;
        releasePhase = RELEASE_PHASES.IDLE;
        emitReleaseState();
        return { skipped: true, reason: 'already_running' };
    }

    try {
        const claimed = await ScheduledRelease.findOneAndUpdate(
            { key: 'production', pendingSha: commitSha, phase: RELEASE_PHASES.RESETTING },
            { $set: {
                pendingSha: null,
                deployingSha: commitSha,
                phase: RELEASE_PHASES.DEPLOYING,
                maintenanceDeadlineAt: new Date(Date.now() + RELEASE_MAINTENANCE_TIMEOUT_MS),
            } },
            { new: true },
        ).lean();
        if (!claimed) throw new Error('Pending release changed before deployment could be claimed');

        emitReleaseState({ phase: RELEASE_PHASES.DEPLOYING });
        releasePhase = RELEASE_PHASES.DEPLOYING;
        const deployment = await deployRailwayCommit(commitSha);
        await ScheduledRelease.updateOne(
            { key: 'production', deployingSha: commitSha },
            { $set: { deploymentId: deployment.deploymentId } },
        );

        armReleaseFailureRecovery(commitSha);
        console.log(`[Release] Railway deployment ${deployment.deploymentId} started for ${commitSha}.`);
        return deployment;
    } catch (error) {
        console.error('[Release] Deployment trigger failed:', error.message);
        await releaseScheduledMaintenance(commitSha, error);
        return { failed: true, error: error.message };
    }
}

let GLOBAL_ARENA_START = Date.now();
let globalArenaResetting = false;

function createArenaRoom(entryFeeUsd) {
    return {
        id: `arena-${entryFeeUsd}`,
        entryFeeUsd,
        players: [],
        bots: [],
        slitherBots: [],
        food: [],
        slitherFood: [],
        spectators: [],
        agarSpectators: [],
        viruses: [],
        ejected: [],
        foodPoolBalance: 0,
        aiBudgetBalance: 0,
        ownerBalance: 0,
        fundedEntryUsd: 0,
        reservedCashoutUsd: 0,
        paidCashoutUsd: 0,
        botCashoutCount: 0,
        botCashoutUsd: 0,
        sessionPlayerCashoutUsd: 0,
        startTime: GLOBAL_ARENA_START,
        arenaDurationMs: c.roomDuration,
        isResetting: false,
        qt: new QuadTree(new Rectangle(c.worldWidth / 2, c.worldHeight / 2, c.worldWidth / 2, c.worldHeight / 2), 4),
        lastHumanTime: Date.now(),
    };
}

const rooms = [
    ...ALLOWED_ENTRY_FEES.map(fee => createArenaRoom(fee)),
    Object.assign(createArenaRoom(5), {
        id: 'arena-free-ticket',
        isFreeTicketRoom: true,
        freeTicketBotTargets: { agar: 0, slither: 0 },
    })
];

const tournamentRooms = new Map();

function createTournamentArenaRoom(tournament) {
    const settings = tournamentSettings(tournament);
    const room = createArenaRoom(settings.gameplayEntryFeeUsd);
    room.id = `tournament-${tournament._id}`;
    room.isTournament = true;
    room.tournamentId = tournament._id.toString();
    room.tournamentName = tournament.name;
    room.tournamentType = settings.tournamentType;
    room.tournamentGameMode = settings.gameMode;
    room.tournamentEntryFeeUsd = settings.entryFeeUsd;
    room.tournamentMaxAttempts = settings.maxAttempts;
    room.tournamentStartBalanceUsd = settings.gameplayStartBalanceUsd;
    room.startTime = new Date(tournament.startedAt || tournament.startAt).getTime();
    room.endTime = new Date(tournament.endAt).getTime();
    // Score food and bots are intentionally virtual. Tournament entry fees never
    // fund this gameplay pool; the complete entry pot stays in the tournament wallet.
    room.foodPoolBalance = 1_000_000;
    room.aiBudgetBalance = 20;
    tournamentRooms.set(room.tournamentId, room);
    return room;
}

function getTournamentRoom(tournamentOrId) {
    const id = tournamentOrId?._id?.toString?.() || tournamentOrId?.toString?.();
    if (!id) return null;
    return tournamentRooms.get(id) || null;
}

function createCompetitiveSlitherRoom(entryFeeUsd) {
    return {

        id: `competitive-slither-${entryFeeUsd}`,
        entryFeeUsd,
        isCompetitiveSlither: true,
        players: [],
        competitiveSpectators: [],
        slitherFood: [],
        sessionPlayerCashoutUsd: 0,
        startTime: GLOBAL_ARENA_START,
        arenaDurationMs: c.roomDuration,
        isResetting: false,
    };
}

const competitiveSlitherRooms = COMPETITIVE_SLITHER_ENTRY_FEES.map(fee => createCompetitiveSlitherRoom(fee));

const survivMapGenerator = createSurvivMapGenerator();
async function createSurvivRoom(entryFeeUsd) {
    const map = await survivMapGenerator.take();
    return {
        id: `surviv-${entryFeeUsd}`,
        entryFeeUsd,
        isSurviv: true,
        resetAt: GLOBAL_ARENA_START + c.roomDuration,
        players: [],
        bots: [],
        bullets: [],
        loot: [...map.loot],
        obstacles: map.obstacles,
        spawnPoints: map.spawnPoints,
        landmarks: map.landmarks,
        lootPoolBalance: 0,
        fundedEntryUsd: 0,
        reservedCashoutUsd: 0,
        paidCashoutUsd: 0,
        sessionPlayerCashoutUsd: 0,
        spectators: [],
        deathMarkers: [],
        onHumanEliminated: async (player, { dollarBalance = 0 } = {}) => {
            if (!player?.mongoId) return;
            await Transaction.create({
                userId: player.mongoId,
                type: 'game',
                amount: dollarBalance,
                meta: {
                    reason: 'Surviv Death',
                    event: 'death',
                    mode: 'surviv',
                    entryFeeUsd: player.entryFeeUsd ?? entryFeeUsd,
                    inGameBalanceUsd: dollarBalance,
                    ...(player.personalFreePlay ? { simulated: true } : {}),
                },
                excludedFromReports: !!player.personalFreePlay,
                status: 'confirmed',
            });
        },
        startTime: GLOBAL_ARENA_START,
        isResetting: false,
    };
}

const survivRooms = await Promise.all(SURVIV_ENTRY_FEES.map(fee => createSurvivRoom(fee)));
const pendingFreePlaySurvivRooms = new Map();

async function getPersonalFreePlayRoom(userId, mode, entryFeeUsd) {
    const ownerId = String(userId);
    if (mode === 'competitive-slither') {
        const fee = normalizeCompetitiveEntryFee(entryFeeUsd);
        let room = competitiveSlitherRooms.find(candidate => candidate.personalFreePlayOwnerId === ownerId && candidate.entryFeeUsd === fee);
        if (!room) {
            room = createCompetitiveSlitherRoom(fee);
            room.id = `personal-freeplay-competitive-slither-${ownerId}-${fee}`;
            room.isPersonalFreePlay = true;
            room.personalFreePlayOwnerId = ownerId;
            competitiveSlitherRooms.push(room);
        }
        return room;
    }
    if (mode === 'surviv') {
        const fee = normalizeSurvivEntryFee(entryFeeUsd);
        let room = survivRooms.find(candidate => candidate.personalFreePlayOwnerId === ownerId && candidate.entryFeeUsd === fee);
        if (!room) {
            const key = `${ownerId}:${fee}`;
            if (!pendingFreePlaySurvivRooms.has(key)) {
                const preparation = createSurvivRoom(fee).then(prepared => {
                    prepared.id = `personal-freeplay-surviv-${ownerId}-${fee}`;
                    prepared.isPersonalFreePlay = true;
                    prepared.personalFreePlayOwnerId = ownerId;
                    survivRooms.push(prepared);
                    return prepared;
                }).finally(() => pendingFreePlaySurvivRooms.delete(key));
                pendingFreePlaySurvivRooms.set(key, preparation);
            }
            room = await pendingFreePlaySurvivRooms.get(key);
        }
        return room;
    }
    const fee = normalizeEntryFee(entryFeeUsd);
    let room = rooms.find(candidate => candidate.personalFreePlayOwnerId === ownerId && candidate.entryFeeUsd === fee);
    if (!room) {
        room = createArenaRoom(fee);
        room.id = `personal-freeplay-arena-${ownerId}-${fee}`;
        room.isPersonalFreePlay = true;
        room.personalFreePlayOwnerId = ownerId;
        room.fundedEntryUsd = 1_000_000;
        room.foodPoolBalance = 1_000_000;
        room.aiBudgetBalance = 1_000_000;
        rooms.push(room);
    }
    return room;
}

function getPublicFreePlayRoom(mode) {
    return getPersonalFreePlayRoom(
        PUBLIC_FREE_PLAY_ROOM_OWNER,
        mode,
        getPublicFreePlayEntryFee(mode),
    );
}

function getSurvivRoom(entryFeeUsd) {
    const fee = normalizeSurvivEntryFee(entryFeeUsd);
    return survivRooms.find(r => r.entryFeeUsd === fee)
        ?? survivRooms.find(r => r.entryFeeUsd === DEFAULT_SURVIV_ENTRY_FEE);
}

function findSurvivRoomById(roomId) {
    return survivRooms.find(r => r.id === roomId) ?? null;
}

function removeSurvivSpectator(room, socketId) {
    if (!room?.spectators?.length) return;
    room.spectators = room.spectators.filter(s => s.id !== socketId);
}

function getCompetitiveSlitherRoom(entryFeeUsd) {
    const fee = normalizeCompetitiveEntryFee(entryFeeUsd);
    return competitiveSlitherRooms.find(r => r.entryFeeUsd === fee)
        ?? competitiveSlitherRooms.find(r => r.entryFeeUsd === DEFAULT_COMPETITIVE_ENTRY_FEE);
}

function removeCompetitiveSpectator(room, socketId) {
    if (!room?.competitiveSpectators?.length) return;
    room.competitiveSpectators = room.competitiveSpectators.filter(s => s.id !== socketId);
}

function removeCompetitiveSpectatorsForUser(room, mongoId) {
    if (!room?.competitiveSpectators?.length || !mongoId) return;
    const key = mongoId.toString();
    room.competitiveSpectators = room.competitiveSpectators.filter(s => s.mongoId?.toString() !== key);
}

function findCompetitiveSlitherRoomById(roomId) {
    return competitiveSlitherRooms.find(r => r.id === roomId) ?? null;
}

// In-memory locks and maps for idempotency / processing
const processingCashouts = new Set(); // mongoId strings
// Every normal-mode cashout, refund and reset sweep spends from the same
// account. Serialize those mutations so concurrent users cannot all budget
// against one stale house-wallet balance.
const houseWalletOperations = createSerialOperationQueue();
// Every outgoing transfer from the shared Reward Wallet must use one queue.
// Affiliate payouts now share this wallet with player reward claims.
const rewardWalletOperations = createSerialOperationQueue();

function accountSocketRoom(userId) {
    return userId ? `account:${String(userId)}` : null;
}

function emitPlayerAccountEvent(player, fallbackSocketId, fallbackUserId, eventName, payload) {
    const socketId = player?.id || fallbackSocketId;
    const userRoom = accountSocketRoom(player?.mongoId || fallbackUserId);
    if (!socketId && !userRoom) return;
    // Prefer the socket that owns this live player. Broadcasting to the whole
    // account room let an old tab or another game overwrite the current
    // result modal with an unrelated cashout amount.
    const directSocket = socketId ? io.sockets.sockets.get(socketId) : null;
    if (directSocket?.connected) {
        directSocket.emit(eventName, payload);
        return;
    }
    if (userRoom) io.to(userRoom).emit(eventName, payload);
}

function emitCashoutSuccess(player, fallbackSocketId, fallbackUserId, payload) {
    emitPlayerAccountEvent(player, fallbackSocketId, fallbackUserId, 'cashOutSuccess', {
        ...payload,
        gameSessionId: player?.gameSessionId || null,
        mode: player?.mode || null,
    });
}

async function recordCashoutFailure(player, room, reason, error) {
    const userId = player?.mongoId || null;
    const message = String(error?.message || error || 'Unknown cashout failure').slice(0, 500);
    await Transaction.create({
        userId,
        type: 'game',
        amount: 0,
        currency: 'USD',
        meta: {
            event: 'failure',
            reason,
            error: message,
            roomId: room?.id || null,
            mode: player?.mode || null,
            gameSessionId: player?.gameSessionId || null,
            inGameBalanceUsd: Number(arenaCashoutUsd(player)) || 0,
            houseWalletQueueDepth: houseWalletOperations.size,
        },
        status: 'failed',
    }).catch(auditError => console.error('Cashout failure audit could not be saved:', auditError.message));
    await recordAdminIssue({
        fingerprint: `cashout-failure:${player?.gameSessionId || player?.id || userId || reason}`,
        severity: 'error',
        category: 'cashout',
        code: reason,
        title: 'Player could not cash out',
        message,
        userId,
        username: player?.username,
        roomId: room?.id,
        gameSessionId: player?.gameSessionId,
        mode: player?.mode,
        expectedUsd: Number(arenaCashoutUsd(player)) || 0,
        actualUsd: 0,
        differenceUsd: -(Number(arenaCashoutUsd(player)) || 0),
        context: {
            houseWalletQueueDepth: houseWalletOperations.size,
            errorCode: error?.code || null,
            ...(error?.details || {}),
        },
    });
}

async function persistCashoutPlaytime(user, player, context) {
    if (!player.personalFreePlay) user.playtime += Math.max(0, Date.now() - player.startTime);
    try {
        await user.save();
    } catch (error) {
        console.error(`[Cashout Audit] ${context} playtime save failed after confirmed transfer:`, error.message);
    }
}

function createCashoutReadinessError(readiness) {
    if (readiness === 'liquidity_unavailable') {
        const error = new Error('House Wallet does not currently have enough available SOL for this cashout; the game balance was not removed');
        error.code = 'CASHOUT_LIQUIDITY_UNAVAILABLE';
        return error;
    }
    if (readiness === 'destination_rent_minimum') {
        const error = new Error('Cashout is too small to activate the destination account; the game balance was not removed');
        error.code = 'CASHOUT_DESTINATION_RENT_MINIMUM';
        error.expected = true;
        return error;
    }
    return null;
}

function cashoutClientErrorMessage(error) {
    if (error?.code === 'CASHOUT_DESTINATION_RENT_MINIMUM') {
        return 'This cashout is below Solana’s minimum for an empty account. Collect a little more value or deposit a small amount, then try again. Your game balance is still safe.';
    }
    if (error?.code === 'CASHOUT_LIQUIDITY_UNAVAILABLE') {
        return 'Cashout is temporarily unavailable because the House Wallet needs more SOL. Your game balance is still safe; try again shortly.';
    }
    return 'Solana transfer failed. Your game balance is still safe; try cashing out again.';
}

async function completeZeroValueCashout({ user, player, room, logMeta, context, detachPlayer, commitReservation }) {
    await Transaction.create({
        userId: user._id,
        type: 'withdraw',
        amount: 0,
        currency: 'USD',
        meta: {
            ...logMeta,
            event: 'zero_value_cashout',
            signature: 'no_transfer_required',
            playerPayout: 0,
            payoutLamports: 0,
        },
        excludedFromReports: !!player.personalFreePlay,
        status: 'confirmed',
    });
    await persistCashoutPlaytime(user, player, context);
    detachPlayer();
    commitReservation?.();
    emitCashoutSuccess(player, player.id, user._id, { amount: 0, signature: 'no_transfer_required', breakdown: cashoutBreakdown({ ...logMeta, payoutLamports: 0 }) });
    return { playerPayout: 0, platformFee: 0, signature: 'no_transfer_required' };
}

async function emitPersistedCashoutResult(record, payload) {
    const room = accountSocketRoom(record.userId);
    if (!room) return;
    io.to(room).emit('cashOutSuccess', {
        ...payload,
        breakdown: cashoutBreakdown(record.meta),
        gameSessionId: record.meta?.gameSessionId || null,
        mode: record.meta?.mode || null,
    });
}

async function confirmTrackedCashout(record) {
    record.status = 'confirmed';
    record.meta = { ...(record.meta || {}), confirmedAt: new Date().toISOString() };
    await record.save();
    await Promise.all([
        resolveAdminIssue(`cashout-pending:${record._id}`, {
            message: 'Cashout confirmed after automatic reconciliation.',
            actualUsd: Number(record.amount) || 0,
            differenceUsd: 0,
            context: { transactionId: String(record._id), signature: record.meta?.signature || null },
        }),
        resolveAdminIssue(`cashout-chain-failed:${record._id}`),
        resolveAdminIssue(`cashout-retry-failed:${record._id}`),
    ]);
    await emitPersistedCashoutResult(record, {
        amount: Number(record.amount) || 0,
        signature: record.meta?.signature,
    });
    return { playerPayout: Number(record.amount) || 0, signature: record.meta?.signature };
}

async function retryTrackedCashout(record) {
    if (!HOUSE_WALLET_ADDRESS || !HOUSE_WALLET_SECRET) {
        await recordAdminIssue({
            fingerprint: `cashout-pending:${record._id}`,
            severity: 'critical', category: 'wallet', code: 'cashout_house_wallet_unconfigured',
            title: 'Cashout retry is blocked', message: 'House Wallet configuration is unavailable.',
            userId: record.userId, mode: record.meta?.mode, gameSessionId: record.meta?.gameSessionId,
            expectedUsd: record.amount, actualUsd: 0, differenceUsd: -(Number(record.amount) || 0),
            context: { transactionId: String(record._id) },
        });
        return false;
    }
    const user = await User.findById(record.userId).select('depositAddress').lean();
    if (!user?.depositAddress) {
        await recordAdminIssue({
            fingerprint: `cashout-pending:${record._id}`,
            severity: 'error', category: 'cashout', code: 'cashout_destination_unavailable',
            title: 'Cashout retry has no destination', message: 'The account has no usable deposit address for the pending cashout.',
            userId: record.userId, mode: record.meta?.mode, gameSessionId: record.meta?.gameSessionId,
            expectedUsd: record.amount, actualUsd: 0, differenceUsd: -(Number(record.amount) || 0),
            context: { transactionId: String(record._id) },
        });
        return false;
    }
    const payoutLamports = Math.max(0, Math.floor(Number(record.meta?.payoutLamports) || 0));
    if (!payoutLamports) {
        await recordAdminIssue({
            fingerprint: `cashout-pending:${record._id}`,
            severity: 'error', category: 'cashout', code: 'cashout_amount_unavailable',
            title: 'Cashout retry has no transfer amount', message: 'The pending cashout is missing a valid on-chain payout amount.',
            userId: record.userId, mode: record.meta?.mode, gameSessionId: record.meta?.gameSessionId,
            expectedUsd: record.amount, actualUsd: 0, differenceUsd: -(Number(record.amount) || 0),
            context: { transactionId: String(record._id) },
        });
        return false;
    }

    const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
        Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex')),
    );
    if (houseKeypair.publicKey.toBase58() !== HOUSE_WALLET_ADDRESS) {
        throw new Error('House wallet address does not match configured secret');
    }
    const houseBalance = await connection.getBalance(houseKeypair.publicKey);
    if (houseBalance < payoutLamports + 20_000) {
        await recordAdminIssue({
            fingerprint: `cashout-pending:${record._id}`,
            severity: 'critical',
            category: 'wallet',
            code: 'cashout_house_liquidity_unavailable',
            title: 'House Wallet cannot retry a cashout',
            message: 'A pending cashout cannot currently be retried because House Wallet lacks the required SOL plus its fee buffer.',
            userId: record.userId,
            mode: record.meta?.mode,
            roomId: record.meta?.roomId,
            gameSessionId: record.meta?.gameSessionId,
            expectedUsd: record.amount,
            actualUsd: 0,
            differenceUsd: -(Number(record.amount) || 0),
            context: { transactionId: String(record._id), payoutLamports, houseBalanceLamports: houseBalance },
        });
        return false;
    }

    const latest = await connection.getLatestBlockhash('confirmed');
    const transaction = new solanaWeb3.Transaction({
        feePayer: houseKeypair.publicKey,
        recentBlockhash: latest.blockhash,
    }).add(solanaWeb3.SystemProgram.transfer({
        fromPubkey: houseKeypair.publicKey,
        toPubkey: new solanaWeb3.PublicKey(user.depositAddress),
        lamports: payoutLamports,
    }));
    transaction.sign(houseKeypair);
    const previousSignature = record.meta?.signature;
    const signature = bs58.encode(transaction.signature);
    const stored = await Transaction.updateOne(
        { _id: record._id, status: 'pending', 'meta.signature': previousSignature },
        {
            $set: {
                'meta.signature': signature,
                'meta.blockhash': latest.blockhash,
                'meta.lastValidBlockHeight': latest.lastValidBlockHeight,
                'meta.broadcastPreparedAt': new Date().toISOString(),
                'meta.settlementError': null,
            },
            $inc: { 'meta.cashoutRetryCount': 1 },
        },
    );
    if (!stored.modifiedCount) return false;
    try {
        const submitted = await connection.sendRawTransaction(transaction.serialize(), {
            skipPreflight: false,
            maxRetries: 3,
        });
        if (submitted !== signature) throw new Error('Retried cashout signature mismatch');
        return true;
    } catch (error) {
        await Transaction.updateOne(
            { _id: record._id, status: 'pending', 'meta.signature': signature },
            { $set: { 'meta.settlementError': String(error.message || error).slice(0, 500) } },
        ).catch(() => {});
        await recordAdminIssue({
            fingerprint: `cashout-retry-failed:${record._id}`,
            severity: 'error',
            category: 'solana',
            code: 'cashout_retry_broadcast_failed',
            title: 'Cashout retry failed',
            message: String(error.message || error),
            userId: record.userId,
            mode: record.meta?.mode,
            roomId: record.meta?.roomId,
            gameSessionId: record.meta?.gameSessionId,
            expectedUsd: record.amount,
            actualUsd: 0,
            differenceUsd: -(Number(record.amount) || 0),
            context: { transactionId: String(record._id), signature },
        });
        return false;
    }
}

async function submitTrackedCashout({
    transaction,
    signer,
    user,
    player,
    room,
    playerPayout,
    platformFee,
    logMeta,
    context,
    detachPlayer,
    commitReservation,
}) {
    const settlementKey = `cashout:${user._id}:${player.gameSessionId || player.id}`;
    const latest = await connection.getLatestBlockhash('confirmed');
    transaction.feePayer = signer.publicKey;
    transaction.recentBlockhash = latest.blockhash;
    transaction.sign(signer);
    const signature = bs58.encode(transaction.signature);
    const solAmount = Number(logMeta?.payoutLamports || 0) / solanaWeb3.LAMPORTS_PER_SOL;

    let record;
    try {
        record = await Transaction.create({
            userId: user._id,
            type: 'withdraw',
            amount: playerPayout,
            currency: 'USD',
            meta: {
                ...logMeta,
                signature,
                cashoutSettlementKey: settlementKey,
                settlementKind: 'game_cashout',
                blockhash: latest.blockhash,
                lastValidBlockHeight: latest.lastValidBlockHeight,
                solAmount,
                retainedPlatformFeeUsd: platformFee,
                broadcastPreparedAt: new Date().toISOString(),
            },
            excludedFromReports: !!player.personalFreePlay,
            status: 'pending',
        });
    } catch (error) {
        if (error?.code !== 11000) throw error;
        record = await Transaction.findOne({ 'meta.cashoutSettlementKey': settlementKey });
        if (!record) throw error;
        if (record.status === 'confirmed') {
            return {
                playerPayout: Number(record.amount) || playerPayout,
                platformFee,
                signature: record.meta?.signature,
                retainedForClaim: !!record.meta?.retainedForClaim,
            };
        }
        return { playerPayout, platformFee, signature: record.meta?.signature, processing: true };
    }

    const expectedGrossUsd = Number(logMeta?.dollarBalance) || 0;
    const expectedNetUsd = Number(logMeta?.requestedPlayerPayout ?? playerPayout) || 0;
    const grossReconstructedUsd = expectedNetUsd + (Number(platformFee) || 0);
    if (Math.abs(grossReconstructedUsd - expectedGrossUsd) > 0.00001) {
        await recordAdminIssue({
            fingerprint: `cashout-value-mismatch:${record._id}`,
            severity: 'critical',
            category: 'cashout',
            code: 'cashout_value_mismatch',
            title: 'Cashout calculation does not match in-game balance',
            message: 'The gross in-game balance does not equal the calculated player payout plus the configured cashout fee.',
            userId: user._id,
            username: player.username,
            roomId: room?.id,
            gameSessionId: player.gameSessionId,
            mode: player.mode,
            expectedUsd: expectedGrossUsd,
            actualUsd: grossReconstructedUsd,
            differenceUsd: grossReconstructedUsd - expectedGrossUsd,
            context: { transactionId: String(record._id), platformFeeUsd: platformFee },
        });
    }
    if ((Number(logMeta?.roomLedgerShortfallUsd) || 0) > 0.000001) {
        await recordAdminIssue({
            fingerprint: `cashout-ledger-shortfall:${record._id}`,
            severity: 'critical',
            category: 'economy',
            code: 'cashout_room_ledger_shortfall',
            title: 'In-game balance exceeded room funding',
            message: 'The player requested more value than remained in the funded room ledger. The cashout was capped to conserved room value.',
            userId: user._id,
            username: player.username,
            roomId: room?.id,
            gameSessionId: player.gameSessionId,
            mode: player.mode,
            expectedUsd: Number(logMeta.requestedDollarBalance) || 0,
            actualUsd: Number(logMeta.dollarBalance) || 0,
            differenceUsd: -(Number(logMeta.roomLedgerShortfallUsd) || 0),
            context: { transactionId: String(record._id) },
        });
    }
    if (logMeta?.liquidityAdjusted) {
        await recordAdminIssue({
            fingerprint: `cashout-liquidity-adjusted:${record._id}`,
            severity: 'critical',
            category: 'wallet',
            code: 'cashout_liquidity_adjusted',
            title: 'Cashout was reduced by the liquidity cap',
            message: 'House Wallet could not cover the full calculated payout, so the existing liquidity cap reduced the transfer.',
            userId: user._id,
            username: player.username,
            roomId: room?.id,
            gameSessionId: player.gameSessionId,
            mode: player.mode,
            expectedUsd: Number(logMeta.requestedPlayerPayout) || 0,
            actualUsd: playerPayout,
            differenceUsd: -(Number(logMeta.liquidityShortfallUsd) || 0),
            context: { transactionId: String(record._id), payoutLamports: Number(logMeta.payoutLamports) || 0 },
        });
    }

    detachPlayer();
    commitReservation?.();
    room.sessionPlayerCashoutUsd = (Number(room.sessionPlayerCashoutUsd) || 0) + playerPayout;
    await persistCashoutPlaytime(user, player, context);
    emitPlayerAccountEvent(player, player.id, user._id, 'cashOutProcessing', {
        gameSessionId: player.gameSessionId || null,
        mode: player.mode || null,
    });

    try {
        const submitted = await connection.sendRawTransaction(transaction.serialize(), {
            skipPreflight: false,
            maxRetries: 3,
        });
        if (submitted !== signature) throw new Error('Cashout transaction signature mismatch');
        const confirmation = await connection.confirmTransaction({
            signature,
            blockhash: latest.blockhash,
            lastValidBlockHeight: latest.lastValidBlockHeight,
        }, 'confirmed');
        if (confirmation.value.err) {
            record.meta = {
                ...(record.meta || {}),
                settlementError: `On-chain cashout failed: ${JSON.stringify(confirmation.value.err)}`,
            };
            await record.save();
            await recordAdminIssue({
                fingerprint: `cashout-chain-failed:${record._id}`,
                severity: 'error',
                category: 'solana',
                code: 'cashout_chain_failed',
                title: 'Cashout transaction failed on-chain',
                message: record.meta.settlementError,
                userId: user._id,
                username: player.username,
                roomId: room?.id,
                gameSessionId: player.gameSessionId,
                mode: player.mode,
                expectedUsd: playerPayout,
                actualUsd: 0,
                differenceUsd: -playerPayout,
                context: { transactionId: String(record._id), signature },
            });
            return { playerPayout, platformFee, signature, processing: true };
        }
        return { ...(await confirmTrackedCashout(record)), platformFee };
    } catch (error) {
        // The signed transaction may have reached a validator even when this
        // RPC call failed. Keep it pending; the reconciler will confirm it or
        // retry the same House Wallet liability after blockhash expiry.
        console.warn(`[Cashout Settlement] ${context} awaiting reconciliation:`, error.message);
        await recordAdminIssue({
            fingerprint: `cashout-pending:${record._id}`,
            severity: 'warning',
            category: 'cashout',
            code: 'cashout_awaiting_reconciliation',
            title: 'Cashout is awaiting reconciliation',
            message: String(error.message || error),
            userId: user._id,
            username: player.username,
            roomId: room?.id,
            gameSessionId: player.gameSessionId,
            mode: player.mode,
            expectedUsd: playerPayout,
            actualUsd: 0,
            differenceUsd: -playerPayout,
            context: { transactionId: String(record._id), signature },
        });
        return { playerPayout, platformFee, signature, processing: true };
    }
}

async function reconcileTrackedCashouts() {
    if (mongoose.connection.readyState !== 1) return;
    const records = await Transaction.find({
        status: 'pending',
        'meta.settlementKind': 'game_cashout',
        'meta.signature': { $ne: null },
    }).sort({ createdAt: 1 }).limit(50);
    for (const record of records) {
        try {
            // The live cashout path already owns this queue. Reconciliation
            // enters the same queue so it cannot prepare a retry at the same
            // instant that a late confirmation is being committed.
            await houseWalletOperations.run(async () => {
                const current = await Transaction.findOne({ _id: record._id, status: 'pending' });
                if (!current) return;
                const snapshot = await getSettlementChainSnapshot(
                    current.meta.signature,
                    current.meta.lastValidBlockHeight,
                );
                if (!snapshot.rpcChecked && snapshot.currentBlockHeight == null) return;
                const state = classifySettlement({
                    signatureStatus: snapshot.signatureStatus,
                    currentBlockHeight: snapshot.currentBlockHeight,
                    lastValidBlockHeight: current.meta.lastValidBlockHeight,
                    updatedAt: current.meta.broadcastPreparedAt || current.createdAt,
                });
                if (state === 'confirmed') await confirmTrackedCashout(current);
                else if (['failed', 'expired'].includes(state)) await retryTrackedCashout(current);
                else if (Date.now() - new Date(current.createdAt).getTime() >= 120_000) {
                    await recordAdminIssue({
                        fingerprint: `cashout-pending:${current._id}`,
                        severity: 'warning',
                        category: 'cashout',
                        code: 'cashout_stuck_pending',
                        title: 'Cashout has been pending for over two minutes',
                        message: 'The settlement is still waiting for a definitive Solana result. It remains protected from House Wallet sweeps.',
                        userId: current.userId,
                        mode: current.meta?.mode,
                        roomId: current.meta?.roomId,
                        gameSessionId: current.meta?.gameSessionId,
                        expectedUsd: current.amount,
                        actualUsd: 0,
                        differenceUsd: -(Number(current.amount) || 0),
                        context: { transactionId: String(current._id), signature: current.meta?.signature },
                    });
                }
            });
        } catch (error) {
            console.error('[Cashout Settlement] Reconciliation failed:', record._id, error.message);
        }
    }
}

function keepAgarSpectator(room, player) {
    if (!room.agarSpectators) room.agarSpectators = [];
    room.agarSpectators = room.agarSpectators.filter(s => s.id !== player.id);
    room.agarSpectators.push({
        id: player.id,
        username: player.username,
        x: player.x ?? player.cells?.[0]?.x ?? c.worldWidth / 2,
        y: player.y ?? player.cells?.[0]?.y ?? c.worldHeight / 2,
        screenWidth: player.screenWidth || 1920,
        screenHeight: player.screenHeight || 1080,
        cells: [],
        isAgarSpectator: true,
    });
}

function keepArenaCashoutSpectator(room, player) {
    if (player?.mode === 'agar') {
        keepAgarSpectator(room, player);
        return;
    }
    if (player?.mode !== 'slither') return;
    const head = player.segments?.[0];
    if (!room.spectators) room.spectators = [];
    room.spectators = room.spectators.filter(s => s.id !== player.id);
    room.spectators.push({
        id: player.id,
        x: head?.x ?? player.x ?? 0,
        y: head?.y ?? player.y ?? 0,
    });
}

/** USD balance used for HUD, leaderboard, and cashout (mass is stored on cells / snake.balance). */
function arenaCashoutUsd(player) {
    if (player?.mode === 'slither' || player?.mode === 'agar' || !player?.mode) {
        return player.dollarBalance ?? player.balance ?? 0;
    }
    return player?.balance ?? 0;
}

// A guest finishes a practice round only; no account/wallet/ledger/settlement calls.
function finishGuestDemo(room, player) {
    if (!player[guestDemoIdentity] || !isGuestDemoRoom(room)) return;
    const cashoutFeeBps = Math.round(NORMAL_CASHOUT_FEE_PCT * 10_000);
    const money = calculateCashoutMoney(Math.max(0, Number(player.dollarBalance) || 0), cashoutFeeBps);
    if (!room.isCompetitiveSlither && !room.isSurviv) {
        if (player.mode === 'slither') flushSlitherBoostReserve(room, player);
        if (!room.isResetting && !player.disconnected) keepArenaCashoutSpectator(room, player);
    }
    if (player.removeTimeout) clearTimeout(player.removeTimeout);
    room.players = room.players.filter(candidate => candidate !== player);
    if (!player.disconnected) io.to(player.id).emit('cashOutSuccess', {
        amount: money.playerPayoutUsd,
        breakdown: cashoutBreakdown({ ...money, cashoutFeeBps, solPriceUsd: SOL_PRICE_USD }),
        gameSessionId: player.gameSessionId,
        mode: player.mode,
    });
}
async function executeTournamentCashout(player, room) {
    const scoreUsd = Math.max(0, Number(arenaCashoutUsd(player)) || 0);
    const playerId = player.id;
    const mongoId = player.mongoId?.toString();
    const now = new Date();
    const tournament = await Tournament.findOneAndUpdate(
        {
            _id: room.tournamentId,
            status: 'live',
            endAt: { $gt: now },
            participants: { $elemMatch: { userId: player.mongoId } },
        },
        {
            $inc: { 'participants.$.tournamentBalanceUsd': scoreUsd },
            $set: { 'participants.$.lastCashoutAt': now },
        },
        { new: true },
    );
    if (!tournament) throw new Error('Tournament has ended; this run could not be cashed out');

    const participant = tournament.participants.find(p => p.userId.toString() === mongoId);
    room.players = room.players.filter(p => p !== player);
    keepArenaCashoutSpectator(room, player);

    await Promise.all([
        User.findByIdAndUpdate(player.mongoId, { $inc: { playtime: Date.now() - player.startTime } }),
        Transaction.create({
            userId: player.mongoId,
            type: 'game',
            amount: scoreUsd,
            currency: 'USD',
            meta: {
                event: 'tournament_cashout',
                reason: 'Tournament Cashout',
                tournamentId: tournament._id.toString(),
                tournamentName: tournament.name,
                attempt: player.tournamentAttempt,
                amountUsd: scoreUsd,
                tournamentBalanceUsd: participant?.tournamentBalanceUsd || scoreUsd,
            },
            status: 'confirmed',
        }),
    ]);

    emitCashoutSuccess(player, playerId, mongoId, {
        amount: scoreUsd,
        signature: 'tournament_score_saved',
        tournament: true,
        tournamentId: tournament._id.toString(),
        tournamentBalanceUsd: participant?.tournamentBalanceUsd || scoreUsd,
        attemptsUsed: participant?.entries || 0,
    });
    return { scoreUsd, tournamentBalanceUsd: participant?.tournamentBalanceUsd || scoreUsd };
}


function reserveArenaCashout(room, player, requestedUsd) {
    const reservation = calculateRoomCashoutReservation({
        requestedUsd,
        fundedUsd: room.fundedEntryUsd,
        reservedUsd: room.reservedCashoutUsd,
        paidUsd: room.paidCashoutUsd,
    });
    const amount = reservation.payableUsd;
    if (reservation.ledgerShortfallUsd > 1e-9) {
        console.error(
            `ECONOMY CAP: ${room.id} requested $${reservation.requestedUsd.toFixed(6)} cashout `
            + `with only $${reservation.availableUsd.toFixed(6)} in the room ledger. `
            + `$${reservation.ledgerShortfallUsd.toFixed(6)} was converted to a liquidity fee.`,
        );
    }
    if (amount <= 1e-9) {
        if (reservation.requestedUsd <= 1e-9) return 0;
        throw new Error('No funded arena value available for cashout');
    }

    room.reservedCashoutUsd = reservation.nextReservedUsd;
    player._arenaCashoutReservationUsd = amount;
    player._arenaCashoutLedgerShortfallUsd = reservation.ledgerShortfallUsd;
    return amount;
}

function releaseArenaCashoutReservation(room, player) {
    const amount = Math.max(0, Number(player?._arenaCashoutReservationUsd) || 0);
    if (amount <= 0) return;
    room.reservedCashoutUsd = Math.max(0, (Number(room.reservedCashoutUsd) || 0) - amount);
    delete player._arenaCashoutReservationUsd;
    delete player._arenaCashoutLedgerShortfallUsd;
}

function commitArenaCashoutReservation(room, player) {
    const amount = Math.max(0, Number(player?._arenaCashoutReservationUsd) || 0);
    if (amount <= 0) return;
    room.reservedCashoutUsd = Math.max(0, (Number(room.reservedCashoutUsd) || 0) - amount);
    room.paidCashoutUsd = (Number(room.paidCashoutUsd) || 0) + amount;
    delete player._arenaCashoutReservationUsd;
    delete player._arenaCashoutLedgerShortfallUsd;
}

function applyCashoutLiquidityAdjustment(logMeta, requestedPlayerPayout, liquidity) {
    logMeta.requestedPlayerPayout = requestedPlayerPayout;
    logMeta.requestedPayoutLamports = liquidity.requestedLamports;
    logMeta.playerPayout = liquidity.payoutUsd;
    logMeta.playerPayoutUsdMicros = liquidity.payoutUsdMicros;
    logMeta.payoutLamports = liquidity.payoutLamports;
    logMeta.liquidityAdjusted = liquidity.liquidityAdjusted;
    logMeta.liquidityShortfallUsd = liquidity.shortfallUsd;
    logMeta.liquidityShortfallUsdMicros = liquidity.shortfallUsdMicros;
    const basePlatformFeeUsd = Number(logMeta.basePlatformFeeUsd ?? logMeta.platformFee) || 0;
    const existingLiquidityFeeUsd = Number(logMeta.liquidityFeeUsd) || 0;
    logMeta.basePlatformFeeUsd = basePlatformFeeUsd;
    logMeta.liquidityFeeUsd = existingLiquidityFeeUsd + liquidity.shortfallUsd;
    logMeta.platformFee = basePlatformFeeUsd + logMeta.liquidityFeeUsd;
    logMeta.totalCashoutFeeUsd = logMeta.platformFee;
    logMeta.cashoutFeeBufferLamports = liquidity.feeBufferLamports;
}

function keepCompetitiveCashoutSpectator(room, player) {
    const head = player.segments?.[0];
    if (!room.competitiveSpectators) room.competitiveSpectators = [];
    room.competitiveSpectators = room.competitiveSpectators.filter(s =>
        s.id !== player.id && s.mongoId?.toString() !== player.mongoId?.toString()
    );
    room.competitiveSpectators.push({
        id: player.id,
        mongoId: player.mongoId,
        x: head?.x ?? player.x ?? 0,
        y: head?.y ?? player.y ?? 0,
        dollarBalance: player.dollarBalance,
    });
}

let cachedSystemAccountRentLamports = null;
let pendingSystemAccountRent = null;
async function getSystemAccountRentLamports() {
    if (cachedSystemAccountRentLamports != null) return cachedSystemAccountRentLamports;
    if (!pendingSystemAccountRent) {
        pendingSystemAccountRent = connection.getMinimumBalanceForRentExemption(0)
            .then(value => { cachedSystemAccountRentLamports = value; return value; })
            .finally(() => { pendingSystemAccountRent = null; });
    }
    return pendingSystemAccountRent;
}

async function canReceiveSystemTransfer(address, lamports) {
    if (!address || !(lamports > 0)) return false;
    const pubkey = new solanaWeb3.PublicKey(address);
    const [balance, rentMinimum] = await Promise.all([
        connection.getBalance(pubkey),
        getSystemAccountRentLamports(),
    ]);
    return balance + lamports >= rentMinimum;
}

async function executeCompetitiveCashout(player, room, reason = 'Arena Cashout') {
    return houseWalletOperations.run(() => executeCompetitiveCashoutUnlocked(player, room, reason));
}

async function executeCompetitiveCashoutUnlocked(player, room, reason = 'Arena Cashout') {
    const dollarBalance = Number(player.dollarBalance) || 0;
    const entryFeeUsd = room.entryFeeUsd ?? player.entryFeeUsd ?? DEFAULT_COMPETITIVE_ENTRY_FEE;
    const { cashoutFeePct } = getCompetitiveEconomy(entryFeeUsd);
    const cashoutFeeBps = Math.round(cashoutFeePct * 10_000);
    const cashoutMoney = calculateCashoutMoney(dollarBalance, cashoutFeeBps);
    const requestedPlayerPayout = cashoutMoney.playerPayoutUsd;
    let playerPayout = requestedPlayerPayout;
    const platformFee = cashoutMoney.platformFeeUsd;
    const mongoId = player.mongoId?.toString();
    const playerId = player.id;

    let user = await User.findById(mongoId);
    if (!user) throw new Error('Account not found');

    const logMeta = {
        reason,
        mode: 'competitive-slither',
        entryFeeUsd,
        dollarBalance,
        playerPayout,
        platformFee,
        cashoutFeePct,
        cashoutFeeBps,
        grossCashoutUsdMicros: cashoutMoney.grossCashoutUsdMicros,
        platformFeeUsdMicros: cashoutMoney.platformFeeUsdMicros,
        playerPayoutUsdMicros: cashoutMoney.playerPayoutUsdMicros,
        playerId: mongoId,
        timestamp: new Date().toISOString(),
    };

    if (DEV_FREE_PLAY || player.personalFreePlay) {
        room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
        keepCompetitiveCashoutSpectator(room, player);
        if (!player.personalFreePlay) user.playtime += (Date.now() - player.startTime);
        const payoutSol = playerPayout / SOL_PRICE_USD;
        if (DEV_FREE_PLAY) user.balance = (user.balance || 0) + payoutSol;
        await user.save();
        await Transaction.create({
            userId: user._id,
            type: 'withdraw',
            amount: playerPayout,
            meta: { ...logMeta, simulated: true, signature: 'simulated' },
            excludedFromReports: !!player.personalFreePlay,
            status: 'confirmed',
        });
        emitCashoutSuccess(player, playerId, mongoId, { amount: playerPayout, signature: 'simulated', breakdown: cashoutBreakdown({ ...logMeta, solPriceUsd: SOL_PRICE_USD }) });
        return { playerPayout, platformFee, signature: 'simulated' };
    }

    if (requestedPlayerPayout <= 0) {
        return completeZeroValueCashout({
            user,
            player,
            room,
            logMeta,
            context: 'competitive-zero',
            detachPlayer: () => {
                room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
                keepCompetitiveCashoutSpectator(room, player);
            },
        });
    }

    user = await ensureUserDepositWallet(user);
    if (!user.depositAddress) throw new Error('No deposit address');

    let cashoutSolPriceUsd;
    try {
        cashoutSolPriceUsd = await getSettlementSolPrice();
    } catch (priceError) {
        logMeta.priceError = priceError.message;
        throw new Error('Cashout price is temporarily unavailable; the game balance was not removed');
    }
    logMeta.solPriceUsd = cashoutSolPriceUsd;
    logMeta.solPriceSource = SOL_PRICE_SOURCE;
    let solPayout = playerPayout / cashoutSolPriceUsd;
    let payoutLamports = Math.round(solPayout * solanaWeb3.LAMPORTS_PER_SOL);
    const feeLamports = Math.round((platformFee / cashoutSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);

    if (!HOUSE_WALLET_ADDRESS || !HOUSE_WALLET_SECRET) throw new Error('House wallet not configured');
    const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
        Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex'))
    );
    const housePubKey = houseKeypair.publicKey;

    const totalLamports = await connection.getBalance(housePubKey);
    const liquidity = calculateAffordableSolanaPayout(playerPayout, totalLamports, cashoutSolPriceUsd);
    payoutLamports = liquidity.payoutLamports;
    playerPayout = liquidity.payoutUsd;
    solPayout = payoutLamports / solanaWeb3.LAMPORTS_PER_SOL;
    applyCashoutLiquidityAdjustment(logMeta, requestedPlayerPayout, liquidity);
    if (liquidity.liquidityAdjusted) {
        console.warn(`[Cashout Liquidity] Competitive payout reduced from $${requestedPlayerPayout.toFixed(6)} to $${playerPayout.toFixed(6)} (${liquidity.shortfallUsd.toFixed(6)} shortfall).`);
    }
    // Cashout fees stay in the house wallet and are batched into the normal reset sweep.
    // Sending one tiny owner transfer per cashout wastes fees and can violate rent minimums.
    const canTransferOwnerFee = false;
    const transferredFeeLamports = 0;
    const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
    const userLamports = await connection.getBalance(userPubKey);
    const rentExemptMinimum = await getSystemAccountRentLamports();

    const transferReadiness = classifyCashoutTransferReadiness({
        requestedLamports: liquidity.requestedLamports,
        payoutLamports,
        recipientLamports: userLamports,
        rentMinimumLamports: rentExemptMinimum,
    });
    if (transferReadiness !== 'ready') {
        logMeta.cashoutReadiness = transferReadiness;
        logMeta.isRentExemptFallback = transferReadiness === 'destination_rent_minimum';
        const readinessError = createCashoutReadinessError(transferReadiness);
        readinessError.details = { requestedLamports: liquidity.requestedLamports, payoutLamports, userLamports, rentExemptMinimum, houseLamports: totalLamports };
        throw readinessError;
    }

    const transaction = new solanaWeb3.Transaction();
    transaction.add(
        solanaWeb3.SystemProgram.transfer({
            fromPubkey: housePubKey,
            toPubkey: new solanaWeb3.PublicKey(user.depositAddress),
            lamports: payoutLamports,
        })
    );
    if (canTransferOwnerFee) {
        transaction.add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: housePubKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports: feeLamports,
            })
        );
    }

    return submitTrackedCashout({
        transaction,
        signer: houseKeypair,
        user,
        player,
        room,
        playerPayout,
        platformFee,
        logMeta: {
            ...logMeta,
            payoutLamports,
            feeSolAmount: transferredFeeLamports / solanaWeb3.LAMPORTS_PER_SOL,
            feeDestination: canTransferOwnerFee ? OWNER_VAULT_ADDRESS : null,
        },
        context: 'competitive',
        detachPlayer: () => {
            room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
            keepCompetitiveCashoutSpectator(room, player);
        },
    });
}

async function executeSurvivCashout(player, room, reason = 'Arena Cashout') {
    return houseWalletOperations.run(() => executeSurvivCashoutUnlocked(player, room, reason));
}

async function executeSurvivCashoutUnlocked(player, room, reason = 'Arena Cashout') {
    const requestedDollarBalance = Math.max(0, Number(player.dollarBalance) || 0);
    const simulatedCashout = DEV_FREE_PLAY || player.personalFreePlay || player.adminFreeSurvivEntry;
    const dollarBalance = simulatedCashout
        ? requestedDollarBalance
        : reserveArenaCashout(room, player, requestedDollarBalance);
    const entryFeeUsd = room.entryFeeUsd ?? player.entryFeeUsd ?? DEFAULT_SURVIV_ENTRY_FEE;
    const { cashoutFeePct } = getSurvivEconomy(entryFeeUsd);
    const cashoutFeeBps = Math.round(cashoutFeePct * 10_000);
    const cashoutMoney = calculateCashoutMoney(dollarBalance, cashoutFeeBps);
    const requestedPlayerPayout = cashoutMoney.playerPayoutUsd;
    let playerPayout = requestedPlayerPayout;
    const platformFee = cashoutMoney.platformFeeUsd;
    const mongoId = player.mongoId?.toString();
    const playerId = player.id;

    let user = await User.findById(mongoId);
    if (!user) throw new Error('Account not found');

    const logMeta = {
        reason,
        mode: 'surviv',
        entryFeeUsd,
        dollarBalance,
        requestedDollarBalance,
        roomLedgerShortfallUsd: Number(player._arenaCashoutLedgerShortfallUsd) || 0,
        playerPayout,
        platformFee,
        cashoutFeePct,
        cashoutFeeBps,
        grossCashoutUsdMicros: cashoutMoney.grossCashoutUsdMicros,
        platformFeeUsdMicros: cashoutMoney.platformFeeUsdMicros,
        playerPayoutUsdMicros: cashoutMoney.playerPayoutUsdMicros,
        playerId: mongoId,
        timestamp: new Date().toISOString(),
        ...(player.adminFreeSurvivEntry ? { adminFreeEntry: true, fundedEntryUsd: 0 } : {}),
    };
    if (logMeta.roomLedgerShortfallUsd > 0) {
        logMeta.basePlatformFeeUsd = platformFee;
        logMeta.liquidityFeeUsd = logMeta.roomLedgerShortfallUsd;
        logMeta.platformFee = platformFee + logMeta.roomLedgerShortfallUsd;
        logMeta.totalCashoutFeeUsd = logMeta.platformFee;
    }

    if (simulatedCashout) {
        // A free admin in the public room never withdraws value funded by paid
        // players. Put collected dollars back onto the map before ending the
        // simulated session so the public match economy stays conserved.
        if (player.adminFreeSurvivEntry && dollarBalance > 0) {
            spawnLootFromPool(room, dollarBalance);
            player.dollarBalance = 0;
        }
        room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
        if (!player.personalFreePlay) user.playtime += (Date.now() - player.startTime);
        const payoutSol = playerPayout / SOL_PRICE_USD;
        if (DEV_FREE_PLAY) user.balance = (user.balance || 0) + payoutSol;
        await user.save();
        await Transaction.create({
            userId: user._id,
            type: 'withdraw',
            amount: playerPayout,
            meta: { ...logMeta, simulated: true, signature: 'simulated' },
            excludedFromReports: !!player.personalFreePlay,
            status: 'confirmed',
        });
        emitCashoutSuccess(player, playerId, mongoId, { amount: playerPayout, signature: 'simulated', breakdown: cashoutBreakdown({ ...logMeta, solPriceUsd: SOL_PRICE_USD }) });
        return { playerPayout, platformFee, signature: 'simulated' };
    }

    if (requestedPlayerPayout <= 0) {
        return completeZeroValueCashout({
            user,
            player,
            room,
            logMeta,
            context: 'surviv-zero',
            detachPlayer: () => {
                room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
            },
            commitReservation: () => commitArenaCashoutReservation(room, player),
        });
    }

    user = await ensureUserDepositWallet(user);
    if (!user.depositAddress) throw new Error('No deposit address');

    let cashoutSolPriceUsd;
    try {
        cashoutSolPriceUsd = await getSettlementSolPrice();
    } catch (priceError) {
        logMeta.priceError = priceError.message;
        throw new Error('Cashout price is temporarily unavailable; the game balance was not removed');
    }
    logMeta.solPriceUsd = cashoutSolPriceUsd;
    logMeta.solPriceSource = SOL_PRICE_SOURCE;
    let solPayout = playerPayout / cashoutSolPriceUsd;
    let payoutLamports = Math.round(solPayout * solanaWeb3.LAMPORTS_PER_SOL);
    const feeLamports = Math.round((platformFee / cashoutSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);

    if (!HOUSE_WALLET_ADDRESS || !HOUSE_WALLET_SECRET) throw new Error('House wallet not configured');
    const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
        Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex'))
    );
    const housePubKey = houseKeypair.publicKey;

    const totalLamports = await connection.getBalance(housePubKey);
    const liquidity = calculateAffordableSolanaPayout(playerPayout, totalLamports, cashoutSolPriceUsd);
    payoutLamports = liquidity.payoutLamports;
    playerPayout = liquidity.payoutUsd;
    solPayout = payoutLamports / solanaWeb3.LAMPORTS_PER_SOL;
    applyCashoutLiquidityAdjustment(logMeta, requestedPlayerPayout, liquidity);
    if (liquidity.liquidityAdjusted) {
        console.warn(`[Cashout Liquidity] Surviv payout reduced from $${requestedPlayerPayout.toFixed(6)} to $${playerPayout.toFixed(6)} (${liquidity.shortfallUsd.toFixed(6)} shortfall).`);
    }
    // Cashout fees stay in the house wallet and are batched into the normal reset sweep.
    // Sending one tiny owner transfer per cashout wastes fees and can violate rent minimums.
    const canTransferOwnerFee = false;
    const transferredFeeLamports = 0;
    const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
    const userLamports = await connection.getBalance(userPubKey);
    const rentExemptMinimum = await getSystemAccountRentLamports();

    const transferReadiness = classifyCashoutTransferReadiness({
        requestedLamports: liquidity.requestedLamports,
        payoutLamports,
        recipientLamports: userLamports,
        rentMinimumLamports: rentExemptMinimum,
    });
    if (transferReadiness !== 'ready') {
        logMeta.cashoutReadiness = transferReadiness;
        logMeta.isRentExemptFallback = transferReadiness === 'destination_rent_minimum';
        const readinessError = createCashoutReadinessError(transferReadiness);
        readinessError.details = { requestedLamports: liquidity.requestedLamports, payoutLamports, userLamports, rentExemptMinimum, houseLamports: totalLamports };
        throw readinessError;
    }

    const transaction = new solanaWeb3.Transaction();
    transaction.add(
        solanaWeb3.SystemProgram.transfer({
            fromPubkey: housePubKey,
            toPubkey: new solanaWeb3.PublicKey(user.depositAddress),
            lamports: payoutLamports,
        })
    );
    if (canTransferOwnerFee) {
        transaction.add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: housePubKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports: feeLamports,
            })
        );
    }

    return submitTrackedCashout({
        transaction,
        signer: houseKeypair,
        user,
        player,
        room,
        playerPayout,
        platformFee,
        logMeta: {
            ...logMeta,
            payoutLamports,
            feeSolAmount: transferredFeeLamports / solanaWeb3.LAMPORTS_PER_SOL,
            feeDestination: canTransferOwnerFee ? OWNER_VAULT_ADDRESS : null,
        },
        context: 'surviv',
        detachPlayer: () => {
            room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
        },
        commitReservation: () => commitArenaCashoutReservation(room, player),
    });
}

async function executeArenaCashout(player, room, reason = 'Arena Cashout') {
    return houseWalletOperations.run(() => executeArenaCashoutUnlocked(player, room, reason));
}

async function executeArenaCashoutUnlocked(player, room, reason = 'Arena Cashout') {
    if (player?.mode === 'slither') flushSlitherBoostReserve(room, player);
    const requestedDollarBalance = arenaCashoutUsd(player);
    const isolatedDemo = player.personalFreePlay && room.isPersonalFreePlay && !player.isFreeTicketPlay;
    const dollarBalance = isolatedDemo ? requestedDollarBalance : reserveArenaCashout(room, player, requestedDollarBalance);
    const entryFeeUsd = room.entryFeeUsd ?? player.entryFeeUsd ?? DEFAULT_ENTRY_FEE;
    const { cashoutFeePct } = getEconomy(entryFeeUsd);
    const cashoutFeeBps = Math.round(cashoutFeePct * 10_000);
    const cashoutMoney = calculateCashoutMoney(dollarBalance, cashoutFeeBps);
    const requestedPlayerPayout = cashoutMoney.playerPayoutUsd;
    let playerPayout = requestedPlayerPayout;
    const platformFee = cashoutMoney.platformFeeUsd;
    const mongoId = player.mongoId?.toString();
    const playerId = player.id;
    const gameMode = player.mode === 'slither' ? 'slither' : 'agar';

    let user = await User.findById(mongoId);
    if (!user) throw new Error('Account not found');

    const logMeta = {
        reason,
        mode: gameMode,
        entryFeeUsd,
        dollarBalance,
        requestedDollarBalance,
        roomLedgerShortfallUsd: Number(player._arenaCashoutLedgerShortfallUsd) || 0,
        playerPayout,
        platformFee,
        cashoutFeePct,
        cashoutFeeBps,
        grossCashoutUsdMicros: cashoutMoney.grossCashoutUsdMicros,
        platformFeeUsdMicros: cashoutMoney.platformFeeUsdMicros,
        playerPayoutUsdMicros: cashoutMoney.playerPayoutUsdMicros,
        playerId: mongoId,
        gameSessionId: player.gameSessionId || null,
        timestamp: new Date().toISOString(),
    };
    if (logMeta.roomLedgerShortfallUsd > 0) {
        logMeta.basePlatformFeeUsd = platformFee;
        logMeta.liquidityFeeUsd = logMeta.roomLedgerShortfallUsd;
        logMeta.platformFee = platformFee + logMeta.roomLedgerShortfallUsd;
        logMeta.totalCashoutFeeUsd = logMeta.platformFee;
    }


    if (player.isFreeTicketPlay) {
        room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
        keepArenaCashoutSpectator(room, player);
        if (!player.personalFreePlay) user.playtime += (Date.now() - player.startTime);
        const creditedPayout = user.rewardsDisabled ? 0 : playerPayout;
        if (creditedPayout > 0) user.sponsoredRewardsBalance += creditedPayout;
        await user.save();

        await Transaction.create({
            userId: user._id,
            type: 'withdraw',
            amount: creditedPayout,
            meta: {
                ...logMeta,
                event: 'free_ticket_cashout',
                playerPayout: creditedPayout,
                rewardEligibleUsd: playerPayout,
                rewardCreditedUsd: creditedPayout,
                sponsoredBalanceAfterUsd: user.sponsoredRewardsBalance,
                isFreeTicketPlay: true,
                locked: creditedPayout > 0,
                rewardBlocked: !!user.rewardsDisabled,
                signature: user.rewardsDisabled ? 'sponsored_blocked' : 'sponsored_locked'
            },
            excludedFromReports: !!player.personalFreePlay,
            status: 'confirmed',
        });
        const signature = user.rewardsDisabled ? 'sponsored_blocked' : 'sponsored_locked';
        emitCashoutSuccess(player, playerId, mongoId, { amount: creditedPayout, signature, breakdown: cashoutBreakdown(logMeta) });
        commitArenaCashoutReservation(room, player);
        return { playerPayout: creditedPayout, platformFee, signature };
    }

    if (DEV_FREE_PLAY || player.personalFreePlay) {
        room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
        keepArenaCashoutSpectator(room, player);
        if (!player.personalFreePlay) user.playtime += (Date.now() - player.startTime);
        const payoutSol = playerPayout / SOL_PRICE_USD;
        if (DEV_FREE_PLAY) user.balance = (user.balance || 0) + payoutSol;
        await user.save();
        await Transaction.create({
            userId: user._id,
            type: 'withdraw',
            amount: playerPayout,
            meta: { ...logMeta, simulated: true, signature: 'simulated' },
            excludedFromReports: !!player.personalFreePlay,
            status: 'confirmed',
        });
        emitCashoutSuccess(player, playerId, mongoId, { amount: playerPayout, signature: 'simulated', breakdown: cashoutBreakdown({ ...logMeta, solPriceUsd: SOL_PRICE_USD }) });
        commitArenaCashoutReservation(room, player);
        return { playerPayout, platformFee, signature: 'simulated' };
    }

    if (requestedPlayerPayout <= 0) {
        return completeZeroValueCashout({
            user,
            player,
            room,
            logMeta,
            context: 'arena-zero',
            detachPlayer: () => {
                room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
                keepArenaCashoutSpectator(room, player);
            },
            commitReservation: () => commitArenaCashoutReservation(room, player),
        });
    }

    user = await ensureUserDepositWallet(user);
    if (!user.depositAddress) throw new Error('No deposit address');

    let cashoutSolPriceUsd;
    try {
        cashoutSolPriceUsd = await getSettlementSolPrice();
    } catch (priceError) {
        logMeta.priceError = priceError.message;
        throw new Error('Cashout price is temporarily unavailable; the game balance was not removed');
    }
    logMeta.solPriceUsd = cashoutSolPriceUsd;
    logMeta.solPriceSource = SOL_PRICE_SOURCE;
    let solPayout = playerPayout / cashoutSolPriceUsd;
    let payoutLamports = Math.round(solPayout * solanaWeb3.LAMPORTS_PER_SOL);
    const feeLamports = Math.round((platformFee / cashoutSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);

    if (!HOUSE_WALLET_ADDRESS || !HOUSE_WALLET_SECRET) throw new Error('House wallet not configured');
    const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
        Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex'))
    );
    const housePubKey = houseKeypair.publicKey;

    const totalLamports = await connection.getBalance(housePubKey);
    const liquidity = calculateAffordableSolanaPayout(playerPayout, totalLamports, cashoutSolPriceUsd);
    payoutLamports = liquidity.payoutLamports;
    playerPayout = liquidity.payoutUsd;
    solPayout = payoutLamports / solanaWeb3.LAMPORTS_PER_SOL;
    applyCashoutLiquidityAdjustment(logMeta, requestedPlayerPayout, liquidity);
    if (liquidity.liquidityAdjusted) {
        console.warn(`[Cashout Liquidity] Arena payout reduced from $${requestedPlayerPayout.toFixed(6)} to $${playerPayout.toFixed(6)} (${liquidity.shortfallUsd.toFixed(6)} shortfall).`);
    }
    // Cashout fees remain in house and are sent in the batched reset sweep.
    const canTransferOwnerFee = false;

    const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
    const userLamports = await connection.getBalance(userPubKey);
    const rentExemptMinimum = await getSystemAccountRentLamports();

    const transferReadiness = classifyCashoutTransferReadiness({
        requestedLamports: liquidity.requestedLamports,
        payoutLamports,
        recipientLamports: userLamports,
        rentMinimumLamports: rentExemptMinimum,
    });
    if (transferReadiness !== 'ready') {
        logMeta.cashoutReadiness = transferReadiness;
        logMeta.isRentExemptFallback = transferReadiness === 'destination_rent_minimum';
        const readinessError = createCashoutReadinessError(transferReadiness);
        readinessError.details = { requestedLamports: liquidity.requestedLamports, payoutLamports, userLamports, rentExemptMinimum, houseLamports: totalLamports };
        throw readinessError;
    }

    const transaction = new solanaWeb3.Transaction();
    transaction.add(
        solanaWeb3.SystemProgram.transfer({
            fromPubkey: housePubKey,
            toPubkey: new solanaWeb3.PublicKey(user.depositAddress),
            lamports: payoutLamports,
        })
    );
    if (feeLamports > 0 && canTransferOwnerFee) {
        transaction.add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: housePubKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports: feeLamports,
            })
        );
    }

    return submitTrackedCashout({
        transaction,
        signer: houseKeypair,
        user,
        player,
        room,
        playerPayout,
        platformFee,
        logMeta: {
            ...logMeta,
            payoutLamports,
            feeSolAmount: canTransferOwnerFee ? feeLamports / solanaWeb3.LAMPORTS_PER_SOL : 0,
            feeDestination: canTransferOwnerFee ? OWNER_VAULT_ADDRESS : null,
        },
        context: 'arena',
        detachPlayer: () => {
            room.players = room.players.filter(pl => pl.mongoId?.toString() !== mongoId);
            keepArenaCashoutSpectator(room, player);
        },
        commitReservation: () => commitArenaCashoutReservation(room, player),
    });
}

async function cashOutCompetitiveRoomPlayers(room) {
    let allSettled = true;
    const playersToProcess = [...room.players];
    for (const p of playersToProcess) {
        if (p[guestDemoIdentity]) { finishGuestDemo(room, p); continue; }
        // Competitive admin bots have no account and are cleared only after
        // every real player cashout has settled.
        if (p.isBot) continue;
        if (p.isCashingOut) {
            allSettled = false;
            continue;
        }
        const mongoId = p.mongoId?.toString();
        if (!acquireCashoutLock(mongoId)) {
            allSettled = false;
            continue;
        }
        try {
            const result = await executeCompetitiveCashout(p, room, 'Auto Room Reset');
            if (result?.processing) allSettled = false;
        } catch (err) {
            allSettled = false;
            console.error(`Competitive reset cashout failed for ${p.username}:`, err.message);
            await Transaction.create({
                type: 'game',
                amount: 0,
                meta: {
                    event: 'failure',
                    reason: 'competitive_auto_cashout_failed',
                    userId: mongoId,
                    error: err.message,
                },
            });
        } finally {
            releaseCashoutLock(mongoId);
        }
    }
    // Server-owned bots deliberately remain in room.players until the reset
    // reaches its entity-clearing phase. They must not keep the cashout phase
    // pending forever; only real players can have unsettled cashouts.
    return allSettled && room.players.every(p => p.isBot);
}

async function cashOutSurvivRoomPlayers(room) {
    const playersToProcess = [...room.players];
    let allSettled = true;
    for (const p of playersToProcess) {
        if (p[guestDemoIdentity]) { finishGuestDemo(room, p); continue; }
        if (p.isCashingOut) {
            allSettled = false;
            continue;
        }
        const mongoId = p.mongoId?.toString();
        if (!acquireCashoutLock(mongoId)) {
            allSettled = false;
            continue;
        }
        try {
            const result = await executeSurvivCashout(p, room, 'Auto Room Reset');
            if (result?.processing) allSettled = false;
        } catch (err) {
            releaseArenaCashoutReservation(room, p);
            allSettled = false;
            console.error(`Surviv reset cashout failed for ${p.username}:`, err.message);
            await Transaction.create({
                type: 'game',
                amount: 0,
                meta: {
                    event: 'failure',
                    reason: 'surviv_auto_cashout_failed',
                    userId: mongoId,
                    error: err.message,
                },
            });
        } finally {
            releaseCashoutLock(mongoId);
        }
    }
    return allSettled && room.players.length === 0;
}

// --- RESET FLOW LOGIC ---
async function cashOutRoomPlayers(room) {
    let allSettled = true;
    const playersToProcess = [...room.players];
    for (const p of playersToProcess) {
        if (p[guestDemoIdentity]) { finishGuestDemo(room, p); continue; }
        if (p.isCashingOut || !acquireCashoutLock(p.mongoId)) {
            allSettled = false;
            console.log(`⏭️ Reset skip cashout for ${p.username} (cashout in progress)`);
            continue;
        }
        try {
            const user = await User.findById(p.mongoId);
            if (!user) {
                allSettled = false;
                continue;
            }
            if (DEV_FREE_PLAY || (user.depositAddress && HOUSE_WALLET_SECRET)) {
                const result = await executeArenaCashout(
                    p,
                    room,
                    DEV_FREE_PLAY ? 'Auto Room Reset (Free Play)' : 'Auto Room Reset to Account Address',
                );
                if (result?.processing) allSettled = false;
            } else {
                allSettled = false;
                console.warn(`⚠️ Reset cashout skipped for ${p.username}: no depositAddress or house wallet`);
                await Transaction.create({
                    type: 'game',
                    amount: 0,
                    meta: { event: 'failure', reason: 'auto_cashout_no_wallet', userId: p.mongoId, balance: p.balance },
                });
            }
        } catch (err) {
            releaseArenaCashoutReservation(room, p);
            allSettled = false;
            await Transaction.create({
                type: 'game',
                amount: 0,
                meta: { event: 'failure', reason: 'auto_cashout_failed', userId: p.mongoId, error: err.message },
            });
        } finally {
            releaseCashoutLock(p.mongoId);
        }
    }
    return allSettled && room.players.length === 0;
}

function resetRoomEntities(room) {
    room.adminFoodExtraTargets = {};
    // Every player must have settled before reset. Clearing here is a final
    // fail-safe so a stale entity can never survive after funding is zeroed.
    room.players = [];
    room.bots = [];
    room.slitherBots = [];
    room.food = [];
    room.slitherFood = [];
    room.spectators = [];
    room.agarSpectators = [];
    room.viruses = [];
    room.ejected = [];
    room.qt.clear();
    addViruses(room, c.virusCount);
    room.aiBudgetBalance = 0;
    room.foodPoolBalance = 0;
    room.ownerBalance = 0;
    room.fundedEntryUsd = 0;
    room.reservedCashoutUsd = 0;
    room.paidCashoutUsd = 0;
    room.botCashoutCount = 0;
    room.botCashoutUsd = 0;
    room.sessionPlayerCashoutUsd = 0;
    resetFreeTicketBotTargets(room);
}

async function sweepHouseWalletOnReset() {
    return houseWalletOperations.run(() => sweepHouseWalletOnResetUnlocked());
}

async function sweepHouseWalletOnResetUnlocked() {
    // Only the main arena house wallet — BR house wallets are separate env keys and never touched here.
    if (DEV_FREE_PLAY || !HOUSE_WALLET_ADDRESS || !HOUSE_WALLET_SECRET || !OWNER_VAULT_ADDRESS) return;

    const pendingCashouts = await Transaction.countDocuments({
        status: 'pending',
        'meta.settlementKind': { $in: ['game_cashout', 'entry_refund'] },
    });
    if (pendingCashouts > 0) {
        throw new Error(`House sweep blocked by ${pendingCashouts} unresolved player settlement(s)`);
    }

    let solPrice;
    try {
        solPrice = await getSettlementSolPrice();
    } catch (error) {
        // Player cashouts have already settled. Keep all remaining funds in
        // house and let the room reset continue; a stale price must never lock
        // gameplay or accidentally sweep too much to the owner.
        console.warn('[Wallet Sweep] Deferred because the SOL price is unavailable:', error.message);
        return;
    }
    const housePubKey = new solanaWeb3.PublicKey(HOUSE_WALLET_ADDRESS);
    const totalLamports = await connection.getBalance(housePubKey);
    const bufferLamports = Math.round((1.0 / solPrice) * solanaWeb3.LAMPORTS_PER_SOL);
    const totalSweepLamports = totalLamports - bufferLamports;

    if (totalSweepLamports <= 0) return;

    // Persisted contributions survive restarts. Fund the reward wallet for all
    // player liabilities and the separately tracked owner safety surplus.
    const rewardState = await hydrateRewardPoolState();
    const pendingRewardUsd = Math.max(0, Number(rewardState.pendingHouseUsd) || 0);
    let rewardSweepLamports = 0;
    let rewardPriceRebalanceLamports = 0;
    if (REWARD_WALLET_ADDRESS) {
        const [rewardWalletLamports, rewardLiabilityUsd] = await Promise.all([
            connection.getBalance(new solanaWeb3.PublicKey(REWARD_WALLET_ADDRESS)),
            getRewardWalletLiabilityUsd(),
        ]);
        const funding = calculateRewardWalletTopUp({
            liabilityUsd: rewardLiabilityUsd,
            pendingHouseUsd: pendingRewardUsd,
            rewardWalletLamports,
            solPriceUsd: solPrice,
        });
        rewardSweepLamports = Math.min(totalSweepLamports, funding.requestedTopUpLamports);
        rewardPriceRebalanceLamports = Math.max(
            0,
            rewardSweepLamports - Math.min(rewardSweepLamports, funding.pendingTargetLamports),
        );
    }
    
    const reservedRewardSweepLamports = rewardSweepLamports;
    if (rewardSweepLamports > 0
        && !await canReceiveSystemTransfer(REWARD_WALLET_ADDRESS, rewardSweepLamports)) {
        console.log('Reward sweep deferred until it can satisfy the destination rent minimum.');
        rewardSweepLamports = 0;
    }

    // Affiliate liabilities are included in getRewardWalletLiabilityUsd(), so
    // referred-user fees are swept to Reward Wallet instead of being stranded
    // as an invisible reserve in House Wallet.
    let ownerSweepLamports = totalSweepLamports - reservedRewardSweepLamports;
    if (ownerSweepLamports > 0
        && !await canReceiveSystemTransfer(OWNER_VAULT_ADDRESS, ownerSweepLamports)) {
        console.log('Owner sweep deferred until it can satisfy the destination rent minimum.');
        ownerSweepLamports = 0;
    }
    if (ownerSweepLamports <= 0 && rewardSweepLamports <= 0) return;

    const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
        Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex'))
    );
    const sweepTx = new solanaWeb3.Transaction();
    
    if (rewardSweepLamports > 0) {
        sweepTx.add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: houseKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(REWARD_WALLET_ADDRESS),
                lamports: rewardSweepLamports,
            })
        );
    }
    
    if (ownerSweepLamports > 0) {
        sweepTx.add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: houseKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports: ownerSweepLamports,
            })
        );
    }

    const sig = await solanaWeb3.sendAndConfirmTransaction(connection, sweepTx, [houseKeypair]);

    if (rewardSweepLamports > 0) {
        const sweptUsd = (rewardSweepLamports / solanaWeb3.LAMPORTS_PER_SOL) * solPrice;
        const pendingReductionUsd = Math.min(pendingRewardUsd, sweptUsd);
        await recordRewardWalletTopUpUsd(sweptUsd, pendingReductionUsd);
        await Transaction.create({
            type: 'withdraw',
            amount: rewardSweepLamports / solanaWeb3.LAMPORTS_PER_SOL,
            currency: 'SOL',
            meta: {
                event: 'reward_pool_sweep',
                amountUsd: sweptUsd,
                pendingReductionUsd,
                priceRebalanceUsd: (rewardPriceRebalanceLamports / solanaWeb3.LAMPORTS_PER_SOL) * solPrice,
                solPriceUsd: solPrice,
                solPriceSource: SOL_PRICE_SOURCE,
                signature: sig,
                reason: 'Room Reset Reward Sweep',
                solAmount: rewardSweepLamports / solanaWeb3.LAMPORTS_PER_SOL,
                from: HOUSE_WALLET_ADDRESS,
                destination: REWARD_WALLET_ADDRESS,
            },
        });
        console.log(`💸 Reward Sweep: ${rewardSweepLamports / solanaWeb3.LAMPORTS_PER_SOL} SOL sent to Reward Pool.`);
    }

    if (ownerSweepLamports > 0) {
        await Transaction.create({
            type: 'withdraw',
            amount: (ownerSweepLamports / solanaWeb3.LAMPORTS_PER_SOL) * solPrice,
            currency: 'SOL',
            meta: {
                event: 'pool_sweep',
                signature: sig,
                reason: 'Room Reset Wallet Sweep',
                solAmount: ownerSweepLamports / solanaWeb3.LAMPORTS_PER_SOL,
                from: HOUSE_WALLET_ADDRESS,
                destination: OWNER_VAULT_ADDRESS,
            },
        });
        console.log(`💸 Wallet Sweep: ${ownerSweepLamports / solanaWeb3.LAMPORTS_PER_SOL} SOL sent to owner.`);
    }
}

async function waitForBattleRoyaleReleaseDrain(maxWaitMs = 8 * 60_000) {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
        const activeMatches = getActiveBRMatchesRaw().filter(room => room.status !== 'ended').length;
        const queuedPlayers = getBRServerStatus().queuedPlayers;
        if (activeMatches === 0 && queuedPlayers === 0) return true;
        await new Promise(resolve => setTimeout(resolve, 1_000));
    }
    return false;
}

async function performGlobalArenaReset() {
    if (globalArenaResetting) return { success: false, alreadyRunning: true };
    globalArenaResetting = true;
    for (const room of rooms) room.isResetting = true;
    for (const room of competitiveSlitherRooms) room.isResetting = true;
    for (const room of survivRooms) room.isResetting = true;

    // A join can pass the resetting check and then spend several seconds
    // confirming its Solana transfer. Block new joins above and let every
    // already-started join finish before inspecting/cashing out the rooms.
    // Otherwise resetRoomEntities could zero fundedEntryUsd immediately before
    // that join installs its paid starting balance.
    const joinsDrained = await waitForActiveSetToDrain(joiningUsers);
    if (!joinsDrained) {
        console.error(`[Arena Reset] Deferred because ${joiningUsers.size} player join(s) did not finish safely.`);
        GLOBAL_ARENA_START = Date.now() - c.roomDuration + 30_000;
        for (const room of [...rooms, ...competitiveSlitherRooms, ...survivRooms]) {
            room.startTime = GLOBAL_ARENA_START;
        }
        for (const room of rooms) room.isResetting = false;
        for (const room of competitiveSlitherRooms) room.isResetting = false;
        for (const room of survivRooms) room.isResetting = false;
        globalArenaResetting = false;
        return { success: false, deferred: true, reason: 'active_joins' };
    }

    // A successful global reset is the safe deployment boundary regardless of
    // whether it was started by the timer, Reset, or Reset + Sweep. Claim a
    // pending release here so manual maintenance does not have to wait for the
    // next three-hour reset.
    let pendingReleaseSha = null;
    try {
        pendingReleaseSha = await beginScheduledReleaseReset();
    } catch (error) {
        console.error('[Release] Could not inspect the pending release before reset:', error.message);
    }

    try {
        console.log('🚨 GLOBAL ARENA RESET STARTED (all stake tiers — BR matches unaffected)');
        await Transaction.create({
            type: 'game',
            amount: 0,
            meta: { event: 'reset_start', roomId: 'all', tiers: ALLOWED_ENTRY_FEES },
            status: 'confirmed',
        });

        let allCashoutsSettled = true;
        for (const room of rooms) {
            const settled = await cashOutRoomPlayers(room);
            allCashoutsSettled = settled && allCashoutsSettled;
        }
        for (const room of competitiveSlitherRooms) {
            const settled = await cashOutCompetitiveRoomPlayers(room);
            allCashoutsSettled = settled && allCashoutsSettled;
        }
        for (const room of survivRooms) {
            const settled = await cashOutSurvivRoomPlayers(room);
            allCashoutsSettled = settled && allCashoutsSettled;
        }

        if (!allCashoutsSettled) {
            console.error('Arena reset deferred: every player cashout must settle before any wallet sweep.');
            await Transaction.create({
                type: 'game',
                amount: 0,
                meta: { event: 'reset_deferred', reason: 'unsettled_cashouts' },
                status: 'confirmed',
            });
            GLOBAL_ARENA_START = Date.now() - c.roomDuration + 30_000;
            for (const room of [...rooms, ...competitiveSlitherRooms, ...survivRooms]) {
                room.startTime = GLOBAL_ARENA_START;
            }
            if (pendingReleaseSha) {
                await releaseScheduledMaintenance(pendingReleaseSha, 'Arena reset deferred because cashouts were unsettled.');
            }
            return { success: false, deferred: true, reason: 'unsettled_cashouts' };
        }

        try {
            await sweepHouseWalletOnReset();
        } catch (sweepErr) {
            console.error('Sweep Error:', sweepErr.message);
            await Transaction.create({
                type: 'game',
                amount: 0,
                meta: { event: 'failure', reason: 'pool_sweep_failed', error: sweepErr.message },
            });
            GLOBAL_ARENA_START = Date.now() - c.roomDuration + 30_000;
            for (const room of [...rooms, ...competitiveSlitherRooms, ...survivRooms]) {
                room.startTime = GLOBAL_ARENA_START;
            }
            if (pendingReleaseSha) {
                await releaseScheduledMaintenance(pendingReleaseSha, 'Arena reset deferred because the wallet sweep failed.');
            }
            return { success: false, deferred: true, reason: 'pool_sweep_failed' };
        }

        const replacementSurvivMaps = await Promise.all(survivRooms.map(() => survivMapGenerator.take()));
        for (const room of rooms) {
            resetRoomEntities(room);
        }
        for (const room of competitiveSlitherRooms) {
            room.players = [];
            room.slitherFood = [];
            room.adminFoodExtraTargets = {};
            room.competitiveSpectators = [];
            room.sessionPlayerCashoutUsd = 0;
        }
        for (let index = 0; index < survivRooms.length; index++) {
            const room = survivRooms[index];
            resetSurvivRoomRuntime(room, replacementSurvivMaps[index]);
            room.sessionPlayerCashoutUsd = 0;
        }

        GLOBAL_ARENA_START = Date.now();
        for (const room of rooms) {
            room.startTime = GLOBAL_ARENA_START;
        }
        for (const room of competitiveSlitherRooms) {
            room.startTime = GLOBAL_ARENA_START;
        }
        for (const room of survivRooms) {
            room.startTime = GLOBAL_ARENA_START;
            room.resetAt = GLOBAL_ARENA_START + c.roomDuration;
        }

        console.log('✅ GLOBAL ARENA RESET COMPLETE');
        await Transaction.create({
            type: 'game',
            amount: 0,
            meta: { event: 'reset_complete', roomId: 'all', tiers: ALLOWED_ENTRY_FEES },
            status: 'confirmed',
        });
        // A GitHub queue request can arrive while cashouts/sweep are running.
        // Pick it up at this same safe boundary rather than waiting three hours.
        if (!pendingReleaseSha) pendingReleaseSha = await beginScheduledReleaseReset();
        let deployment = { status: 'not_pending' };
        if (pendingReleaseSha) {
            const activeTournamentSession = [...tournamentRooms.values()].some(room =>
                room.players.some(player => !player.isBot && !player.disconnected),
            );
            if (activeTournamentSession) {
                deployment = { status: 'deferred', commitSha: pendingReleaseSha, reason: 'active_tournament' };
                await releaseScheduledMaintenance(
                    pendingReleaseSha,
                    'Deployment deferred because an in-memory tournament session is still active.',
                );
            } else if (!await waitForBattleRoyaleReleaseDrain()) {
                deployment = { status: 'deferred', commitSha: pendingReleaseSha, reason: 'active_battle_royale' };
                await releaseScheduledMaintenance(
                    pendingReleaseSha,
                    'Deployment deferred because Battle Royale sessions did not drain safely.',
                );
            } else {
                const result = await triggerScheduledRailwayDeploy(pendingReleaseSha);
                deployment = { ...result, commitSha: pendingReleaseSha,
                    status: result.failed ? 'failed' : result.skipped ? 'already_running' : 'started' };
            }
        }
        return { success: true, deployment };
    } catch (error) {
        if (pendingReleaseSha && releaseMaintenanceActive) {
            await releaseScheduledMaintenance(pendingReleaseSha, error).catch(recoveryError => {
                console.error('[Release] Reset failure recovery failed:', recoveryError.message);
                armReleaseFailureRecovery(
                    pendingReleaseSha,
                    30_000,
                    'Reset failure recovery was delayed by a database error; release was requeued.',
                );
            });
        }
        throw error;
    } finally {
        for (const room of rooms) room.isResetting = false;
        for (const room of competitiveSlitherRooms) room.isResetting = false;
        for (const room of survivRooms) room.isResetting = false;
        globalArenaResetting = false;
    }
}

async function performRoomReset(_room) {
    await performGlobalArenaReset();
}

// In-memory lock for scanDeposits to prevent concurrent runs
let isScanningDeposits = false;
let globalPlayerEarningsSol = 0;
let globalPlayerEarningsUsd = 0;

function getTransactionAccountKeys(txDetails) {
    const message = txDetails?.transaction?.message;
    const staticKeys = message?.staticAccountKeys || message?.accountKeys || [];
    const loaded = txDetails?.meta?.loadedAddresses;
    return [
        ...staticKeys,
        ...(loaded?.writable || []),
        ...(loaded?.readonly || []),
    ];
}

function extractNativeDeposit(txDetails, destinationAddress) {

    if (!txDetails || txDetails.meta?.err) return null;
    const keys = getTransactionAccountKeys(txDetails);
    const destinationIndex = keys.findIndex(key => key.toString() === destinationAddress);
    if (destinationIndex < 0) return null;
    const creditedLamports = (txDetails.meta.postBalances[destinationIndex] || 0) - (txDetails.meta.preBalances[destinationIndex] || 0);
    if (creditedLamports <= 0) return null;

    let sourceIndex = -1;
    let largestDebit = 0;
    for (let index = 0; index < keys.length; index += 1) {
        if (index === destinationIndex) continue;
        const debit = (txDetails.meta.preBalances[index] || 0) - (txDetails.meta.postBalances[index] || 0);
        if (debit > largestDebit) {
            largestDebit = debit;
            sourceIndex = index;
        }
    }
    if (sourceIndex < 0) return null;
    return {
        sourceWallet: keys[sourceIndex].toString(),
        creditedLamports,
    };
}

function isPlatformAccountCredit(sourceWallet) {
    if (!sourceWallet) return false;
    const platformPayoutWallets = new Set([
        HOUSE_WALLET_ADDRESS,
        REWARD_WALLET_ADDRESS,
        TOURNAMENT_WALLET_ADDRESS,
        ...listBRHouseWallets().map(wallet => wallet.address),
    ].filter(Boolean));
    return platformPayoutWallets.has(sourceWallet);
}

async function logPersonalAccountDeposit({
    signature,
    userId,
    sourceWallet,
    destinationWallet,
    amountLamports,
}) {
    if (!signature || !userId || !sourceWallet || !destinationWallet || !(amountLamports > 0)) return null;
    // Platform payouts have their own game/reward transaction rows. Logging them
    // again as deposits would make account history misleading.
    if (isPlatformAccountCredit(sourceWallet)) return null;

    const solAmount = amountLamports / solanaWeb3.LAMPORTS_PER_SOL;
    return Transaction.findOneAndUpdate(
        { userId, type: 'deposit', 'meta.signature': signature },
        {
            $setOnInsert: {
                userId,
                type: 'deposit',
                amount: solAmount,
                currency: 'SOL',
                meta: {
                    event: 'account_deposit',
                    signature,
                    solAmount,
                    amountUsd: solAmount * SOL_PRICE_USD,
                    detectedOnChain: true,
                    sourceWallet,
                    destinationWallet,
                },
                status: 'confirmed',
            },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
    );
}

// Cached and deduplicated account-balance reader. Financial transfers still use
// direct RPC reads; this cache is only for UI/deposit synchronization.
async function getBalanceStateWithFallback(pubKey, options = {}) {
    return balanceReader.read(pubKey, options);
}

async function getBalanceWithFallback(pubKey, options = {}) {
    return (await getBalanceStateWithFallback(pubKey, options)).lamports;
}
// Helper: get signatures with fallback
async function getSignaturesWithFallback(pubKey, opts) {
    try {
        return await connection.getSignaturesForAddress(pubKey, opts);
    } catch (e) {
        if (e.message && (e.message.includes('429') || e.message.includes('Too Many Requests') || e.message.includes('rate'))) {
            const fallback = new solanaWeb3.Connection('https://api.mainnet-beta.solana.com', 'confirmed');
            return await fallback.getSignaturesForAddress(pubKey, opts);
        }
        throw e;
    }
}

// Helper: get transaction details with fallback
async function getTransactionWithFallback(signature) {
    try {
        return await connection.getTransaction(signature, { maxSupportedTransactionVersion: 0 });
    } catch (e) {
        if (e.message && (e.message.includes('429') || e.message.includes('Too Many Requests') || e.message.includes('rate'))) {
            const fallback = new solanaWeb3.Connection('https://api.mainnet-beta.solana.com', 'confirmed');
            return await fallback.getTransaction(signature, { maxSupportedTransactionVersion: 0 });
        }
        throw e;
    }
}

const activeDepositHistoryScans = new Set();
const depositHistoryQueue = [];
let isProcessingDepositHistory = false;

async function processDepositHistoryQueue() {
    if (isProcessingDepositHistory || depositHistoryQueue.length === 0) return;
    isProcessingDepositHistory = true;
    const { userKey, pubKey } = depositHistoryQueue.shift();
    try {
        const freshUser = await User.findById(userKey);
        if (freshUser?.depositAddress) {
            await captureRecentDepositSources(freshUser, pubKey);
        }
    } catch (error) {
        console.error(`Deposit history sync failed for ${userKey}:`, error.message);
    } finally {
        activeDepositHistoryScans.delete(userKey);
        isProcessingDepositHistory = false;
        if (depositHistoryQueue.length > 0) {
            setImmediate(processDepositHistoryQueue);
        }
    }
}

function queueRecentDepositSourceCapture(user, pubKey) {
    const userKey = String(user?._id || '');
    if (!userKey || activeDepositHistoryScans.has(userKey)) return;
    activeDepositHistoryScans.add(userKey);
    depositHistoryQueue.push({ userKey, pubKey });
    setImmediate(processDepositHistoryQueue);
}

async function captureRecentDepositSources(user, pubKey) {
    const signatures = await getSignaturesWithFallback(pubKey, { limit: 50 });
    const previousCursor = user.lastDepositSourceSignature;
    const unseen = [];
    for (const info of signatures) {
        if (info.signature === previousCursor) break;
        unseen.push(info);
    }

    // Existing accounts get one bounded backfill so manual/address-copy deposits
    // made before this fix also appear in history.
    const signaturesToInspect = user.depositHistoryBackfilledAt ? unseen : signatures;
    for (const info of signaturesToInspect.slice().reverse()) {
        if (info.err) continue;
        const txDetails = await getTransactionWithFallback(info.signature);
        const deposit = extractNativeDeposit(txDetails, user.depositAddress);
        if (!deposit) continue;
        await logPersonalAccountDeposit({
            signature: info.signature,
            userId: user._id,
            sourceWallet: deposit.sourceWallet,
            destinationWallet: user.depositAddress,
            amountLamports: deposit.creditedLamports,
        });
        await recordDepositSource({
            signature: info.signature,
            userId: user._id,
            sourceWallet: deposit.sourceWallet,
            destinationWallet: user.depositAddress,
            amountLamports: deposit.creditedLamports,
        });
    }

    const newestSignature = signatures[0]?.signature;
    const scanState = {
        depositHistoryBackfilledAt: user.depositHistoryBackfilledAt || new Date(),
    };
    if (newestSignature) {
        scanState.lastDepositSourceSignature = newestSignature;
    }
    await User.updateOne({ _id: user._id }, { $set: scanState });
}
// --- NYTT: AUTOMATISK INSÄTTNINGS-SCANNER ---
async function scanDeposits() {
    if (isScanningDeposits) return;
    isScanningDeposits = true;
    try {
        // Hitta alla användare som har en insättningsadress
        const users = await User.find({ depositAddress: { $exists: true } });

        for (const user of users) {
            if (!user.depositAddress) continue;
            try {
                const pubKey = new solanaWeb3.PublicKey(user.depositAddress);
                const previousBalance = Number(user.balance) || 0;
                const lamports = await getBalanceWithFallback(pubKey, { force: true });
                const solOnChain = lamports / solanaWeb3.LAMPORTS_PER_SOL;
                const balanceChanged = Math.abs(previousBalance - solOnChain) > 0.000000001;
                const balanceIncreased = solOnChain > previousBalance + 0.000000001;

                if (balanceChanged) {
                    user.balance = solOnChain;
                    await user.save();
                    console.log(`[scanDeposits] Updated ${user.username}: ${solOnChain.toFixed(6)} SOL`);
                }
                if (balanceIncreased || !user.depositHistoryBackfilledAt) {
                    queueRecentDepositSourceCapture(user, pubKey);
                }
            } catch (e) { console.error(`Sync error for ${user.username}:`, e.message); }
        }
    } catch (err) {
        console.error("Scanner Error:", err.message);
    } finally {
        isScanningDeposits = false;
    }
}

// Background scanning is opt-in. Active clients already synchronize through
// /api/me, so scanning every stored wallet continuously wastes RPC credits.
if (process.env.DEPOSIT_BACKGROUND_SCANNER_ENABLED === 'true') {
    const intervalMs = Math.max(30_000, Number(process.env.DEPOSIT_SCAN_INTERVAL_MS || 60_000));
    const depositScanner = setInterval(async () => {
        if (!isScanningDeposits) await scanDeposits();
    }, intervalMs);
    depositScanner.unref?.();
}

const httpServer = createServer(app);
const io = new Server(httpServer, {
    cors: {
        origin: (origin, cb) => cb(null, isOriginAllowed(origin)),
        methods: ['GET', 'POST'],
        credentials: true,
    },
    transports: ['polling', 'websocket'],
    pingTimeout: 60000,
    pingInterval: 25000,
    connectTimeout: 45000,
});

app.use(passport.initialize());

const sensitiveRequestBuckets = new Map();
function sensitiveRateLimit({ limit, windowMs }) {
    return (req, res, next) => {
        const key = `${req.ip || req.socket?.remoteAddress || 'unknown'}:${req.path}`;
        const now = Date.now();
        const current = sensitiveRequestBuckets.get(key);
        if (!current || current.resetAt <= now) {
            sensitiveRequestBuckets.set(key, { count: 1, resetAt: now + windowMs });
            return next();
        }
        if (current.count >= limit) {
            res.setHeader('Retry-After', Math.ceil((current.resetAt - now) / 1000));
            return res.status(429).json({ error: 'Too many requests. Try again later.' });
        }
        current.count += 1;
        return next();
    };
}
app.post('/api/guest-demo/session', sensitiveRateLimit({ limit: 10, windowMs: 60_000 }), (req, res) => {
    if (req.headers.origin && !isOriginAllowed(req.headers.origin)) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store').json(guestDemoAuth.issue());
});
setInterval(() => {
    const now = Date.now();
    for (const [key, value] of sensitiveRequestBuckets) if (value.resetAt <= now) sensitiveRequestBuckets.delete(key);
}, 10 * 60_000).unref();

function getReferralRequestSignals(req, deviceId = '') {
    const directIp = req.ip || req.socket?.remoteAddress || '';
    const userAgent = typeof req.get === 'function'
        ? req.get('user-agent')
        : req.headers?.['user-agent'];
    return {
        ipHash: hashReferralSignal(directIp),
        deviceHash: hashReferralSignal(deviceId),
        userAgentHash: hashReferralSignal(userAgent || ''),
        visitorKey: hashReferralSignal(`${deviceId || 'no-device'}|${directIp || 'no-ip'}`),
    };
}

function createGoogleReferralState(req) {
    const referralCode = String(req.query.ref || '').trim();
    const referralClickId = String(req.query.clickId || '').trim();
    const referralDeviceId = String(req.query.deviceId || '').trim().slice(0, 200);
    const visitorId = String(req.query.visitorId || '').trim().slice(0, 200);
    if (!referralCode && !visitorId) return undefined;
    return jwt.sign(
        {
            purpose: 'google_referral',
            referralCode,
            referralClickId: mongoose.isValidObjectId(referralClickId) ? referralClickId : null,
            referralDeviceId,
            visitorId,
        },
        JWT_SECRET,
        { expiresIn: '15m' },
    );
}

function readGoogleReferralState(req) {
    const state = String(req.query.state || '');
    if (!state) return null;
    try {
        const payload = jwt.verify(state, JWT_SECRET);
        return payload?.purpose === 'google_referral' ? payload : null;
    } catch {
        return null;
    }
}

app.use('/api/affiliate', (req, res, next) => {
    if (affiliatePoolAdminResetting) {
        return res.status(503).json({ message: 'Affiliate pool maintenance is in progress.' });
    }
    return next();
});

app.get('/api/affiliate/config', (req, res) => {
    const config = getAffiliatePublicConfig();
    res.json({
        ...config,
        minimumPayoutUsd: microsToUsd(config.minimumPayoutUsdMicros),
    });
});

app.get('/api/referrals/resolve', sensitiveRateLimit({ limit: 60, windowMs: 60_000 }), async (req, res) => {
    try {
        const profile = await resolveReferralCode(req.query.code);
        if (!profile) return res.status(404).json({ valid: false, message: 'Referral code not found' });
        return res.json({ valid: true, referralCode: profile.referralCode });
    } catch (error) {
        return res.status(500).json({ valid: false, message: error.message });
    }
});

app.post('/api/referrals/click', sensitiveRateLimit({ limit: 60, windowMs: 60_000 }), async (req, res) => {
    try {
        const deviceId = String(req.body?.deviceId || '').slice(0, 200);
        const signals = getReferralRequestSignals(req, deviceId);
        const result = await recordReferralClick({
            code: req.body?.code,
            visitorKey: signals.visitorKey,
            ipHash: signals.ipHash,
            deviceHash: signals.deviceHash,
            userAgentHash: signals.userAgentHash,
        });
        return res.status(result.firstTouch ? 201 : 200).json({
            referralCode: result.click.referralCode,
            clickId: result.click._id,
            expiresAt: result.click.expiresAt,
            firstTouch: result.firstTouch,
        });
    } catch (error) {
        return res.status(error.status || 400).json({ message: error.message, code: error.code });
    }
});

// --- GOOGLE OAUTH KONFIGURATION ---
passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID || "DIN_GOOGLE_CLIENT_ID",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "DIN_GOOGLE_CLIENT_SECRET",
    callbackURL: `${PUBLIC_BACKEND_URL}/api/auth/google/callback`,
    passReqToCallback: true,
},
    async (req, accessToken, refreshToken, profile, done) => {
        try {
            const profileEmail = profile.emails && profile.emails.length > 0 ? profile.emails[0].value : null;
            let user = await User.findOne({ $or: [{ googleId: profile.id }, { email: profileEmail }].filter(q => q.email || q.googleId) });

            if (!user) {
                // Skapa ny användare om den inte finns
                const keypair = solanaWeb3.Keypair.generate();
                user = new User({
                    googleId: profile.id,
                    analyticsVisitorKey: visitorKey(readGoogleReferralState(req)?.visitorId, JWT_SECRET),
                    username: (profile.displayName || 'Gladiator').replace(/\s+/g, '').toLowerCase() + Math.floor(Math.random() * 1000),
                    email: profileEmail,
                    emailVerifiedAt: profileEmail ? new Date() : null,
                    password: await bcrypt.hash(Math.random().toString(36), 10), // Random lösenord för Google-användare
                    depositAddress: keypair.publicKey.toBase58(),
                    depositSecret: encryptWalletSecret(keypair.secretKey) // Spara secret (bör krypteras i produktion)
                });
                await user.save();
                await ensureAffiliateProfile(user);
                const referralState = readGoogleReferralState(req);
                if (referralState?.referralCode) {
                    const signals = getReferralRequestSignals(req, referralState.referralDeviceId);
                    await createReferralAttribution({
                        referredUser: user,
                        code: referralState.referralCode,
                        source: 'google_oauth',
                        referralClickId: referralState.referralClickId,
                        registrationIpHash: signals.ipHash,
                        deviceHash: signals.deviceHash,
                    });
                }
            } else {
                let accountChanged = false;
                if (!user.googleId) {
                    user.googleId = profile.id;
                    accountChanged = true;
                }
                if (profileEmail && !user.email) {
                    user.email = profileEmail.toLowerCase();
                    accountChanged = true;
                }
                if (profileEmail && user.email?.toLowerCase() === profileEmail.toLowerCase() && !user.emailVerifiedAt) {
                    user.emailVerifiedAt = new Date();
                    accountChanged = true;
                }
                if (accountChanged) await user.save();
                if (!user.depositAddress || !user.depositSecret) await ensureUserDepositWallet(user);
            }
            return done(null, user);
        } catch (err) {
            return done(err, null);
        }
    }
));

// Google Auth Routes
app.get('/api/auth/google', (req, res, next) => {
    const state = createGoogleReferralState(req);
    passport.authenticate('google', {
        scope: ['profile', 'email'],
        ...(state ? { state } : {}),
    })(req, res, next);
});

app.get('/api/auth/google/callback',
    passport.authenticate('google', { session: false, failureRedirect: `${PUBLIC_FRONTEND_URL}/login` }),
    (req, res) => {
        const secret = JWT_SECRET;
        const token = jwt.sign({ id: req.user._id, authVersion: req.user.authVersion || 0 }, secret, { expiresIn: '24h' });
        // Skicka tillbaka användaren till frontenden med token i URL:en
        res.redirect(`${PUBLIC_FRONTEND_URL}/?token=${token}`);
    }
);

// Lightweight health check — always returns CORS headers (used by frontend + uptime monitors)
app.get('/api/health', (req, res) => {
    applyCorsHeaders(req, res);
    res.json({ ok: true, ts: Date.now() });
});

function sendReadiness(req, res) {
    applyCorsHeaders(req, res);
    const dependencies = {
        database: mongoose.connection.readyState === 1,
        startupTasks: serverReady,
        gameSystems: gameSystemsInitialized,
        releaseState: releaseStateLoaded,
        joins: !releaseMaintenanceActive,
    };
    const ready = Object.values(dependencies).every(Boolean);
    res.status(ready ? 200 : 503).json({
        ready,
        status: ready ? 'ready' : 'updating',
        dependencies,
        release: publicReleaseState(),
        arenaEntry: getCurrentArenaEntryWindow(),
        version: currentReleaseSha(),
        ts: Date.now(),
    });
}

// Railway and the frontend both use the same dependency-aware readiness gate.
app.get('/ready', sendReadiness);
app.get('/api/ready', sendReadiness);

app.post('/api/internal/releases/pending', async (req, res) => {
    const expectedSecret = process.env.RELEASE_QUEUE_SECRET;
    const suppliedSecret = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!secretsMatch(suppliedSecret, expectedSecret)) {
        return res.status(expectedSecret ? 403 : 503).json({ error: 'Release queue is not available' });
    }

    const commitSha = normalizeCommitSha(req.body?.commitSha);
    if (!commitSha) return res.status(400).json({ error: 'A full 40-character commitSha is required' });

    try {
        const runningSha = currentReleaseSha();
        const current = await ScheduledRelease.findOne({ key: 'production' }).lean();
        if (commitSha === runningSha || (
            commitSha === normalizeCommitSha(current?.deployedSha)
            && !current?.pendingSha
            && !current?.deployingSha
        )) {
            return res.json({ accepted: false, reason: 'already_deployed', commitSha });
        }
        if (commitSha === normalizeCommitSha(current?.pendingSha)) {
            return res.json({ accepted: false, reason: 'already_pending', commitSha });
        }

        const deploying = [RELEASE_PHASES.RESETTING, RELEASE_PHASES.DEPLOYING].includes(current?.phase);
        await ScheduledRelease.findOneAndUpdate(
            { key: 'production' },
            { $set: {
                pendingSha: commitSha,
                pendingAt: new Date(),
                ...(!deploying ? { phase: RELEASE_PHASES.PENDING, lastError: null } : {}),
            } },
            { upsert: true, setDefaultsOnInsert: true },
        );
        if (!deploying) releasePhase = RELEASE_PHASES.PENDING;
        console.log(`[Release] Queued ${commitSha} for the next scheduled arena reset.`);
        return res.status(202).json({ accepted: true, commitSha, deployAt: 'next_scheduled_reset' });
    } catch (error) {
        console.error('[Release] Queue update failed:', error.message);
        return res.status(500).json({ error: 'Could not queue release' });
    }
});

// Hälso-check för att se om servern är vaken
app.get('/', (req, res) => {
    console.log("Health check requested at " + new Date().toISOString());
    res.send('<html><body style="font-family:sans-serif;background:#0a0a0c;color:white;text-align:center;padding-top:100px;"><h1>Arenifi Engine v2.0 🎮</h1><p style="color:#8b5cf6;font-size:1.5rem;">Status: Online</p><p>Multiplayer game services are ready.</p></body></html>');
});

async function verifyAccountToken(token, { includeUser = false } = {}) {
    const decoded = jwt.verify(token, JWT_SECRET);
    const query = User.findById(decoded.id);
    const account = includeUser ? await query : await query.select('authVersion username').lean();
    if (!account) {
        const err = new Error('Account no longer exists');
        err.name = 'AccountNotFoundError';
        throw err;
    }
    if (Number(decoded.authVersion || 0) !== Number(account.authVersion || 0)) {
        const err = new Error('Session was revoked');
        err.name = 'SessionRevokedError';
        throw err;
    }
    return { ...decoded, username: account.username, ...(includeUser ? { account } : {}) };
}

function isAdminUserRecord(user) {
    if (!user) return false;
    const configuredId = String(process.env.ADMIN_USER_ID || '').trim();
    if (configuredId) return String(user._id) === configuredId;
    return !!(process.env.ADMIN_USERNAME && user.username === process.env.ADMIN_USERNAME);
}

const authenticateToken = async (req, res, next) => {
    applyCorsHeaders(req, res);
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'No token provided' });

    try {
        req.user = await verifyAccountToken(token);
        next();
    } catch (err) {
        const expired = err.name === 'TokenExpiredError';
        const revoked = err.name === 'SessionRevokedError' || err.name === 'AccountNotFoundError';
        return res.status(403).json({
            message: expired ? 'Session expired — please log in again' : revoked ? 'Session revoked — please log in again' : 'Invalid token',
            expired,
            revoked,
        });
    }
};

async function ensureUserDepositWallet(user) {
    if (user.depositAddress && user.depositSecret) return user;
    const keypair = solanaWeb3.Keypair.generate();
    user.depositAddress = keypair.publicKey.toBase58();
    user.depositSecret = encryptWalletSecret(keypair.secretKey);
    await user.save();
    console.log(`🔑 Created deposit wallet for ${user.username}`);
    return user;
}

const clashPayments = !DEV_FREE_PLAY ? createClashPaidRuntime({ env: process.env, rpc: connection, getSolPrice: getLiveSolPrice, walletFor: async id => {
    const user = await User.findById(id).select('depositAddress depositSecret').lean();
    if (!user?.depositAddress || !user.depositSecret) return null;
    const signer = solanaWeb3.Keypair.fromSecretKey(decryptWalletSecret(user.depositSecret));
    return signer.publicKey.toBase58() === user.depositAddress ? signer : null;
} }) : null;
const externalGames = createExternalGames({ connection: mongoose.connection, User, isAdmin: isAdminUserRecord, payments: clashPayments });
externalGames.registerRoutes(app, { authenticateToken, rateLimit: sensitiveRateLimit });
if (externalGames.policy.enabled || clashPayments) {
    let lastWorkerWarning = 0;
    setInterval(() => externalGames.tick().catch(() => {
        if (Date.now() - lastWorkerWarning >= 60_000) {
            lastWorkerWarning = Date.now();
            console.warn('[External Games] Worker temporarily unavailable; check MongoDB transaction and index support.');
        }
    }), 4000).unref();
}

app.get('/api/me', authenticateToken, async (req, res) => {
    try {
        let user = await User.findById(req.user.id).select('-password');
        if (!user) return res.status(404).json({ message: "Användare hittades ej" });
        user = await ensureUserDepositWallet(user);
        user = await ensureFreeTicketChallengeState(user);

        let solOnChain = Number(user.balance) || 0;
        if (user.depositAddress && !DEV_FREE_PLAY) {
            try {
                const pubKey = new solanaWeb3.PublicKey(user.depositAddress);
                const previousBalance = Number(user.balance) || 0;
                const balanceState = await getBalanceStateWithFallback(pubKey, {
                    maxAgeMs: ACCOUNT_BALANCE_RPC_CACHE_MS,
                });
                const rpcBalance = balanceState.lamports / solanaWeb3.LAMPORTS_PER_SOL;

                // A cached pre-transaction value must never overwrite a newer balance
                // already persisted by a join, cashout, swap, or withdrawal.
                solOnChain = balanceState.fromCache
                    && Math.abs(previousBalance - rpcBalance) > 0.000000001
                    ? previousBalance
                    : rpcBalance;

                if (!balanceState.fromCache) {
                    const balanceChanged = Math.abs(previousBalance - rpcBalance) > 0.000000001;
                    const balanceIncreased = rpcBalance > previousBalance + 0.000000001;
                    if (balanceChanged) {
                        user.balance = rpcBalance;
                        await user.save();
                    }
                    // Transaction-history calls are expensive. Scan only for a possible
                    // incoming deposit or the account's one-time bounded backfill.
                    if (balanceIncreased || !user.depositHistoryBackfilledAt) {
                        queueRecentDepositSourceCapture(user, pubKey);
                    }
                }
            } catch (error) {
                console.error('Sync error in /api/me:', error.message);
                solOnChain = Number(user.balance) || 0;
            }
        }
        const userObj = user.toObject();
        delete userObj.depositSecret;
        // Lägg till onChainBalance för frontend att visa, men ändra INTE DB-balansen här
        userObj.onChainBalance = solOnChain;

        // Map the internal raw SOL balance to what the frontend expects
        const realBalanceSol = user.balance;
        const realBalanceUsd = realBalanceSol * SOL_PRICE_USD;
        const hasVisualOverride = Number.isFinite(user.visualBalanceOverrideUsd);
        userObj.realBalanceSol = realBalanceSol;
        userObj.realBalanceUsd = realBalanceUsd;
        userObj.visualBalanceOverrideUsd = hasVisualOverride ? user.visualBalanceOverrideUsd : null;
        userObj.balanceUsd = hasVisualOverride ? user.visualBalanceOverrideUsd : realBalanceUsd;
        userObj.balanceSol = hasVisualOverride ? userObj.balanceUsd / SOL_PRICE_USD : realBalanceSol;
        userObj.solPrice = SOL_PRICE_USD;
        userObj.liveSolPrice = getLiveSolPrice();
        userObj.personalFreePlay = await isPersonalFreePlayUser(user);
        userObj.freePlay = DEV_FREE_PLAY || userObj.personalFreePlay;
        userObj.isAdmin = isAdminUserRecord(user);
        userObj.rewardCreditPayouts = await credits.enabled(user);
        if (await externalGames.hasAccess(String(user._id), userObj.isAdmin).catch(() => false)) {
            userObj.externalGamesAccess = true;
            if (externalGames.policy.publicDemo) userObj.externalGamesPublicDemo = true;
        }
        const affiliateStatus = await getAffiliateStatus(user);
        userObj.affiliateActive = affiliateStatus.active;
        userObj.affiliateRewardsAvailable = affiliateStatus.hasRewards;
        userObj.permanentRewards = serializePermanentRewards(userObj);
        userObj.starterRewardRequirements = getStarterRewardFundingRequirements(userObj.sponsoredRewardsBalance);
        userObj.starterRewardPotentialUsd = Math.max(0, Number(userObj.sponsoredRewardsBalance) || 0);
        userObj.starterRewardOwedUsd = getStarterRewardLiabilityUsd(userObj);
        Object.assign(userObj, serializeEmailVerification(user));

        res.json(userObj);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/email-change/start', sensitiveRateLimit({ limit: 5, windowMs: 60 * 60_000 }), authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'Account not found' });
        res.json(await emailVerificationService.startChange(user, req.body?.email));
    } catch (error) { sendEmailVerificationError(res, error); }
});

app.post('/api/email-change/confirm', sensitiveRateLimit({ limit: 20, windowMs: 15 * 60_000 }), async (req, res) => {
    try {
        res.json(await emailVerificationService.confirmChange(req.body?.token, req.body?.stage));
    } catch (error) { sendEmailVerificationError(res, error); }
});

app.post('/api/email-verification/start', sensitiveRateLimit({ limit: 5, windowMs: 60 * 60_000 }), authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id)
            .select('+emailVerificationLastSentAt +emailVerificationTokenHash +emailVerificationExpiresAt');
        if (!user) return res.status(404).json({ message: 'Account not found' });
        const result = await emailVerificationService.start(user, req.body?.email);
        return res.json({ success: true, ...result });
    } catch (error) {
        console.error('[Email Verification] Send failed:', error.message);
        return sendEmailVerificationError(res, error);
    }
});

app.post('/api/email-verification/confirm', sensitiveRateLimit({ limit: 20, windowMs: 15 * 60_000 }), async (req, res) => {
    try {
        const user = await emailVerificationService.confirm(req.body?.token);
        return res.json({
            success: true,
            message: 'Email verified successfully.',
            ...serializeEmailVerification(user),
        });
    } catch (error) {
        return sendEmailVerificationError(res, error);
    }
});

app.post('/api/bug-reports', sensitiveRateLimit({ limit: 5, windowMs: 10 * 60_000 }), authenticateToken, async (req, res) => {
    try {
        const message = String(req.body?.message || '').trim();
        const page = String(req.body?.page || '/pre-game').trim().slice(0, 240);
        const gamemode = String(req.body?.gamemode || '').trim().slice(0, 80);
        if (message.length < 3) return res.status(400).json({ message: 'Describe the bug in at least 3 characters.' });
        if (message.length > 2000) return res.status(400).json({ message: 'Bug reports can contain at most 2000 characters.' });

        const reporter = await User.findById(req.user.id).select('username').lean();
        if (!reporter) return res.status(404).json({ message: 'Account not found.' });

        const report = await BugReport.create({
            userId: reporter._id,
            username: reporter.username,
            message,
            page,
            gamemode,
        });
        return res.status(201).json({ success: true, reportId: report._id });
    } catch (err) {
        console.error('Create bug report error:', err);
        return res.status(500).json({ message: 'Could not submit the bug report.' });
    }
});

app.get('/api/bug-reports/resolved-notifications', authenticateToken, async (req, res) => {
    try {
        const reports = await BugReport.find({
            userId: req.user.id,
            status: 'resolved',
            resolvedNotificationAt: { $ne: null },
            resolvedNotificationReadAt: null,
        })
            .sort({ resolvedNotificationAt: 1 })
            .limit(20)
            .select('_id message page gamemode resolvedAt resolutionMessage resolvedNotificationAt')
            .lean();
        return res.json({
            notifications: reports.map(report => ({
                id: report._id,
                message: report.message,
                page: report.page,
                gamemode: report.gamemode,
                resolvedAt: report.resolvedAt,
                resolutionMessage: report.resolutionMessage || '',
            })),
        });
    } catch (err) {
        console.error('Load resolved bug notifications error:', err);
        return res.status(500).json({ message: 'Could not load bug report notifications.' });
    }
});

app.post('/api/bug-reports/:reportId/resolution-read', authenticateToken, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.reportId)) return res.status(400).json({ message: 'Invalid bug report id.' });
        const report = await BugReport.findOneAndUpdate(
            {
                _id: req.params.reportId,
                userId: req.user.id,
                status: 'resolved',
                resolvedNotificationAt: { $ne: null },
            },
            { $set: { resolvedNotificationReadAt: new Date() } },
            { new: true },
        ).select('_id').lean();
        if (!report) return res.status(404).json({ message: 'Bug report notification not found.' });
        return res.json({ success: true });
    } catch (err) {
        console.error('Read bug notification error:', err);
        return res.status(500).json({ message: 'Could not dismiss the notification.' });
    }
});

app.get('/api/affiliate/dashboard', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found' });
        return res.json(await getAffiliateDashboard(user, { baseUrl: PUBLIC_FRONTEND_URL }));
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.get('/api/affiliate/commissions', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found' });
        return res.json(await getAffiliateCommissionHistory(user, {
            limit: req.query.limit,
            before: req.query.before,
        }));
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.get('/api/affiliate/payouts', authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found' });
        return res.json(await getAffiliatePayoutHistory(user));
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.post('/api/affiliate/enable', sensitiveRateLimit({ limit: 10, windowMs: 60_000 }), authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found' });
        const profile = await activateAffiliateProfile(user);
        return res.json({
            enabled: profile.enabled,
            active: !!profile.activatedAt && profile.enabled && !profile.suspendedAt,
            referralCode: profile.referralCode,
            activatedAt: profile.activatedAt,
        });
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.post('/api/affiliate/payouts', sensitiveRateLimit({ limit: 5, windowMs: 60 * 60_000 }), authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found' });
        const payout = await requestAffiliatePayout(user);
        return res.status(201).json({ payout });
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.post('/api/update-profile', sensitiveRateLimit({ limit: 20, windowMs: 60 * 60_000 }), authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ message: 'User not found' });

        const { username, walletAddress } = req.body;
        let changed = false;

        if (username !== undefined && username !== user.username) {
            requireVerifiedEmail(user);
            const trimmed = String(username).trim();
            if (trimmed.length < 3 || trimmed.length > 20) {
                return res.status(400).json({ message: 'Username must be 3–20 characters' });
            }
            if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) {
                return res.status(400).json({ message: 'Username can only contain letters, numbers, and underscores' });
            }
            const taken = await User.findOne({ username: trimmed, _id: { $ne: user._id } });
            if (taken) return res.status(400).json({ message: 'Username already taken' });
            user.username = trimmed;
            changed = true;
        }

        if (walletAddress !== undefined && walletAddress !== (user.walletAddress || '')) {
            const trimmed = String(walletAddress).trim();
            if (trimmed && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed)) {
                return res.status(400).json({ message: 'Invalid Solana wallet address' });
            }
            user.walletAddress = trimmed || undefined;
            changed = true;
        }

        if (!changed) {
            return res.status(400).json({ message: 'No changes to save' });
        }

        await user.save();
        if (walletAddress !== undefined) {
            await scanAffiliateWalletRisk(user).catch(error => {
                console.error('[Affiliate Risk] Wallet scan failed:', error.message);
            });
        }

        const userObj = user.toObject();
        delete userObj.password;
        delete userObj.depositSecret;
        userObj.balanceSol = user.balance;
        userObj.balanceUsd = user.balance * SOL_PRICE_USD;
        userObj.solPrice = SOL_PRICE_USD;
        userObj.liveSolPrice = getLiveSolPrice();
        userObj.personalFreePlay = await isPersonalFreePlayUser(user);
        userObj.freePlay = DEV_FREE_PLAY || userObj.personalFreePlay;
        Object.assign(userObj, serializeEmailVerification(user));

        res.json({ user: userObj });
    } catch (err) {
        if (err.code === 11000) {
            return res.status(400).json({ message: 'Username already taken' });
        }
        if (err.code === 'EMAIL_VERIFICATION_REQUIRED') return sendEmailVerificationError(res, err);
        res.status(err.status || 500).json({ message: err.status ? err.message : 'Could not update profile', code: err.code || null });
    }
});

// --- ADMIN MIDDLEWARE ---
const authenticateAdmin = (req, res, next) => {
    authenticateToken(req, res, async () => {
        try {
            const user = await User.findById(req.user.id);
            // Replace with your actual owner/admin identification logic
            if (isAdminUserRecord(user)) {
                req.adminUser = user;
                next();
            } else {
                res.status(403).json({ message: "Admin access required" });
            }
        } catch (err) { res.sendStatus(500); }
    });
};
app.get('/api/admin/affiliates', authenticateAdmin, async (req, res) => {
    try {
        return res.json(await getAdminAffiliateOverview());
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.patch('/api/admin/affiliates/:profileId', authenticateAdmin, async (req, res) => {
    try {
        const profile = await updateAffiliateProfileAdmin(req.params.profileId, {
            tierKey: req.body?.tierKey,
            suspended: req.body?.suspended,
            reason: req.body?.reason,
            internalNotes: req.body?.internalNotes,
            adminUserId: req.adminUser._id,
        });
        return res.json({ profile });
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.post('/api/admin/affiliate-commissions/:commissionId/reverse', authenticateAdmin, async (req, res) => {
    try {
        const commission = await reverseAffiliateCommission(req.params.commissionId, {
            adminUserId: req.adminUser._id,
            reason: req.body?.reason,
        });
        return res.json({ commission });
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.post('/api/admin/affiliate-risk-flags/:flagId/resolve', authenticateAdmin, async (req, res) => {
    try {
        const flag = await resolveAffiliateRiskFlag(req.params.flagId, {
            status: req.body?.status,
            notes: req.body?.notes,
            adminUserId: req.adminUser._id,
        });
        return res.json({ flag });
    } catch (error) {
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

app.post('/api/admin/affiliate-payouts/:payoutId/action', authenticateAdmin, async (req, res) => {
    const action = String(req.body?.action || '');
    let payout = null;
    let preparedSignature = null;
    try {
        if (action === 'reject') {
            const payout = await rejectAffiliatePayout(req.params.payoutId, {
                adminUserId: req.adminUser._id,
                reason: req.body?.reason,
            });
            return res.json({ payout });
        }
        if (action !== 'approve') return res.status(400).json({ message: 'Action must be approve or reject' });
        if (!REWARD_WALLET_ADDRESS || !REWARD_WALLET_SECRET) {
            return res.status(503).json({ message: 'Reward wallet is not configured; payout was not started' });
        }

        payout = await beginAffiliatePayout(req.params.payoutId, req.adminUser._id);
        if (payout.status === 'completed') return res.json({ payout });

        const rewardKeypair = solanaWeb3.Keypair.fromSecretKey(
            Uint8Array.from(Buffer.from(REWARD_WALLET_SECRET, 'hex'))
        );
        if (rewardKeypair.publicKey.toBase58() !== REWARD_WALLET_ADDRESS) {
            throw new Error('Reward wallet address does not match configured secret');
        }
        const payoutSolPriceUsd = payout.signature && payout.solPriceUsd
            ? payout.solPriceUsd
            : await getSettlementSolPrice();
        const lamports = payout.signature && payout.solAmount
            ? Math.round(payout.solAmount * solanaWeb3.LAMPORTS_PER_SOL)
            : Math.round(
                (microsToUsd(payout.amountUsdMicros) / payoutSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL
            );
        if (lamports <= 0) return res.status(400).json({ message: 'Payout rounds to zero lamports' });

        const payment = await rewardWalletOperations.run(async () => {
            let signature = payout.signature;
            let latest = payout.blockhash && payout.lastValidBlockHeight
                ? { blockhash: payout.blockhash, lastValidBlockHeight: payout.lastValidBlockHeight }
                : null;
            if (signature) {
                const snapshot = await getSettlementChainSnapshot(signature, payout.lastValidBlockHeight);
                const state = classifySettlement({
                    signatureStatus: snapshot.signatureStatus,
                    currentBlockHeight: snapshot.currentBlockHeight,
                    lastValidBlockHeight: payout.lastValidBlockHeight,
                    updatedAt: payout.broadcastAt || payout.updatedAt,
                });
                if (state === 'confirmed') return { signature, confirmed: true };
                if (state === 'pending') return { signature, processing: true };
                await AffiliatePayout.updateOne(
                    { _id: payout._id, status: 'processing', signature },
                    { $set: {
                        status: 'requested',
                        signature: null,
                        solAmount: null,
                        solPriceUsd: null,
                        blockhash: null,
                        lastValidBlockHeight: null,
                        broadcastAt: null,
                        error: `Prior transaction ${state}; ready for safe retry`,
                    } },
                );
                const error = new Error(`Prior affiliate payment ${state}; click approve again to retry safely`);
                error.status = 409;
                throw error;
            }

            // If the room reset has not swept the newly reserved fee yet, move
            // only protected liquidity from House Wallet before paying.
            await ensureRewardWalletLiquidity(lamports, payoutSolPriceUsd);
            const [rewardBalance, rentMinimum] = await Promise.all([
                connection.getBalance(rewardKeypair.publicKey),
                getSystemAccountRentLamports(),
            ]);
            const feeBuffer = 20_000;
            if (rewardBalance < lamports + feeBuffer) {
                const error = new Error('Reward wallet lacks affiliate payout liquidity; add SOL to the Reward Wallet and retry');
                error.status = 409;
                throw error;
            }
            const destination = new solanaWeb3.PublicKey(payout.destinationWallet);
            const destinationBalance = await connection.getBalance(destination);
            if (destinationBalance + lamports < rentMinimum) {
                const error = new Error('Affiliate payout is below the rent minimum for the empty destination wallet');
                error.status = 409;
                throw error;
            }

            latest = await connection.getLatestBlockhash('confirmed');
            const transaction = new solanaWeb3.Transaction({
                feePayer: rewardKeypair.publicKey,
                recentBlockhash: latest.blockhash,
            }).add(solanaWeb3.SystemProgram.transfer({
                fromPubkey: rewardKeypair.publicKey,
                toPubkey: destination,
                lamports,
            }));
            transaction.sign(rewardKeypair);
            signature = bs58.encode(transaction.signature);
            preparedSignature = signature;
            const stored = await AffiliatePayout.updateOne(
                { _id: payout._id, status: 'processing', signature: null },
                { $set: {
                    signature,
                    solAmount: lamports / solanaWeb3.LAMPORTS_PER_SOL,
                    solPriceUsd: payoutSolPriceUsd,
                    blockhash: latest.blockhash,
                    lastValidBlockHeight: latest.lastValidBlockHeight,
                    broadcastAt: new Date(),
                    error: null,
                } },
            );
            if (!stored.modifiedCount) throw new Error('Affiliate payout changed before broadcast');
            try {
                const submitted = await connection.sendRawTransaction(transaction.serialize(), {
                    skipPreflight: false,
                    maxRetries: 3,
                });
                if (submitted !== signature) throw new Error('Affiliate payout signature mismatch');
                const confirmation = await connection.confirmTransaction({
                    signature,
                    blockhash: latest.blockhash,
                    lastValidBlockHeight: latest.lastValidBlockHeight,
                }, 'confirmed');
                if (confirmation.value.err) {
                    const error = new Error('Affiliate payout transaction failed on-chain');
                    error.onChainFailed = true;
                    throw error;
                }
                return { signature, confirmed: true };
            } catch (error) {
                if (!error.onChainFailed) return { signature, processing: true };
                throw error;
            }
        });
        if (payment.processing) {
            return res.status(202).json({
                processing: true,
                signature: payment.signature,
                message: 'Affiliate payment is being reconciled automatically.',
            });
        }
        const signature = payment.signature;
        payout = await completeAffiliatePayout(payout._id, {
            adminUserId: req.adminUser._id,
            signature,
            solAmount: lamports / solanaWeb3.LAMPORTS_PER_SOL,
            solPriceUsd: payoutSolPriceUsd,
        });
        await logAffiliatePayoutTransaction(payout).catch(error => {
            console.error('[Affiliate Payout] Audit log failed:', error.message);
        });
        return res.json({ payout });
    } catch (error) {
        if (payout?._id && !preparedSignature && !payout.signature) {
            await AffiliatePayout.updateOne(
                { _id: payout._id, status: 'processing', signature: null },
                { $set: { status: 'requested', error: String(error.message || error).slice(0, 500) } },
            ).catch(() => {});
        }
        await logSolanaTransactionError('[Affiliate Payout] Approval failed:', error);
        return res.status(error.status || 500).json({ message: error.message, code: error.code });
    }
});

function optionalAuthenticatedUserId(req) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) return null;
    try {
        return jwt.verify(token, JWT_SECRET)?.id || null;
    } catch {
        return null;
    }
}

async function activateTournament(tournamentId, { forceNow = false } = {}) {
    const now = new Date();
    const update = {
        $set: {
            status: 'live',
            startedAt: now,
            roomId: `tournament-${tournamentId}`,
            ...(forceNow ? {
                startAt: now,
                endAt: new Date(now.getTime() + TOURNAMENT_DURATION_MS),
            } : {}),
        },
    };
    const tournament = await Tournament.findOneAndUpdate(
        { _id: tournamentId, status: 'scheduled' },
        update,
        { new: true },
    );
    if (!tournament) return Tournament.findById(tournamentId);
    createTournamentArenaRoom(tournament);
    console.log(`[Tournament] ${tournament.name} is live until ${tournament.endAt.toISOString()}`);
    return tournament;
}

async function settleTournament(tournamentId) {
    let tournament = await Tournament.findOneAndUpdate(
        { _id: tournamentId, status: 'live' },
        { $set: { status: 'settling' } },
        { new: true },
    );
    if (!tournament) tournament = await Tournament.findOne({ _id: tournamentId, status: 'settling' });
    if (!tournament) return null;

    const room = getTournamentRoom(tournament._id);
    if (room) {
        const tournamentSocketIds = new Set([
            ...room.players.filter(player => !player.isBot).map(player => player.id),
            ...(room.spectators || []).map(spectator => spectator.id),
            ...(room.agarSpectators || []).map(spectator => spectator.id),
        ].filter(Boolean));
        for (const socketId of tournamentSocketIds) {
            io.to(socketId).emit('tournamentEnded', {
                tournamentId: tournament._id.toString(),
                name: tournament.name,
            });
        }
        room.players = [];
        room.bots = [];
        room.slitherBots = [];
        room.slitherFood = [];
        room.spectators = [];
        room.agarSpectators = [];
        room.isResetting = true;
        tournamentRooms.delete(tournament._id.toString());
    }

    const ranked = [...tournament.participants].sort((a, b) => {
        const diff = (b.tournamentBalanceUsd || 0) - (a.tournamentBalanceUsd || 0);
        if (Math.abs(diff) > 1e-9) return diff;
        const aTime = a.lastCashoutAt ? a.lastCashoutAt.getTime() : Number.MAX_SAFE_INTEGER;
        const bTime = b.lastCashoutAt ? b.lastCashoutAt.getTime() : Number.MAX_SAFE_INTEGER;
        if (aTime !== bTime) return aTime - bTime;
        return a.username.localeCompare(b.username);
    });
    const prizes = calculateTournamentPrizes(
        ranked,
        tournament.totalEntryFeesUsd,
        tournament.totalCollectedLamports,
    );
    const prizesByUser = new Map(prizes.map(prize => [prize.userId.toString(), prize]));

    for (let index = 0; index < ranked.length; index++) {
        const participant = ranked[index];
        const prize = prizesByUser.get(participant.userId.toString());
        participant.placement = index + 1;
        participant.winningsUsd = prize?.winningsUsd || 0;
        participant.winningsLamports = prize?.winningsLamports || 0;

        if (!prize || prize.winningsLamports <= 0) continue;
        const creditId = `tournament:${tournament._id}:${participant.userId}`;
        await User.updateOne(
            { _id: participant.userId, tournamentRewardCreditIds: { $ne: creditId } },
            {
                $inc: {
                    tournamentRewardsBalance: prize.winningsUsd,
                    tournamentRewardsLamports: prize.winningsLamports,
                },
                $addToSet: { tournamentRewardCreditIds: creditId },
            },
        );
        participant.rewardCredited = true;

        await Transaction.findOneAndUpdate(
            { 'meta.event': 'tournament_reward', 'meta.creditId': creditId },
            {
                $setOnInsert: {
                    userId: participant.userId,
                    type: 'game',
                    amount: prize.winningsUsd,
                    currency: 'USD',
                    meta: {
                        event: 'tournament_reward',
                        reason: 'Tournament Prize',
                        tournamentId: tournament._id.toString(),
                        tournamentName: tournament.name,
                        placement: prize.placement,
                        amountUsd: prize.winningsUsd,
                        lamports: prize.winningsLamports,
                        creditId,
                    },
                    status: 'confirmed',
                },
            },
            { upsert: true, new: true },
        );
    }

    tournament.participants = ranked;
    tournament.status = 'ended';
    tournament.endedAt = new Date();
    tournament.displayUntil = new Date(Date.now() + TOURNAMENT_ENDED_VISIBLE_MS);
    await tournament.save();
    console.log(`[Tournament] ${tournament.name} settled with $${tournament.totalEntryFeesUsd.toFixed(2)} prize pot.`);
    return tournament;
}

async function advanceTournamentLifecycle() {
    if (mongoose.connection.readyState !== 1) return;
    const now = new Date();
    const scheduled = await Tournament.find({ status: 'scheduled', startAt: { $lte: now } }).select('_id').limit(20);
    for (const tournament of scheduled) await activateTournament(tournament._id);

    const ended = await Tournament.find({ status: 'live', endAt: { $lte: now } }).select('_id').limit(20);
    for (const tournament of ended) await settleTournament(tournament._id);

    const interrupted = await Tournament.find({ status: 'settling' }).select('_id').limit(20);
    for (const tournament of interrupted) await settleTournament(tournament._id);
}

setInterval(() => {
    advanceTournamentLifecycle().catch(err => console.error('Tournament lifecycle error:', err));
}, 5_000);

app.get('/api/tournaments', async (req, res) => {
    try {
        await advanceTournamentLifecycle();
        const userId = optionalAuthenticatedUserId(req);
        const now = new Date();
        const tournaments = await Tournament.find({
            $or: [
                { status: { $in: ['scheduled', 'live'] } },
                { status: 'ended', displayUntil: { $gt: now } },
            ],
        }).sort({ status: 1, startAt: 1 }).lean();
        res.json({ tournaments: tournaments.map(t => serializeTournament(t, userId)), serverTime: now });
    } catch (err) {
        console.error('Tournament list error:', err);
        res.status(500).json({ error: 'Unable to load tournaments' });
    }
});

app.get('/api/tournaments/:tournamentId', async (req, res) => {
    try {
        await advanceTournamentLifecycle();
        const tournament = await Tournament.findById(req.params.tournamentId).lean();
        if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
        res.json({ tournament: serializeTournament(tournament, optionalAuthenticatedUserId(req)), serverTime: new Date() });
    } catch (err) {
        if (err.name === 'CastError') return res.status(404).json({ error: 'Tournament not found' });
        res.status(500).json({ error: 'Unable to load tournament' });
    }
});

app.get('/api/admin/tournaments', authenticateAdmin, async (req, res) => {
    await advanceTournamentLifecycle();
    const tournaments = await Tournament.find().sort({ startAt: -1 }).limit(100).lean();
    res.json({ tournaments: tournaments.map(t => serializeTournament(t)) });
});

app.post('/api/admin/tournaments', authenticateAdmin, async (req, res) => {
    try {
        const requestedType = String(req.body?.tournamentType || 'balance-grab');
        const format = getTournamentFormat(requestedType);
        if (format.id !== requestedType) return res.status(400).json({ error: 'Unknown tournament type' });
        const name = String(req.body?.name || format.name).trim();
        const startAt = new Date(req.body?.startAt);
        if (name.length < 3 || name.length > 60) return res.status(400).json({ error: 'Name must be 3-60 characters' });
        if (Number.isNaN(startAt.getTime())) return res.status(400).json({ error: 'Choose a valid start time' });
        if (startAt.getTime() < Date.now() - 5_000) return res.status(400).json({ error: 'Start time must be in the future' });

        const tournament = await Tournament.create({
            name,
            tournamentType: format.id,
            gameMode: format.gameMode,
            entryFeeUsd: format.entryFeeUsd,
            maxAttempts: format.maxAttempts,
            gameplayEntryFeeUsd: format.gameplayEntryFeeUsd,
            gameplayStartBalanceUsd: format.gameplayStartBalanceUsd,
            imageUrl: format.imageUrl,
            startAt,
            endAt: new Date(startAt.getTime() + TOURNAMENT_DURATION_MS),
            createdBy: req.user.id,
        });
        res.status(201).json({ tournament: serializeTournament(tournament, req.user.id) });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Unable to schedule tournament' });
    }
});

app.post('/api/admin/tournaments/:tournamentId/start', authenticateAdmin, async (req, res) => {
    try {
        const tournament = await activateTournament(req.params.tournamentId, { forceNow: true });
        if (!tournament || tournament.status !== 'live') return res.status(409).json({ error: 'Only scheduled tournaments can be started' });
        res.json({ tournament: serializeTournament(tournament) });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Unable to start tournament' });
    }
});

app.post('/api/admin/tournaments/:tournamentId/cancel', authenticateAdmin, async (req, res) => {
    try {
        const tournament = await Tournament.findOneAndUpdate(
            { _id: req.params.tournamentId, status: 'scheduled' },
            { $set: { status: 'cancelled' } },
            { new: true },
        );
        if (!tournament) return res.status(409).json({ error: 'Only scheduled tournaments can be cancelled' });
        res.json({ tournament: serializeTournament(tournament) });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Unable to cancel tournament' });
    }
});

app.post('/api/admin/tournaments/:tournamentId/end', authenticateAdmin, async (req, res) => {
    try {
        const current = await Tournament.findById(req.params.tournamentId).select('status');
        if (!current) return res.status(404).json({ error: 'Tournament not found' });
        if (current.status !== 'live') {
            return res.status(409).json({ error: 'Only live tournaments can be ended manually' });
        }

        const tournament = await settleTournament(current._id);
        if (!tournament) return res.status(409).json({ error: 'Tournament is no longer live' });
        res.json({ tournament: serializeTournament(tournament) });
    } catch (err) {
        if (err.name === 'CastError') return res.status(404).json({ error: 'Tournament not found' });
        res.status(500).json({ error: err.message || 'Unable to end tournament' });
    }
});


app.put('/api/admin/personal-free-play', authenticateAdmin, async (req, res) => {
    try {
        const enabled = req.body?.enabled === true;
        req.adminUser.personalFreePlay = enabled;
        await req.adminUser.save();
        res.json({ success: true, enabled, freePlay: DEV_FREE_PLAY || enabled });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Could not update personal free play' });
    }
});

// Public config (no auth) — frontend uses this for test-mode UI
app.get('/api/config', (req, res) => {
    res.json({
        freePlay: DEV_FREE_PLAY,
        entryFeeUsd: DEV_FREE_PLAY ? 0 : DEFAULT_ENTRY_FEE,
        entryFees: DEV_FREE_PLAY ? [0] : ALLOWED_ENTRY_FEES,
        defaultEntryFee: DEFAULT_ENTRY_FEE,
        brEntryFees: DEV_FREE_PLAY ? [0] : BR.entryFees,
        brDefaultEntryFee: BR.defaultEntryFee,
        brMinPlayers: BR.minPlayers,
        brMaxPlayers: BR.maxPlayers,
        competitiveEntryFees: DEV_FREE_PLAY ? [0] : COMPETITIVE_SLITHER_ENTRY_FEES,
        competitiveDefaultEntryFee: DEFAULT_COMPETITIVE_ENTRY_FEE,
        affiliate: getAffiliatePublicConfig(),
    });
});

app.get('/api/health', (req, res) => {
    res.json({ ok: true, freePlay: DEV_FREE_PLAY, uptime: process.uptime() });
});

// --- NYTT: Endpoint för att kolla om användaren är i ett game ---
app.get('/api/game-status', authenticateToken, (req, res) => {
    try {
        const arenaResetting = globalArenaResetting || rooms.some(r => r.isResetting)
            || competitiveSlitherRooms.some(r => r.isResetting)
            || survivRooms.some(r => r.isResetting);
        for (const room of rooms) {
            const player = room.players.find(
                p => p.mongoId && p.mongoId.toString() === req.user.id
            );
            if (player) {
                return res.json({
                    inGame: true,
                    mode: player.mode || 'agar',
                    balance: (player.mode === 'slither' || player.mode === 'agar' || !player.mode)
                        ? (player.dollarBalance ?? player.balance ?? null)
                        : (player.balance ?? null),
                    entryFeeUsd: player.entryFeeUsd ?? room.entryFeeUsd ?? DEFAULT_ENTRY_FEE,
                    disconnected: player.disconnected ?? false,
                    isResetting: arenaResetting,
                    battleRoyale: !!player.isBattleRoyale,
                    freeMode: !!player.personalFreePlay,
                });
            }
        }
        for (const room of competitiveSlitherRooms) {
            const player = room.players.find(
                p => p.mongoId && p.mongoId.toString() === req.user.id
            );
            if (player) {
                return res.json({
                    inGame: true,
                    mode: 'competitive-slither',
                    balance: player.dollarBalance ?? null,
                    entryFeeUsd: player.entryFeeUsd ?? room.entryFeeUsd ?? DEFAULT_COMPETITIVE_ENTRY_FEE,
                    disconnected: player.disconnected ?? false,
                    isResetting: arenaResetting,
                    battleRoyale: false,
                    competitiveSlither: true,
                    freeMode: !!player.personalFreePlay,
                });
            }
        }
        for (const room of survivRooms) {
            const player = room.players.find(
                p => p.mongoId && p.mongoId.toString() === req.user.id
            );
            if (player) {
                return res.json({
                    inGame: true,
                    mode: 'surviv',
                    balance: player.dollarBalance ?? null,
                    entryFeeUsd: player.entryFeeUsd ?? room.entryFeeUsd ?? DEFAULT_SURVIV_ENTRY_FEE,
                    disconnected: player.disconnected ?? false,
                    isResetting: arenaResetting,
                    battleRoyale: false,
                    surviv: true,
                    freeMode: !!player.personalFreePlay,
                });
            }
        }
        const brRoom = getBRMatchForMongo(req.user.id);
        if (brRoom) {
            const brPlayer = brRoom.players.find(p => p.mongoId?.toString() === req.user.id);
            if (brPlayer) {
                return res.json({
                    inGame: true,
                    mode: `br-${brRoom.variant}`,
                    balance: brPlayer.balance ?? null,
                    entryFeeUsd: brRoom.entryFeeUsd ?? BR.defaultEntryFee,
                    disconnected: brPlayer.disconnected ?? false,
                    isResetting: false,
                    battleRoyale: true,
                    brStatus: brRoom.status,
                });
            }
        }
        res.json({
            inGame: false,
            mode: null,
            balance: null,
            disconnected: false,
            isResetting: arenaResetting,
        });
    } catch (err) {
        res.status(500).json({ inGame: false });
    }
});

// --- NYTT: UTTAG (WITHDRAW) ---
async function prepareAccountWithdrawalTransaction({ userKeypair, destination, grossLamports, withdrawAll }) {
    const latestBlockhash = await connection.getLatestBlockhash('confirmed');
    const probe = new solanaWeb3.Transaction({
        feePayer: userKeypair.publicKey,
        blockhash: latestBlockhash.blockhash,
        lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
    }).add(
        solanaWeb3.SystemProgram.transfer({
            fromPubkey: userKeypair.publicKey,
            toPubkey: destination,
            lamports: Math.max(1, grossLamports),
        })
    );
    const feeResult = await connection.getFeeForMessage(probe.compileMessage(), 'confirmed');
    const feeLamports = feeResult.value;
    if (!Number.isSafeInteger(feeLamports) || feeLamports <= 0) {
        throw new Error('Could not calculate the Solana network fee');
    }

    const sendLamports = grossLamports - feeLamports;
    if (sendLamports > 0) {
        const transaction = new solanaWeb3.Transaction({
            feePayer: userKeypair.publicKey,
            blockhash: latestBlockhash.blockhash,
            lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
        }).add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: userKeypair.publicKey,
                toPubkey: destination,
                lamports: sendLamports,
            })
        );
        return {
            transaction,
            signers: [userKeypair],
            latestBlockhash,
            feeLamports,
            sendLamports,
            feePaidByUser: true,
        };
    }

    // Withdrawal fees are always paid by the user's account wallet and are
    // always deducted from the requested gross amount. The house never sponsors.
    const err = new Error(withdrawAll
        ? 'The full balance is too small to cover the Solana network fee. Deposit a little SOL first.'
        : 'Amount too small to cover network fees');
    err.status = 400;
    throw err;
}

async function getSettlementChainSnapshot(signature, lastValidBlockHeight = null) {
    let signatureStatus = null;
    let rpcChecked = false;
    for (const rpc of [connection, fallbackRpcConnection]) {
        if (signatureStatus) break;
        try {
            const result = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true });
            signatureStatus = result.value[0];
            rpcChecked = true;
        } catch (error) {
            console.warn('[Settlement] Signature status RPC failed:', error.message);
        }
    }
    let currentBlockHeight = null;
    if (!signatureStatus && lastValidBlockHeight != null) {
        for (const rpc of [connection, fallbackRpcConnection]) {
            try {
                currentBlockHeight = await rpc.getBlockHeight('confirmed');
                break;
            } catch (error) {
                console.warn('[Settlement] Block-height RPC failed:', error.message);
            }
        }
    }
    return { signatureStatus, rpcChecked, currentBlockHeight };
}

async function logAffiliatePayoutTransaction(payout) {
    return Transaction.findOneAndUpdate(
        { 'meta.event': 'affiliate_payout', 'meta.payoutId': payout._id },
        { $setOnInsert: {
            userId: payout.affiliateUserId,
            type: 'withdraw',
            amount: microsToUsd(payout.amountUsdMicros),
            currency: 'USD',
            meta: {
                event: 'affiliate_payout',
                reason: 'Affiliate Commission Payout',
                destination: payout.destinationWallet,
                from: REWARD_WALLET_ADDRESS,
                signature: payout.signature,
                payoutId: payout._id,
                solAmount: payout.solAmount,
                solPriceUsd: payout.solPriceUsd,
            },
            status: 'confirmed',
        } },
        { upsert: true, new: true },
    );
}

async function reconcileAffiliatePayouts() {
    if (mongoose.connection.readyState !== 1) return;
    const payouts = await AffiliatePayout.find({
        status: 'processing',
        signature: { $ne: null },
    }).sort({ updatedAt: 1 }).limit(50);
    for (const payout of payouts) {
        try {
            const snapshot = await getSettlementChainSnapshot(payout.signature, payout.lastValidBlockHeight);
            if (!snapshot.rpcChecked && snapshot.currentBlockHeight == null) continue;
            const state = classifySettlement({
                signatureStatus: snapshot.signatureStatus,
                currentBlockHeight: snapshot.currentBlockHeight,
                lastValidBlockHeight: payout.lastValidBlockHeight,
                updatedAt: payout.broadcastAt || payout.updatedAt,
            });
            if (state === 'confirmed') {
                const completed = await completeAffiliatePayout(payout._id, {
                    adminUserId: payout.reviewedBy,
                    signature: payout.signature,
                    solAmount: payout.solAmount,
                    solPriceUsd: payout.solPriceUsd,
                });
                await logAffiliatePayoutTransaction(completed).catch(error => {
                    console.error('[Affiliate Payout] Reconciled audit failed:', error.message);
                });
            } else if (['failed', 'expired'].includes(state)) {
                await AffiliatePayout.updateOne(
                    { _id: payout._id, status: 'processing', signature: payout.signature },
                    { $set: {
                        status: 'requested',
                        signature: null,
                        solAmount: null,
                        solPriceUsd: null,
                        blockhash: null,
                        lastValidBlockHeight: null,
                        broadcastAt: null,
                        error: `Transaction ${state}; safely released for retry`,
                    } },
                );
            }
        } catch (error) {
            console.error('[Affiliate Payout] Reconciliation failed:', payout._id, error.message);
        }
    }
}

async function reconcileAccountWithdrawalRecord(recordOrId) {
    const record = typeof recordOrId === 'object' && recordOrId?._id
        ? recordOrId
        : await Transaction.findById(recordOrId);
    if (!record || record.status !== 'pending' || record.meta?.event !== 'account_withdrawal') {
        return record?.status || 'missing';
    }
    const signature = record.meta?.signature;
    if (!signature) return 'pending';
    const snapshot = await getSettlementChainSnapshot(signature, record.meta?.lastValidBlockHeight);
    if (!snapshot.rpcChecked && snapshot.currentBlockHeight == null) return 'pending';
    const state = classifySettlement({
        signatureStatus: snapshot.signatureStatus,
        currentBlockHeight: snapshot.currentBlockHeight,
        lastValidBlockHeight: record.meta?.lastValidBlockHeight,
        updatedAt: record.createdAt,
        staleMs: Number(process.env.SOLANA_SETTLEMENT_STALE_MS) || DEFAULT_SETTLEMENT_STALE_MS,
    });
    if (state === 'confirmed') {
        await Transaction.updateOne(
            { _id: record._id, status: 'pending' },
            { $set: { status: 'confirmed', 'meta.confirmedByReconciler': true } },
        );
        if (record.meta?.walletOperationId && record.userId) {
            await releaseWalletOperation(record.userId, record.meta.walletOperationId).catch(() => {});
        }
        return 'confirmed';
    }
    if (!['failed', 'expired'].includes(state)) return 'pending';

    const reservedSol = Math.max(0, Number(record.meta?.reservedSol) || 0);
    if (reservedSol > 0 && record.userId) {
        await User.updateOne(
            { _id: record.userId, releasedWithdrawalIds: { $ne: record._id } },
            { $inc: { balance: reservedSol }, $addToSet: { releasedWithdrawalIds: record._id } },
        );
    }
    await Transaction.updateOne(
        { _id: record._id, status: 'pending' },
        { $set: {
            status: 'failed',
            'meta.releasedByReconciler': true,
            'meta.error': state === 'expired'
                ? 'Signed withdrawal expired before on-chain confirmation; reserved balance restored'
                : `Withdrawal failed on-chain: ${JSON.stringify(snapshot.signatureStatus?.err)}`,
        } },
    );
    if (record.meta?.walletOperationId && record.userId) {
        await releaseWalletOperation(record.userId, record.meta.walletOperationId).catch(() => {});
    }
    return state;
}

async function reconcilePendingAccountWithdrawals() {
    if (mongoose.connection.readyState !== 1) return;
    const records = await Transaction.find({
        status: 'pending',
        'meta.event': 'account_withdrawal',
        'meta.signature': { $ne: null },
    }).sort({ createdAt: 1 }).limit(50);
    for (const record of records) {
        await reconcileAccountWithdrawalRecord(record).catch(error => {
            console.error('[Withdrawal Reconciliation] Failed:', record._id, error.message);
        });
    }
}

async function executeAccountWithdrawal({ userId, amountUSD, destinationAddress, adminActorId = null, withdrawAll = false }) {
    const isMaxWithdrawal = withdrawAll === true;
    const amountUsdNumber = Number(amountUSD);
    if (!isMaxWithdrawal && (!Number.isFinite(amountUsdNumber) || amountUsdNumber <= 0 || amountUsdNumber > 1_000_000)) {
        const err = new Error('Withdrawal amount must be between $0 and $1,000,000');
        err.status = 400;
        throw err;
    }

    let destination;
    try {
        destination = new solanaWeb3.PublicKey(String(destinationAddress || '').trim());
    } catch {
        const err = new Error('Invalid Solana destination address');
        err.status = 400;
        throw err;
    }

    if (!acquireCashoutLock(userId)) {
        const err = new Error('A withdrawal or cashout is already processing for this account');
        err.status = 409;
        throw err;
    }

    let reserved = null;
    let reservedSol = 0;
    let record = null;
    let signature = null;
    const walletOperationId = `account_withdrawal:${randomBytes(16).toString('hex')}`;
    let walletOperationLocked = false;
    let keepWalletOperationLease = false;
    try {
        walletOperationLocked = await acquireWalletOperation(
            userId,
            'account_withdrawal',
            walletOperationId,
            180_000,
        );
        if (!walletOperationLocked) {
            const lockError = new Error('Another wallet operation is already processing for this account');
            lockError.status = 409;
            throw lockError;
        }
        const withdrawalSolPriceUsd = await getSettlementSolPrice();
        const currentUser = await User.findById(userId).select('balance');
        if (!currentUser) {
            const err = new Error('Account not found');
            err.status = 404;
            throw err;
        }
        reservedSol = isMaxWithdrawal
            ? Math.max(0, Number(currentUser.balance) || 0)
            : Math.round((amountUsdNumber / withdrawalSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL)
                / solanaWeb3.LAMPORTS_PER_SOL;
        if (!Number.isFinite(reservedSol) || reservedSol <= 0) {
            const err = new Error('Insufficient balance');
            err.status = 400;
            throw err;
        }
        reserved = await User.findOneAndUpdate(
            { _id: userId, balance: { $gte: reservedSol } },
            isMaxWithdrawal ? { $set: { balance: 0 } } : { $inc: { balance: -reservedSol } },
            { new: true },
        );
        if (!reserved) {
            const err = new Error('Insufficient balance');
            err.status = 400;
            throw err;
        }
        if (!reserved.depositSecret) {
            const err = new Error('Account wallet is not configured');
            err.status = 500;
            throw err;
        }

        const userKeypair = solanaWeb3.Keypair.fromSecretKey(
            decryptWalletSecret(reserved.depositSecret)
        );
        if (destination.equals(userKeypair.publicKey)) {
            const err = new Error('Withdrawal destination must be different from the account wallet');
            err.status = 400;
            throw err;
        }

        const grossLamports = isMaxWithdrawal
            ? await connection.getBalance(userKeypair.publicKey, 'confirmed')
            : Math.round(reservedSol * solanaWeb3.LAMPORTS_PER_SOL);
        if (!Number.isSafeInteger(grossLamports) || grossLamports < 0) {
            throw new Error('Invalid account wallet balance');
        }
        const grossSolAmount = grossLamports / solanaWeb3.LAMPORTS_PER_SOL;
        const effectiveAmountUsd = grossSolAmount * withdrawalSolPriceUsd;

        if (grossLamports === 0 && isMaxWithdrawal) {
            record = await Transaction.create({
                userId: reserved._id,
                type: 'withdraw',
                amount: 0,
                currency: 'SOL',
                meta: {
                    destination: destination.toBase58(),
                    solAmount: 0,
                    sentSolAmount: 0,
                    networkFeeSol: 0,
                    amountUsd: 0,
                    withdrawAll: true,
                    event: 'account_balance_reconciled_zero',
                    ...(adminActorId ? { adminActorId: String(adminActorId) } : {}),
                },
                status: 'confirmed',
            });
            return { success: true, newBalance: 0, signature: 'already_empty', amountUsd: reservedSol * withdrawalSolPriceUsd, solAmount: 0, sentSolAmount: 0, networkFeeSol: 0, withdrawAll: true };
        }

        const prepared = await prepareAccountWithdrawalTransaction({
            userKeypair,
            destination,
            grossLamports,
            withdrawAll: isMaxWithdrawal,
        });
        record = await Transaction.create({
            userId: reserved._id,
            type: 'withdraw',
            amount: grossSolAmount,
            currency: 'SOL',
            meta: {
                destination: destination.toBase58(),
                solAmount: grossSolAmount,
                sentSolAmount: prepared.sendLamports / solanaWeb3.LAMPORTS_PER_SOL,
                networkFeeSol: prepared.feeLamports / solanaWeb3.LAMPORTS_PER_SOL,
                amountUsd: effectiveAmountUsd,
                withdrawAll: isMaxWithdrawal,
                feePaidByUser: prepared.feePaidByUser,
                event: 'account_withdrawal',
                solPriceUsd: withdrawalSolPriceUsd,
                solPriceSource: SOL_PRICE_SOURCE,
                reservedSol,
                lastValidBlockHeight: prepared.latestBlockhash.lastValidBlockHeight,
                blockhash: prepared.latestBlockhash.blockhash,
                walletOperationId,
                ...(adminActorId ? { initiatedBy: 'admin', adminActorId: String(adminActorId) } : {}),
            },
            status: 'pending',
        });
        // Sign the exact message used for getFeeForMessage. Connection.sendTransaction
        // replaces the blockhash internally, which can make a full-balance sweep
        // use a fee from a different message and leave dust (or fail).
        prepared.transaction.sign(...prepared.signers);
        signature = bs58.encode(prepared.transaction.signature);
        const signatureStored = await Transaction.updateOne(
            { _id: record._id, status: 'pending', 'meta.signature': { $in: [null, signature] } },
            { $set: { 'meta.signature': signature, 'meta.broadcastPreparedAt': new Date().toISOString() } },
        );
        if (!signatureStored.matchedCount) throw new Error('Withdrawal audit record became unavailable before broadcast');
        const submittedSignature = await connection.sendRawTransaction(prepared.transaction.serialize(), { maxRetries: 3 });
        if (submittedSignature !== signature) throw new Error('Withdrawal transaction signature mismatch');
        const confirmation = await connection.confirmTransaction({
            signature,
            blockhash: prepared.latestBlockhash.blockhash,
            lastValidBlockHeight: prepared.latestBlockhash.lastValidBlockHeight,
        }, 'confirmed');
        if (confirmation.value.err) {
            const chainError = new Error(`Withdrawal failed on-chain: ${JSON.stringify(confirmation.value.err)}`);
            chainError.onChainFailed = true;
            throw chainError;
        }
        try {
            await Transaction.findByIdAndUpdate(record._id, {
                $set: { status: 'confirmed', 'meta.signature': signature },
            });
        } catch (recordErr) {
            console.error('Withdrawal confirmed but audit update failed:', recordErr.message);
        }
        return {
            success: true,
            newBalance: reserved.balance,
            signature,
            amountUsd: isMaxWithdrawal ? reservedSol * withdrawalSolPriceUsd : amountUsdNumber,
            solAmount: grossSolAmount,
            sentSolAmount: prepared.sendLamports / solanaWeb3.LAMPORTS_PER_SOL,
            networkFeeSol: prepared.feeLamports / solanaWeb3.LAMPORTS_PER_SOL,
            withdrawAll: isMaxWithdrawal,
        };
    } catch (err) {
        if ((!signature || err.onChainFailed) && reserved) {
            if (record) {
                await User.updateOne(
                    { _id: userId, releasedWithdrawalIds: { $ne: record._id } },
                    { $inc: { balance: reservedSol }, $addToSet: { releasedWithdrawalIds: record._id } },
                ).catch(() => { });
            } else {
                await User.findByIdAndUpdate(userId, { $inc: { balance: reservedSol } }).catch(() => { });
            }
            if (record) {
                await Transaction.findByIdAndUpdate(record._id, {
                    $set: { status: 'failed', 'meta.error': String(err.message || 'Withdrawal failed').slice(0, 300) },
                }).catch(() => { });
            }
        }
        if (signature && !err.onChainFailed && record) {
            const state = await reconcileAccountWithdrawalRecord(record._id).catch(() => 'pending');
            if (state === 'confirmed') {
                return {
                    success: true,
                    newBalance: reserved?.balance ?? 0,
                    signature,
                    amountUsd: Number(record.meta?.amountUsd) || 0,
                    solAmount: Number(record.meta?.solAmount) || 0,
                    sentSolAmount: Number(record.meta?.sentSolAmount) || 0,
                    networkFeeSol: Number(record.meta?.networkFeeSol) || 0,
                    withdrawAll: isMaxWithdrawal,
                };
            }
            if (state === 'pending') {
                keepWalletOperationLease = true;
                return {
                    success: false,
                    processing: true,
                    newBalance: reserved?.balance ?? 0,
                    signature,
                    message: 'Withdrawal was signed and is being reconciled automatically.',
                };
            }
        }
        throw err;
    } finally {
        if (walletOperationLocked && !keepWalletOperationLease) {
            await releaseWalletOperation(userId, walletOperationId).catch(() => {});
        }
        releaseCashoutLock(userId);
    }
}

app.post('/api/withdraw', sensitiveRateLimit({ limit: 10, windowMs: 15 * 60_000 }), authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('email emailVerifiedAt');
        if (!user) return res.status(404).json({ message: 'Account not found' });
        requireVerifiedEmail(user);
        const result = await executeAccountWithdrawal({
            userId: req.user.id,
            amountUSD: req.body?.amountUSD,
            destinationAddress: req.body?.destinationAddress,
            withdrawAll: req.body?.withdrawAll === true,
        });
        res.status(result.processing ? 202 : 200).json(result);
    } catch (err) {
        console.error('Withdraw Error:', err.message);
        if (err.code === 'EMAIL_VERIFICATION_REQUIRED') return sendEmailVerificationError(res, err);
        res.status(err.status || 500).json({ message: err.status ? err.message : 'Blockchain transaction failed', code: err.code || null });
    }
});

async function ensureRewardWalletLiquidity(requiredLamports, solPriceUsd) {
    // A reward top-up spends from the same house wallet as game cashouts.
    // Re-check every balance inside the queue so queued operations cannot make
    // this decision stale before the transfer is submitted.
    return houseWalletOperations.run(() => ensureRewardWalletLiquidityUnlocked(requiredLamports, solPriceUsd));
}

function getActiveMainHouseGameLiabilityUsd() {
    let total = 0;

    for (const room of rooms) {
        if (room.isFreeTicketRoom || room.isPersonalFreePlay || room.isSandbox || room.isTournament) continue;
        const snapshot = calculateNormalRoomValue(room);
        total += snapshot.playersUsd
            + snapshot.botsUsd
            + snapshot.agarFoodUsd
            + snapshot.slitherFoodUsd
            + snapshot.ejectedUsd
            + snapshot.boostPendingUsd
            + snapshot.foodPoolUsd
            + snapshot.aiBudgetUsd
            + snapshot.reservedCashoutUsd;
    }

    for (const room of competitiveSlitherRooms) {
        if (room.isPersonalFreePlay || room.isSandbox || room.isTournament) continue;
        total += (room.players || []).reduce((sum, player) => (
            sum + Math.max(0, Number(player?.dollarBalance ?? player?.balance) || 0)
        ), 0);
        total += (room.slitherFood || []).reduce((sum, food) => (
            sum + Math.max(0, Number(food?.dollarValue ?? food?.balance) || 0)
        ), 0);
    }

    for (const room of survivRooms) {
        if (room.isPersonalFreePlay || room.isSandbox || room.isTournament) continue;
        total += calculateSurvivRoomValue(room).liveLiabilityUsd;
    }

    return Math.max(0, total);
}

async function getPendingMainHouseSettlementLamports() {
    const pending = await Transaction.find({
        status: 'pending',
        'meta.settlementKind': { $in: ['game_cashout', 'entry_refund'] },
    }).select('meta.payoutLamports meta.refundLamports meta.lamports').lean();
    return pending.reduce((sum, record) => sum + Math.max(0, Math.floor(Number(
        record.meta?.payoutLamports
        ?? record.meta?.refundLamports
        ?? record.meta?.lamports
        ?? 0
    ) || 0)), 0);
}

async function ensureRewardWalletLiquidityUnlocked(requiredLamports, solPriceUsd) {
    if (!REWARD_WALLET_ADDRESS || !REWARD_WALLET_SECRET) {
        throw new Error('Reward wallet not configured');
    }
    const rewardPubKey = new solanaWeb3.PublicKey(REWARD_WALLET_ADDRESS);
    const feeBuffer = 15_000;
    const rewardBalance = await connection.getBalance(rewardPubKey);
    const shortfall = Math.max(0, requiredLamports + feeBuffer - rewardBalance);
    if (!shortfall) return;

    // A paid entry may already have reached House Wallet while its room value
    // is still being installed after RPC confirmation. Do not move House funds
    // during that short join window.
    if (joiningUsers.size > 0) {
        throw new Error('Reward reserve is awaiting active game entries; try again shortly');
    }

    if (!HOUSE_WALLET_ADDRESS || !HOUSE_WALLET_SECRET) {
        throw new Error('Reward wallet lacks liquidity');
    }
    const price = Number(solPriceUsd) || await getSettlementSolPrice();
    const pendingRewardUsd = getCachedPendingRewardUsd();
    const pendingRewardLamports = Math.ceil((pendingRewardUsd / price) * solanaWeb3.LAMPORTS_PER_SOL);
    const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
        Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex'))
    );
    const [houseBalance, pendingSettlementLamports] = await Promise.all([
        connection.getBalance(houseKeypair.publicKey),
        getPendingMainHouseSettlementLamports(),
    ]);
    const activeGameLiabilityUsd = getActiveMainHouseGameLiabilityUsd();
    const activeGameLiabilityLamports = Math.ceil(
        (activeGameLiabilityUsd / price) * solanaWeb3.LAMPORTS_PER_SOL,
    );
    const capacity = calculateRewardTopUpCapacity({
        houseLamports: houseBalance,
        pendingRewardLamports,
        activeGameLiabilityLamports,
        pendingSettlementLamports,
        feeBufferLamports: feeBuffer,
    });
    if (shortfall > capacity.topUpCapacityLamports) {
        console.warn(
            `[Reward Liquidity] Top-up blocked: ${shortfall} lamports requested, `
            + `${capacity.protectedLamports} protected for live games/pending cashouts, `
            + `${capacity.topUpCapacityLamports} safely available.`,
        );
        throw new Error('Reward reserve is awaiting arena settlement; active game and cashout funds are protected');
    }
    if (houseBalance < shortfall + feeBuffer) throw new Error('Reward and house wallets lack liquidity');

    const topUpTx = new solanaWeb3.Transaction().add(
        solanaWeb3.SystemProgram.transfer({
            fromPubkey: houseKeypair.publicKey,
            toPubkey: rewardPubKey,
            lamports: shortfall,
        })
    );
    await solanaWeb3.sendAndConfirmTransaction(connection, topUpTx, [houseKeypair]);
    const topUpUsd = (shortfall / solanaWeb3.LAMPORTS_PER_SOL) * price;
    await recordRewardWalletTopUpUsd(topUpUsd, Math.min(pendingRewardUsd, topUpUsd));
}


async function getRewardWalletLiabilityUsd() {
    const [users, affiliateLiabilityUsdMicros] = await Promise.all([
        User.find({}).select([
        'sponsoredRewardsBalance', 'fundedRewardsUsd',
        'sponsoredRewardsCompleted', 'sponsoredRewardsUnlocked',
        'permanentRewardsBalanceUsdMicros', 'permanentRewardProgressEarnedUsdMicros',
        'rentFallbackBalanceUsd', 'rewardClaimReservedUsd',
        ].join(' ')).lean(),
        getOutstandingAffiliateLiabilityUsdMicros(),
    ]);
    const playerLiabilityUsd = users.reduce((total, user) => Math.max(0,
        total
        + getStarterRewardLiabilityUsd(user)
        + ((Number(user.permanentRewardsBalanceUsdMicros) || 0) / 1_000_000)
        + permanentProgressReserveUsd(user.permanentRewardProgressEarnedUsdMicros)
        + (Number(user.rentFallbackBalanceUsd) || 0)
        + (Number(user.rewardClaimReservedUsd) || 0)), 0);
    return playerLiabilityUsd + microsToUsd(affiliateLiabilityUsdMicros);
}


async function logConfirmedRewardClaim(claim) {
    const existing = claim.signature
        ? await Transaction.findOne({ 'meta.signature': claim.signature, 'meta.event': 'sponsored_rewards_claim' })
        : null;
    if (existing) return;
    await Transaction.create({
        userId: claim.userId,
        type: 'game',
        amount: claim.solAmount ?? (claim.amountUsd / SOL_PRICE_USD),
        currency: 'SOL',
        meta: {
            event: 'sponsored_rewards_claim',
            amountUsd: claim.amountUsd,
            starterAmountUsd: claim.sponsoredAmountUsd || 0,
            permanentAmountUsd: claim.permanentAmountUsd || 0,
            retainedWinningsAmountUsd: claim.rentFallbackAmountUsd || 0,
            signature: claim.signature || 'simulated_claim',
            claimId: claim._id.toString(),
            ...(DEV_FREE_PLAY ? { simulated: true } : {}),
        },
        status: 'confirmed',
    });
}

async function reconcileRewardClaims() {
    if (mongoose.connection.readyState !== 1) return;

    // Finish cross-document cleanup that may have been interrupted after the
    // terminal claim status was persisted. The active claim id prevents double restores.
    const lockedUsers = await User.find({
        rewardClaimInProgress: true,
        activeRewardClaimId: { $ne: null },
    }).select('_id activeRewardClaimId').limit(100).lean();
    for (const lockedUser of lockedUsers) {
        const terminalClaim = await RewardClaim.findById(lockedUser.activeRewardClaimId).select('status error');
        if (terminalClaim?.status === 'confirmed') {
            await completeRewardClaim(terminalClaim._id);
        } else if (terminalClaim?.status === 'failed') {
            await failAndReleaseRewardClaim(terminalClaim._id, terminalClaim.error);
        }
    }

    // Reserved claims are never auto-released: a server could have broadcast a
    // transfer and crashed before persisting its signature. Manual review is safer than double-paying.
    const broadcast = await RewardClaim.find({ payoutAsset: { $ne: 'ARC' }, status: 'broadcast', signature: { $ne: null } }).limit(50);
    for (const claim of broadcast) {
        try {
            let status = null;
            let rpcChecked = false;
            try {
                const result = await connection.getSignatureStatuses([claim.signature], { searchTransactionHistory: true });
                status = result.value[0];
                rpcChecked = true;
            } catch (primaryError) {
                console.warn('[Reward Claim] Primary RPC status check failed:', primaryError.message);
            }
            if (!status) {
                // A provider can prune or temporarily miss a signature. Confirm
                // absence through an independent RPC before returning funds.
                try {
                    const fallbackResult = await fallbackRpcConnection.getSignatureStatuses(
                        [claim.signature],
                        { searchTransactionHistory: true },
                    );
                    status = fallbackResult.value[0];
                    rpcChecked = true;
                } catch (fallbackError) {
                    console.warn('[Reward Claim] Fallback RPC status check failed:', fallbackError.message);
                }
            }
            if (!status && rpcChecked) {
                const configuredTimeoutMs = Number(process.env.REWARD_BROADCAST_STALE_MS)
                    || DEFAULT_MISSING_BROADCAST_TIMEOUT_MS;
                if (shouldReleaseMissingBroadcastClaim(claim, Date.now(), configuredTimeoutMs)) {
                    await failAndReleaseRewardClaim(
                        claim._id,
                        'Broadcast signature was not found on either Solana RPC after the confirmation window',
                    );
                    console.warn(`[Reward Claim] Released missing broadcast ${claim._id} (${claim.signature})`);
                }
                continue;
            }
            if (status.err) {
                await failAndReleaseRewardClaim(claim._id, `On-chain claim failed: ${JSON.stringify(status.err)}`);
            } else if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') {
                const completed = await completeRewardClaim(claim._id);
                await logConfirmedRewardClaim(completed).catch(err => console.error('Claim log error:', err.message));
            }
        } catch (err) {
            console.error('Reward claim reconciliation error:', err.message);
        }
    }
}
setInterval(() => reconcileRewardClaims().catch(err => console.error('Claim reconciliation failed:', err.message)), 30_000);
setInterval(() => reconcileTrackedCashouts().catch(err => console.error('Cashout reconciliation failed:', err.message)), 30_000);
setInterval(() => reconcileTrackedEntryRefunds().catch(err => console.error('Entry-refund reconciliation failed:', err.message)), 30_000);
setInterval(() => reconcilePendingAccountWithdrawals().catch(err => console.error('Withdrawal reconciliation failed:', err.message)), 30_000);
setInterval(() => reconcileAffiliatePayouts().catch(err => console.error('Affiliate payout reconciliation failed:', err.message)), 30_000);
setInterval(() => reconcileTournamentRewardClaims().catch(err => console.error('Tournament claim reconciliation failed:', err.message)), 30_000);

// Bound credit RPC latency without changing cashout or tournament RPC behavior.
const creditRpc = endpoint => new solanaWeb3.Connection(endpoint, {
    commitment: 'confirmed', disableRetryOnRateLimit: true,
    fetch: (url, options) => globalThis.fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) }),
});
const credits = createCreditService({
    User, rpc: creditRpc(SOLANA_RPC_URL),
    fallback: creditRpc(process.env.REWARD_CREDIT_FALLBACK_RPC_URL || fallbackRpcConnection.rpcEndpoint),
    getPrice: getSettlementSolPrice,
    isAdmin: isAdminUserRecord, queue: rewardWalletOperations, secret: JWT_SECRET,
    resetting: () => rewardPoolAdminResetting,
});
// Always reconcile in-flight payouts, including after a feature rollback.
setInterval(() => credits.reconcile().catch(() => console.error('Reward credit verification unavailable')), 8000).unref();
app.get('/api/user/reward-estimates', sensitiveRateLimit({ limit: 18, windowMs: 60000 }), authenticateToken, credits.estimates);
app.get('/api/admin/reward-credits', authenticateAdmin, credits.report);
app.post('/api/admin/reward-credits/testing', authenticateAdmin, credits.toggle);

app.get('/api/user/reward-claim-status', authenticateToken, async (req, res) => {
    const filter = { userId: req.user.id };
    if (req.query.id) {
        if (!mongoose.isObjectIdOrHexString(req.query.id)) return res.sendStatus(400);
        filter._id = req.query.id;
    }
    const claim = await RewardClaim.findOne(filter).sort({ createdAt: -1 }).lean();
    res.set('Cache-Control', 'no-store').json({ claim: claimView(claim) });
});

app.post('/api/user/claim-rewards', sensitiveRateLimit({ limit: 10, windowMs: 60_000 }), authenticateToken, async (req, res) => {
    if (rewardPoolAdminResetting) return res.status(503).json({ error: 'Reward pool maintenance is in progress' });
    let reserved = null;
    let broadcastSignature = null;
    try {
        if (req.body?.preview || req.body?.source === 'credits') return await credits.claim(req, res);
        const retainedOnly = req.body?.source === 'retained';
        if (!retainedOnly && credits.mode !== 'off' && await credits.enabled(await User.findById(req.user.id).select('username'))) {
            return res.status(409).json({ error: 'Open Rewards and review the Arenifi Credits estimate to claim.' });
        }
        reserved = await reserveRewardClaim(req.user.id, { retainedOnly });
        if (!reserved) {
            const user = await User.findById(req.user.id).lean();
            if (user?.rewardsDisabled) return res.status(403).json({ error: 'Rewards have been disabled by an administrator' });
            if (user?.rewardClaimInProgress) return res.status(409).json({ error: 'A reward claim is already processing' });
            return res.status(400).json({ error: 'No unlocked rewards available to claim' });
        }


        const { user, claim } = reserved;
        const amountUsd = claim.amountUsd;

        // Close the narrow race where an admin disables rewards while a claim
        // is being reserved. Releasing the claim restores every balance.
        if (claim.sponsoredAmountUsd > 0 || claim.permanentAmountUsd > 0) {
            const currentSecurity = await User.findById(req.user.id).select('rewardsDisabled').lean();
            if (currentSecurity?.rewardsDisabled) {
                await failAndReleaseRewardClaim(claim._id, 'Rewards disabled by administrator');
                return res.status(403).json({ error: 'Rewards have been disabled by an administrator' });
            }
        }
        if (DEV_FREE_PLAY) {
            const completed = await completeRewardClaim(claim._id);
            await logConfirmedRewardClaim(completed);
            return res.json({ success: true, amount: amountUsd, signature: 'simulated_claim' });
        }

        const rewardSolPriceUsd = await getSettlementSolPrice();
        const solAmount = amountUsd / rewardSolPriceUsd;
        const payoutLamports = Math.round(solAmount * solanaWeb3.LAMPORTS_PER_SOL);
        if (payoutLamports <= 0) throw new Error('Reward amount is too small');
        if (!REWARD_WALLET_SECRET || !REWARD_WALLET_ADDRESS) throw new Error('Reward wallet not configured');
        const rewardKeypair = solanaWeb3.Keypair.fromSecretKey(
            Uint8Array.from(Buffer.from(REWARD_WALLET_SECRET, 'hex'))
        );
        if (rewardKeypair.publicKey.toBase58() !== REWARD_WALLET_ADDRESS) {
            throw new Error('Reward wallet address does not match configured secret');
        }
        const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
        const [userLamports, rentMinimum] = await Promise.all([
            connection.getBalance(userPubKey),
            getSystemAccountRentLamports(),
        ]);
        if (userLamports + payoutLamports < rentMinimum) {
            await failAndReleaseRewardClaim(claim._id, 'Claim is below the Solana account rent minimum');
            return res.status(409).json({
                error: 'This claim is too small to activate an empty Solana account. Add a small deposit or let rewards accumulate, then claim again.',
            });
        }
        await ensureRewardWalletLiquidity(payoutLamports, rewardSolPriceUsd);
        const latestBlockhash = await connection.getLatestBlockhash('confirmed');
        const transaction = new solanaWeb3.Transaction({
            feePayer: rewardKeypair.publicKey,
            recentBlockhash: latestBlockhash.blockhash,
        }).add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: rewardKeypair.publicKey,
                toPubkey: userPubKey,
                lamports: payoutLamports,
            })
        );

        transaction.sign(rewardKeypair);
        const signedSignature = bs58.encode(transaction.signature);
        // Persist the deterministic signed transaction id before network I/O.
        // If the RPC accepts the packet but the HTTP response is lost, the
        // reconciler can still prove whether this exact payment landed.
        const markedClaim = await markClaimBroadcast(claim._id, { signature: signedSignature, solAmount });
        if (!markedClaim) throw new Error('Reward claim could not enter broadcast state');
        broadcastSignature = signedSignature;
        const submittedSignature = await connection.sendRawTransaction(transaction.serialize(), {
            skipPreflight: false,
            maxRetries: 3,
        });
        if (submittedSignature !== broadcastSignature) {
            throw new Error('Reward transaction signature mismatch');
        }
        const confirmation = await connection.confirmTransaction({
            signature: broadcastSignature,
            blockhash: latestBlockhash.blockhash,
            lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
        }, 'confirmed');
        if (confirmation.value.err) {
            await failAndReleaseRewardClaim(claim._id, `On-chain claim failed: ${JSON.stringify(confirmation.value.err)}`);
            return res.status(502).json({ error: 'On-chain reward payment failed' });
        }

        const completed = await completeRewardClaim(claim._id);
        await logConfirmedRewardClaim(completed).catch(err => console.error('Claim log error:', err.message));
        return res.json({ success: true, amount: amountUsd, signature: broadcastSignature });
    } catch (err) {
        await logSolanaTransactionError('Claim rewards error:', err);
        if (reserved?.claim?._id && !broadcastSignature) {
            await failAndReleaseRewardClaim(reserved.claim._id, err.message).catch(() => {});
        }
        if (broadcastSignature) {
            return res.status(202).json({
                success: false,
                processing: true,
                message: 'Payment was submitted and is still being confirmed.',
                signature: broadcastSignature,
            });
        }
        return res.status(500).json({ error: err.message || 'Internal server error' });
    }
});
async function releaseTournamentRewardClaim(claim, error, { allowBroadcast = false } = {}) {
    if (!claim) return;
    await User.updateOne(
        {
            _id: claim.userId,
            activeTournamentRewardClaimId: claim._id,
            releasedTournamentClaimIds: { $ne: claim._id },
        },
        {
            $inc: {
                tournamentRewardsBalance: claim.amountUsd,
                tournamentRewardsLamports: claim.lamports,
            },
            $addToSet: { releasedTournamentClaimIds: claim._id },
            $set: {
                tournamentRewardClaimInProgress: false,
                tournamentRewardClaimReservedUsd: 0,
                tournamentRewardClaimReservedLamports: 0,
                activeTournamentRewardClaimId: null,
            },
        },
    );
    await TournamentRewardClaim.updateOne(
        {
            _id: claim._id,
            status: { $in: allowBroadcast ? ['reserving', 'reserved', 'broadcast'] : ['reserving', 'reserved'] },
        },
        { $set: { status: 'failed', error: String(error || 'Claim failed') } },
    );
}

async function completeTournamentRewardClaim(claim, signature) {
    await TournamentRewardClaim.updateOne(
        { _id: claim._id },
        { $set: { status: 'confirmed', signature, solAmount: claim.lamports / solanaWeb3.LAMPORTS_PER_SOL } },
    );
    await User.updateOne(
        { _id: claim.userId, activeTournamentRewardClaimId: claim._id },
        {
            $set: {
                tournamentRewardClaimInProgress: false,
                tournamentRewardClaimReservedUsd: 0,
                tournamentRewardClaimReservedLamports: 0,
                activeTournamentRewardClaimId: null,
            },
        },
    );
    await Transaction.findOneAndUpdate(
        { 'meta.event': 'tournament_reward_claim', 'meta.claimId': claim._id.toString() },
        {
            $setOnInsert: {
                userId: claim.userId,
                type: 'game',
                amount: claim.lamports / solanaWeb3.LAMPORTS_PER_SOL,
                currency: 'SOL',
                meta: {
                    event: 'tournament_reward_claim',
                    amountUsd: claim.amountUsd,
                    lamports: claim.lamports,
                    signature,
                    claimId: claim._id.toString(),
                    ...(DEV_FREE_PLAY ? { simulated: true } : {}),
                },
                status: 'confirmed',
            },
        },
        { upsert: true, new: true },
    );
}

async function reconcileTournamentRewardClaims() {
    if (mongoose.connection.readyState !== 1) return;

    const lockedUsers = await User.find({
        tournamentRewardClaimInProgress: true,
        activeTournamentRewardClaimId: { $ne: null },
    }).select('_id activeTournamentRewardClaimId').limit(100).lean();
    for (const locked of lockedUsers) {
        const terminal = await TournamentRewardClaim.findById(locked.activeTournamentRewardClaimId);
        if (terminal?.status === 'confirmed') {
            await completeTournamentRewardClaim(terminal, terminal.signature);
        } else if (terminal?.status === 'failed') {
            await releaseTournamentRewardClaim(terminal, terminal.error);
        }
    }

    const claims = await TournamentRewardClaim.find({ status: 'broadcast', signature: { $ne: null } })
        .sort({ updatedAt: 1 }).limit(50);
    for (const claim of claims) {
        try {
            const snapshot = await getSettlementChainSnapshot(claim.signature, claim.lastValidBlockHeight);
            if (!snapshot.rpcChecked && snapshot.currentBlockHeight == null) continue;
            const state = classifySettlement({
                signatureStatus: snapshot.signatureStatus,
                currentBlockHeight: snapshot.currentBlockHeight,
                lastValidBlockHeight: claim.lastValidBlockHeight,
                updatedAt: claim.broadcastAt || claim.updatedAt,
            });
            if (state === 'confirmed') {
                await completeTournamentRewardClaim(claim, claim.signature);
            } else if (['failed', 'expired'].includes(state)) {
                await releaseTournamentRewardClaim(
                    claim,
                    `Tournament reward transaction ${state}; reserved winnings restored`,
                    { allowBroadcast: true },
                );
            }
        } catch (error) {
            console.error('[Tournament Claim] Reconciliation failed:', claim._id, error.message);
        }
    }
}

app.get('/api/user/tournament-reward-claim-status', authenticateToken, async (req, res) => {
    const claim = await TournamentRewardClaim.findOne({ userId: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json({ claim: claim ? {
        id: claim._id,
        status: claim.status,
        amountUsd: claim.amountUsd,
        signature: claim.signature,
        error: claim.error,
        createdAt: claim.createdAt,
    } : null });
});

app.post('/api/user/claim-tournament-rewards', sensitiveRateLimit({ limit: 10, windowMs: 60_000 }), authenticateToken, async (req, res) => {
    let claim = null;
    let broadcastSignature = null;
    try {
        const snapshot = await User.findOne({
            _id: req.user.id,
            tournamentRewardsBalance: { $gt: 0 },
            tournamentRewardsLamports: { $gt: 0 },
            tournamentRewardClaimInProgress: { $ne: true },
        }).lean();
        if (!snapshot) {
            const current = await User.findById(req.user.id).lean();
            if (current?.tournamentRewardClaimInProgress) return res.status(409).json({ error: 'A tournament reward claim is already processing' });
            return res.status(400).json({ error: 'No tournament winnings available to claim' });
        }

        const amountUsd = Number(snapshot.tournamentRewardsBalance);
        const lamports = Math.floor(Number(snapshot.tournamentRewardsLamports));
        claim = await TournamentRewardClaim.create({ userId: snapshot._id, amountUsd, lamports });
        const reserved = await User.findOneAndUpdate(
            {
                _id: snapshot._id,
                tournamentRewardsBalance: amountUsd,
                tournamentRewardsLamports: lamports,
                tournamentRewardClaimInProgress: { $ne: true },
            },
            {
                $set: {
                    tournamentRewardsBalance: 0,
                    tournamentRewardsLamports: 0,
                    tournamentRewardClaimInProgress: true,
                    tournamentRewardClaimReservedUsd: amountUsd,
                    tournamentRewardClaimReservedLamports: lamports,
                    activeTournamentRewardClaimId: claim._id,
                },
            },
            { new: true },
        );
        if (!reserved) {
            await TournamentRewardClaim.updateOne({ _id: claim._id }, { $set: { status: 'failed', error: 'Reward balance changed before reservation' } });
            return res.status(409).json({ error: 'Reward balance changed. Please try again.' });
        }
        await TournamentRewardClaim.updateOne({ _id: claim._id }, { $set: { status: 'reserved' } });

        if (DEV_FREE_PLAY) {
            await completeTournamentRewardClaim(claim, 'simulated_tournament_claim');
            return res.json({ success: true, amount: amountUsd, signature: 'simulated_tournament_claim' });
        }
        if (!TOURNAMENT_WALLET_ADDRESS || !TOURNAMENT_WALLET_SECRET) throw new Error('Tournament wallet not configured');
        const tournamentKeypair = solanaWeb3.Keypair.fromSecretKey(
            Uint8Array.from(Buffer.from(TOURNAMENT_WALLET_SECRET, 'hex')),
        );
        if (tournamentKeypair.publicKey.toBase58() !== TOURNAMENT_WALLET_ADDRESS) {
            throw new Error('Tournament wallet address does not match configured secret');
        }
        const user = await User.findById(req.user.id).lean();
        const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
        const walletLamports = await connection.getBalance(tournamentKeypair.publicKey);
        if (walletLamports < lamports + 15_000) throw new Error('Tournament wallet lacks claim liquidity');

        const latest = await connection.getLatestBlockhash('confirmed');
        const transaction = new solanaWeb3.Transaction({
            feePayer: tournamentKeypair.publicKey,
            recentBlockhash: latest.blockhash,
        }).add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: tournamentKeypair.publicKey,
                toPubkey: userPubKey,
                lamports,
            }),
        );
        transaction.sign(tournamentKeypair);
        broadcastSignature = bs58.encode(transaction.signature);
        const marked = await TournamentRewardClaim.updateOne(
            { _id: claim._id, status: 'reserved' },
            { $set: {
                status: 'broadcast',
                signature: broadcastSignature,
                blockhash: latest.blockhash,
                lastValidBlockHeight: latest.lastValidBlockHeight,
                broadcastAt: new Date(),
            } },
        );
        if (!marked.modifiedCount) throw new Error('Tournament claim changed before broadcast');
        const submitted = await connection.sendRawTransaction(transaction.serialize(), { maxRetries: 3 });
        if (submitted !== broadcastSignature) throw new Error('Tournament reward signature mismatch');
        const confirmation = await connection.confirmTransaction({
            signature: broadcastSignature,
            blockhash: latest.blockhash,
            lastValidBlockHeight: latest.lastValidBlockHeight,
        }, 'confirmed');
        if (confirmation.value.err) {
            await releaseTournamentRewardClaim(
                claim,
                `On-chain tournament claim failed: ${JSON.stringify(confirmation.value.err)}`,
                { allowBroadcast: true },
            );
            return res.status(502).json({ error: 'On-chain tournament reward payment failed' });
        }
        await completeTournamentRewardClaim(claim, broadcastSignature);
        return res.json({ success: true, amount: amountUsd, signature: broadcastSignature });
    } catch (err) {
        await logSolanaTransactionError('Tournament reward claim error:', err);
        if (claim && !broadcastSignature) await releaseTournamentRewardClaim(claim, err.message).catch(() => {});
        if (broadcastSignature) return res.status(202).json({ processing: true, signature: broadcastSignature });
        return res.status(500).json({ error: err.message || 'Tournament claim failed' });
    }
});
// --- NYTT: Endpoint för att verifiera insättning och spara i historik ---
app.post('/api/deposit-verify', sensitiveRateLimit({ limit: 20, windowMs: 60_000 }), authenticateToken, async (req, res) => {
    const { signature } = req.body;
    try {
        if (!signature) return res.status(400).json({ message: 'Missing signature' });

        // A single Solana transaction may legitimately fund several account addresses.
        const existing = await Transaction.findOne({ 'meta.signature': signature, userId: req.user.id });
        if (existing?.meta?.sourceWallet) {
            await recordDepositSource({
                signature,
                userId: req.user.id,
                sourceWallet: existing.meta.sourceWallet,
                destinationWallet: existing.meta.destinationWallet || 'unknown',
                amountLamports: Math.round((existing.meta.solAmount || existing.amount || 0) * solanaWeb3.LAMPORTS_PER_SOL),
            });
            return res.json({ success: true, message: 'Already processed' });
        }

        const txDetails = await getTransactionWithFallback(signature);
        if (!txDetails || txDetails.meta?.err) {
            return res.status(400).json({ message: 'Invalid on-chain transaction' });
        }

        const user = await User.findById(req.user.id);
        if (!user?.depositAddress) return res.status(404).json({ message: 'Användare hittades ej' });

        const depositPubkey = new solanaWeb3.PublicKey(user.depositAddress);
        const accountKeys = getTransactionAccountKeys(txDetails);
        let creditedLamports = 0;
        for (let i = 0; i < accountKeys.length; i++) {
            if (accountKeys[i].equals(depositPubkey)) {
                const pre = txDetails.meta.preBalances[i];
                const post = txDetails.meta.postBalances[i];
                if (post > pre) {
                    creditedLamports = post - pre;
                    break;
                }
            }
        }
        if (creditedLamports <= 0) {
            return res.status(400).json({ message: 'Deposit address not credited in this transaction' });
        }

        const depositSource = extractNativeDeposit(txDetails, user.depositAddress);
        if (!depositSource) return res.status(400).json({ message: 'Could not identify the funding wallet' });
        const solReceived = creditedLamports / solanaWeb3.LAMPORTS_PER_SOL;
        user.balance = (await getBalanceWithFallback(depositPubkey, { force: true })) / solanaWeb3.LAMPORTS_PER_SOL;
        await user.save();

        if (existing) {
            existing.meta = {
                ...(existing.meta || {}),
                signature,
                solAmount: solReceived,
                amountUsd: solReceived * SOL_PRICE_USD,
                verifiedOnChain: true,
                sourceWallet: depositSource.sourceWallet,
                destinationWallet: user.depositAddress,
            };
            await existing.save();
        } else {
            await Transaction.create({
                userId: user._id,
                type: 'deposit',
                amount: solReceived,
                currency: 'SOL',
                meta: { signature, solAmount: solReceived, amountUsd: solReceived * SOL_PRICE_USD, verifiedOnChain: true, sourceWallet: depositSource.sourceWallet, destinationWallet: user.depositAddress },
                status: 'confirmed',
            });
        }
        const securityAlert = await recordDepositSource({
            signature,
            userId: user._id,
            sourceWallet: depositSource.sourceWallet,
            destinationWallet: user.depositAddress,
            amountLamports: depositSource.creditedLamports,
        });

        res.json({ success: true, balance: user.balance, solReceived, rewardsReview: securityAlert?.status === 'pending' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// AGAR token, shop, entitlement, and account-linked Jupiter routes.
const agarCommerce = createAgarCommerceService({
    connection,
    User,
    authenticateToken,
    sensitiveRateLimit,
});
agarCommerce.registerRoutes(app);
createTokenLaunchService({ connection, User, authenticateAdmin, sensitiveRateLimit }).registerRoutes(app);

const FLAG_SKIN_COLOR_RE = /^flag:(se|us|gb|de|fr|es|it|br|ca|jp|no|fi|dk|nl|pl|ua)$/;

function isFlagSkinColor(value) {
    return typeof value === 'string' && FLAG_SKIN_COLOR_RE.test(value);
}

const SPECIAL_SLITHER_SKIN_IDS = new Set(['aurora', 'eclipse']);

function getSpecialSlitherSkinId(value) {
    return typeof value === 'string' && SPECIAL_SLITHER_SKIN_IDS.has(value) ? value : null;
}

function isSpecialSlitherSkinColor(value) {
    return getSpecialSlitherSkinId(value) !== null;
}

async function hasSkinAccess(user, gameMode, skinId) {
    if (isAdminUserRecord(user)) return true;
    return agarCommerce.hasSkinEntitlement(user?._id || user, gameMode, skinId);
}

// Entry fee info (client can request how much SOL to send and where)
app.get('/api/entry-info', authenticateToken, async (req, res) => {
    try {
        const entryUSD = 10.0;
        const solAmount = entryUSD / SOL_PRICE_USD;
        res.json({ entryUSD, solAmount, houseAddress: HOUSE_WALLET_ADDRESS, solPrice: SOL_PRICE_USD });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// The old client-submitted payment flow could not prove that the authenticated
// account was the sender. Paid games now use only server-authoritative joins.
app.post('/api/entry-pay', authenticateToken, (_req, res) => {
    res.status(410).json({
        message: 'This legacy payment endpoint has been disabled. Start paid games through the current join flow.',
    });
});

// --- ADMIN DASHBOARD ---
/** Transactions / users hidden from admin stats (not deleted). */
const TX_REPORTED = REPORTED_TRANSACTION_MATCH;
const USER_REPORTED = { excludedFromReports: { $ne: true } };

async function fetchExcludedUserIds() {
    return User.find({ excludedFromReports: true }).distinct('_id');
}

async function reportedTxMatch(extra = {}, { skipUserExclusion = false } = {}) {
    const clauses = [TX_REPORTED];
    if (Object.keys(extra).length) clauses.push(extra);
    if (!skipUserExclusion) {
        const excludedUserIds = await fetchExcludedUserIds();
        if (excludedUserIds.length) {
            clauses.push({
                $or: [
                    { userId: { $exists: false } },
                    { userId: null },
                    { userId: { $nin: excludedUserIds } },
                ],
            });
        }
    }
    return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

async function buildAdminTxListFilter({ userId, showExcluded } = {}) {
    const clauses = [];
    if (!showExcluded) clauses.push(TX_REPORTED);
    if (userId) {
        clauses.push({ userId });
    } else {
        const excludedUserIds = await fetchExcludedUserIds();
        if (excludedUserIds.length) {
            clauses.push({
                $or: [
                    { userId: { $exists: false } },
                    { userId: null },
                    { userId: { $nin: excludedUserIds } },
                ],
            });
        }
    }
    if (clauses.length === 0) return {};
    return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

function txAmountUsd(tx) {
    const reason = tx.meta?.reason || '';
    if (tx.meta?.event === ADMIN_FREE_TICKET_CASHOUT_EVENT || GAME_CASHOUT_REASON_RE.test(reason)) {
        return tx.amount;
    }
    if (tx.currency === 'SOL' || tx.meta?.solAmount != null) {
        const sol = tx.meta?.solAmount ?? tx.amount;
        return sol * SOL_PRICE_USD;
    }
    return tx.amount;
}

async function sumGameCashoutUsd(extra = {}) {
    const match = await reportedTxMatch({ ...buildGameCashoutTxFilter(), ...extra }, { skipUserExclusion: true });
    const txs = await Transaction.find(match).select('amount currency meta').lean();
    let totalUsd = 0;
    for (const tx of txs) {
        totalUsd += txAmountUsd(tx);
    }
    return Number(totalUsd.toFixed(2));
}

async function refreshGlobalPlayerEarnings() {
    try {
        globalPlayerEarningsUsd = await sumGameCashoutUsd();
        globalPlayerEarningsSol = Number((globalPlayerEarningsUsd / SOL_PRICE_USD).toFixed(6));
    } catch (err) {
        console.error('Failed to refresh global player earnings:', err.message);
    }
}

refreshGlobalPlayerEarnings();
setInterval(refreshGlobalPlayerEarnings, 15000);

function txAmountSol(tx) {
    if (tx.meta?.solAmount != null) return tx.meta.solAmount;
    if (tx.currency === 'SOL') return tx.amount;
    return tx.amount / SOL_PRICE_USD;
}

const OWNER_EARNING_EVENTS = {
    status: 'confirmed',
    $or: [
        { 'meta.event': 'pool_sweep' },
        { 'meta.event': 'br_owner_sweep' },
        { 'meta.event': 'reward_owner_surplus_sweep' },
        { 'meta.event': 'reward_pool_factory_reset' },
        { 'meta.event': 'affiliate_pool_factory_reset' },
    ],
};

async function computeOwnerEarnings() {
    const match = await reportedTxMatch(OWNER_EARNING_EVENTS);
    const txs = await Transaction.find(match).select('amount currency meta').lean();
    let totalSol = 0;
    let totalUsd = 0;
    let arenaSweepSol = 0;
    let brSweepSol = 0;
    for (const tx of txs) {
        const sol = txAmountSol(tx);
        const usd = txAmountUsd(tx);
        totalSol += sol;
        totalUsd += usd;
        if (tx.meta?.event === 'br_owner_sweep') brSweepSol += sol;
        else arenaSweepSol += sol;
    }
    return {
        totalSol: Number(totalSol.toFixed(6)),
        totalUsd: Number(totalUsd.toFixed(2)),
        sweepCount: txs.length,
        arenaSweepSol: Number(arenaSweepSol.toFixed(6)),
        brSweepSol: Number(brSweepSol.toFixed(6)),
    };
}

function objectIdCreatedAt(id) {
    try {
        return new mongoose.Types.ObjectId(id).getTimestamp();
    } catch {
        return null;

    }
}

function sortAdminUsers(users, sortKey) {
    const list = [...users];
    switch (sortKey) {
        case 'activity_desc': {
            const rank = { playing: 2, active: 1, offline: 0 };
            return list.sort((a, b) => (rank[b.activityStatus] || 0) - (rank[a.activityStatus] || 0)
                || new Date(b.lastActiveAt || 0) - new Date(a.lastActiveAt || 0));
        }
        case 'last_active_desc':
            return list.sort((a, b) => new Date(b.lastActiveAt || 0) - new Date(a.lastActiveAt || 0));
        case 'balance_asc':
            return list.sort((a, b) => a.balanceSol - b.balanceSol);
        case 'newest':
            return list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        case 'oldest':
            return list.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
        case 'deposits_desc':
            return list.sort((a, b) => b.totalDepositedUsd - a.totalDepositedUsd);
        case 'game_spend_desc':
            return list.sort((a, b) => b.gameSpentUsd - a.gameSpentUsd);
        case 'username_asc':
            return list.sort((a, b) => a.username.localeCompare(b.username));
        case 'balance_desc':
        default:
            return list.sort((a, b) => b.balanceSol - a.balanceSol);
    }
}

function classifyTxActivity(tx) {
    const m = tx.meta || {};
    if (tx.type === 'deposit') return 'deposit';
    if (['pool_sweep', 'br_owner_sweep', 'reward_owner_surplus_sweep', 'reward_pool_factory_reset', 'affiliate_pool_factory_reset'].includes(m.event)) return 'sweep';
    if (tx.type === 'game') {
        if (ADMIN_GAME_JOIN_EVENTS.includes(m.event)) return 'entry';
        if (GAME_DEATH_REASONS.includes(m.reason)) return 'death';
        if (m.event === 'br_refund') return 'refund';
        return 'game';
    }
    if (tx.type === 'withdraw') {
        const r = m.reason || '';
        if (m.event === ADMIN_FREE_TICKET_CASHOUT_EVENT || GAME_CASHOUT_REASON_RE.test(r)) return 'cashout';
        return 'withdraw';
    }
    return 'other';
}

function txActivityLabel(tx) {
    const m = tx.meta || {};
    const cat = classifyTxActivity(tx);
    switch (cat) {
        case 'deposit': return 'Deposit';
        case 'withdraw': return 'Withdrawal';
        case 'entry':
            if (m.simulated) return `Free play entry · ${m.mode || 'agar'} · $${m.entryFeeUsd ?? '?'}`;
            if (m.event === 'br_join') return `BR entry · $${m.entryFeeUsd ?? '?'}`;
            if (m.event === 'free_ticket_join') return `Free ticket entry · ${m.mode || 'agar'} · $${m.entryFeeUsd ?? '?'} ticket`;
            return `Arena entry · ${m.mode || 'agar'} · $${m.entryFeeUsd ?? '?'}`;
        case 'cashout':
            if (m.simulated) return `Free play cashout · ${m.mode || 'arena'} · $${txAmountUsd(tx)}`;
            if (m.isFreeTicketPlay) return `Free ticket reward · ${m.mode || 'arena'} · $${m.rewardCreditedUsd ?? txAmountUsd(tx)}`;
            return m.reason || 'Cashout';
        case 'death':
            if (m.simulated) return `Free play death · ${m.mode || 'arena'} · $${txAmountUsd(tx)}`;
            if (m.isFreeTicketPlay) return `Free ticket death · ${m.mode || 'arena'} · no reward`;
            return m.reason || 'Eliminated';
        case 'refund': return 'BR refund';
        case 'sweep': return m.reason || 'Owner sweep';
        default: return m.reason || m.event || tx.type;
    }
}

function buildTxCategoryFilter(category) {
    switch (category) {
        case 'deposit':
            return { type: 'deposit' };
        case 'withdraw':
            return {
                type: 'withdraw',
                'meta.event': { $nin: ['pool_sweep', 'br_owner_sweep', 'reward_owner_surplus_sweep', 'reward_pool_factory_reset', 'affiliate_pool_factory_reset'] },
                'meta.reason': { $not: { $regex: GAME_CASHOUT_REASON_RE } },
            };
        case 'entry':
            return { type: 'game', 'meta.event': { $in: ADMIN_GAME_JOIN_EVENTS } };
        case 'cashout':
            return buildGameCashoutTxFilter();
        case 'death':
            return { type: 'game', 'meta.reason': { $in: GAME_DEATH_REASONS } };
        case 'sweep':
            return { $or: [{ 'meta.event': 'pool_sweep' }, { 'meta.event': 'br_owner_sweep' }, { 'meta.event': 'reward_owner_surplus_sweep' }, { 'meta.event': 'reward_pool_factory_reset' }, { 'meta.event': 'affiliate_pool_factory_reset' }] };
        case 'game':
            return { type: 'game' };
        default:
            return {};
    }
}

function mapTxToAdminRow(tx, userMap) {
    const category = classifyTxActivity(tx);
    return {
        id: tx._id,
        userId: tx.userId?.toString() || null,
        username: tx.userId ? (userMap[tx.userId.toString()] || 'Unknown') : '—',
        type: tx.type,
        category,
        label: txActivityLabel(tx),
        amount: tx.amount,
        currency: tx.currency || 'USD',
        amountUsd: Number(txAmountUsd(tx).toFixed(2)),
        status: tx.status,
        meta: tx.meta,
        excludedFromReports: !!tx.excludedFromReports,
        createdAt: tx.createdAt,
    };
}

async function buildAdminTxQuery({ userId, showExcluded, type, category, search }) {
    const clauses = [];
    if (!showExcluded) clauses.push({ $or: [TX_REPORTED, FREE_PLAY_ACTIVITY_MATCH] });

    if (userId) {
        clauses.push({ userId });
    } else if (search?.trim()) {
        const matchingUsers = await User.find({
            username: { $regex: search.trim(), $options: 'i' },
        }).select('_id').lean();
        const ids = matchingUsers.map(u => u._id);
        if (!ids.length) return { _id: null };
        clauses.push({ userId: { $in: ids } });
    } else {
        const excludedUserIds = await fetchExcludedUserIds();
        if (excludedUserIds.length) {
            clauses.push({
                $or: [
                    { userId: { $exists: false } },
                    { userId: null },
                    { userId: { $nin: excludedUserIds } },
                    FREE_PLAY_ACTIVITY_MATCH,
                ],
            });
        }
    }

    if (type) clauses.push({ type });
    const catFilter = buildTxCategoryFilter(category);
    if (Object.keys(catFilter).length) clauses.push(catFilter);

    if (clauses.length === 0) return {};
    return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

const PREGAME_PLAYING_KEYS = ['agar', 'slither', 'competitiveSlither', 'surviv', 'brAgar', 'brSlither', 'brSurviv'];

function normalizePregamePlayingOffsets(value) {
    return Object.fromEntries(PREGAME_PLAYING_KEYS.map(key => {
        const number = Number(value?.[key] ?? 0);
        return [key, Number.isInteger(number) && number >= 0 ? number : 0];
    }));
}

app.get('/api/pregame/display-settings', async (req, res) => {
    try {
        const settings = await SiteDisplaySettings.findOne({ key: 'pregame' }).lean();
        res.json({
            playingOffsets: normalizePregamePlayingOffsets(settings?.pregamePlayingOffsets),
            newGameJoinsLocked: isNewGameJoinLocked(),
            serverUpdate: publicReleaseState(),
        });
    } catch (err) {
        console.error('Pregame display settings error:', err);
        res.status(500).json({ error: 'Could not load pregame display settings' });
    }
});

app.put('/api/admin/runtime/join-lock', authenticateAdmin, async (req, res) => {
    try {
        if (typeof req.body?.locked !== 'boolean') {
            return res.status(400).json({ message: 'locked must be true or false.' });
        }
        const locked = req.body.locked;
        const settings = await SiteDisplaySettings.findOneAndUpdate(
            { key: 'pregame' },
            { $set: {
                newGameJoinsLocked: locked,
                newGameJoinsLockedAt: locked ? new Date() : null,
                newGameJoinsLockedBy: locked ? req.user.id : null,
            } },
            { new: true, upsert: true, setDefaultsOnInsert: true },
        ).lean();
        newGameJoinsLocked = !!settings.newGameJoinsLocked;
        io.emit('gameJoinLockChanged', {
            locked: isNewGameJoinLocked(),
            reason: releaseMaintenanceActive ? 'server_update' : (newGameJoinsLocked ? 'admin' : null),
        });
        await Transaction.create({
            userId: req.user.id,
            type: 'game',
            amount: 0,
            meta: {
                event: 'admin_action',
                action: newGameJoinsLocked ? 'lock_new_game_joins' : 'unlock_new_game_joins',
            },
            status: 'confirmed',
        }).catch(error => console.error('Game join lock audit write failed:', error.message));
        return res.json({
            success: true,
            newGameJoinsLocked,
            message: newGameJoinsLocked
                ? 'New game entries are locked. Players already in games can keep playing and cash out.'
                : 'New game entries are open again.',
        });
    } catch (err) {
        console.error('Update game join lock error:', err);
        return res.status(500).json({ message: 'Could not update the game entry lock.' });
    }
});

app.put('/api/admin/pregame/display-settings', authenticateAdmin, async (req, res) => {
    try {
        const rawOffsets = req.body?.playingOffsets;
        if (!rawOffsets || typeof rawOffsets !== 'object' || Array.isArray(rawOffsets)) {
            return res.status(400).json({ message: 'Playing values must be supplied per gamemode.' });
        }

        const invalidKey = PREGAME_PLAYING_KEYS.find(key => {
            const value = Number(rawOffsets[key] ?? 0);
            return !Number.isInteger(value) || value < 0 || value > 999999;
        });
        if (invalidKey) return res.status(400).json({ message: 'Each Playing base must be a whole number between 0 and 999999.' });

        const playingOffsets = normalizePregamePlayingOffsets(rawOffsets);

        const settings = await SiteDisplaySettings.findOneAndUpdate(
            { key: 'pregame' },
            { $set: { pregamePlayingOffsets: playingOffsets, pregamePlayingOverride: null } },
            { new: true, upsert: true, setDefaultsOnInsert: true },
        ).lean();

        res.json({ success: true, playingOffsets: normalizePregamePlayingOffsets(settings.pregamePlayingOffsets) });
    } catch (err) {
        console.error('Update pregame display settings error:', err);
        res.status(500).json({ error: 'Could not update pregame display settings' });
    }
});

function normalizedSecurityName(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function boundedNameDistance(first, second, maxDistance = 2) {
    const a = normalizedSecurityName(first);
    const b = normalizedSecurityName(second);
    if (!a || !b || Math.abs(a.length - b.length) > maxDistance) return maxDistance + 1;
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let row = 1; row <= a.length; row += 1) {
        const current = [row];
        let rowMin = current[0];
        for (let column = 1; column <= b.length; column += 1) {
            current[column] = Math.min(
                current[column - 1] + 1,
                previous[column] + 1,
                previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1),
            );
            rowMin = Math.min(rowMin, current[column]);
        }
        if (rowMin > maxDistance) return maxDistance + 1;
        previous = current;
    }
    return previous[b.length];
}

async function buildAdminAccountSignals(rawUserIds = []) {
    const userIds = [...new Set(rawUserIds.map(String).filter(id => mongoose.isValidObjectId(id)))];
    if (userIds.length === 0) return new Map();
    const directUsers = await User.find({ _id: { $in: userIds } })
        .select('username email rewardsDisabled +securityIpHashes +securityDeviceHashes +securityLastSeenAt')
        .lean();
    const ipHashes = [...new Set(directUsers.flatMap(user => user.securityIpHashes || []).filter(Boolean))];
    const deviceHashes = [...new Set(directUsers.flatMap(user => user.securityDeviceHashes || []).filter(Boolean))];
    const linkClauses = [
        { _id: { $in: userIds } },
        ...(ipHashes.length ? [{ securityIpHashes: { $in: ipHashes } }] : []),
        ...(deviceHashes.length ? [{ securityDeviceHashes: { $in: deviceHashes } }] : []),
    ];
    const linkedUsers = await User.find({ $or: linkClauses })
        .select('username email rewardsDisabled +securityIpHashes +securityDeviceHashes +securityLastSeenAt')
        .limit(500)
        .lean();
    const linkedIds = linkedUsers.map(user => user._id);
    const [issueCounts, rewardCounts] = await Promise.all([
        AdminIssue.aggregate([
            { $match: { userId: { $in: linkedIds } } },
            { $group: {
                _id: '$userId',
                total: { $sum: 1 },
                open: { $sum: { $cond: [{ $eq: ['$status', 'open'] }, 1, 0] } },
                antiCheat: { $sum: { $cond: [{ $eq: ['$category', 'anticheat'] }, 1, 0] } },
            } },
        ]),
        RewardSecurityAlert.aggregate([
            { $match: { userIds: { $in: linkedIds } } },
            { $unwind: '$userIds' },
            { $match: { userIds: { $in: linkedIds } } },
            { $group: {
                _id: '$userIds',
                total: { $sum: 1 },
                pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
            } },
        ]),
    ]);
    const issueByUser = new Map(issueCounts.map(row => [String(row._id), row]));
    const rewardByUser = new Map(rewardCounts.map(row => [String(row._id), row]));
    const result = new Map();

    for (const user of directUsers) {
        const id = String(user._id);
        const ownIps = new Set(user.securityIpHashes || []);
        const ownDevices = new Set(user.securityDeviceHashes || []);
        const linkedAccounts = linkedUsers
            .filter(candidate => String(candidate._id) !== id)
            .map(candidate => {
                const reasons = [];
                if ((candidate.securityIpHashes || []).some(hash => ownIps.has(hash))) reasons.push('reused_ip');
                if ((candidate.securityDeviceHashes || []).some(hash => ownDevices.has(hash))) reasons.push('same_device');
                const similarName = Math.min(
                    normalizedSecurityName(user.username).length,
                    normalizedSecurityName(candidate.username).length,
                ) >= 5 && boundedNameDistance(user.username, candidate.username) <= 2;
                if (similarName) reasons.push('similar_name');
                return reasons.length ? {
                    userId: String(candidate._id),
                    username: candidate.username,
                    reasons,
                } : null;
            })
            .filter(Boolean)
            .slice(0, 20);
        const issueStats = issueByUser.get(id) || {};
        const rewardStats = rewardByUser.get(id) || {};
        result.set(id, {
            userId: id,
            username: user.username,
            rewardsDisabled: !!user.rewardsDisabled,
            reusedIp: linkedAccounts.some(account => account.reasons.includes('reused_ip')),
            reusedDevice: linkedAccounts.some(account => account.reasons.includes('same_device')),
            similarName: linkedAccounts.some(account => account.reasons.includes('similar_name')),
            linkedAccounts,
            priorIssueCount: Number(issueStats.total) || 0,
            openIssueCount: Number(issueStats.open) || 0,
            antiCheatIssueCount: Number(issueStats.antiCheat) || 0,
            rewardAlertCount: Number(rewardStats.total) || 0,
            pendingRewardAlertCount: Number(rewardStats.pending) || 0,
            lastSeenAt: user.securityLastSeenAt || null,
        });
    }
    return result;
}

app.get('/api/admin/issues', authenticateAdmin, async (req, res) => {
    try {
        const query = {};
        const status = String(req.query.status || 'open');
        if (['open', 'resolved'].includes(status)) query.status = status;
        else if (status !== 'all') return res.status(400).json({ message: 'Invalid issue status.' });
        if (req.query.severity) {
            if (!['critical', 'error', 'warning'].includes(String(req.query.severity))) return res.status(400).json({ message: 'Invalid issue severity.' });
            query.severity = String(req.query.severity);
        }
        if (req.query.category) {
            if (!['anticheat', 'rewards', 'cashout', 'economy', 'wallet', 'solana', 'system'].includes(String(req.query.category))) return res.status(400).json({ message: 'Invalid issue category.' });
            query.category = String(req.query.category);
        }
        const limit = Math.min(300, Math.max(1, Number.parseInt(req.query.limit, 10) || 150));
        const summaryOnly = String(req.query.summaryOnly || '') === 'true';
        const includeRewardAlerts = !summaryOnly && (!req.query.category || String(req.query.category) === 'rewards')
            && (!query.severity || query.severity === 'warning');
        const rewardStatusQuery = status === 'open' ? { status: 'pending' } : {};
        const [issues, openCounts, openCategoryCounts, rewardAlerts] = await Promise.all([
            summaryOnly
                ? Promise.resolve([])
                : AdminIssue.find(query).sort({ status: 1, severity: 1, lastSeenAt: -1 }).limit(limit).lean(),
            AdminIssue.aggregate([
                { $match: { status: 'open' } },
                { $group: { _id: '$severity', count: { $sum: 1 } } },
            ]),
            AdminIssue.aggregate([
                { $match: { status: 'open' } },
                { $group: { _id: '$category', count: { $sum: 1 } } },
            ]),
            includeRewardAlerts
                ? RewardSecurityAlert.find(rewardStatusQuery)
                    .sort({ status: -1, createdAt: -1 })
                    .limit(200)
                    .populate('userIds', 'username email rewardsDisabled')
                    .lean()
                : [],
        ]);
        const pendingRewardAlertCount = await RewardSecurityAlert.countDocuments({ status: 'pending' });
        const summary = { totalOpen: pendingRewardAlertCount, critical: 0, error: 0, warning: pendingRewardAlertCount, byCategory: { rewards: pendingRewardAlertCount } };
        for (const row of openCounts) {
            if (Object.hasOwn(summary, row._id)) summary[row._id] += row.count;
            summary.totalOpen += row.count;
        }
        for (const row of openCategoryCounts) summary.byCategory[row._id] = (summary.byCategory[row._id] || 0) + row.count;

        const userIds = [
            ...issues.map(issue => issue.userId).filter(Boolean),
            ...rewardAlerts.flatMap(alert => (alert.userIds || []).map(user => user?._id || user)).filter(Boolean),
        ];
        const accountSignals = await buildAdminAccountSignals(userIds);
        const enrichedIssues = issues.map(issue => {
            const signals = issue.userId ? accountSignals.get(String(issue.userId)) || null : null;
            const canonicalUsername = String(signals?.username || '').trim();
            const reportedUsername = String(issue.username || '').trim();
            return {
                ...issue,
                username: canonicalUsername || reportedUsername,
                reportedUsername: canonicalUsername && reportedUsername && canonicalUsername !== reportedUsername
                    ? reportedUsername
                    : null,
                accountSignals: signals,
            };
        });
        const enrichedRewardAlerts = rewardAlerts.map(alert => ({
            ...alert,
            accounts: (alert.userIds || []).map(user => ({
                userId: String(user?._id || user),
                username: user?.username || '',
                email: user?.email || '',
                rewardsDisabled: !!user?.rewardsDisabled,
                signals: accountSignals.get(String(user?._id || user)) || null,
            })),
        }));
        return res.json({ issues: enrichedIssues, rewardAlerts: enrichedRewardAlerts, summary });
    } catch (err) {
        console.error('Admin issues error:', err);
        return res.status(500).json({ message: 'Could not load admin issues.' });
    }
});

app.patch('/api/admin/issues/:issueId', authenticateAdmin, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.issueId)) return res.status(400).json({ message: 'Invalid issue id.' });
        const status = String(req.body?.status || '');
        if (!['open', 'resolved'].includes(status)) return res.status(400).json({ message: 'Invalid issue status.' });
        const current = await AdminIssue.findById(req.params.issueId).lean();
        if (!current) return res.status(404).json({ message: 'Issue not found.' });
        let issue;
        if (status === 'resolved') {
            issue = await AdminIssue.findByIdAndUpdate(
                current._id,
                { $set: { status: 'resolved', resolvedAt: new Date() }, $unset: { activeKey: 1 } },
                { new: true },
            ).lean();
        } else {
            const duplicate = await AdminIssue.findOne({ activeKey: current.fingerprint, _id: { $ne: current._id } }).lean();
            if (duplicate) return res.status(409).json({ message: 'This issue has already occurred again and is open.' });
            issue = await AdminIssue.findByIdAndUpdate(
                current._id,
                { $set: { status: 'open', resolvedAt: null, activeKey: current.fingerprint, lastSeenAt: new Date() } },
                { new: true },
            ).lean();
        }
        return res.json({ issue });
    } catch (err) {
        console.error('Update admin issue error:', err);
        return res.status(500).json({ message: 'Could not update the issue.' });
    }
});

app.get('/api/admin/bug-reports', authenticateAdmin, async (req, res) => {
    try {
        const reports = await BugReport.find({})
            .sort({ status: 1, createdAt: -1 })
            .limit(300)
            .lean();
        return res.json({ reports });
    } catch (err) {
        console.error('Admin bug reports error:', err);
        return res.status(500).json({ message: 'Could not load bug reports.' });
    }
});

app.patch('/api/admin/bug-reports/:reportId', authenticateAdmin, async (req, res) => {
    try {
        const status = String(req.body?.status || '');
        if (!['open', 'resolved'].includes(status)) return res.status(400).json({ message: 'Invalid bug report status.' });
        const existing = await BugReport.findById(req.params.reportId).select('status');
        if (!existing) return res.status(404).json({ message: 'Bug report not found.' });
        const newlyResolved = status === 'resolved' && existing.status !== 'resolved';
        const resolutionMessage = String(req.body?.resolutionMessage || '').trim().slice(0, 1000);
        const update = status === 'resolved'
            ? {
                status,
                ...(newlyResolved ? {
                    resolvedAt: new Date(),
                    resolutionMessage,
                    resolvedNotificationAt: new Date(),
                    resolvedNotificationReadAt: null,
                } : resolutionMessage ? { resolutionMessage } : {}),
            }
            : {
                status,
                resolvedAt: null,
                resolutionMessage: '',
                resolvedNotificationAt: null,
                resolvedNotificationReadAt: null,
            };
        const report = await BugReport.findByIdAndUpdate(req.params.reportId, { $set: update }, { new: true }).lean();
        return res.json({ report });
    } catch (err) {
        console.error('Update bug report error:', err);
        return res.status(500).json({ message: 'Could not update the bug report.' });
    }
});

const ADMIN_OVERVIEW_RANGES = new Set([1, 7, 30, 90]);
const ADMIN_OVERVIEW_CACHE_TTL_MS = 20_000;
const adminOverviewResponseCache = new Map();

function adminOverviewChange(current, previous) {
    const currentValue = Number(current) || 0;
    const previousValue = Number(previous) || 0;
    if (previousValue <= 0) return currentValue > 0 ? null : 0;
    return Number((((currentValue - previousValue) / previousValue) * 100).toFixed(1));
}

async function getAdminOverviewAnalytics(requestedDays) {
    const days = ADMIN_OVERVIEW_RANGES.has(Number(requestedDays)) ? Number(requestedDays) : 30;
    const now = new Date();
    const todayUtc = new Date(now);
    todayUtc.setUTCHours(0, 0, 0, 0);
    const rangeStart = new Date(todayUtc.getTime() - ((days - 1) * 86_400_000));
    const previousStart = new Date(rangeStart.getTime() - (days * 86_400_000));
    const analyticsUserMatch = { ...USER_REPORTED, isOwnerAccount: { $ne: true } };
    const excludedUserIds = await User.find({ $or: [{ excludedFromReports: true }, { isOwnerAccount: true }] }).distinct('_id');
    const customerScope = { userId: { $nin: excludedUserIds } };
    const visibleGameClauses = [
        { type: 'game', status: 'confirmed' },
        { userId: { $ne: null } },
        { 'meta.event': { $in: ADMIN_GAME_JOIN_EVENTS } },
        { createdAt: { $gte: previousStart, $lte: now } },
        {
            $or: [
                { excludedFromReports: { $ne: true } },
                { 'meta.simulated': true },
                ...['freePlay', 'freeMode', 'publicFreeMode', 'personalFreePlay'].map(key => ({ [`meta.${key}`]: true })),
                { 'meta.signature': /^simulated(?:_|$)/i },
                { 'meta.roomId': /^(?:personal-)?freeplay-/i },
                { 'meta.isFreeTicketPlay': true },
                { 'meta.event': ADMIN_GAME_JOIN_EVENTS[2] },
            ],
        },
    ];
    if (excludedUserIds.length) visibleGameClauses.push({ userId: { $nin: excludedUserIds } });

    const numeric = (field, fallback = 0) => ({
        $convert: { input: { $ifNull: [field, fallback] }, to: 'double', onError: 0, onNull: 0 },
    });
    const isCurrent = { $gte: ['$createdAt', rangeStart] };
    const isPrevious = { $and: [{ $gte: ['$createdAt', previousStart] }, { $lt: ['$createdAt', rangeStart] }] };
    const isPaid = { $eq: ['$_overviewFreePlay', false] };

    const depositUsdForBand = { $let: { vars: { known: numeric('$meta.amountUsd') }, in: {
        $cond: [{ $gt: ['$$known', 0] }, '$$known', { $multiply: [numeric('$amount'), Math.max(0, Number(SOL_PRICE_USD) || 0)] }],
    } } };
    const clashOverviewWindow = { from: previousStart, to: now, excludedUserIds, solPrice: Math.max(0, Number(SOL_PRICE_USD) || 0) };

    const depositAnalyticsMatch = await reportedTxMatch({
        ...customerScope,
        type: 'deposit',
        status: 'confirmed',
        amount: { $gt: 0 },
        createdAt: { $gte: previousStart, $lte: now },
    });
    const cashoutAnalyticsMatch = await reportedTxMatch({
        ...customerScope,
        ...buildGameCashoutTxFilter(),
        status: 'confirmed',
        createdAt: { $gte: previousStart, $lte: now },
        'meta.simulated': { $ne: true },
        'meta.isFreeTicketPlay': { $ne: true },
    });
    const ownerSweepAnalyticsMatch = await reportedTxMatch({
        ...OWNER_EARNING_EVENTS,
        createdAt: { $gte: previousStart, $lte: now },
    });
    const accountWithdrawalAnalyticsMatch = await reportedTxMatch({
        ...customerScope,
        type: 'withdraw',
        status: 'confirmed',
        'meta.event': 'account_withdrawal',
        createdAt: { $gte: previousStart, $lte: now },
    });

    const [
        playerAccountCount,
        registrations,
        newUsers,
        activeUsersCurrent,
        activeUsersPrevious,
        gameAnalytics,
        depositAnalytics,
        cashoutAnalytics,
        ownerSweepTransactions,
        accountWithdrawalAnalytics,
    ] = await Promise.all([
        User.countDocuments(analyticsUserMatch),
        User.aggregate([
            { $match: { ...analyticsUserMatch, createdAt: { $gte: previousStart, $lte: now } } },
            {
                $facet: {
                    summary: [{
                        $group: {
                            _id: null,
                            current: { $sum: { $cond: [isCurrent, 1, 0] } },
                            previous: { $sum: { $cond: [isPrevious, 1, 0] } },
                        },
                    }],
                    daily: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, registrations: { $sum: 1 } } },
                        { $sort: { _id: 1 } },
                    ],
                },
            },
        ]),
        User.find({ ...analyticsUserMatch, createdAt: { $gte: rangeStart, $lte: now } }).select('_id +analyticsVisitorKey').lean(),
        User.countDocuments({ ...analyticsUserMatch, lastActiveAt: { $gte: rangeStart, $lte: now } }),
        User.countDocuments({ ...analyticsUserMatch, lastActiveAt: { $gte: previousStart, $lt: rangeStart } }),
        Transaction.aggregate([
            { $match: { $and: visibleGameClauses } },
            {
                $set: {
                    _overviewFreePlay: {
                        $or: [
                            { $eq: [{ $ifNull: ['$meta.simulated', false] }, true] },
                            ...['freePlay', 'freeMode', 'publicFreeMode', 'personalFreePlay'].map(key => ({ $eq: [{ $ifNull: [`$meta.${key}`, false] }, true] })),
                            { $regexMatch: { input: { $convert: { input: '$meta.signature', to: 'string', onError: '', onNull: '' } }, regex: '^simulated(?:_|$)', options: 'i' } },
                            { $regexMatch: { input: { $convert: { input: '$meta.roomId', to: 'string', onError: '', onNull: '' } }, regex: '^(?:personal-)?freeplay-', options: 'i' } },
                            { $eq: [{ $ifNull: ['$meta.isFreeTicketPlay', false] }, true] },
                            { $eq: ['$meta.event', ADMIN_GAME_JOIN_EVENTS[2]] },
                        ],
                    },
                    _overviewEntryUsd: numeric('$meta.entryFeeUsd'),
                    _overviewMode: overviewModeExpression(),
                },
            },
            { $match: NOT_CLASH_OVERVIEW_ROW },
            clashOverviewEntriesUnion(clashOverviewWindow),
            {
                $facet: {
                    summary: [{
                        $group: {
                            _id: null,
                            currentGames: { $sum: { $cond: [isCurrent, 1, 0] } },
                            previousGames: { $sum: { $cond: [isPrevious, 1, 0] } },
                            currentPaidGames: { $sum: { $cond: [{ $and: [isCurrent, isPaid] }, 1, 0] } },
                            previousPaidGames: { $sum: { $cond: [{ $and: [isPrevious, isPaid] }, 1, 0] } },
                            currentFreeGames: { $sum: { $cond: [{ $and: [isCurrent, { $not: [isPaid] }] }, 1, 0] } },
                            previousFreeGames: { $sum: { $cond: [{ $and: [isPrevious, { $not: [isPaid] }] }, 1, 0] } },
                            currentPaidVolumeUsd: { $sum: { $cond: [{ $and: [isCurrent, isPaid] }, '$_overviewEntryUsd', 0] } },
                            previousPaidVolumeUsd: { $sum: { $cond: [{ $and: [isPrevious, isPaid] }, '$_overviewEntryUsd', 0] } },
                        },
                    }],
                    daily: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        {
                            $group: {
                                _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
                                paidGames: { $sum: { $cond: [isPaid, 1, 0] } },
                                freeGames: { $sum: { $cond: [isPaid, 0, 1] } },
                                paidVolumeUsd: { $sum: { $cond: [isPaid, '$_overviewEntryUsd', 0] } },
                                players: { $addToSet: '$userId' },
                            },
                        },
                        { $sort: { _id: 1 } },
                    ],
                    modes: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        {
                            $group: {
                                _id: '$_overviewMode',
                                games: { $sum: 1 },
                                paidGames: { $sum: { $cond: [isPaid, 1, 0] } },
                                freeGames: { $sum: { $cond: [isPaid, 0, 1] } },
                                paidVolumeUsd: { $sum: { $cond: [isPaid, '$_overviewEntryUsd', 0] } },
                                players: { $addToSet: '$userId' },
                            },
                        },
                        { $sort: { games: -1 } },
                    ],
                    currentPlayers: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        { $group: { _id: '$userId', games: { $sum: 1 }, paidGames: { $sum: { $cond: [isPaid, 1, 0] } } } },
                    ],
                    previousPlayers: [
                        { $match: { createdAt: { $gte: previousStart, $lt: rangeStart } } },
                        { $group: { _id: '$userId' } },
                    ],
                },
            },
        ]),
        Transaction.aggregate([
            { $match: depositAnalyticsMatch },
            {
                $facet: {
                    summary: [{
                        $group: {
                            _id: null,
                            currentCount: { $sum: { $cond: [isCurrent, 1, 0] } },
                            previousCount: { $sum: { $cond: [isPrevious, 1, 0] } },
                            currentSol: { $sum: { $cond: [isCurrent, numeric('$amount'), 0] } },
                            previousSol: { $sum: { $cond: [isPrevious, numeric('$amount'), 0] } },
                        },
                    }],
                    bands: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        ...overviewMoneyBandStages(depositUsdForBand, [5, 10, 20], ['under5', '5to10', '10to20', '20plus']),
                    ],
                    daily: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, depositSol: { $sum: numeric('$amount') } } },
                        { $sort: { _id: 1 } },
                    ],
                },
            },
        ]),
        Transaction.aggregate([
            { $match: cashoutAnalyticsMatch },
            { $set: { _overviewMode: overviewModeExpression() } },
            { $match: NOT_CLASH_OVERVIEW_ROW },
            clashOverviewCashoutsUnion(clashOverviewWindow),
            {
                $facet: {
                    summary: [{
                        $group: {
                            _id: null,
                            currentCashoutUsd: { $sum: { $cond: [isCurrent, numeric('$amount'), 0] } },
                            previousCashoutUsd: { $sum: { $cond: [isPrevious, numeric('$amount'), 0] } },
                            currentFeesUsd: { $sum: { $cond: [isCurrent, numeric('$meta.platformFee'), 0] } },
                            previousFeesUsd: { $sum: { $cond: [isPrevious, numeric('$meta.platformFee'), 0] } },
                        },
                    }],
                    bands: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        ...overviewMoneyBandStages(numeric('$amount'), [5, 20], ['under5', '5to20', '20plus']),
                    ],
                    feesByMode: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        { $group: { _id: '$_overviewMode', usd: { $sum: numeric('$meta.platformFee') } } },
                    ],
                    daily: [
                        { $match: { createdAt: { $gte: rangeStart } } },
                        {
                            $group: {
                                _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
                                cashoutUsd: { $sum: numeric('$amount') },
                                feesUsd: { $sum: numeric('$meta.platformFee') },
                            },
                        },
                        { $sort: { _id: 1 } },
                    ],
                },
            },
        ]),
        Transaction.find(ownerSweepAnalyticsMatch).select('amount currency meta createdAt').lean(),
        Transaction.aggregate([
            { $match: accountWithdrawalAnalyticsMatch },
            {
                $group: {
                    _id: null,
                    currentUsd: { $sum: { $cond: [isCurrent, numeric('$meta.amountUsd'), 0] } },
                    previousUsd: { $sum: { $cond: [isPrevious, numeric('$meta.amountUsd'), 0] } },
                    currentCount: { $sum: { $cond: [isCurrent, 1, 0] } },
                    previousCount: { $sum: { $cond: [isPrevious, 1, 0] } },
                },
            },
        ]),
    ]);

    const registrationData = registrations[0] || {};
    const gameData = gameAnalytics[0] || {};
    const depositData = depositAnalytics[0] || {};
    const cashoutData = cashoutAnalytics[0] || {};
    const registrationSummary = registrationData.summary?.[0] || {};
    const gameSummary = gameData.summary?.[0] || {};
    const depositSummary = depositData.summary?.[0] || {};
    const cashoutSummary = cashoutData.summary?.[0] || {};
    const accountWithdrawalSummary = accountWithdrawalAnalytics[0] || {};
    let currentOwnerSweepUsd = 0;
    let previousOwnerSweepUsd = 0;
    let currentOwnerSweepCount = 0;
    let previousOwnerSweepCount = 0;
    const ownerSweepDaily = new Map();
    const sweepsBySource = new Map();
    for (const tx of ownerSweepTransactions) {
        const createdAt = new Date(tx.createdAt);
        const usd = txAmountUsd(tx);
        if (createdAt >= rangeStart) {
            currentOwnerSweepUsd += usd;
            currentOwnerSweepCount += 1;
            const event = tx.meta?.event || 'other';
            const source = sweepsBySource.get(event) || { event, usd: 0, count: 0 };
            source.usd += usd;
            source.count += 1;
            sweepsBySource.set(event, source);
            const date = createdAt.toISOString().slice(0, 10);
            ownerSweepDaily.set(date, (ownerSweepDaily.get(date) || 0) + usd);
        } else {
            previousOwnerSweepUsd += usd;
            previousOwnerSweepCount += 1;
        }
    }
    const currentPlayers = gameData.currentPlayers || [];
    const uniquePlayers = currentPlayers.length;
    const uniquePaidPlayers = currentPlayers.filter(row => Number(row.paidGames) > 0).length;
    const previousPlayerIds = new Set((gameData.previousPlayers || []).map(row => String(row._id)));
    const previousUniquePlayers = previousPlayerIds.size;
    const newUserIds = new Set(newUsers.map(user => String(user._id)));
    const newUsersWhoPlayed = currentPlayers.filter(row => newUserIds.has(String(row._id))).length;
    const newUsersWhoPaid = currentPlayers.filter(row => newUserIds.has(String(row._id)) && Number(row.paidGames) > 0).length;
    const newUserCount = Number(registrationSummary.current) || 0;
    const growthWindow = { from: rangeStart, previousFrom: previousStart, to: now };
    const [visitorData, depositGrowthData] = await Promise.all([
        getVisitorAnalytics(SiteVisit, AnalyticsState, { ...growthWindow, excludedUserIds }),
        Transaction.aggregate(depositGrowthPipeline(await reportedTxMatch({ type: 'deposit', status: 'confirmed', ...customerScope }), growthWindow)),
    ]);
    const depositGrowth = summarizeDepositGrowth(depositGrowthData[0]?.accounts || [], { ...growthWindow, newUserIds: [...newUserIds] });
    const signupBrowserKeys = newUsers.map(user => user.analyticsVisitorKey).filter(Boolean);
    const returningPlayers = currentPlayers.filter(row => previousPlayerIds.has(String(row._id))).length;

    const dailyMap = new Map();
    for (let index = 0; index < days; index += 1) {
        const date = new Date(rangeStart.getTime() + (index * 86_400_000)).toISOString().slice(0, 10);
        dailyMap.set(date, {
            date,
            registrations: 0,
            paidGames: 0,
            freeGames: 0,
            uniquePlayers: 0,
            paidVolumeUsd: 0,
            cashoutUsd: 0,
            feesUsd: 0,
            depositsUsd: 0,
            ownerSweepUsd: 0,
            visitors: visitorData.since ? 0 : null,
            depositors: 0,
        });
    }
    for (const row of registrationData.daily || []) dailyMap.get(row._id).registrations = Number(row.registrations) || 0;
    for (const row of gameData.daily || []) Object.assign(dailyMap.get(row._id), {
        paidGames: Number(row.paidGames) || 0,
        freeGames: Number(row.freeGames) || 0,
        paidVolumeUsd: Number((Number(row.paidVolumeUsd) || 0).toFixed(2)),
        uniquePlayers: Array.isArray(row.players) ? row.players.filter(Boolean).length : 0,
    });
    for (const row of cashoutData.daily || []) Object.assign(dailyMap.get(row._id), {
        cashoutUsd: Number((Number(row.cashoutUsd) || 0).toFixed(2)),
        feesUsd: Number((Number(row.feesUsd) || 0).toFixed(2)),
    });
    for (const row of depositData.daily || []) dailyMap.get(row._id).depositsUsd = Number(((Number(row.depositSol) || 0) * SOL_PRICE_USD).toFixed(2));
    for (const row of visitorData.daily) if (dailyMap.has(row._id)) dailyMap.get(row._id).visitors = row.visitors;
    for (const row of depositGrowthData[0]?.daily || []) if (dailyMap.has(row._id)) dailyMap.get(row._id).depositors = row.depositors;
    // Missing historical traffic is unknown, not a fictional zero.
    for (const day of dailyMap.values()) if (!visitorData.since || day.date < new Date(visitorData.since).toISOString().slice(0, 10)) day.visitors = null;
    for (const [date, usd] of ownerSweepDaily) {
        if (dailyMap.has(date)) dailyMap.get(date).ownerSweepUsd = Number(usd.toFixed(2));
    }

    const currentGames = Number(gameSummary.currentGames) || 0;
    const previousGames = Number(gameSummary.previousGames) || 0;
    const currentPaidGames = Number(gameSummary.currentPaidGames) || 0;
    const currentFreeGames = Number(gameSummary.currentFreeGames) || 0;
    const paidVolumeUsd = Number((Number(gameSummary.currentPaidVolumeUsd) || 0).toFixed(2));
    const previousPaidVolumeUsd = Number((Number(gameSummary.previousPaidVolumeUsd) || 0).toFixed(2));
    const depositsUsd = Number(((Number(depositSummary.currentSol) || 0) * SOL_PRICE_USD).toFixed(2));
    const previousDepositsUsd = Number(((Number(depositSummary.previousSol) || 0) * SOL_PRICE_USD).toFixed(2));

    return {
        schemaVersion: 6,
        breakdowns: buildAdminOverviewBreakdowns({
            newUserCount, newUsersWhoPlayed, newUsersWhoPaid, newUserIds, from: rangeStart,
            visitorData, depositAccounts: depositGrowthData[0]?.accounts || [], currentPlayers, gameModes: gameData.modes || [],
            depositBands: depositData.bands || [], cashoutBands: cashoutData.bands || [],
            feesByMode: cashoutData.feesByMode || [], sweepsBySource: [...sweepsBySource.values()],
        }),
        growth: {
            ...depositGrowth,
            visitorTrackingSince: visitorData.since,
            visitorPeriodComplete: visitorData.complete,
            visitorPreviousComplete: visitorData.previousComplete,
            visitors: visitorData.since ? visitorData.visitors : null,
            previousVisitors: visitorData.since ? visitorData.previousVisitors : null,
            devices: visitorData.devices,
            signupBrowsers: newUserCount === 0 ? 0 : signupBrowserKeys.length ? new Set(signupBrowserKeys).size : null,
            attributedSignups: signupBrowserKeys.length,
            unattributedSignups: newUserCount - signupBrowserKeys.length,
            returningPlayers,
            returningPlayerPct: uniquePlayers > 0 ? Number((returningPlayers / uniquePlayers * 100).toFixed(1)) : 0,
            signupDepositPct: newUserCount > 0 ? Number((depositGrowth.newUsersWhoDeposited / newUserCount * 100).toFixed(1)) : 0,
            averageDepositUsd: depositGrowth.deposits > 0 ? Number((depositGrowth.depositSol * SOL_PRICE_USD / depositGrowth.deposits).toFixed(2)) : 0,
            netDepositsUsd: Number((depositsUsd - (Number(accountWithdrawalSummary.currentUsd) || 0)).toFixed(2)),
        },
        days,
        from: rangeStart,
        to: now,
        playerAccountCount,
        totals: {
            newUsers: newUserCount,
            activeUsers: activeUsersCurrent,
            games: currentGames,
            paidGames: currentPaidGames,
            freeGames: currentFreeGames,
            uniquePlayers,
            uniquePaidPlayers,
            paidVolumeUsd,
            cashoutUsd: Number((Number(cashoutSummary.currentCashoutUsd) || 0).toFixed(2)),
            feesUsd: Number((Number(cashoutSummary.currentFeesUsd) || 0).toFixed(2)),
            ownerSweepUsd: Number(currentOwnerSweepUsd.toFixed(2)),
            ownerSweepCount: currentOwnerSweepCount,
            depositsUsd,
            deposits: Number(depositSummary.currentCount) || 0,
            accountWithdrawalsUsd: Number((Number(accountWithdrawalSummary.currentUsd) || 0).toFixed(2)),
            accountWithdrawals: Number(accountWithdrawalSummary.currentCount) || 0,
            newUsersWhoPlayed,
            newUsersWhoPaid,
        },
        previous: {
            newUsers: Number(registrationSummary.previous) || 0,
            activeUsers: activeUsersPrevious,
            games: previousGames,
            uniquePlayers: previousUniquePlayers,
            paidVolumeUsd: previousPaidVolumeUsd,
            cashoutUsd: Number((Number(cashoutSummary.previousCashoutUsd) || 0).toFixed(2)),
            feesUsd: Number((Number(cashoutSummary.previousFeesUsd) || 0).toFixed(2)),
            ownerSweepUsd: Number(previousOwnerSweepUsd.toFixed(2)),
            ownerSweepCount: previousOwnerSweepCount,
            depositsUsd: previousDepositsUsd,
            deposits: Number(depositSummary.previousCount) || 0,
            accountWithdrawalsUsd: Number((Number(accountWithdrawalSummary.previousUsd) || 0).toFixed(2)),
            accountWithdrawals: Number(accountWithdrawalSummary.previousCount) || 0,
        },
        changes: {
            newUsers: adminOverviewChange(newUserCount, registrationSummary.previous),
            activeUsers: adminOverviewChange(activeUsersCurrent, activeUsersPrevious),
            games: adminOverviewChange(currentGames, previousGames),
            uniquePlayers: adminOverviewChange(uniquePlayers, previousUniquePlayers),
            paidVolumeUsd: adminOverviewChange(paidVolumeUsd, previousPaidVolumeUsd),
            depositsUsd: adminOverviewChange(depositsUsd, previousDepositsUsd),
            ownerSweepUsd: adminOverviewChange(currentOwnerSweepUsd, previousOwnerSweepUsd),
        },
        averages: {
            registrationsPerDay: Number((newUserCount / days).toFixed(1)),
            gamesPerDay: Number((currentGames / days).toFixed(1)),
            uniquePlayersPerDay: Number(([...dailyMap.values()].reduce((sum, day) => sum + day.uniquePlayers, 0) / days).toFixed(1)),
            gamesPerPlayer: Number((uniquePlayers > 0 ? currentGames / uniquePlayers : 0).toFixed(1)),
            paidEntryUsd: Number((currentPaidGames > 0 ? paidVolumeUsd / currentPaidGames : 0).toFixed(2)),
            ownerSweepUsdPerDay: Number((currentOwnerSweepUsd / days).toFixed(2)),
        },
        rates: {
            activeAccountPct: Number((playerAccountCount > 0 ? (activeUsersCurrent / playerAccountCount) * 100 : 0).toFixed(1)),
            newUserPlayPct: Number((newUserCount > 0 ? (newUsersWhoPlayed / newUserCount) * 100 : 0).toFixed(1)),
            newUserPaidPct: Number((newUserCount > 0 ? (newUsersWhoPaid / newUserCount) * 100 : 0).toFixed(1)),
            paidGamePct: Number((currentGames > 0 ? (currentPaidGames / currentGames) * 100 : 0).toFixed(1)),
        },
        daily: [...dailyMap.values()],
        modes: (gameData.modes || []).map(row => ({
            mode: row._id,
            games: Number(row.games) || 0,
            paidGames: Number(row.paidGames) || 0,
            freeGames: Number(row.freeGames) || 0,
            paidVolumeUsd: Number((Number(row.paidVolumeUsd) || 0).toFixed(2)),
            uniquePlayers: Array.isArray(row.players) ? row.players.filter(Boolean).length : 0,
        })),
    };
}

app.get('/api/admin/dashboard/overview', authenticateAdmin, async (req, res) => {
    try {
        const days = ADMIN_OVERVIEW_RANGES.has(Number(req.query.days)) ? Number(req.query.days) : 30;
        const cached = adminOverviewResponseCache.get(days);
        if (req.query.refresh !== '1' && cached && (Date.now() - cached.storedAt) < ADMIN_OVERVIEW_CACHE_TTL_MS) {
            return res.json({ ...cached.payload, cache: { hit: true, generatedAt: new Date(cached.storedAt).toISOString() } });
        }
        const depositMatch = await reportedTxMatch({ type: 'deposit', status: 'confirmed' });
        const withdrawMatch = await reportedTxMatch({
            type: 'withdraw',
            status: 'confirmed',
            'meta.event': { $nin: ['pool_sweep', 'br_owner_sweep', 'reward_owner_surplus_sweep', 'reward_pool_factory_reset', 'affiliate_pool_factory_reset'] },
        });
        const [depositAgg, withdrawAgg, excludedTxCount, excludedUsersCount, ownerEarnings, userBalanceAgg, ownerAccountAgg, rewardPoolState, commerceStats, analytics] = await Promise.all([
            Transaction.aggregate([
                { $match: depositMatch },
                { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
            ]),
            Transaction.aggregate([
                { $match: withdrawMatch },
                { $group: { _id: null, txs: { $push: { amount: '$amount', currency: '$currency', meta: '$meta' } }, count: { $sum: 1 } } },
            ]),
            Transaction.countDocuments({ excludedFromReports: true }),
            User.countDocuments({ excludedFromReports: true }),
            computeOwnerEarnings(),
            User.aggregate([
                { $match: USER_REPORTED },
                {
                    $group: {
                        _id: null,
                        totalBalanceSol: { $sum: { $ifNull: ['$balance', 0] } },
                        accountCount: { $sum: 1 },
                        totalSponsoredPotentialRewards: { $sum: { $ifNull: ['$sponsoredRewardsBalance', 0] } },
                        totalSponsoredRewards: { $sum: {
                            $cond: [
                                { $or: [
                                    { $eq: ['$sponsoredRewardsCompleted', true] },
                                    { $eq: ['$sponsoredRewardsUnlocked', true] },
                                ] },
                                { $ifNull: ['$sponsoredRewardsBalance', 0] },
                                { $min: [
                                    { $ifNull: ['$sponsoredRewardsBalance', 0] },
                                    { $ifNull: ['$fundedRewardsUsd', 0] },
                                ] },
                            ],
                        } },
                        totalPermanentRewardsUsdMicros: { $sum: { $ifNull: ['$permanentRewardsBalanceUsdMicros', 0] } },
                        totalPermanentProgressRewardUsdMicros: { $sum: { $ifNull: ['$permanentRewardProgressEarnedUsdMicros', 0] } },
                        totalRetainedWinnings: { $sum: { $ifNull: ['$rentFallbackBalanceUsd', 0] } },
                        activeSponsoredPlayers: { $sum: { $cond: [{ $or: [
                            { $gt: ['$sponsoredRewardsBalance', 0] },
                            { $gt: ['$permanentRewardsBalanceUsdMicros', 0] },
                            { $gt: ['$permanentRewardProgressVolumeUsdMicros', 0] },
                        ] }, 1, 0] } },
                        completedBeginnerChallenges: { $sum: { $cond: [{ $eq: ['$sponsoredRewardsCompleted', true] }, 1, 0] } },
                        unusedFreeTickets: { $sum: { $cond: [{ $and: [{ $eq: ['$hasFreeTicket', true] }, { $ne: ['$freeTicketUsed', true] }] }, 1, 0] } },
                        usedFreeTickets: { $sum: { $cond: [{ $eq: ['$freeTicketUsed', true] }, 1, 0] } }
                    }
                }
            ]),
            User.aggregate([
                { $match: { isOwnerAccount: true } },
                {
                    $group: {
                        _id: null,
                        totalBalanceSol: { $sum: { $ifNull: ['$balance', 0] } },
                        accountCount: { $sum: 1 },
                    }
                }
            ]),
            RewardPoolState.findOne({ key: 'global' }).lean(),
            agarCommerce.getAdminOverviewStats(),
            getAdminOverviewAnalytics(days),
        ]);

        const totalDepositsSol = depositAgg[0]?.total ?? 0;
        const totalDepositsUsd = totalDepositsSol * SOL_PRICE_USD;

        let totalWithdrawalsUsd = 0;
        for (const tx of withdrawAgg[0]?.txs ?? []) {
            totalWithdrawalsUsd += txAmountUsd(tx);
        }

        const totalUserBalanceSol = userBalanceAgg[0]?.totalBalanceSol ?? 0;
        const totalAccounts = userBalanceAgg[0]?.accountCount ?? 0;
        const ownerAccountBalanceSol = ownerAccountAgg[0]?.totalBalanceSol ?? 0;
        const ownerAccountCount = ownerAccountAgg[0]?.accountCount ?? 0;

        const payload = {
            totalDepositsUsd: Number(totalDepositsUsd.toFixed(2)),
            totalDepositsSol: Number(totalDepositsSol.toFixed(6)),
            totalWithdrawalsUsd: Number(totalWithdrawalsUsd.toFixed(2)),
            depositCount: depositAgg[0]?.count ?? 0,
            withdrawalCount: withdrawAgg[0]?.count ?? 0,
            ownerEarningsUsd: ownerEarnings.totalUsd,
            ownerEarningsSol: ownerEarnings.totalSol,
            ownerSweepCount: ownerEarnings.sweepCount,
            ownerEarningsArenaSol: ownerEarnings.arenaSweepSol,
            ownerEarningsBrSol: ownerEarnings.brSweepSol,
            rewardPoolBalanceUsd: Number(getCachedPendingRewardUsd().toFixed(2)),
            rewardOwnerSurplusUsd: Number((Number(rewardPoolState?.ownerSurplusUsd) || 0).toFixed(6)),
            totalAccounts,
            totalUserBalanceSol: Number(totalUserBalanceSol.toFixed(6)),
            totalUserBalanceUsd: Number((totalUserBalanceSol * SOL_PRICE_USD).toFixed(2)),
            ownerAccountCount,
            ownerAccountBalanceSol: Number(ownerAccountBalanceSol.toFixed(6)),
            ownerAccountBalanceUsd: Number((ownerAccountBalanceSol * SOL_PRICE_USD).toFixed(2)),
            totalSponsoredRewards: userBalanceAgg[0]?.totalSponsoredRewards ?? 0,
            totalSponsoredPotentialRewards: userBalanceAgg[0]?.totalSponsoredPotentialRewards ?? 0,
            totalPermanentRewards: (userBalanceAgg[0]?.totalPermanentRewardsUsdMicros ?? 0) / 1_000_000,
            totalPermanentProgressReserve: permanentProgressReserveUsd(userBalanceAgg[0]?.totalPermanentProgressRewardUsdMicros),
            totalRetainedWinnings: userBalanceAgg[0]?.totalRetainedWinnings ?? 0,
            activeSponsoredPlayers: userBalanceAgg[0]?.activeSponsoredPlayers ?? 0,
            completedBeginnerChallenges: userBalanceAgg[0]?.completedBeginnerChallenges ?? 0,
            unusedFreeTickets: userBalanceAgg[0]?.unusedFreeTickets ?? 0,
            usedFreeTickets: userBalanceAgg[0]?.usedFreeTickets ?? 0,
            skinBuyerCount: commerceStats.skinBuyerCount,
            userTokenBalance: commerceStats.userTokenBalance,
            userTokenBalanceUsd: commerceStats.userTokenBalanceUsd,
            tokenHolderCount: commerceStats.tokenHolderCount,
            tokenPriceUsd: commerceStats.tokenPriceUsd,
            tokenSymbol: commerceStats.tokenSymbol,
            excludedTxCount,
            excludedUsersCount,
            solPrice: SOL_PRICE_USD,
            analytics,
        };
        const storedAt = Date.now();
        adminOverviewResponseCache.set(days, { storedAt, payload });
        return res.json({ ...payload, cache: { hit: false, generatedAt: new Date(storedAt).toISOString() } });
    } catch (err) {
        console.error('Admin overview error:', err);
        res.status(500).json({ error: err.message });
    }
});

async function loadRewardHistory(compact) {
    const walletEventNames = [
        'reward_pool_contribution',
        'reward_pool_correction',
        'reward_pool_sweep',
        'sponsored_rewards_claim',
        'affiliate_payout',
        'reward_owner_surplus_sweep',
        'reward_pool_factory_reset',
        'admin_reward_adjustment',
    ];
    const [rewardTxs, recentClaims, walletTxs] = await Promise.all([
        Transaction.find({
            $or: [
                { 'meta.event': { $in: ['sponsored_rewards_claim', 'tournament_reward', 'tournament_reward_claim', 'free_ticket_join'] } },
                { 'meta.freeTicketChallengeApplied': true },
                { 'meta.challengeProgressApplied': true },
                { 'meta.starterRewardCompleted': true },
                { 'meta.permanentRewardApplied': true },
                { 'meta.isFreeTicketPlay': true },
                { 'meta.isRentExemptFallback': true },
                { 'meta.action': 'reset_unfinished_rewards' },
            ],
        }).sort({ createdAt: -1 }).limit(120).lean(),
        RewardClaim.find({})
            .sort({ updatedAt: -1 })
            .limit(compact ? 12 : 30)
            .populate('userId', 'username email')
            .lean(),
        Transaction.find({ 'meta.event': { $in: walletEventNames } })
            .sort({ createdAt: -1 })
            .limit(compact ? 14 : 80)
            .lean(),
    ]);
    const userIds = [...new Set([...rewardTxs, ...walletTxs].map(tx => tx.userId?.toString()).filter(Boolean))];
    const users = await User.find({ _id: { $in: userIds } }).select('username').lean();
    const userMap = Object.fromEntries(users.map(user => [user._id.toString(), user]));
    const activity = [];
    const pushActivity = (tx, kind, title, amountUsd, details, wallet = 'reward') => {
        const user = userMap[tx.userId?.toString()];
        activity.push({
            id: `${tx._id}:${kind}`,
            transactionId: tx._id,
            userId: tx.userId || null,
            username: user?.username || 'Unknown',
            kind,
            title,
            amountUsd: Number((Number(amountUsd) || 0).toFixed(6)),
            details,
            wallet,
            status: tx.status,
            createdAt: tx.createdAt,
        });
    };
    for (const tx of rewardTxs) {
        const meta = tx.meta || {};
        if (meta.freeTicketChallengeApplied) pushActivity(tx, 'free-ticket', 'Free ticket unlocked', 0, 'Completed the first qualifying real-money game challenge');
        if (meta.event === 'free_ticket_join') pushActivity(tx, 'free-ticket', 'Free ticket used', 0, `${meta.mode || 'Normal'} · $${Number(meta.entryFeeUsd || 0).toFixed(2)} room`);
        if (meta.isFreeTicketPlay && (tx.type === 'withdraw' || meta.rewardEligibleUsd != null)) {
            const credited = Number(meta.rewardCreditedUsd) || 0;
            const eligible = Number(meta.rewardEligibleUsd) || 0;
            pushActivity(tx, 'starter', credited > 0 ? 'Free-ticket reward credited' : 'Free-ticket reward blocked', credited, `${meta.mode || 'Arena'} · eligible $${eligible.toFixed(2)}${meta.rewardBlocked ? ' · blocked' : ''}`);
        }
        if (meta.challengeProgressApplied) {
            pushActivity(tx, 'starter-progress', meta.starterRewardCompleted ? 'Starter challenge completed' : 'Starter challenge progress', Number(meta.starterRewardAmountUsd) || 0, `$${Number(meta.entryFeeUsd || 0).toFixed(2)} ${meta.mode || 'normal'} game`);
        }
        if (meta.permanentRewardApplied) {
            pushActivity(tx, 'permanent', Number(meta.permanentRewardUnlockedUsd) > 0 ? 'Permanent reward unlocked' : 'Permanent reward progress', Number(meta.permanentRewardUnlockedUsd) || Number(meta.permanentRewardContributionUsd) || 0, `$${Number(meta.permanentCashoutVolumeUsd || 0).toFixed(2)} cashout volume · ${Number(meta.permanentRewardCyclesCompleted) || 0} cycle(s)`);
        }
        if (meta.isRentExemptFallback) pushActivity(tx, 'retained', 'Cashout retained for player', txAmountUsd(tx), 'Destination wallet was below Solana rent minimum');
        if (meta.event === 'sponsored_rewards_claim') {
            pushActivity(tx, 'claim', 'Reward-wallet claim paid', -(Number(meta.amountUsd) || txAmountUsd(tx)), `Starter $${Number(meta.starterAmountUsd || 0).toFixed(2)} · permanent $${Number(meta.permanentAmountUsd || 0).toFixed(2)} · retained $${Number(meta.retainedWinningsAmountUsd || 0).toFixed(2)}`);
        }
        if (meta.event === 'tournament_reward') pushActivity(tx, 'tournament', 'Tournament prize credited', Number(meta.amountUsd) || txAmountUsd(tx), `${meta.tournamentName || 'Tournament'} · placement #${meta.placement || '—'}`, 'tournament');
        if (meta.event === 'tournament_reward_claim') pushActivity(tx, 'tournament-claim', 'Tournament reward claimed', -(Number(meta.amountUsd) || txAmountUsd(tx)), 'Paid from the tournament reward balance', 'tournament');
        if (meta.action === 'reset_unfinished_rewards') pushActivity(tx, 'reset', 'Unfinished rewards reset', -(Number(meta.releasedToOwnerSurplusUsd) || 0), 'Funded reserve released to owner surplus; lifetime and tournament history preserved');
    }

    const claims = recentClaims.map(claim => ({
        id: claim._id,
        username: claim.userId?.username || claim.userId?.email || 'Unknown',
        userId: claim.userId?._id || null,
        amountUsd: Number((Number(claim.amountUsd) || 0).toFixed(6)),
        sponsoredAmountUsd: Number((Number(claim.sponsoredAmountUsd) || 0).toFixed(6)),
        permanentAmountUsd: Number((Number(claim.permanentAmountUsd) || 0).toFixed(6)),
        retainedAmountUsd: Number((Number(claim.rentFallbackAmountUsd) || 0).toFixed(6)),
        solAmount: claim.solAmount == null ? null : Number(claim.solAmount),
        status: claim.status,
        signature: claim.signature || null,
        error: claim.error || null,
        createdAt: claim.createdAt,
        updatedAt: claim.updatedAt,
    }));

    const walletActivity = walletTxs.map(tx => {
        const meta = tx.meta || {};
        const event = meta.event;
        const user = userMap[tx.userId?.toString()];
        let direction = 'accounting';
        let title = meta.reason || event;
        let details = 'Reward accounting updated';
        let amountUsd = 0;
        if (event === 'reward_pool_sweep') {
            direction = 'in';
            title = 'Received from house wallet';
            amountUsd = Number(meta.amountUsd) || txAmountUsd(tx);
            details = `${Number(meta.solAmount || tx.amount || 0).toFixed(6)} SOL transferred into the reward wallet`;
        } else if (event === 'sponsored_rewards_claim') {
            direction = 'out';
            title = 'Player reward paid';
            amountUsd = Number(meta.amountUsd) || txAmountUsd(tx);
            details = `${user?.username || 'Unknown'} · starter $${Number(meta.starterAmountUsd || 0).toFixed(2)} · permanent $${Number(meta.permanentAmountUsd || 0).toFixed(2)} · retained $${Number(meta.retainedWinningsAmountUsd || 0).toFixed(2)}`;
        } else if (event === 'affiliate_payout') {
            direction = 'out';
            title = 'Affiliate reward paid';
            amountUsd = txAmountUsd(tx);
            details = `${user?.username || 'Unknown'} · paid to affiliate wallet`;
        } else if (event === 'reward_owner_surplus_sweep') {
            direction = 'out';
            title = 'Safe surplus withdrawn';
            amountUsd = Number(meta.amountUsd) || txAmountUsd(tx);
            details = 'Reward wallet → owner vault';
        } else if (event === 'reward_pool_factory_reset') {
            direction = 'out';
            title = 'Reward pool reset withdrawal';
            amountUsd = Number(meta.amountUsd) || txAmountUsd(tx);
            details = `Reward wallet → owner vault · $${Number(meta.retainedBufferUsd || 0).toFixed(2)} retained as buffer`;
        } else if (event === 'reward_pool_contribution') {
            title = 'Game fee reserved for rewards';
            amountUsd = Number(meta.contributionUsd) || 0;
            details = `${user?.username || 'Unknown'} · ${meta.mode || 'game'} · waits in house until settlement`;
        } else if (event === 'reward_pool_correction') {
            title = 'Pending reward reserve corrected';
            amountUsd = Number(meta.correctionUsd) || 0;
            details = meta.reason || 'Accounting correction';
        } else if (event === 'admin_reward_adjustment') {
            title = 'Admin changed reward balances';
            details = user?.username || 'Admin adjustment';
        }
        return {
            id: tx._id,
            event,
            direction,
            title,
            details,
            amountUsd: Number((Number(amountUsd) || 0).toFixed(6)),
            solAmount: meta.solAmount == null ? null : Number(meta.solAmount),
            status: tx.status,
            signature: meta.signature || null,
            createdAt: tx.createdAt,
        };
    });

    return { activity: activity.slice(0, 40), claims, walletActivity };
}

app.get('/api/admin/dashboard/rewards', authenticateAdmin, async (req, res) => {
    try {
        if (req.query.section === 'history') return res.json(await loadRewardHistory(true));
        // Skip accounts without a ticket, challenge progress or reward balance before building rows.
        const rewardAccounts = {
            $or: [
                { hasFreeTicket: true }, { freeTicketUsed: true }, { freeTicketChallengeCompleted: true },
                { sponsoredRewardsCompleted: true }, { sponsoredRewardsUnlocked: true },
                { completedFiveDollarNormalGames: { $gt: 0 } }, { completedTenDollarNormalGames: { $gt: 0 } },
                { sponsoredRewardsBalance: { $gt: 0 } }, { fundedRewardsUsd: { $gt: 0 } },
                { permanentRewardProgressVolumeUsdMicros: { $gt: 0 } }, { permanentRewardProgressEarnedUsdMicros: { $gt: 0 } },
                { permanentRewardsBalanceUsdMicros: { $gt: 0 } }, { rentFallbackBalanceUsd: { $gt: 0 } },
                { rewardClaimReservedUsd: { $gt: 0 } }, { tournamentRewardsBalance: { $gt: 0 } },
                { tournamentRewardClaimReservedUsd: { $gt: 0 } },
            ],
        };
        const [users, rewardPoolState, affiliateMicros] = await Promise.all([
            User.find(rewardAccounts).select([
            'username', 'email', 'excludedFromReports', 'isOwnerAccount',
            'rewardsDisabled', 'rewardsDisabledReason',
            'hasFreeTicket', 'freeTicketUsed', 'freeTicketChallengeCompleted',
            'completedFiveDollarNormalGames', 'completedTenDollarNormalGames',
            'sponsoredRewardsCompleted', 'sponsoredRewardsUnlocked',
            'sponsoredRewardsBalance', 'fundedRewardsUsd',
            'permanentRewardProgressVolumeUsdMicros', 'permanentRewardProgressEarnedUsdMicros',
            'permanentRewardsBalanceUsdMicros', 'permanentRewardLifetimeVolumeUsdMicros',
            'permanentRewardLifetimeEarnedUsdMicros', 'permanentRewardCyclesCompleted',
            'rentFallbackBalanceUsd', 'rewardClaimInProgress', 'rewardClaimReservedUsd',
            'tournamentRewardsBalance', 'tournamentRewardClaimInProgress', 'tournamentRewardClaimReservedUsd',
            'lastActiveAt',
            ].join(' ')).lean(),
            hydrateRewardPoolState(),
            getOutstandingAffiliateLiabilityUsdMicros(),
        ]);

        const { cycleVolumeUsd } = serializePermanentRewards();
        const owners = users.map(user => {
            const starterPotentialUsd = Math.max(0, Number(user.sponsoredRewardsBalance) || 0);
            const starterUsd = getStarterRewardLiabilityUsd(user);
            const starterUnfundedUsd = Math.max(0, starterPotentialUsd - starterUsd);
            const permanentUsd = (Number(user.permanentRewardsBalanceUsdMicros) || 0) / 1_000_000;
            const permanentProgressUsd = (Number(user.permanentRewardProgressEarnedUsdMicros) || 0) / 1_000_000;
            const permanentProgressVolumeUsd = (Number(user.permanentRewardProgressVolumeUsdMicros) || 0) / 1_000_000;
            const retainedUsd = Number(user.rentFallbackBalanceUsd) || 0;
            const reservedUsd = Number(user.rewardClaimReservedUsd) || 0;
            const tournamentUsd = Number(user.tournamentRewardsBalance) || 0;
            const tournamentReservedUsd = Number(user.tournamentRewardClaimReservedUsd) || 0;
            const requirements = getStarterRewardFundingRequirements(starterPotentialUsd);
            const rewardWalletUsd = starterUsd + permanentUsd + permanentProgressUsd + retainedUsd + reservedUsd;
            const otherRewardsUsd = tournamentUsd + tournamentReservedUsd;
            const reasons = [];
            if (starterUsd > 0) reasons.push({ key: 'starter', label: 'Starter reserve', amountUsd: starterUsd });
            if (permanentUsd > 0) reasons.push({ key: 'permanent', label: 'Permanent rewards', amountUsd: permanentUsd });
            if (permanentProgressUsd > 0) reasons.push({ key: 'progress', label: 'Permanent progress reserve', amountUsd: permanentProgressUsd });
            if (retainedUsd > 0) reasons.push({ key: 'retained', label: 'Retained cashout', amountUsd: retainedUsd });
            if (reservedUsd > 0) reasons.push({ key: 'reserved', label: 'Claim reserved', amountUsd: reservedUsd });
            if (tournamentUsd > 0 || tournamentReservedUsd > 0) reasons.push({ key: 'tournament', label: 'Tournament wallet', amountUsd: otherRewardsUsd });

            return {
                id: user._id,
                resetBlocked: resetBlockReason(user),
                username: user.username,
                email: user.email || null,
                excludedFromReports: !!user.excludedFromReports,
                isOwnerAccount: !!user.isOwnerAccount,
                rewardsDisabled: !!user.rewardsDisabled,
                rewardsDisabledReason: user.rewardsDisabledReason || '',
                lastActiveAt: user.lastActiveAt || null,
                rewardWalletUsd: Number(rewardWalletUsd.toFixed(6)),
                otherRewardsUsd: Number(otherRewardsUsd.toFixed(6)),
                totalRewardsUsd: Number((rewardWalletUsd + otherRewardsUsd).toFixed(6)),
                breakdown: {
                    starterUsd: Number(starterUsd.toFixed(6)),
                    starterPotentialUsd: Number(starterPotentialUsd.toFixed(6)),
                    starterUnfundedUsd: Number(starterUnfundedUsd.toFixed(6)),
                    starterFundedUsd: Number((Number(user.fundedRewardsUsd) || 0).toFixed(6)),
                    permanentUsd: Number(permanentUsd.toFixed(6)),
                    permanentProgressUsd: Number(permanentProgressUsd.toFixed(6)),
                    permanentProgressVolumeUsd: Number(permanentProgressVolumeUsd.toFixed(6)),
                    permanentCycleVolumeUsd: cycleVolumeUsd,
                    permanentLifetimeVolumeUsd: Number(((Number(user.permanentRewardLifetimeVolumeUsdMicros) || 0) / 1_000_000).toFixed(6)),
                    permanentLifetimeEarnedUsd: Number(((Number(user.permanentRewardLifetimeEarnedUsdMicros) || 0) / 1_000_000).toFixed(6)),
                    permanentCyclesCompleted: Number(user.permanentRewardCyclesCompleted) || 0,
                    retainedUsd: Number(retainedUsd.toFixed(6)),
                    reservedUsd: Number(reservedUsd.toFixed(6)),
                    tournamentUsd: Number(tournamentUsd.toFixed(6)),
                    tournamentReservedUsd: Number(tournamentReservedUsd.toFixed(6)),
                },
                starterChallenge: {
                    status: user.sponsoredRewardsCompleted || user.sponsoredRewardsUnlocked ? 'completed' : user.freeTicketUsed ? 'in-progress' : 'not-started',
                    fiveDollarGames: Number(user.completedFiveDollarNormalGames) || 0,
                    fiveDollarRequired: requirements.req5,
                    tenDollarGames: Number(user.completedTenDollarNormalGames) || 0,
                    tenDollarRequired: requirements.req10,
                },
                freeTicket: {
                    challengeCompleted: !!user.freeTicketChallengeCompleted,
                    available: !!user.hasFreeTicket && !user.freeTicketUsed,
                    used: !!user.freeTicketUsed,
                },
                claimInProgress: !!user.rewardClaimInProgress,
                tournamentClaimInProgress: !!user.tournamentRewardClaimInProgress,
                reasons,
            };
        }).filter(owner => !owner.resetBlocked || owner.totalRewardsUsd > 0 || owner.freeTicket.available || owner.freeTicket.used || owner.starterChallenge.status !== 'not-started')
            .sort((a, b) => b.rewardWalletUsd - a.rewardWalletUsd || b.totalRewardsUsd - a.totalRewardsUsd);

        const totals = owners.reduce((result, owner) => {
            result.rewardWalletLiabilityUsd += owner.rewardWalletUsd;
            result.tournamentLiabilityUsd += owner.otherRewardsUsd;
            result.starterUsd += owner.breakdown.starterUsd;
            result.starterPotentialUsd += owner.breakdown.starterPotentialUsd;
            result.starterUnfundedUsd += owner.breakdown.starterUnfundedUsd;
            result.permanentUsd += owner.breakdown.permanentUsd;
            result.permanentProgressUsd += owner.breakdown.permanentProgressUsd;
            result.retainedUsd += owner.breakdown.retainedUsd;
            result.reservedUsd += owner.breakdown.reservedUsd;
            if (owner.rewardWalletUsd > 0) result.rewardWalletOwners += 1;
            if (owner.totalRewardsUsd > 0) result.rewardOwners += 1;
            return result;
        }, { rewardWalletLiabilityUsd: 0, tournamentLiabilityUsd: 0, starterUsd: 0, starterPotentialUsd: 0, starterUnfundedUsd: 0, permanentUsd: 0, permanentProgressUsd: 0, retainedUsd: 0, reservedUsd: 0, rewardWalletOwners: 0, rewardOwners: 0 });
        for (const key of Object.keys(totals)) {
            if (key.endsWith('Usd')) totals[key] = Number(totals[key].toFixed(6));
        }
        const affiliateLiabilityUsd = microsToUsd(affiliateMicros);
        totals.affiliateUsd = Number(affiliateLiabilityUsd.toFixed(6));
        totals.playerRewardWalletLiabilityUsd = totals.rewardWalletLiabilityUsd;
        totals.rewardWalletLiabilityUsd = Number((totals.rewardWalletLiabilityUsd + affiliateLiabilityUsd).toFixed(6));
        totals.pendingHouseUsd = Number((Math.max(0, Number(rewardPoolState?.pendingHouseUsd) || 0)).toFixed(6));

        if (req.query.section === 'owners') {
            return res.json({
                totals,
                owners: owners.map(owner => ({
                    id: owner.id,
                    username: owner.username,
                    email: owner.email,
                    isOwnerAccount: owner.isOwnerAccount,
                    rewardsDisabled: owner.rewardsDisabled,
                    rewardWalletUsd: owner.rewardWalletUsd,
                    reasons: owner.reasons,
                    starterChallenge: owner.starterChallenge,
                    freeTicket: owner.freeTicket,
                    claimInProgress: owner.claimInProgress,
                    tournamentClaimInProgress: owner.tournamentClaimInProgress,
                    resetBlocked: owner.resetBlocked,
                    breakdown: {
                        permanentProgressVolumeUsd: owner.breakdown.permanentProgressVolumeUsd,
                        permanentCycleVolumeUsd: owner.breakdown.permanentCycleVolumeUsd,
                        permanentCyclesCompleted: owner.breakdown.permanentCyclesCompleted,
                    },
                })),
            });
        }
        return res.json({ totals, owners, ...await loadRewardHistory(false) });
    } catch (err) {
        console.error('Admin rewards dashboard error:', err);
        return res.status(500).json({ message: 'Could not load reward ownership.' });
    }
});

function getAdminArenaPlayType(player, room) {
    const freePlay = DEV_FREE_PLAY
        || player?.personalFreePlay === true
        || room?.personalFreePlay === true
        || room?.isSandbox === true;
    if (freePlay) return { freePlay: true, playType: 'free-play' };
    if (room?.isFreeTicketRoom === true) return { freePlay: false, playType: 'free-ticket' };
    return { freePlay: false, playType: 'real-money' };
}

app.get('/api/admin/dashboard/active-users', authenticateAdmin, async (req, res) => {
    try {
        const inGameUserIds = new Set();
        const inGameUsernames = [];
        let botCount = 0;
        const botList = [];

        // Normal rooms (agar/slither)
        for (const room of rooms) {
            for (const p of room.players) {
                if (p.isBot) {
                    botCount++;
                    botList.push({
                        id: p.id || `bot_${Math.random()}`,
                        username: p.username,
                        mode: room.mode || 'agar',
                        entryFeeUsd: room.entryFeeUsd,
                        isBot: true,
                    });
                } else if (p.mongoId) {
                    const id = p.mongoId.toString();
                    if (!inGameUserIds.has(id)) {
                        inGameUserIds.add(id);
                        inGameUsernames.push({
                            id,
                            username: p.username,
                            mode: room.mode || 'agar',
                            entryFeeUsd: room.entryFeeUsd,
                            isBot: false,
                            ...getAdminArenaPlayType(p, room),
                        });
                    }
                }
            }
            if (room.slitherBots) {
                for (const b of room.slitherBots) {
                    botCount++;
                    botList.push({
                        id: b.id,
                        username: b.username,
                        mode: 'slither',
                        entryFeeUsd: room.entryFeeUsd,
                        isBot: true,
                    });
                }
            }
            if (room.sandboxStaticWorms) {
                for (const b of room.sandboxStaticWorms) {
                    botCount++;
                    botList.push({
                        id: b.id,
                        username: b.username,
                        mode: 'slither',
                        entryFeeUsd: room.entryFeeUsd,
                        isBot: true,
                    });
                }
            }
        }

        // Competitive slither rooms
        for (const room of competitiveSlitherRooms) {
            for (const p of room.players) {
                if (p.isBot) {
                    botCount++;
                    botList.push({
                        id: p.id || `bot_${Math.random()}`,
                        username: p.username,
                        mode: 'competitive-slither',
                        entryFeeUsd: room.entryFeeUsd,
                        isBot: true,
                    });
                } else if (p.mongoId) {
                    const id = p.mongoId.toString();
                    if (!inGameUserIds.has(id)) {
                        inGameUserIds.add(id);
                        inGameUsernames.push({
                            id,
                            username: p.username,
                            mode: 'competitive-slither',
                            entryFeeUsd: room.entryFeeUsd,
                            isBot: false,
                            ...getAdminArenaPlayType(p, room),
                        });
                    }
                }
            }
            if (room.slitherBots) {
                for (const b of room.slitherBots) {
                    botCount++;
                    botList.push({
                        id: b.id,
                        username: b.username,
                        mode: 'competitive-slither',
                        entryFeeUsd: room.entryFeeUsd,
                        isBot: true,
                    });
                }
            }
        }

        // Battle Royale matches
        const brMatches = typeof getActiveBRMatchesRaw === 'function' ? getActiveBRMatchesRaw() : [];
        for (const room of brMatches) {
            for (const p of room.players) {
                if (p.isBot) {
                    botCount++;
                    botList.push({
                        id: p.id || `bot_${Math.random()}`,
                        username: p.username,
                        mode: `br-${room.variant}`,
                        entryFeeUsd: room.entryFeeUsd,
                        isBot: true,
                    });
                } else if (p.mongoId) {
                    const id = p.mongoId.toString();
                    if (!inGameUserIds.has(id)) {
                        inGameUserIds.add(id);
                        inGameUsernames.push({
                            id,
                            username: p.username,
                            mode: `br-${room.variant}`,
                            entryFeeUsd: room.entryFeeUsd,
                            isBot: false,
                            ...getAdminArenaPlayType(p, room),
                        });
                    }
                }
            }
        }

        // Surviv rooms
        for (const room of survivRooms) {
            for (const p of room.players) {
                if (p.isBot) continue;
                if (p.mongoId) {
                    const id = p.mongoId.toString();
                    if (!inGameUserIds.has(id)) {
                        inGameUserIds.add(id);
                        inGameUsernames.push({
                            id,
                            username: p.username,
                            mode: 'surviv',
                            entryFeeUsd: room.entryFeeUsd,
                            isBot: false,
                            ...getAdminArenaPlayType(p, room),
                        });
                    }
                }
            }
        }

        const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const recentMatch = await reportedTxMatch({ createdAt: { $gte: dayAgo } });
        const recentUserIds = await Transaction.distinct('userId', recentMatch);

        const uniquePresence = new Map();
        for (const [k, data] of sitePresence) {
            if (Date.now() - (data.lastSeen || data) >= PRESENCE_TTL_MS) continue;
            
            let ip = data.ip || 'Unknown';
            if (ip.includes(',')) ip = ip.split(',')[0].trim();
            if (ip === '::1' || ip === '::ffff:127.0.0.1') ip = '127.0.0.1';
            
            // One freshest browser per known account; guests retain the
            // existing presence key rather than collapsing onto a shared IP.
            const presenceScope = data.userId ? `account:${String(data.userId)}` : `browser:${k}`;
            const existing = uniquePresence.get(presenceScope);
            const seenAt = data.lastSeen || data;
            if (!existing || seenAt > existing.lastSeen) {
                uniquePresence.set(presenceScope, {
                    id: k,
                    ip: ip,
                    country: data.country || 'Unknown',
                    page: data.page || 'unknown',
                    gamemode: data.gamemode || 'none',
                    device: classifyAdminDevice(data.userAgent),
                    userId: data.userId || null,
                    lastSeen: seenAt
                });
            }
        }
        const presenceData = Array.from(uniquePresence.values())
            .sort((a, b) => b.lastSeen - a.lastSeen);

        const presenceUserIds = [...new Set(presenceData.map(item => item.userId).filter(Boolean))];
        const presenceUsers = presenceUserIds.length
            ? await User.find({ _id: { $in: presenceUserIds } }).select('username').lean()
            : [];
        const presenceUserMap = new Map(presenceUsers.map(user => [user._id.toString(), user.username]));
        presenceData.forEach(item => {
            item.username = item.userId ? (presenceUserMap.get(String(item.userId)) || 'Guest') : 'Guest';
        });

        res.json({
            currentlyInGame: inGameUserIds.size,
            currentlyBots: botCount,
            activeLast24h: recentUserIds.filter(Boolean).length,
            inGamePlayers: inGameUsernames,
            inGameBots: botList,
            sitePresence: presenceData,
        });
    } catch (err) {
        console.error('Admin active-users error:', err);
        res.status(500).json({ error: err.message });
    }
});

const ADMIN_USER_STATS_CACHE_MS = 10_000;
const adminUserStatsCache = new Map();

async function getAdminUserStats(userIds, showExcluded) {
    if (!userIds.length) return { depositMap: {}, gameSpendMap: {}, gameReturnMap: {} };
    const cacheKey = userStatsScopeKey(userIds, showExcluded);
    const cached = adminUserStatsCache.get(cacheKey);
    if (cached && (cached.pending || Date.now() - cached.createdAt < ADMIN_USER_STATS_CACHE_MS)) {
        return cached.promise;
    }

    const promise = (async () => {
        const userIdMatch = { $in: userIds };
        const depositMatch = await reportedTxMatch({
            type: 'deposit',
            status: 'confirmed',
            userId: userIdMatch,
        });
        const realGameBaseMatch = {
            status: 'confirmed',
            excludedFromReports: { $ne: true },
            'meta.simulated': { $ne: true },
            'meta.isFreeTicketPlay': { $ne: true },
            userId: userIdMatch,
        };
        const numberFrom = (field, fallback = 0) => ({
            $convert: { input: { $ifNull: [field, fallback] }, to: 'double', onError: 0, onNull: 0 },
        });
        const [depositTotals, gameSpendTotals, gameReturnTotals] = await Promise.all([
            Transaction.aggregate([
                { $match: depositMatch },
                { $group: { _id: '$userId', totalDepositedSol: { $sum: '$amount' }, depositCount: { $sum: 1 } } },
            ]),
            Transaction.aggregate([
                { $match: { ...realGameBaseMatch, type: 'game', 'meta.event': { $in: ['join', 'br_join'] } } },
                { $group: { _id: '$userId', gameSpentUsd: { $sum: numberFrom('$meta.entryFeeUsd') } } },
            ]),
            Transaction.aggregate([
                { $match: { ...realGameBaseMatch, ...buildGameCashoutTxFilter() } },
                {
                    $group: {
                        _id: '$userId',
                        gameWonUsd: { $sum: numberFrom('$meta.playerPayout', '$amount') },
                        ownerEarningsUsd: { $sum: numberFrom('$meta.platformFee') },
                    },
                },
            ]),
        ]);
        return {
            depositMap: Object.fromEntries(depositTotals.map(row => [row._id.toString(), row])),
            gameSpendMap: Object.fromEntries(gameSpendTotals.map(row => [row._id.toString(), row])),
            gameReturnMap: Object.fromEntries(gameReturnTotals.map(row => [row._id.toString(), row])),
        };
    })();

    const cacheEntry = { createdAt: Date.now(), pending: true, promise };
    adminUserStatsCache.set(cacheKey, cacheEntry);
    for (const [key, entry] of adminUserStatsCache) {
        if (!entry.pending && Date.now() - entry.createdAt >= ADMIN_USER_STATS_CACHE_MS) adminUserStatsCache.delete(key);
    }
    while (adminUserStatsCache.size > 48) adminUserStatsCache.delete(adminUserStatsCache.keys().next().value);

    promise.then(() => {
        cacheEntry.pending = false;
        cacheEntry.createdAt = Date.now();
    }, () => {});
    promise.catch(() => {
        const current = adminUserStatsCache.get(cacheKey);
        if (current?.promise === promise) adminUserStatsCache.delete(cacheKey);
    });
    return promise;
}

app.get('/api/admin/dashboard/users', authenticateAdmin, async (req, res) => {
    try {
        const showExcluded = req.query.showExcluded === 'true';
        const sortKey = req.query.sort || 'balance_desc';
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(10, Number.parseInt(req.query.limit, 10) || 25));
        const search = String(req.query.search || '').trim().slice(0, 100);
        const accountType = String(req.query.accountType || 'all');
        const userFilter = showExcluded ? {} : { ...USER_REPORTED };
        if (search) {
            const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const pattern = new RegExp(escaped, 'i');
            userFilter.$or = [
                { username: pattern },
                { email: pattern },
                { walletAddress: pattern },
                { depositAddress: pattern },
            ];
        }
        if (accountType === 'owner') userFilter.isOwnerAccount = true;
        else if (accountType === 'player') userFilter.isOwnerAccount = { $ne: true };
        else if (accountType !== 'all') return res.status(400).json({ message: 'Invalid account type.' });

        const databaseSorts = {
            balance_desc: { balance: -1, _id: -1 },
            balance_asc: { balance: 1, _id: 1 },
            last_active_desc: { lastActiveAt: -1, _id: -1 },
            newest: { _id: -1 },
            oldest: { _id: 1 },
            username_asc: { username: 1, _id: 1 },
        };
        const databaseSort = databaseSorts[sortKey] || null;
        const total = await User.countDocuments(userFilter);
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const safePage = Math.min(page, totalPages);
        let userQuery = User.find(userFilter).select('username walletAddress depositAddress balance visualBalanceOverrideUsd excludedFromReports isOwnerAccount playtime lastActiveAt email emailVerifiedAt hasFreeTicket freeTicketUsed freeTicketChallengeCompleted freeTicketChallengeCompletedAt completedFiveDollarNormalGames completedTenDollarNormalGames sponsoredRewardsCompleted sponsoredRewardsUnlocked sponsoredRewardsBalance fundedRewardsUsd permanentRewardProgressVolumeUsdMicros permanentRewardProgressEarnedUsdMicros permanentRewardsBalanceUsdMicros permanentRewardLifetimeVolumeUsdMicros permanentRewardLifetimeEarnedUsdMicros permanentRewardCyclesCompleted rentFallbackBalanceUsd rewardsDisabled rewardClaimInProgress rewardClaimReservedUsd tournamentRewardsBalance tournamentRewardsLamports tournamentRewardClaimInProgress tournamentRewardClaimReservedUsd');
        if (databaseSort) userQuery = userQuery.sort(databaseSort).skip((safePage - 1) * limit).limit(limit);
        const users = await userQuery.lean();
        const { depositMap, gameSpendMap, gameReturnMap } = await getAdminUserStats(
            users.map(account => account._id),
            showExcluded,
        );

        const playingMap = new Map();
        const addPlaying = (player, mode, entryFeeUsd) => {
            const id = player?.mongoId?.toString();
            if (!id || player.disconnected) return;
            playingMap.set(id, { mode, entryFeeUsd });
        };
        for (const room of rooms) {
            for (const player of room.players) addPlaying(player, player.mode || 'agar', room.entryFeeUsd);
        }
        for (const room of competitiveSlitherRooms) {
            for (const player of room.players) addPlaying(player, 'competitive-slither', room.entryFeeUsd);
        }
        for (const room of survivRooms) {
            for (const player of room.players) {
                if (!player._eliminated && player.hp > 0) addPlaying(player, 'surviv', room.entryFeeUsd);
            }
        }
        const brMatches = typeof getActiveBRMatchesRaw === 'function' ? getActiveBRMatchesRaw() : [];
        for (const room of brMatches) {
            for (const player of room.players) {
                addPlaying(player, `br-${room.variant}`, room.entryFeeUsd);
            }
        }

        const onlineMap = new Map();
        const presenceCutoff = Date.now() - PRESENCE_TTL_MS;
        for (const [, presence] of sitePresence) {
            const userId = presence?.userId?.toString();
            const lastSeen = Number(presence?.lastSeen || 0);
            if (!userId || lastSeen < presenceCutoff) continue;
            const current = onlineMap.get(userId);
            if (!current || lastSeen > current.lastSeen) {
                onlineMap.set(userId, {
                    lastSeen,
                    page: presence.page || 'unknown',
                    gamemode: presence.gamemode || 'none',
                    device: classifyAdminDevice(presence.userAgent),
                });
            }
        }

        const result = users.map(u => {
            const userId = u._id.toString();
            const dep = depositMap[userId];
            const gameSpend = gameSpendMap[userId];
            const gameReturn = gameReturnMap[userId];
            const balanceSol = u.balance ?? 0;
            const playing = playingMap.get(userId) || null;
            const online = onlineMap.get(userId) || null;
            const createdAt = objectIdCreatedAt(u._id);
            const lastActiveAt = new Date(Math.max(
                new Date(u.lastActiveAt || 0).getTime() || 0,
                Number(online?.lastSeen || 0),
                new Date(createdAt || 0).getTime() || 0,
            ));
            const starterRewardOwedUsd = getStarterRewardLiabilityUsd(u);
            return {
                id: u._id,
                username: u.username,
                email: u.email || null,
                emailVerificationStatus: getEmailVerificationStatus(u),
                emailVerified: getEmailVerificationStatus(u) === 'verified',
                emailVerifiedAt: u.emailVerifiedAt || null,
                wallet: u.walletAddress || '—',
                depositAddress: u.depositAddress || '—',
                balanceSol: Number(balanceSol.toFixed(9)),
                balanceUsd: Number((balanceSol * SOL_PRICE_USD).toFixed(8)),
                visualBalanceOverrideUsd: Number.isFinite(u.visualBalanceOverrideUsd) ? Number(u.visualBalanceOverrideUsd.toFixed(2)) : null,
                displayBalanceUsd: Number((Number.isFinite(u.visualBalanceOverrideUsd) ? u.visualBalanceOverrideUsd : balanceSol * SOL_PRICE_USD).toFixed(2)),
                totalDepositedSol: Number((dep?.totalDepositedSol ?? 0).toFixed(6)),
                totalDepositedUsd: Number(((dep?.totalDepositedSol ?? 0) * SOL_PRICE_USD).toFixed(2)),
                depositCount: dep?.depositCount ?? 0,
                gameSpentUsd: Number((gameSpend?.gameSpentUsd ?? 0).toFixed(2)),
                gameWonUsd: Number((gameReturn?.gameWonUsd ?? 0).toFixed(2)),
                ownerEarningsUsd: Number((gameReturn?.ownerEarningsUsd ?? 0).toFixed(2)),
                playtime: u.playtime ?? 0,
                createdAt,
                activityStatus: playing ? 'playing' : online ? 'active' : 'offline',
                lastActiveAt,
                currentDevice: online?.device || null,
                currentPage: online?.page || null,
                currentGamemode: playing?.mode || (online?.gamemode !== 'none' ? online?.gamemode : null),
                currentEntryFeeUsd: playing?.entryFeeUsd ?? null,
                excludedFromReports: !!u.excludedFromReports,
                isOwnerAccount: !!u.isOwnerAccount,
                hasFreeTicket: !!u.hasFreeTicket,
                freeTicketUsed: !!u.freeTicketUsed,
                freeTicketChallengeCompleted: !!u.freeTicketChallengeCompleted,
                freeTicketChallengeCompletedAt: u.freeTicketChallengeCompletedAt || null,
                completedFiveDollarNormalGames: u.completedFiveDollarNormalGames ?? 0,
                completedTenDollarNormalGames: u.completedTenDollarNormalGames ?? 0,
                sponsoredRewardsCompleted: !!u.sponsoredRewardsCompleted,
                sponsoredRewardsUnlocked: !!u.sponsoredRewardsUnlocked,
                sponsoredRewardsBalance: Number((u.sponsoredRewardsBalance ?? 0).toFixed(2)),
                sponsoredRewardsOwedUsd: Number(starterRewardOwedUsd.toFixed(2)),
                permanentRewards: serializePermanentRewards(u),
                fundedRewardsUsd: Number((u.fundedRewardsUsd ?? 0).toFixed(2)),
                retainedRewardsUsd: Number((u.rentFallbackBalanceUsd ?? 0).toFixed(2)),
                tournamentRewardsBalance: Number((u.tournamentRewardsBalance ?? 0).toFixed(2)),
                totalRewardsBalance: Number((starterRewardOwedUsd + ((u.permanentRewardsBalanceUsdMicros ?? 0) / 1_000_000) + permanentProgressReserveUsd(u.permanentRewardProgressEarnedUsdMicros) + (u.rentFallbackBalanceUsd ?? 0) + (u.tournamentRewardsBalance ?? 0)).toFixed(2)),
                rewardsDisabled: !!u.rewardsDisabled,
                rewardClaimInProgress: !!u.rewardClaimInProgress,
                tournamentRewardClaimInProgress: !!u.tournamentRewardClaimInProgress,
            };
        });

        // Deposit/game/activity sorts depend on aggregates or live memory. They are
        // intentionally kept compatible, while the common sorts above only load one
        // database page and therefore make the normal Users view substantially faster.
        const sorted = databaseSort ? result : sortAdminUsers(result, sortKey);
        const pageRows = databaseSort ? sorted : sorted.slice((safePage - 1) * limit, safePage * limit);

        res.json({
            users: pageRows,
            total,
            page: safePage,
            limit,
            totalPages,
            showExcluded,
            sort: sortKey,
            search,
            accountType,
        });
    } catch (err) {
        console.error('Admin users error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/admin/users/:userId/visual-balance', authenticateAdmin, async (req, res) => {
    try {
        const { userId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user id' });
        const user = await User.findById(userId);
        if (!user) return res.status(404).json({ message: 'User not found' });

        const reset = req.body?.reset === true || req.body?.balanceUsd === null;
        if (reset) {
            user.visualBalanceOverrideUsd = null;
        } else {
            const balanceUsd = Number(req.body?.balanceUsd);
            if (!Number.isFinite(balanceUsd) || balanceUsd < 0 || balanceUsd > 1000000000) {
                return res.status(400).json({ message: 'Visual balance must be between $0 and $1,000,000,000' });
            }
            user.visualBalanceOverrideUsd = Math.round(balanceUsd * 100) / 100;
        }
        await user.save();

        const realBalanceUsd = (user.balance || 0) * SOL_PRICE_USD;
        const visualBalanceOverrideUsd = Number.isFinite(user.visualBalanceOverrideUsd) ? user.visualBalanceOverrideUsd : null;
        res.json({
            success: true,
            userId: user._id,
            realBalanceUsd: Number(realBalanceUsd.toFixed(2)),
            visualBalanceOverrideUsd,
            displayBalanceUsd: visualBalanceOverrideUsd ?? Number(realBalanceUsd.toFixed(2)),
        });
    } catch (err) {
        console.error('Admin visual balance error:', err);
        res.status(500).json({ message: err.message || 'Could not update visual balance' });
    }
});

function formatSplTokenAmount(amountAtomic, decimals) {
    const amount = BigInt(amountAtomic || 0);
    const safeDecimals = Math.max(0, Math.min(30, Number(decimals) || 0));
    const scale = 10n ** BigInt(safeDecimals);
    const whole = amount / scale;
    const fraction = (amount % scale).toString().padStart(safeDecimals, '0').replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : whole.toString();
}

async function getParsedTokenAccountsForProgram(owner, programId) {
    try {
        return await connection.getParsedTokenAccountsByOwner(owner, { programId }, 'confirmed');
    } catch (primaryError) {
        try {
            return await fallbackRpcConnection.getParsedTokenAccountsByOwner(owner, { programId }, 'confirmed');
        } catch {
            throw primaryError;
        }
    }
}

async function scanSplTokenBalances(walletAddress) {
    const owner = new solanaWeb3.PublicKey(walletAddress);
    const programs = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID];
    const responses = await Promise.all(programs.map(programId => getParsedTokenAccountsForProgram(owner, programId)));
    const balances = new Map();
    responses.forEach((response, responseIndex) => {
        const programId = programs[responseIndex].toBase58();
        for (const entry of response.value) {
            const info = entry.account.data?.parsed?.info;
            const amount = BigInt(info?.tokenAmount?.amount || '0');
            if (amount <= 0n || !info?.mint) continue;
            const key = `${programId}:${info.mint}`;
            const current = balances.get(key) || {
                mint: info.mint,
                programId,
                amountAtomic: 0n,
                decimals: Number(info.tokenAmount.decimals) || 0,
                tokenAccounts: [],
            };
            current.amountAtomic += amount;
            current.tokenAccounts.push({
                address: entry.pubkey.toBase58(),
                amountAtomic: amount.toString(),
                state: info.state || 'unknown',
            });
            balances.set(key, current);
        }
    });
    return [...balances.values()].map(token => ({
        mint: token.mint,
        programId: token.programId,
        amountAtomic: token.amountAtomic.toString(),
        amount: formatSplTokenAmount(token.amountAtomic, token.decimals),
        decimals: token.decimals,
        tokenAccounts: token.tokenAccounts,
        tokenAccountCount: token.tokenAccounts.length,
        symbol: token.mint === process.env.AGAR_TOKEN_MINT?.trim()
            ? (process.env.AGAR_TOKEN_SYMBOL?.trim() || 'ARC')
            : '',
    }));
}

const splScanCache = createSplScanCache({ scan: scanSplTokenBalances,
    save: (address, result) => SplScanCache.updateOne({ _id: address }, { $set: result }, { upsert: true }),
    onError: error => console.error('SPL background cache refresh failed:', error.message),
});
async function invalidateSplScanCache(address) {
    splScanCache.invalidate(address);
    await SplScanCache.updateOne({ _id: address }, { $set: { attemptedAt: new Date(0), tokens: [], checkedAt: null, error: null } });
}

app.get('/api/admin/users/:userId/token-balances', authenticateAdmin, sensitiveRateLimit({ limit: 30, windowMs: 60 * 60_000 }), async (req, res) => {
    try {
        const { userId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user id' });
        const user = await User.findById(userId).select('depositAddress username');
        if (!user) return res.status(404).json({ message: 'User not found' });
        if (!user.depositAddress) return res.status(409).json({ message: 'This account has no deposit wallet.' });
        const tokens = await scanSplTokenBalances(user.depositAddress);
        return res.json({ walletAddress: user.depositAddress, tokens });
    } catch (err) {
        console.error('Admin token balance scan error:', err);
        return res.status(502).json({ message: `Could not scan token balances: ${err.message || 'RPC unavailable'}` });
    }
});

function getSplFeeSponsor() {
    return loadSplFeeSponsor(process.env, [HOUSE_WALLET_ADDRESS, REWARD_WALLET_ADDRESS,
        TOURNAMENT_WALLET_ADDRESS, ...Object.entries(process.env)
            .filter(([key]) => /^BR_.*HOUSE_WALLET_ADDRESS$/.test(key)).map(([, value]) => value)]);
}
let splSponsorOperationActive = false;

const adminSplOnChainScanRateLimit = sensitiveRateLimit({ limit: 1000, windowMs: 60 * 60_000 });
function rateLimitAdminSplScan(req, res, next) {
    // Reading already-saved admin balances is a cheap database operation and
    // can span several pages. Only protect requests that can trigger Solana RPC.
    if (req.query.cachedOnly === '1' && req.query.force !== '1') return next();
    return adminSplOnChainScanRateLimit(req, res, next);
}

app.get('/api/admin/spl-tokens/scan', authenticateAdmin, rateLimitAdminSplScan, async (req, res) => {
    try {
        const cachedOnly = req.query.cachedOnly === '1';
        const force = req.query.force === '1';
        const maxLimit = cachedOnly && !force ? 500 : 50;
        const limit = Math.min(maxLimit, Math.max(10, Number.parseInt(req.query.limit, 10) || (cachedOnly ? 500 : 40)));
        const cursor = String(req.query.cursor || '').trim();
        if (cursor && !mongoose.Types.ObjectId.isValid(cursor)) return res.status(400).json({ message: 'Invalid scan cursor.' });
        const accountFilter = {
            depositAddress: { $exists: true, $nin: ['', null] },
            ...(cursor ? { _id: { $gt: new mongoose.Types.ObjectId(cursor) } } : {}),
        };
        const [accounts, totalAccounts] = await Promise.all([
            User.find(accountFilter)
                .sort({ _id: 1 })
                .limit(limit)
                .select('username email walletAddress depositAddress depositSecret isOwnerAccount')
                .lean(),
            cursor ? Promise.resolve(null) : User.countDocuments({ depositAddress: { $exists: true, $nin: ['', null] } }),
        ]);
        const results = new Array(accounts.length);
        const savedScans = await SplScanCache.find({ _id: { $in: accounts.map(account => account.depositAddress) } }).lean();
        const savedByAddress = new Map(savedScans.map(record => [record._id, record]));
        let workerCursor = 0;
        const worker = async () => {
            while (workerCursor < accounts.length) {
                const index = workerCursor++;
                const account = accounts[index];
                try {
                    const snapshot = await splScanCache.get(account.depositAddress, savedByAddress.get(account.depositAddress), {
                        cachedOnly,
                        force,
                        // Loading the admin table must never queue thousands of RPC calls.
                        // A deliberate on-chain rescan uses force=true instead.
                        refreshStale: !cachedOnly,
                    });
                    const tokens = snapshot.tokens;
                    results[index] = {
                        userId: String(account._id),
                        username: account.username,
                        email: account.email || null,
                        depositAddress: account.depositAddress,
                        walletAddress: account.walletAddress || null,
                        isOwnerAccount: !!account.isOwnerAccount,
                        hasSigningKey: !!account.depositSecret,
                        tokens: tokens.map(({ tokenAccounts, ...token }) => ({ ...token, tokenAccountCount: tokenAccounts.length })),
                        error: snapshot.error,
                        checkedAt: snapshot.checkedAt,
                        refreshing: snapshot.refreshing,
                        cached: snapshot.cached,
                    };
                } catch (error) {
                    results[index] = {
                        userId: String(account._id),
                        username: account.username,
                        email: account.email || null,
                        depositAddress: account.depositAddress,
                        walletAddress: account.walletAddress || null,
                        isOwnerAccount: !!account.isOwnerAccount,
                        hasSigningKey: !!account.depositSecret,
                        tokens: [],
                        error: error.message || 'RPC scan failed',
                    };
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(6, accounts.length) }, () => worker()));
        const nextCursor = accounts.length === limit ? String(accounts[accounts.length - 1]._id) : null;
        let feeSponsor = null;
        if (!cursor) {
            feeSponsor = { configured: false };
            try {
                const sponsor = getSplFeeSponsor();
                if (sponsor) feeSponsor = { configured: true, address: sponsor.address,
                    maxFeeSol: sponsor.maxLamports / solanaWeb3.LAMPORTS_PER_SOL,
                    balanceSol: await connection.getBalance(sponsor.keypair.publicKey, 'confirmed') / solanaWeb3.LAMPORTS_PER_SOL };
            } catch { feeSponsor = { configured: false, error: 'Fee wallet configuration or RPC is unavailable.' }; }
        }
        return res.json({
            accounts: results.filter(account => account.tokens.length > 0 || account.error || account.refreshing),
            refreshingAccounts: results.filter(account => account.refreshing).length,
            cacheRefreshSeconds: 60,
            forceRescanSupported: true,
            scannedAccounts: accounts.length,
            totalAccounts,
            nextCursor,
            ownerVaultAddress: OWNER_VAULT_ADDRESS || null,
            feeSponsor,
        });
    } catch (error) {
        console.error('Admin all-account SPL scan error:', error);
        return res.status(502).json({ message: error.message || 'Could not scan account token balances.' });
    }
});

async function transferSplTokenPosition({ user, mint, requestedProgramId, destinationOwner, destinationMode, adminActorId, feeSponsor, feeBudget }) {
    const userId = String(user._id);
    if (!user.depositAddress || !user.depositSecret) {
        throw Object.assign(new Error(`Wallet ${user.depositAddress || 'unknown'} has no recoverable signing key.`), { status: 409 });
    }
    let secretKey;
    try {
        secretKey = decryptWalletSecret(user.depositSecret);
    } catch (error) {
        throw Object.assign(new Error(`Wallet signing key could not be decrypted: ${error.message}`), { status: 409 });
    }
    const keypair = solanaWeb3.Keypair.fromSecretKey(secretKey);
    if (keypair.publicKey.toBase58() !== user.depositAddress) throw Object.assign(new Error('Wallet key does not match the deposit address.'), { status: 409 });
    if (keypair.publicKey.equals(destinationOwner)) return { status: 'skipped', message: 'Source and destination wallet are the same.' };

    const mintKey = new solanaWeb3.PublicKey(mint);
    const mintInfo = await connection.getAccountInfo(mintKey, 'confirmed');
    if (!mintInfo) throw Object.assign(new Error('Token mint no longer exists.'), { status: 409 });
    const programId = mintInfo.owner;
    const supportedPrograms = new Set([TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58()]);
    if (!supportedPrograms.has(programId.toBase58())) throw Object.assign(new Error('Mint is not owned by a supported SPL Token program.'), { status: 409 });
    if (requestedProgramId && requestedProgramId !== programId.toBase58()) throw Object.assign(new Error('Token program changed since the scan. Scan again.'), { status: 409 });

    const tokenResponse = await connection.getParsedTokenAccountsByOwner(keypair.publicKey, { mint: mintKey }, 'confirmed');
    const entries = tokenResponse.value.map(entry => {
        const info = entry.account.data?.parsed?.info;
        return {
            address: entry.pubkey,
            amountAtomic: BigInt(info?.tokenAmount?.amount || '0'),
            decimals: Number(info?.tokenAmount?.decimals) || 0,
            state: info?.state || 'unknown',
        };
    }).filter(entry => entry.amountAtomic > 0n);
    if (!entries.length) return { status: 'skipped', message: 'Token balance is already empty.' };
    if (entries.some(entry => entry.state === 'frozen')) throw Object.assign(new Error('One or more source token accounts are frozen.'), { status: 409 });

    const decimals = entries[0].decimals;
    const destinationTokenAccount = getAssociatedTokenAddressSync(mintKey, destinationOwner, false, programId);
    const signatures = [];
    for (let index = 0; index < entries.length; index += 4) {
        const chunk = entries.slice(index, index + 4);
        const transaction = new solanaWeb3.Transaction().add(
            createAssociatedTokenAccountIdempotentInstruction(
                feeSponsor?.keypair.publicKey || keypair.publicKey,
                destinationTokenAccount,
                destinationOwner,
                mintKey,
                programId,
            ),
        );
        for (const entry of chunk) {
            transaction.add(createTransferCheckedInstruction(
                entry.address,
                mintKey,
                destinationTokenAccount,
                keypair.publicKey,
                entry.amountAtomic,
                decimals,
                [],
                programId,
            ));
        }
        if (feeSponsor) await prepareSponsoredSplTransaction({ connection, transaction,
            sponsor: feeSponsor, sourceAddress: keypair.publicKey, destinationTokenAccount,
            mint: mintKey, programId, budget: feeBudget });
        else {
            transaction.feePayer = keypair.publicKey;
            const sourceBalance = await connection.getBalance(keypair.publicKey, 'confirmed');
            if (sourceBalance === 0) throw new Error('Source wallet has no SOL for fees. Select Admin fee wallet to sponsor this transfer.');
        }
        const signers = feeSponsor ? [feeSponsor.keypair, keypair] : [keypair];
        const signature = await solanaWeb3.sendAndConfirmTransaction(connection, transaction, signers, { commitment: 'confirmed', maxRetries: 3 });
        signatures.push(signature);
        await invalidateSplScanCache(user.depositAddress).catch(error => console.error('SPL cache invalidation failed:', error.message));
    }

    const amountAtomic = entries.reduce((sum, entry) => sum + entry.amountAtomic, 0n);
    const balanceLamports = await connection.getBalance(keypair.publicKey, 'confirmed');
    user.balance = balanceLamports / solanaWeb3.LAMPORTS_PER_SOL;
    await user.save();
    balanceReader.invalidate(keypair.publicKey);
    await Transaction.create({
        userId: user._id,
        type: 'game',
        amount: 0,
        status: 'confirmed',
        meta: {
            event: 'admin_action',
            action: 'spl_token_transferred',
            mint,
            programId: programId.toBase58(),
            amountAtomic: amountAtomic.toString(),
            decimals,
            destinationMode,
            destination: destinationOwner.toBase58(),
            signatures,
            adminActorId: String(adminActorId),
            feePayer: feeSponsor?.address || user.depositAddress,
            sponsored: !!feeSponsor,
        },
    }).catch(error => console.error('Admin SPL transfer audit write failed:', error.message));
    return {
        status: 'confirmed',
        amountAtomic: amountAtomic.toString(),
        amount: formatSplTokenAmount(amountAtomic, decimals),
        destination: destinationOwner.toBase58(),
        signatures,
    };
}

app.post('/api/admin/spl-tokens/transfer', authenticateAdmin, sensitiveRateLimit({ limit: 10, windowMs: 60 * 60_000 }), async (req, res) => {
    const selections = Array.isArray(req.body?.selections) ? req.body.selections : [];
    const destinationMode = String(req.body?.destinationMode || '');
    const feeMode = String(req.body?.feeMode || 'source');
    if (!['source', 'admin_sponsor'].includes(feeMode)) return res.status(400).json({ message: 'Invalid fee payer.' });
    if (!['owner_vault', 'user_wallet'].includes(destinationMode)) return res.status(400).json({ message: 'Choose Owner Vault or each user wallet.' });
    if (!selections.length) return res.status(400).json({ message: 'Select at least one token balance.' });
    if (selections.length > 150) return res.status(400).json({ message: 'Transfer at most 150 token balances at a time.' });
    if (req.body?.confirmation !== `TRANSFER SPL ${selections.length} ${destinationMode}`) return res.status(400).json({ message: 'SPL transfer confirmation did not match.' });
    if (feeMode === 'admin_sponsor' && req.body?.feeConfirmation !== `SPONSOR SPL ${selections.length} ${String(req.body.maxFeeSol)}`) {
        return res.status(400).json({ message: 'Admin fee sponsorship confirmation did not match.' });
    }
    if (destinationMode === 'owner_vault' && !OWNER_VAULT_ADDRESS) return res.status(503).json({ message: 'OWNER_VAULT_ADDRESS is not configured.' });

    const normalized = [];
    const seen = new Set();
    try {
        for (const selection of selections) {
            const userId = String(selection?.userId || '');
            const mint = new solanaWeb3.PublicKey(String(selection?.mint || '')).toBase58();
            const programId = String(selection?.programId || '');
            if (!mongoose.Types.ObjectId.isValid(userId)) throw new Error('Invalid user id in token selection.');
            if (programId && ![TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58()].includes(programId)) throw new Error('Unsupported token program in selection.');
            const key = `${userId}:${programId}:${mint}`;
            if (seen.has(key)) continue;
            seen.add(key);
            normalized.push({ userId, mint, programId, key });
        }
    } catch (error) {
        return res.status(400).json({ message: error.message || 'Invalid token selection.' });
    }

    const userIds = [...new Set(normalized.map(selection => selection.userId))];
    const users = await User.find({ _id: { $in: userIds } }).select('username walletAddress depositAddress depositSecret balance');
    const userMap = new Map(users.map(user => [String(user._id), user]));
    const groups = userIds.map(userId => ({ userId, user: userMap.get(userId), selections: normalized.filter(selection => selection.userId === userId) }));
    let feeSponsor = null;
    let feeBudget = null;
    if (feeMode === 'admin_sponsor') {
        if (splSponsorOperationActive) return res.status(409).json({ message: 'An admin-sponsored transfer is already running. Wait for it to finish.' });
        try {
            feeSponsor = getSplFeeSponsor();
            if (!feeSponsor) return res.status(503).json({ message: 'Configure SPL_FEE_SPONSOR_SECRET with a separate admin fee wallet first.' });
            if (await User.exists({ depositAddress: feeSponsor.address })) return res.status(400).json({ message: 'The fee wallet must not be a user deposit wallet.' });
            feeBudget = createSplFeeBudget(req.body.maxFeeSol, feeSponsor.maxLamports);
        } catch (error) { return res.status(400).json({ message: error.message }); }
        // Recheck after the database await before claiming the shared sponsor.
        if (splSponsorOperationActive) return res.status(409).json({ message: 'An admin-sponsored transfer is already running.' });
        splSponsorOperationActive = true;
    }
    const results = [];
    let groupCursor = 0;
    const worker = async () => {
        while (groupCursor < groups.length) {
            const group = groups[groupCursor++];
            const operationId = `admin-spl-transfer:${group.userId}:${Date.now()}:${randomBytes(4).toString('hex')}`;
            let locked = false;
            if (!group.user) {
                group.selections.forEach(selection => results.push({ ...selection, status: 'failed', message: 'User not found.' }));
                continue;
            }
            if (isUserJoining(group.userId) || processingCashouts.has(group.userId) || findPlayerInArena(group.userId) || getBRMatchForMongo(group.userId)) {
                group.selections.forEach(selection => results.push({ ...selection, username: group.user.username, status: 'failed', message: 'Account is joining, playing, or cashing out.' }));
                continue;
            }
            try {
                locked = await acquireWalletOperation(group.userId, 'admin_spl_transfer', operationId);
                if (!locked) throw Object.assign(new Error('Another wallet operation is already processing.'), { status: 409 });
                let destinationOwner;
                if (destinationMode === 'owner_vault') {
                    destinationOwner = new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS);
                } else {
                    if (!group.user.walletAddress) throw Object.assign(new Error('User has no connected withdrawal wallet.'), { status: 409 });
                    destinationOwner = new solanaWeb3.PublicKey(group.user.walletAddress);
                }
                for (const selection of group.selections) {
                    try {
                        const transfer = await transferSplTokenPosition({
                            user: group.user,
                            mint: selection.mint,
                            requestedProgramId: selection.programId,
                            destinationOwner,
                            destinationMode,
                            adminActorId: req.adminUser._id,
                            feeSponsor,
                            feeBudget,
                        });
                        results.push({ ...selection, username: group.user.username, ...transfer });
                    } catch (error) {
                        results.push({ ...selection, username: group.user.username, status: 'failed', message: error.message || 'Token transfer failed.' });
                    }
                }
            } catch (error) {
                group.selections.forEach(selection => results.push({ ...selection, username: group.user.username, status: 'failed', message: error.message || 'Token transfer failed.' }));
            } finally {
                if (locked) await releaseWalletOperation(group.userId, operationId).catch(() => {});
            }
        }
    };
    try {
        await Promise.all(Array.from({ length: Math.min(feeSponsor ? 1 : 2, groups.length) }, () => worker()));
    } finally {
        if (feeSponsor) splSponsorOperationActive = false;
    }
    const confirmed = results.filter(result => result.status === 'confirmed').length;
    const skipped = results.filter(result => result.status === 'skipped').length;
    const failed = results.filter(result => result.status === 'failed').length;
    return res.status(failed ? 207 : 200).json({
        success: failed === 0,
        partial: failed > 0,
        destinationMode,
        feePayer: feeSponsor?.address || 'source_wallets',
        feeBudgetReservedSol: (feeBudget?.reservedLamports || 0) / solanaWeb3.LAMPORTS_PER_SOL,
        confirmed,
        skipped,
        failed,
        results,
        message: `SPL transfer finished: ${confirmed} confirmed, ${skipped} skipped, ${failed} failed.`,
    });
});

app.post('/api/admin/users/:userId/convert-token-to-sol', authenticateAdmin, sensitiveRateLimit({ limit: 20, windowMs: 60 * 60_000 }), async (req, res) => {
    const { userId } = req.params;
    const operationId = `admin-token-convert:${userId}:${Date.now()}`;
    let locked = false;
    try {
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user id' });
        if (isUserJoining(userId) || processingCashouts.has(userId) || findPlayerInArena(userId) || getBRMatchForMongo(userId)) {
            return res.status(409).json({ message: 'The account is joining, playing, or cashing out. Try again when it is idle.' });
        }
        const mint = String(req.body?.mint || '').trim();
        let mintKey;
        try { mintKey = new solanaWeb3.PublicKey(mint); } catch { return res.status(400).json({ message: 'Invalid token mint.' }); }
        if (req.body?.confirmation !== `CONVERT ${mint}`) return res.status(400).json({ message: 'The exact token conversion confirmation does not match.' });
        if (!process.env.JUPITER_API_KEY) return res.status(503).json({ message: 'JUPITER_API_KEY is not configured.' });
        locked = await acquireWalletOperation(userId, 'admin_token_conversion', operationId);
        if (!locked) return res.status(409).json({ message: 'Another wallet operation is already processing.' });
        const user = await User.findById(userId).select('depositSecret depositAddress username balance visualBalanceOverrideUsd');
        if (!user) return res.status(404).json({ message: 'User not found.' });
        if (!user.depositAddress) return res.status(409).json({ message: 'The account has no deposit wallet address.' });
        if (!user.depositSecret) return res.status(409).json({ message: `Wallet ${user.depositAddress} has no recoverable signing key. It was not replaced because it may contain funds.` });
        let secretKey;
        try {
            secretKey = decryptWalletSecret(user.depositSecret);
        } catch (error) {
            throw Object.assign(new Error(`The wallet signing key could not be decrypted: ${error.message}`), { status: 409 });
        }
        const keypair = solanaWeb3.Keypair.fromSecretKey(secretKey);
        if (keypair.publicKey.toBase58() !== user.depositAddress) throw new Error('The account wallet key does not match its address.');

        const tokenResponses = await Promise.all([
            connection.getParsedTokenAccountsByOwner(keypair.publicKey, { mint: mintKey }, 'confirmed'),
        ]);
        const tokenEntries = tokenResponses[0].value;
        const amountAtomic = tokenEntries.reduce((sum, entry) => sum + BigInt(entry.account.data?.parsed?.info?.tokenAmount?.amount || '0'), 0n);
        if (amountAtomic <= 0n) return res.status(409).json({ message: 'This wallet no longer holds that token.' });

        const baseUrl = (process.env.JUPITER_SWAP_API_URL || 'https://api.jup.ag/swap/v2').replace(/\/$/, '');
        const orderUrl = new URL(`${baseUrl}/order`);
        orderUrl.searchParams.set('inputMint', mint);
        orderUrl.searchParams.set('outputMint', 'So11111111111111111111111111111111111111112');
        orderUrl.searchParams.set('amount', amountAtomic.toString());
        orderUrl.searchParams.set('taker', user.depositAddress);
        const orderResponse = await fetch(orderUrl, { headers: { 'x-api-key': process.env.JUPITER_API_KEY, Accept: 'application/json' } });
        const order = await orderResponse.json().catch(() => ({}));
        if (!orderResponse.ok || !order?.transaction || !order?.requestId) {
            return res.status(409).json({ message: order?.error || order?.message || 'Jupiter has no route for this token.' });
        }
        const transaction = solanaWeb3.VersionedTransaction.deserialize(Buffer.from(order.transaction, 'base64'));
        transaction.sign([keypair]);
        const executeResponse = await fetch(`${baseUrl}/execute`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.JUPITER_API_KEY },
            body: JSON.stringify({
                signedTransaction: Buffer.from(transaction.serialize()).toString('base64'),
                requestId: order.requestId,
                ...(order.lastValidBlockHeight ? { lastValidBlockHeight: order.lastValidBlockHeight } : {}),
            }),
        });
        const result = await executeResponse.json().catch(() => ({}));
        if (!executeResponse.ok || result?.status !== 'Success' || !result?.signature) {
            throw Object.assign(new Error(result?.error || result?.message || 'Jupiter conversion failed.'), { status: 502 });
        }
        const lamports = await connection.getBalance(keypair.publicKey, 'confirmed');
        const balanceSol = lamports / solanaWeb3.LAMPORTS_PER_SOL;
        user.balance = balanceSol;
        user.visualBalanceOverrideUsd = null;
        await user.save();
        balanceReader.invalidate(keypair.publicKey);
        await Transaction.create({
            userId: user._id,
            type: 'game',
            amount: 0,
            status: 'confirmed',
            meta: { event: 'admin_action', action: 'token_converted_to_sol', mint, inputAmountAtomic: amountAtomic.toString(), outputAmountAtomic: String(result.outputAmountResult || result.totalOutputAmount || order.outAmount || ''), signature: result.signature, adminActorId: String(req.adminUser._id) },
        }).catch(error => console.error('Admin token conversion audit write failed:', error.message));
        return res.json({ success: true, signature: result.signature, balanceSol: Number(balanceSol.toFixed(9)), balanceUsd: Number((balanceSol * SOL_PRICE_USD).toFixed(8)), displayBalanceUsd: Number((balanceSol * SOL_PRICE_USD).toFixed(2)), visualBalanceOverrideUsd: null, message: `Token converted to SOL for ${user.username}.` });
    } catch (err) {
        console.error('Admin token conversion error:', err);
        return res.status(err.status || 500).json({ message: err.message || 'Token conversion failed.' });
    } finally {
        if (locked) await releaseWalletOperation(userId, operationId).catch(() => {});
    }
});

app.get('/api/admin/dashboard/users/:userId', authenticateAdmin, async (req, res) => {
    try {
        const { userId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({ message: 'Invalid user id' });
        }

        const user = await User.findById(userId).select('-password -depositSecret').lean();
        if (!user) return res.status(404).json({ message: 'User not found' });

        const uid = user._id;
        const realGameMatch = {
            userId: uid,
            status: 'confirmed',
            excludedFromReports: { $ne: true },
            'meta.simulated': { $ne: true },
            'meta.isFreeTicketPlay': { $ne: true },
        };
        const detailNumberFrom = (field, fallback = 0) => ({
            $convert: { input: { $ifNull: [field, fallback] }, to: 'double', onError: 0, onNull: 0 },
        });

        const behaviorWindow = adminBehaviorWindow();
        const [allTxs, joinTxs, terminalTxs, gameSpendAgg, gameReturnAgg, observedDays, recentDeposits] = await Promise.all([
            Transaction.find({ userId: uid }).sort({ createdAt: -1 }).limit(500).lean(),
            Transaction.find({ userId: uid, type: 'game', 'meta.event': { $in: ADMIN_GAME_JOIN_EVENTS } }).sort({ createdAt: -1 }).lean(),
            Transaction.find({
                userId: uid,
                $or: [
                    { type: 'withdraw', 'meta.event': ADMIN_FREE_TICKET_CASHOUT_EVENT },
                    { type: 'withdraw', 'meta.reason': { $regex: GAME_CASHOUT_REASON_RE } },
                    { type: 'game', 'meta.reason': { $in: GAME_DEATH_REASONS } },
                ],
            }).sort({ createdAt: 1 }).lean(),
            Transaction.aggregate([
                { $match: { ...realGameMatch, type: 'game', 'meta.event': { $in: ['join', 'br_join'] } } },
                { $group: { _id: null, total: { $sum: detailNumberFrom('$meta.entryFeeUsd') } } },
            ]),
            Transaction.aggregate([
                { $match: { ...realGameMatch, ...buildGameCashoutTxFilter() } },
                {
                    $group: {
                        _id: null,
                        won: { $sum: detailNumberFrom('$meta.playerPayout', '$amount') },
                        ownerFees: { $sum: detailNumberFrom('$meta.platformFee') },
                    },
                },
            ]),
            SiteVisit.aggregate(observedDeviceDaysPipeline(uid, behaviorWindow)).catch(() => null),
            Transaction.countDocuments({ userId: uid, type: 'deposit', status: 'confirmed', excludedFromReports: { $ne: true },
                amount: { $gt: 0 }, createdAt: { $gte: behaviorWindow.from, $lte: behaviorWindow.to } }).catch(() => null),
        ]);
        const behavior = summarizeAdminPlayerBehavior({
            window: behaviorWindow, observedDays: observedDays || [], entries: joinTxs, deposits: recentDeposits, isFreePlay: isFreePlayTransaction,
        });
        if (observedDays == null) behavior.observedDays = behavior.mobileDays = behavior.desktopDays = null;
        const gameSpentUsd = Number((gameSpendAgg[0]?.total ?? 0).toFixed(2));
        const gameWonUsd = Number((gameReturnAgg[0]?.won ?? 0).toFixed(2));
        const ownerEarningsUsd = Number((gameReturnAgg[0]?.ownerFees ?? 0).toFixed(2));

        let totalDepositedSol = 0;
        let totalWithdrawnUsd = 0;
        let depositCount = 0;
        let withdrawalCount = 0;
        let gameJoinCount = 0;
        let deathCount = 0;
        let brWinCount = 0;

        const transactions = allTxs.map(tx => ({
            id: tx._id,
            type: tx.type,
            category: classifyTxActivity(tx),
            label: txActivityLabel(tx),
            amount: tx.amount,
            currency: tx.currency || 'USD',
            amountUsd: Number(txAmountUsd(tx).toFixed(2)),
            amountSol: Number(txAmountSol(tx).toFixed(6)),
            status: tx.status,
            meta: tx.meta,
            excludedFromReports: !!tx.excludedFromReports,
            createdAt: tx.createdAt,
        }));

        for (const tx of allTxs) {
            if (tx.excludedFromReports) continue;
            if (tx.type === 'deposit' && tx.status === 'confirmed') {
                totalDepositedSol += tx.amount;
                depositCount += 1;
            }
            if (tx.type === 'withdraw' && tx.status === 'confirmed' && !['pool_sweep', 'br_owner_sweep', 'reward_owner_surplus_sweep', 'reward_pool_factory_reset', 'affiliate_pool_factory_reset'].includes(tx.meta?.event)) {
                totalWithdrawnUsd += txAmountUsd(tx);
                withdrawalCount += 1;
            }
            if (tx.type === 'game' && ADMIN_GAME_JOIN_EVENTS.includes(tx.meta?.event)) gameJoinCount += 1;
            if (tx.type === 'game' && GAME_DEATH_REASONS.includes(tx.meta?.reason)) deathCount += 1;
            if (tx.type === 'withdraw' && /BR Victory/i.test(tx.meta?.reason || '')) brWinCount += 1;
        }

        const terminalEvents = terminalTxs.map(tx => ({
            tx,
            id: String(tx._id),
            time: new Date(tx.createdAt).getTime(),
            sessionId: tx.meta?.gameSessionId || null,
            isFreeTicketPlay: tx.meta?.event === ADMIN_FREE_TICKET_CASHOUT_EVENT || !!tx.meta?.isFreeTicketPlay,
            isDeath: tx.type === 'game',
        }));
        const matchedTerminalIds = new Set();
        const chronologicalJoins = [...joinTxs].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        const gameHistory = chronologicalJoins.map((join, index) => {
            const ticketValueUsd = Number(join.meta?.entryFeeUsd ?? (join.amount * SOL_PRICE_USD)) || 0;
            const isFreeTicketPlay = join.meta?.event === 'free_ticket_join' || !!join.meta?.isFreeTicketPlay;
            const wagerUsd = isFreeTicketPlay ? 0 : ticketValueUsd;
            const game = join.meta?.mode || join.meta?.variant || 'agar';
            const joinTime = new Date(join.createdAt).getTime();
            const nextJoinTime = index + 1 < chronologicalJoins.length
                ? new Date(chronologicalJoins[index + 1].createdAt).getTime()
                : Number.POSITIVE_INFINITY;
            const sessionId = join.meta?.gameSessionId || null;

            let match = sessionId
                ? terminalEvents.find(event => !matchedTerminalIds.has(event.id) && event.sessionId === sessionId)
                : null;
            if (!match) {
                match = terminalEvents.find(event => (
                    !matchedTerminalIds.has(event.id)
                    && event.time >= joinTime
                    && event.time < nextJoinTime
                    && event.isFreeTicketPlay === isFreeTicketPlay
                ));
            }
            if (match) matchedTerminalIds.add(match.id);

            const matchedTx = match?.tx;
            const payoutUsd = matchedTx && !match.isDeath ? txAmountUsd(matchedTx) : 0;
            const hasCashoutCalculation = matchedTx && !match.isDeath
                && Number.isFinite(Number(matchedTx.meta?.dollarBalance))
                && Number.isFinite(Number(matchedTx.meta?.cashoutFeePct));
            const calculatedEligibleReward = hasCashoutCalculation
                ? Number(matchedTx.meta.dollarBalance) * (1 - Number(matchedTx.meta.cashoutFeePct))
                : payoutUsd;
            const rewardEligibleUsd = isFreeTicketPlay
                ? Number(matchedTx?.meta?.rewardEligibleUsd ?? calculatedEligibleReward) || 0
                : payoutUsd;
            const rewardCreditedUsd = isFreeTicketPlay
                ? Number(matchedTx?.meta?.rewardCreditedUsd ?? payoutUsd) || 0
                : payoutUsd;
            const rewardBlocked = !!matchedTx?.meta?.rewardBlocked;

            let outcome = 'In progress';
            let rewardStatus = isFreeTicketPlay ? 'In progress' : 'No cashout recorded';
            if (match?.isDeath) {
                outcome = 'Loss';
                rewardStatus = isFreeTicketPlay ? 'No reward (death)' : 'Eliminated';
            } else if (matchedTx) {
                if (isFreeTicketPlay) {
                    outcome = rewardBlocked ? 'Blocked' : rewardCreditedUsd > 0 ? 'Reward earned' : 'No reward';
                    rewardStatus = rewardBlocked ? 'Reward blocked' : rewardCreditedUsd > 0 ? 'Credited to sponsored rewards' : 'No reward credited';
                } else {
                    if (payoutUsd > wagerUsd) outcome = 'Win';
                    else if (payoutUsd >= wagerUsd * 0.99) outcome = 'Break-even';
                    else outcome = 'Loss';
                    rewardStatus = 'Cashed out';
                }
            }

            return {
                id: join._id,
                gameSessionId: sessionId,
                eventType: isFreeTicketPlay ? 'free_ticket_join' : join.meta?.event === 'br_join' ? 'br_join' : 'join',
                game,
                isFreeTicketPlay,
                freePlay: join.meta?.simulated === true,
                wagerUsd: Number(wagerUsd.toFixed(2)),
                ticketValueUsd: Number(ticketValueUsd.toFixed(2)),
                payoutUsd: Number(payoutUsd.toFixed(2)),
                rewardEligibleUsd: Number(rewardEligibleUsd.toFixed(2)),
                rewardCreditedUsd: Number(rewardCreditedUsd.toFixed(2)),
                rewardBlocked,
                rewardStatus,
                outcome,
                entryFeeUsd: join.meta?.entryFeeUsd ?? null,
                endedAt: matchedTx?.createdAt || null,
                terminalType: match?.isDeath ? 'death' : matchedTx ? 'cashout' : null,
                endReason: matchedTx?.meta?.reason || null,
                createdAt: join.createdAt,
                excludedFromReports: !!join.excludedFromReports,
            };
        }).reverse();

        gameJoinCount = joinTxs.filter(tx => !tx.excludedFromReports && tx.meta?.simulated !== true).length;
        deathCount = terminalEvents.filter(event => event.isDeath && !event.tx.excludedFromReports && event.tx.meta?.simulated !== true).length;
        const wins = gameHistory.filter(g => g.outcome === 'Win' && !g.excludedFromReports && !g.freePlay).length;
        const losses = gameHistory.filter(g => g.outcome === 'Loss' && !g.excludedFromReports && !g.freePlay).length;
        const freeTicketGames = gameHistory.filter(game => game.isFreeTicketPlay && !game.excludedFromReports);
        const freeTicketCashouts = freeTicketGames.filter(game => game.terminalType === 'cashout');
        const freeTicketDeaths = freeTicketGames.filter(game => game.terminalType === 'death');
        const freeTicketRewardEligibleUsd = freeTicketCashouts.reduce((sum, game) => sum + game.rewardEligibleUsd, 0);
        const freeTicketRewardCreditedUsd = freeTicketCashouts.reduce((sum, game) => sum + game.rewardCreditedUsd, 0);
        const freeTicketRewardBlockedUsd = freeTicketCashouts.reduce(
            (sum, game) => sum + (game.rewardBlocked ? Math.max(0, game.rewardEligibleUsd - game.rewardCreditedUsd) : 0),
            0,
        );
        const balanceSol = user.balance ?? 0;
        const starterRewardOwedUsd = getStarterRewardLiabilityUsd(user);

        const modeMap = new Map();
        const ensureMode = (mode) => {
            const key = String(mode || 'unknown').toLowerCase();
            if (!modeMap.has(key)) modeMap.set(key, { mode: key, games: 0, freeTicketGames: 0, deaths: 0, cashouts: 0, entryUsd: 0, freeTicketValueUsd: 0, payoutUsd: 0, freeTicketRewardUsd: 0 });
            return modeMap.get(key);
        };
        let sponsoredRewardsClaimedUsd = 0;
        let tournamentRewardsEarnedUsd = 0;
        let tournamentRewardsClaimedUsd = 0;

        for (const tx of allTxs) {
            const event = tx.meta?.event;
            const reason = tx.meta?.reason || '';
            if (tx.type === 'game' && ADMIN_GAME_JOIN_EVENTS.includes(event)) {
                const mode = event === 'br_join'
                    ? ('br-' + (tx.meta?.variant || tx.meta?.mode || 'unknown'))
                    : (tx.meta?.mode || 'agar');
                const row = ensureMode(mode);
                row.games += 1;
                if (event === 'free_ticket_join') {
                    row.freeTicketGames += 1;
                    row.freeTicketValueUsd += Number(tx.meta?.entryFeeUsd) || 0;
                } else {
                    row.entryUsd += Number(tx.meta?.entryFeeUsd ?? txAmountUsd(tx)) || 0;
                }
            }
            if (tx.type === 'game' && GAME_DEATH_REASONS.includes(reason)) {
                const fallbackMode = reason === 'Competitive Slither Death' ? 'competitive-slither' : reason === 'BR Eliminated' ? 'battle-royale' : 'agar';
                ensureMode(tx.meta?.mode || tx.meta?.variant || fallbackMode).deaths += 1;
            }
            if (tx.type === 'withdraw' && (event === ADMIN_FREE_TICKET_CASHOUT_EVENT || GAME_CASHOUT_REASON_RE.test(reason))) {
                const fallbackMode = /BR Victory/i.test(reason) ? 'battle-royale' : 'arena';
                const row = ensureMode(tx.meta?.mode || tx.meta?.variant || fallbackMode);
                row.cashouts += 1;
                row.payoutUsd += txAmountUsd(tx);
                if (tx.meta?.isFreeTicketPlay) row.freeTicketRewardUsd += Number(tx.meta?.rewardCreditedUsd ?? txAmountUsd(tx)) || 0;
            }
            if (event === 'sponsored_rewards_claim') sponsoredRewardsClaimedUsd += Number(tx.meta?.amountUsd ?? txAmountUsd(tx)) || 0;
            if (event === 'tournament_reward') tournamentRewardsEarnedUsd += Number(tx.meta?.amountUsd ?? txAmountUsd(tx)) || 0;
            if (event === 'tournament_reward_claim') tournamentRewardsClaimedUsd += Number(tx.meta?.amountUsd ?? txAmountUsd(tx)) || 0;
        }

        const modeBreakdown = [...modeMap.values()]
            .map(row => ({
                ...row,
                entryUsd: Number(row.entryUsd.toFixed(2)),
                freeTicketValueUsd: Number(row.freeTicketValueUsd.toFixed(2)),
                payoutUsd: Number(row.payoutUsd.toFixed(2)),
                freeTicketRewardUsd: Number(row.freeTicketRewardUsd.toFixed(2)),
            }))
            .sort((a, b) => b.games - a.games || b.cashouts - a.cashouts);
        const latestActivityAt = new Date(Math.max(
            new Date(allTxs[0]?.createdAt || 0).getTime() || 0,
            new Date(user.lastActiveAt || 0).getTime() || 0,
            new Date(objectIdCreatedAt(user._id) || 0).getTime() || 0,
        ));

        res.json({
            user: {
                id: user._id,
                username: user.username,
                email: user.email || null,
                wallet: user.walletAddress || '—',
                depositAddress: user.depositAddress || '—',
                balanceSol: Number(balanceSol.toFixed(9)),
                balanceUsd: Number((balanceSol * SOL_PRICE_USD).toFixed(8)),
                visualBalanceOverrideUsd: Number.isFinite(user.visualBalanceOverrideUsd) ? Number(user.visualBalanceOverrideUsd.toFixed(2)) : null,
                displayBalanceUsd: Number((Number.isFinite(user.visualBalanceOverrideUsd) ? user.visualBalanceOverrideUsd : balanceSol * SOL_PRICE_USD).toFixed(2)),
                playtime: user.playtime ?? 0,
                createdAt: objectIdCreatedAt(user._id),
                latestActivityAt,
                excludedFromReports: !!user.excludedFromReports,
                isOwnerAccount: !!user.isOwnerAccount,
                rewardsDisabled: !!user.rewardsDisabled,
                rewardsDisabledReason: user.rewardsDisabledReason || '',
            },
            rewards: {
                hasFreeTicket: !!user.hasFreeTicket,
                freeTicketUsed: !!user.freeTicketUsed,
                freeTicketChallengeCompleted: !!user.freeTicketChallengeCompleted,
                freeTicketChallengeCompletedAt: user.freeTicketChallengeCompletedAt || null,
                freeTicketGamesPlayed: freeTicketGames.length,
                freeTicketCashouts: freeTicketCashouts.length,
                freeTicketDeaths: freeTicketDeaths.length,
                freeTicketRewardEligibleUsd: Number(freeTicketRewardEligibleUsd.toFixed(2)),
                freeTicketRewardCreditedUsd: Number(freeTicketRewardCreditedUsd.toFixed(2)),
                freeTicketRewardBlockedUsd: Number(freeTicketRewardBlockedUsd.toFixed(2)),
                freeTicketLastPlayedAt: freeTicketGames[0]?.createdAt || null,
                challengeCompleted: !!user.sponsoredRewardsCompleted,
                challengeUnlocked: !!user.sponsoredRewardsUnlocked,
                completedFiveDollarGames: user.completedFiveDollarNormalGames ?? 0,
                completedTenDollarGames: user.completedTenDollarNormalGames ?? 0,
                sponsoredBalanceUsd: Number((user.sponsoredRewardsBalance ?? 0).toFixed(2)),
                sponsoredOwedUsd: Number(starterRewardOwedUsd.toFixed(2)),
                permanentRewards: serializePermanentRewards(user),
                fundedUsd: Number((user.fundedRewardsUsd ?? 0).toFixed(2)),
                retainedWinningsUsd: Number((user.rentFallbackBalanceUsd ?? 0).toFixed(2)),
                sponsoredClaimedUsd: Number(sponsoredRewardsClaimedUsd.toFixed(2)),
                claimInProgress: !!user.rewardClaimInProgress,
                claimReservedUsd: Number((user.rewardClaimReservedUsd ?? 0).toFixed(2)),
                tournamentBalanceUsd: Number((user.tournamentRewardsBalance ?? 0).toFixed(2)),
                tournamentBalanceLamports: user.tournamentRewardsLamports ?? 0,
                tournamentEarnedUsd: Number(tournamentRewardsEarnedUsd.toFixed(2)),
                tournamentClaimedUsd: Number(tournamentRewardsClaimedUsd.toFixed(2)),
                tournamentClaimInProgress: !!user.tournamentRewardClaimInProgress,
                tournamentClaimReservedUsd: Number((user.tournamentRewardClaimReservedUsd ?? 0).toFixed(2)),
                totalAvailableUsd: Number((starterRewardOwedUsd + ((user.permanentRewardsBalanceUsdMicros ?? 0) / 1_000_000) + permanentProgressReserveUsd(user.permanentRewardProgressEarnedUsdMicros) + (user.rentFallbackBalanceUsd ?? 0) + (user.tournamentRewardsBalance ?? 0)).toFixed(2)),
            },
            stats: {
                totalDepositedSol: Number(totalDepositedSol.toFixed(6)),
                totalDepositedUsd: Number((totalDepositedSol * SOL_PRICE_USD).toFixed(2)),
                totalWithdrawnUsd: Number(totalWithdrawnUsd.toFixed(2)),
                depositCount,
                withdrawalCount,
                gamesPlayed: gameJoinCount,
                gameSpentUsd,
                gameWonUsd,
                ownerEarningsUsd,
                wins,
                losses,
                deaths: deathCount,
                brWins: brWinCount,
                modeBreakdown,
                lastActiveAt: latestActivityAt,
                netGameResultUsd: Number((totalWithdrawnUsd - (totalDepositedSol * SOL_PRICE_USD)).toFixed(2)),
            },
            transactions,
            gameHistory,
            behavior,
        });
    } catch (err) {
        console.error('Admin user detail error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.patch('/api/admin/rewards/self', authenticateAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const user = await User.findById(req.adminUser._id);
        if (!user) return res.status(404).json({ message: 'Admin account not found.' });
        if (user.rewardClaimInProgress || user.tournamentRewardClaimInProgress) {
            return res.status(409).json({ message: 'Wait for the active reward claim to finish before editing reward state.' });
        }

        const numberValue = (key, fallback, { max = 1_000_000, integer = false } = {}) => {
            if (body[key] == null || body[key] === '') return fallback;
            const value = Number(body[key]);
            if (!Number.isFinite(value) || value < 0 || value > max || (integer && !Number.isInteger(value))) {
                const error = new Error(`${key} must be ${integer ? 'a whole number' : 'a number'} between 0 and ${max}.`);
                error.status = 400;
                throw error;
            }
            return value;
        };

        const completedFiveDollarNormalGames = numberValue(
            'completedFiveDollarGames',
            Number(user.completedFiveDollarNormalGames) || 0,
            { max: 10_000, integer: true },
        );
        const completedTenDollarNormalGames = numberValue(
            'completedTenDollarGames',
            Number(user.completedTenDollarNormalGames) || 0,
            { max: 10_000, integer: true },
        );
        const sponsoredRewardsBalance = numberValue('starterBalanceUsd', Number(user.sponsoredRewardsBalance) || 0);
        const fundedRewardsUsd = numberValue('fundedRewardsUsd', Number(user.fundedRewardsUsd) || 0);
        const permanentProgressUsd = numberValue(
            'permanentProgressUsd',
            microsToUsd(Number(user.permanentRewardProgressVolumeUsdMicros) || 0),
            { max: 49.999999 },
        );
        const permanentBalanceUsd = numberValue(
            'permanentBalanceUsd',
            microsToUsd(Number(user.permanentRewardsBalanceUsdMicros) || 0),
        );
        const permanentCyclesCompleted = numberValue(
            'permanentCyclesCompleted',
            Number(user.permanentRewardCyclesCompleted) || 0,
            { max: 100_000, integer: true },
        );
        const retainedBalanceUsd = numberValue('retainedBalanceUsd', Number(user.rentFallbackBalanceUsd) || 0);
        const tournamentBalanceUsd = numberValue('tournamentBalanceUsd', Number(user.tournamentRewardsBalance) || 0);
        const ticketState = String(body.ticketState || 'locked');
        if (!['locked', 'ready', 'used'].includes(ticketState)) {
            return res.status(400).json({ message: 'Invalid free ticket state.' });
        }

        const starterRequirements = getStarterRewardFundingRequirements(sponsoredRewardsBalance);
        const starterRequirementsMet = completedFiveDollarNormalGames >= starterRequirements.req5
            && completedTenDollarNormalGames >= starterRequirements.req10;
        const sponsoredRewardsUnlocked = body.starterUnlocked === true || starterRequirementsMet;
        const before = {
            completedFiveDollarGames: user.completedFiveDollarNormalGames,
            completedTenDollarGames: user.completedTenDollarNormalGames,
            starterBalanceUsd: user.sponsoredRewardsBalance,
            permanentProgressUsd: microsToUsd(Number(user.permanentRewardProgressVolumeUsdMicros) || 0),
            permanentBalanceUsd: microsToUsd(Number(user.permanentRewardsBalanceUsdMicros) || 0),
            permanentCyclesCompleted: user.permanentRewardCyclesCompleted,
            retainedBalanceUsd: user.rentFallbackBalanceUsd,
            tournamentBalanceUsd: user.tournamentRewardsBalance,
        };

        user.completedFiveDollarNormalGames = completedFiveDollarNormalGames;
        user.completedTenDollarNormalGames = completedTenDollarNormalGames;
        user.sponsoredRewardsBalance = sponsoredRewardsBalance;
        user.fundedRewardsUsd = fundedRewardsUsd;
        user.sponsoredRewardsUnlocked = sponsoredRewardsUnlocked;
        user.sponsoredRewardsCompleted = sponsoredRewardsUnlocked;
        user.permanentRewardModelVersion = 4;
        user.permanentRewardProgressVolumeUsdMicros = usdToMicros(permanentProgressUsd);
        user.permanentRewardProgressEarnedUsdMicros = usdToMicros(permanentProgressUsd * 0.04);
        user.permanentRewardsBalanceUsdMicros = usdToMicros(permanentBalanceUsd);
        user.permanentRewardCyclesCompleted = permanentCyclesCompleted;
        user.rentFallbackBalanceUsd = retainedBalanceUsd;
        user.tournamentRewardsBalance = tournamentBalanceUsd;
        user.tournamentRewardsLamports = Math.floor((tournamentBalanceUsd / SOL_PRICE_USD) * solanaWeb3.LAMPORTS_PER_SOL);
        user.hasFreeTicket = ticketState === 'ready';
        user.freeTicketUsed = ticketState === 'used';
        user.freeTicketChallengeCompleted = ticketState !== 'locked';
        user.freeTicketChallengeCompletedAt = ticketState !== 'locked' ? (user.freeTicketChallengeCompletedAt || new Date()) : null;
        user.freeTicketChallengeCheckedAt = new Date();
        await user.save();

        await Transaction.create({
            userId: user._id,
            type: 'game',
            amount: 0,
            currency: 'USD',
            status: 'confirmed',
            excludedFromReports: true,
            meta: {
                event: 'admin_reward_adjustment',
                simulated: true,
                before,
                after: {
                    completedFiveDollarGames: completedFiveDollarNormalGames,
                    completedTenDollarGames: completedTenDollarNormalGames,
                    starterBalanceUsd: sponsoredRewardsBalance,
                    permanentProgressUsd,
                    permanentBalanceUsd,
                    permanentCyclesCompleted,
                    retainedBalanceUsd,
                    tournamentBalanceUsd,
                    ticketState,
                    starterUnlocked: sponsoredRewardsUnlocked,
                },
            },
        });

        return res.json({
            success: true,
            message: 'Admin reward values updated.',
            rewards: serializePermanentRewards(user),
        });
    } catch (err) {
        console.error('Admin self reward update error:', err);
        return res.status(err.status || 500).json({ message: err.message || 'Could not update reward values.' });
    }
});

app.post('/api/admin/performance/self/games', authenticateAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const allowedModes = new Set(['agar', 'slither', 'competitive-slither', 'surviv', 'br-agar', 'br-slither']);
        const mode = String(body.mode || 'agar');
        const result = String(body.result || 'win');
        const scope = String(body.scope || 'real');
        const count = Number(body.count);
        const entryFeeUsd = Number(body.entryFeeUsd);
        const cashoutUsd = result === 'loss' ? 0 : Number(body.cashoutUsd);
        const playedAt = new Date(body.playedAt || Date.now());

        if (!allowedModes.has(mode)) return res.status(400).json({ message: 'Choose a valid game.' });
        if (!['win', 'loss'].includes(result)) return res.status(400).json({ message: 'Choose a valid result.' });
        if (!['real', 'free'].includes(scope)) return res.status(400).json({ message: 'Choose Real play or Free play.' });
        if (!Number.isInteger(count) || count < 1 || count > 100) return res.status(400).json({ message: 'Games must be a whole number between 1 and 100.' });
        if (!Number.isFinite(entryFeeUsd) || entryFeeUsd <= 0 || entryFeeUsd > 10_000) return res.status(400).json({ message: 'Entry fee must be between $0.01 and $10,000.' });
        if (!Number.isFinite(cashoutUsd) || cashoutUsd < 0 || cashoutUsd > 1_000_000) return res.status(400).json({ message: 'Cashout must be between $0 and $1,000,000.' });
        if (result === 'win' && cashoutUsd < entryFeeUsd) return res.status(400).json({ message: 'A winning cashout must be at least the entry fee.' });
        if (Number.isNaN(playedAt.getTime())) return res.status(400).json({ message: 'Choose a valid date.' });
        if (playedAt.getTime() > Date.now() + 60_000) return res.status(400).json({ message: 'The game date cannot be in the future.' });

        const isBattleRoyale = mode.startsWith('br-');
        const reason = result === 'win'
            ? (isBattleRoyale ? 'BR Victory' : 'Arena Cashout')
            : (isBattleRoyale ? 'BR Eliminated' : mode === 'surviv' ? 'Surviv Death' : 'Arena Death');
        const isFreePlay = scope === 'free';
        const documents = Array.from({ length: count }, (_, index) => ({
            userId: req.adminUser._id,
            type: result === 'win' ? 'withdraw' : 'game',
            amount: result === 'win' ? cashoutUsd : 0,
            currency: 'USD',
            status: 'confirmed',
            excludedFromReports: true,
            createdAt: new Date(playedAt.getTime() - ((count - index - 1) * 60_000)),
            meta: {
                event: 'admin_performance_game',
                reason,
                mode,
                variant: isBattleRoyale ? mode : undefined,
                entryFeeUsd,
                simulated: isFreePlay,
                adminFreeEntry: isFreePlay,
                adminPerformanceAdjustment: true,
            },
        }));

        await Transaction.insertMany(documents);
        return res.status(201).json({
            success: true,
            count,
            message: `${count} Portfolio game${count === 1 ? '' : 's'} added.`,
        });
    } catch (err) {
        console.error('Admin performance game insert error:', err);
        return res.status(500).json({ message: 'Could not add Portfolio games.' });
    }
});

app.delete('/api/admin/performance/self/games', authenticateAdmin, async (req, res) => {
    try {
        const result = await Transaction.deleteMany({
            userId: req.adminUser._id,
            'meta.event': 'admin_performance_game',
        });
        return res.json({
            success: true,
            deletedCount: result.deletedCount,
            message: `${result.deletedCount} added Portfolio game${result.deletedCount === 1 ? '' : 's'} removed.`,
        });
    } catch (err) {
        console.error('Admin performance game delete error:', err);
        return res.status(500).json({ message: 'Could not remove added Portfolio games.' });
    }
});

app.post('/api/admin/users/:userId/sponsored-control', authenticateAdmin, async (req, res) => {
    try {
        const { userId } = req.params;
        const { action } = req.body; // 'grant_ticket', 'revoke_ticket', 'reset_challenges', 'manual_unlock'
        
        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({ message: 'Invalid user id' });
        }
        
        const user = await User.findById(userId);
        if (!user) return res.status(404).json({ message: 'User not found' });
        
        if (action === 'grant_ticket') {
            if (user.rewardsDisabled) {
                return res.status(409).json({ message: 'Enable rewards for this account first.' });
            }
            user.hasFreeTicket = true;
            user.freeTicketUsed = false;
            user.freeTicketChallengeCompleted = true;
            user.freeTicketChallengeCompletedAt = new Date();
            user.freeTicketChallengeCheckedAt = new Date();
            await user.save();
            return res.json({ success: true, message: 'Free ticket granted successfully.', user });
        } else if (action === 'revoke_ticket') {
            user.hasFreeTicket = false;
            user.freeTicketUsed = true;
            await user.save();
            return res.json({ success: true, message: 'Free ticket revoked successfully.', user });
        } else if (action === 'reset_challenges') {
            user.completedFiveDollarNormalGames = 0;
            user.completedTenDollarNormalGames = 0;
            user.sponsoredRewardsUnlocked = false;
            user.sponsoredRewardsCompleted = false;
            await user.save();
            return res.json({ success: true, message: 'Starter reward progress reset successfully.', user });
        } else if (action === 'manual_unlock') {
            // Unlock only. Payout must go through the same atomic reward-claim ledger as every user claim.
            if (user.rewardsDisabled) {
                return res.status(409).json({ message: 'Enable rewards for this account first.' });
            }
            if ((Number(user.fundedRewardsUsd) || 0) + 0.000001 < (Number(user.sponsoredRewardsBalance) || 0)) {
                return res.status(409).json({ message: 'The starter reward cannot be unlocked before its full amount has been funded by challenge games.' });
            }
            user.sponsoredRewardsUnlocked = true;
            user.sponsoredRewardsCompleted = true;
            await user.save();
            return res.json({ success: true, message: 'Sponsored rewards unlocked; user can now claim safely.', user });
        } else {
            return res.status(400).json({ message: 'Invalid action' });
        }
    } catch (err) {
        console.error('Admin sponsored control error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/admin/users/:userId/reward-access', authenticateAdmin, async (req, res) => {
    try {
        const { userId } = req.params;
        const enabled = req.body?.enabled;
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user id' });
        if (typeof enabled !== 'boolean') return res.status(400).json({ message: 'enabled boolean required' });
        const reason = String(req.body?.reason || '').trim().slice(0, 200);
        if (!enabled && reason.length < 3) return res.status(400).json({ message: 'A reason is required to disable rewards' });

        const user = await User.findByIdAndUpdate(
            userId,
            { $set: {
                rewardsDisabled: !enabled,
                rewardsDisabledReason: enabled ? '' : `manual:${reason}`,
            } },
            { new: true },
        ).select('username rewardsDisabled rewardsDisabledReason');
        if (!user) return res.status(404).json({ message: 'User not found' });
        res.json({
            success: true,
            rewardsDisabled: user.rewardsDisabled,
            rewardsDisabledReason: user.rewardsDisabledReason,
            message: enabled ? `Rewards enabled for ${user.username}.` : `Rewards disabled for ${user.username}.`,
        });
    } catch (err) {
        console.error('Admin reward access update error:', err);
        res.status(500).json({ error: err.message });
    }
});

const limitRewardReset = sensitiveRateLimit({ limit: 10, windowMs: 60 * 60_000 });
app.post('/api/admin/users/:userId/reset-unfinished-rewards', authenticateAdmin, limitRewardReset, resetUnfinishedRewards);
app.post('/api/admin/rewards/reset-unfinished', authenticateAdmin, limitRewardReset, resetUnfinishedRewards);

async function resetUnfinishedRewards(req, res) {
    const single = !!req.params.userId;
    const ids = parseResetIds(single ? [req.params.userId] : req.body?.userIds);
    if (!ids || req.body?.confirmed !== true) {
        return res.status(400).json({ message: 'Confirm the reset and supply 1 to 50 valid user IDs.' });
    }
    if (rewardPoolAdminResetting) return res.status(409).json({ message: 'Reward pool maintenance is already running.' });
    const isBusy = id => isUserJoining(id) || processingCashouts.has(id) || findPlayerInArena(id) || isPlayerInBR(id);
    rewardPoolAdminResetting = true;
    let session;
    try {
        session = await mongoose.startSession();
        const result = await session.withTransaction(async () => {
            const users = await User.find({ _id: { $in: ids } }).session(session);
            const claims = await RewardClaim.find({
                userId: { $in: ids }, status: { $in: ['reserved', 'broadcast'] },
            }).select('userId').session(session).lean();
            const { entries, skipped, releasedUsd } = planRewardReset(ids, users, claims.map(c => c.userId), isBusy, req.user.id);
            const resetIds = entries.map(entry => entry.userId);
            const summary = { count: entries.length, skipped, releasedUsd };
            if (!entries.length) return summary;

            const fields = {
                hasFreeTicket: false,
                freeTicketUsed: true,
                freeTicketChallengeCompleted: false,
                freeTicketChallengeCompletedAt: null,
                completedFiveDollarNormalGames: 0,
                completedTenDollarNormalGames: 0,
                sponsoredRewardsCompleted: false,
                sponsoredRewardsUnlocked: false,
                sponsoredRewardsBalance: 0,
                fundedRewardsUsd: 0,
                permanentRewardProgressVolumeUsdMicros: 0,
                permanentRewardProgressEarnedUsdMicros: 0,
            };
            const updated = await User.updateMany(
                { _id: { $in: resetIds }, rewardClaimInProgress: { $ne: true } },
                { $set: { ...fields, freeTicketChallengeCheckedAt: new Date() } },
                { session },
            );
            if (updated.matchedCount !== entries.length) {
                throw Object.assign(new Error('Reward state changed. No changes were committed.'), { status: 409 });
            }
            if (releasedUsd > 0) {
                await RewardPoolState.updateOne(
                    { key: 'global' },
                    { $inc: { ownerSurplusUsd: releasedUsd }, $setOnInsert: { key: 'global' } },
                    { upsert: true, session },
                );
            }
            const snapshotFields = Object.fromEntries(Object.entries(fields).map(([key, value]) => ['snapshots.$[snapshot].' + key, value]));
            await RewardSecurityAlert.updateMany(
                { 'snapshots.userId': { $in: resetIds } },
                { $set: snapshotFields },
                { arrayFilters: [{ 'snapshot.userId': { $in: resetIds } }], session },
            );
            await Transaction.create(entries, { session, ordered: true });
            if (single) {
                summary.username = users[0].username;
                summary.discardedPotentialUsd = Math.max(0, entries[0].meta.starterPotentialDiscardedUsd - entries[0].meta.releasedStarterReserveUsd);
            }
            return summary;
        });
        if (single && !result.count) {
            const message = result.skipped[0].reason;
            return res.status(message === 'User not found' ? 404 : message === 'No unfinished rewards' ? 400 : 409).json({ message });
        }
        const target = single ? result.username : result.count + ' of ' + ids.length + ' accounts';
        return res.json({
            success: true,
            ...result,
            message: 'Unfinished rewards reset for ' + target + '. $' + result.releasedUsd.toFixed(2) + ' released to owner surplus.',
        });
    } catch (err) {
        console.error('Reset unfinished rewards error:', err);
        const transactionUnsupported = /Transaction numbers are only allowed|replica set|Transaction is not supported/i.test(err.message || '');
        return res.status(err.status || (transactionUnsupported ? 503 : 500)).json({
            message: transactionUnsupported
                ? 'Safe reward reset requires MongoDB transaction support. No reward data was changed.'
                : (err.message || 'Could not reset unfinished rewards.'),
        });
    } finally {
        rewardPoolAdminResetting = false;
        await session?.endSession();
    }
}

app.get('/api/admin/reward-security-alerts', authenticateAdmin, async (req, res) => {
    try {
        const [alerts, pendingClaims, failedClaims] = await Promise.all([
            RewardSecurityAlert.find({})
                .sort({ status: -1, createdAt: -1 })
                .limit(200)
                .populate('userIds', 'username email depositAddress rewardsDisabled')
                .lean(),
            RewardClaim.find({ status: { $in: ['reserved', 'broadcast'] } })
                .sort({ createdAt: 1 })
                .populate('userId', 'username email')
                .lean(),
            RewardClaim.find({ status: 'failed' })
                .sort({ updatedAt: -1 })
                .limit(50)
                .populate('userId', 'username email')
                .lean(),
        ]);
        res.json({ alerts, pendingClaims, failedClaims });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/reward-security-alerts/:alertId/resolve', authenticateAdmin, async (req, res) => {
    try {
        const alert = await resolveRewardSecurityAlert(
            req.params.alertId,
            req.body?.action,
            req.user.id,
            req.body?.note,
        );
        res.json({ success: true, alert });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});
app.get('/api/admin/dashboard/betting-history', authenticateAdmin, async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
        const joinMatch = await reportedTxMatch({ type: 'game', 'meta.event': 'join' });
        const joins = await Transaction.find(joinMatch)
            .sort({ createdAt: -1 })
            .limit(limit)
            .lean();

        const userIds = [...new Set(joins.map(j => j.userId?.toString()).filter(Boolean))];
        const users = await User.find({ _id: { $in: userIds } }).select('username').lean();
        const userMap = Object.fromEntries(users.map(u => [u._id.toString(), u.username]));

        const cashoutMatch = await reportedTxMatch({
            userId: { $in: userIds },
            type: 'withdraw',
            'meta.reason': { $regex: /Arena Cashout|Admin Forced Cashout|Auto Room Reset/i },
        });
        const cashouts = await Transaction.find(cashoutMatch).sort({ createdAt: 1 }).lean();

        const cashoutsByUser = {};
        for (const c of cashouts) {
            const uid = c.userId?.toString();
            if (!uid) continue;
            if (!cashoutsByUser[uid]) cashoutsByUser[uid] = [];
            cashoutsByUser[uid].push(c);
        }

        const history = joins.map(join => {
            const uid = join.userId?.toString();
            const wagerUsd = join.meta?.entryFeeUsd ?? (join.amount * SOL_PRICE_USD);
            const game = join.meta?.mode || 'agar';
            const joinTime = new Date(join.createdAt).getTime();

            let outcome = 'Loss';
            let payoutUsd = 0;

            const userCashouts = cashoutsByUser[uid] || [];
            const match = userCashouts.find(c => new Date(c.createdAt).getTime() >= joinTime);
            if (match) {
                payoutUsd = match.amount;
                outcome = payoutUsd > wagerUsd ? 'Win' : (payoutUsd > 0 ? 'Loss' : 'Loss');
                if (payoutUsd > wagerUsd) outcome = 'Win';
                else if (payoutUsd >= wagerUsd * 0.99) outcome = 'Break-even';
                else outcome = 'Loss';
            }

            return {
                id: join._id,
                userId: uid,
                username: userMap[uid] || 'Unknown',
                game,
                wagerUsd: Number(wagerUsd.toFixed(2)),
                payoutUsd: Number(payoutUsd.toFixed(2)),
                outcome,
                playedAt: join.createdAt,
            };
        });

        res.json({ history, total: history.length });
    } catch (err) {
        console.error('Admin betting-history error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/dashboard/wallets', authenticateAdmin, async (req, res) => {
    try {
        async function readWallet(address, label, details = {}) {
            if (!address) return null;
            try {
                const balanceSol = await connection.getBalance(new solanaWeb3.PublicKey(address)) / solanaWeb3.LAMPORTS_PER_SOL;
                return { label, address, balanceSol, balanceUsd: balanceSol * SOL_PRICE_USD, ...details };
            } catch {
                return { label, address, balanceSol: null, balanceUsd: null, error: 'Balance unavailable', ...details };
            }
        }
        const [mainHouse, brWallets, ownerVault, rewardWallet, tournamentWallet, clashWallets] = await Promise.all([
            readWallet(HOUSE_WALLET_ADDRESS, 'Main Arena House', { sweptOnReset: true }),
            Promise.all(listBRHouseWallets().map(w => readWallet(w.address, `BR ${w.variant} $${w.entryFeeUsd}`,
                { variant: w.variant, entryFeeUsd: w.entryFeeUsd, sweptOnReset: false }))),
            readWallet(OWNER_VAULT_ADDRESS, 'Owner Vault'),
            readWallet(REWARD_WALLET_ADDRESS, 'Reward Pool', { inMemoryBalanceUsd: Number(getCachedPendingRewardUsd().toFixed(2)) }),
            readWallet(TOURNAMENT_WALLET_ADDRESS, 'Tournament Wallet'),
            readClashWalletBalances({ env: process.env, rpc: connection, solPrice: SOL_PRICE_USD }),
        ]);

        const roomPools = rooms.map(r => ({
            entryFeeUsd: r.entryFeeUsd,
            foodPoolBalance: r.foodPoolBalance,
            aiBudgetBalance: r.aiBudgetBalance,
            ownerBalance: r.ownerBalance,
            playersInRoom: r.players.filter(p => !p.isBot).length,
        }));

        res.json({
            mainHouse,
            brWallets,
            ownerVault,
            rewardWallet,
            tournamentWallet,
            clashWallets,
            roomPools,
            solPrice: SOL_PRICE_USD,
            devFreePlay: DEV_FREE_PLAY,
        });
    } catch (err) {
        console.error('Admin wallets error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/dashboard/wallet-activity', sensitiveRateLimit({ limit: 45, windowMs: 60_000 }), authenticateAdmin, async (req, res) => {
    try {
        const key = req.query.wallet;
        const brWallet = typeof key === 'string' && key.startsWith('br:')
            ? listBRHouseWallets().find(wallet => key === `br:${wallet.address}`) : null;
        const addresses = new Map([
            ['house', HOUSE_WALLET_ADDRESS], ['clash', readClashEscrowAddress(process.env)], ['reward', REWARD_WALLET_ADDRESS],
            ['tournament', TOURNAMENT_WALLET_ADDRESS], ['vault', OWNER_VAULT_ADDRESS],
        ]);
        if (!addresses.has(key) && !brWallet) return res.status(404).json({ message: 'Wallet not found.' });
        const address = addresses.get(key) || brWallet?.address;
        if (!address) return res.json({ configured: false, activity: [], hasMore: false });
        const before = req.query.before;
        if (before != null && (typeof before !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(before))) {
            return res.status(400).json({ message: 'Invalid transaction cursor.' });
        }
        const wallet = new solanaWeb3.PublicKey(address);
        const limit = 10;
        const signatures = await connection.getSignaturesForAddress(wallet, { limit: limit + 1, ...(before && { before }) }, 'finalized');
        const page = signatures.slice(0, limit);
        const ids = page.map(row => row.signature);
        if (!ids.length) return res.json({ configured: true, activity: [], hasMore: false });
        const [chain, records] = await Promise.all([
            connection.getParsedTransactions(ids, { commitment: 'finalized', maxSupportedTransactionVersion: 0 }),
            Transaction.find({ 'meta.signature': { $in: ids } }).select('userId meta.signature meta.event meta.reason meta.tournamentId').limit(100).lean(),
        ]);
        const bySignature = new Map(records.map(row => [row.meta.signature, row]));
        const users = await User.find({ _id: { $in: records.map(row => row.userId).filter(Boolean) } }).select('username').lean();
        const names = new Map(users.map(user => [String(user._id), user.username]));
        const activity = page.map((row, i) => describeWalletMovement(address, row, chain[i], bySignature.get(row.signature),
            names.get(String(bySignature.get(row.signature)?.userId))));
        const escrowAddress = addresses.get('clash');
        const stakeRows = key === 'clash' ? activity.filter(row => row.clashStakeMemo && row.peers.length === 1) : [];
        if (stakeRows.length) {
            const accounts = await User.find({ depositAddress: { $in: stakeRows.map(row => row.peers[0]) } })
                .select('username depositAddress').lean();
            const byAddress = new Map(accounts.map(user => [user.depositAddress, user]));
            const findFunding = accounts.map(user => ({ [`paid.funding.${user._id}.signature`]: { $in: stakeRows.map(row => row.signature) } }));
            const matches = findFunding.length ? await mongoose.connection.db.collection('external_game_matches')
                .find({ 'paid.escrow': address, 'players.id': { $in: accounts.map(user => String(user._id)) }, $or: findFunding },
                    { projection: { 'paid.funding': 1 } }).limit(stakeRows.length).toArray() : [];
            for (const row of stakeRows) {
                const user = byAddress.get(row.peers[0]);
                if (!user || !matches.some(match => match.paid.funding[String(user._id)]?.signature === row.signature)) continue;
                row.reason = 'Clash stake';
                row.username = user.username;
            }
        }
        const withdrawalIds = activity.filter(row => row.clashWithdrawalMemo).map(row => row.signature);
        if ((key === 'clash' || key === 'vault') && escrowAddress && withdrawalIds.length) {
            const withdrawals = await mongoose.connection.db.collection('external_game_sol_journal')
                .find({ kind: 'owner_withdrawal', escrow: escrowAddress, signature: { $in: withdrawalIds } },
                    { projection: { signature: 1 } }).toArray();
            const known = new Set(withdrawals.map(row => row.signature));
            for (const row of activity) if (known.has(row.signature)) row.reason = 'Clash owner withdrawal';
        }
        const matchIds = [...new Set(activity.map(row => row.matchId).filter(Boolean))];
        if (matchIds.length) {
            const [matches, settlements] = await Promise.all([
                mongoose.connection.db.collection('external_game_matches')
                    .find({ _id: { $in: matchIds }, 'paid.settlementSignature': { $in: ids } },
                        { projection: { players: 1, 'paid.status': 1, 'paid.settlementSignature': 1, 'result.winnerId': 1 } }).toArray(),
                mongoose.connection.db.collection('external_game_sol_journal')
                    .find({ _id: { $in: matchIds.map(id => `clash:${id}`) }, signature: { $in: ids } },
                        { projection: { signature: 1, transfers: 1 } }).toArray(),
            ]);
            const byMatchSignature = new Map(matches.map(row => [row.paid.settlementSignature, row]));
            const bySettlementSignature = new Map(settlements.map(row => [row.signature, row]));
            for (const row of activity) {
                const match = byMatchSignature.get(row.signature);
                if (!match) continue;
                const refund = match.paid.status === 'refunded';
                row.reason = refund ? 'Clash stake refund' : key === 'vault' ? 'Clash platform fee' : 'Clash winner payout';
                const recipients = refund
                    ? (bySettlementSignature.get(row.signature)?.transfers || []).filter(transfer => transfer.kind === 'refund').map(transfer => transfer.recipientId)
                    : [match.result?.winnerId];
                row.username = match.players.filter(player => recipients.includes(player.id)).map(player => player.name).join(' & ');
            }
        }
        res.json({ configured: true, activity: activity.map(({ clashStakeMemo, clashWithdrawalMemo, ...row }) => row), hasMore: signatures.length > limit });
    } catch (error) {
        console.error('Admin wallet activity unavailable:', error.message);
        res.status(503).json({ message: 'On-chain activity could not be loaded. Try again.' });
    }
});

app.get('/api/admin/dashboard/tournament-wallet-ownership', authenticateAdmin, async (_req, res) => {
    try {
        const filter = { $or: [{ tournamentRewardsLamports: { $gt: 0 } }, { tournamentRewardClaimReservedLamports: { $gt: 0 } }] };
        const [users, [total], tournaments] = await Promise.all([
            User.find(filter).select('username tournamentRewardsLamports tournamentRewardClaimReservedLamports')
                .sort({ tournamentRewardsLamports: -1 }).limit(12).lean(),
            User.aggregate([{ $match: filter }, { $group: { _id: null, owners: { $sum: 1 },
                available: { $sum: '$tournamentRewardsLamports' }, reserved: { $sum: '$tournamentRewardClaimReservedLamports' } } }]),
            Tournament.find({ status: { $in: ['scheduled', 'live', 'settling'] }, totalCollectedLamports: { $gt: 0 } })
                .select('name status totalCollectedLamports totalAttempts').sort({ startAt: 1 }).limit(12).lean(),
        ]);
        res.json({ users, total, tournaments });
    } catch (error) {
        res.status(503).json({ message: 'Tournament ownership could not be loaded.' });
    }
});

async function clashEscrowIsDedicated() {
    const address = clashPayments?.escrowAddress;
    if (!address || [HOUSE_WALLET_ADDRESS, REWARD_WALLET_ADDRESS, TOURNAMENT_WALLET_ADDRESS, OWNER_VAULT_ADDRESS,
        ...listBRHouseWallets().map(wallet => wallet.address)].includes(address)) return false;
    return !await User.exists({ depositAddress: address });
}

app.get('/api/admin/dashboard/clash-escrow', authenticateAdmin, async (_req, res) => {
    try {
        const [escrow, dedicated] = await Promise.all([externalGames.escrowOverview(), clashEscrowIsDedicated()]);
        if (escrow) {
            const ids = [...new Set([...escrow.matches.flatMap(match => match.players.map(player => player.id)),
                ...escrow.withdrawals.map(row => row.actorId)].filter(id => /^[a-f0-9]{24}$/i.test(id)))];
            const users = await User.find({ _id: { $in: ids } }).select('username').lean();
            const byId = new Map(users.map(user => [String(user._id), user.username]));
            for (const match of escrow.matches) for (const player of match.players) player.username = byId.get(player.id);
            for (const row of escrow.withdrawals) row.username = byId.get(row.actorId);
        }
        res.json({ escrow, dedicated });
    } catch (error) {
        console.error('Admin Clash Escrow report unavailable:', error.message);
        res.status(503).json({ message: 'Clash Escrow details could not be loaded.' });
    }
});

app.post('/api/admin/dashboard/clash-escrow/withdraw', sensitiveRateLimit({ limit: 5, windowMs: 60_000 }), authenticateAdmin, async (req, res) => {
    try {
        if (req.body?.confirmation !== 'WITHDRAW CLASH SURPLUS') return res.status(400).json({ message: 'Confirmation required.' });
        if (!await clashEscrowIsDedicated()) return res.status(409).json({ message: 'Withdrawals require a dedicated Clash Escrow and configured Owner Vault.' });
        res.status(202).json(await externalGames.withdrawEscrow({ id: String(req.adminUser._id) }, req.body.amountLamports));
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        console.error('Clash Escrow withdrawal not started:', error.message);
        res.status(503).json({ message: 'Check the withdrawal history before trying again.' });
    }
});

app.post('/api/admin/dashboard/clash-escrow/matches/:matchId/refund', sensitiveRateLimit({ limit: 5, windowMs: 60_000 }), authenticateAdmin, async (req, res) => {
    try {
        if (!externalGames.policy.enabled) return res.status(409).json({ message: 'Enable Clash processing before requesting a refund.' });
        res.json(await externalGames.reviewPaidMatch({ id: String(req.adminUser._id) }, req.params.matchId, 'refund', req.body?.note));
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        res.status(503).json({ message: 'The refund request could not be recorded.' });
    }
});

function roundLiveUsd(value) {
    return Number((Math.max(0, Number(value) || 0)).toFixed(6));
}

function liveEntityBalance(entity) {
    return roundLiveUsd(entity?.dollarBalance ?? entity?.balance ?? 0);
}

function sumLiveValues(items, getter) {
    return roundLiveUsd((items || []).reduce((sum, item) => sum + (Number(getter(item)) || 0), 0));
}

app.get('/api/admin/dashboard/main-house-live', authenticateAdmin, async (req, res) => {
    try {
        let onChainBalanceSol = null;
        let onChainError = null;
        if (HOUSE_WALLET_ADDRESS) {
            try {
                const lamports = await connection.getBalance(new solanaWeb3.PublicKey(HOUSE_WALLET_ADDRESS));
                onChainBalanceSol = lamports / solanaWeb3.LAMPORTS_PER_SOL;
            } catch (error) {
                onChainError = error.message;
            }
        }

        const paidArenaRooms = rooms.filter(room => (
            !room.isFreeTicketRoom
            && !room.isPersonalFreePlay
            && !room.isTournament
            && !room.isSandbox
        ));
        const roomSnapshots = paidArenaRooms.map(room => {
            const players = (room.players || []).filter(player => !player.isBot).map(player => ({
                id: player.mongoId?.toString() || player.id,
                username: player.username || 'Unknown',
                mode: player.mode === 'slither' ? 'Slither' : 'Agar',
                balanceUsd: liveEntityBalance(player),
                disconnected: !!player.disconnected,
                cashingOut: !!player.isCashingOut || !!player.cashoutSettling,
            })).sort((a, b) => b.balanceUsd - a.balanceUsd);
            const bots = [...(room.bots || []), ...(room.slitherBots || [])];
            const mapFoodUsd = roundLiveUsd(
                sumLiveValues(room.food, food => food.dollarValue ?? food.balance)
                + sumLiveValues(room.slitherFood, food => food.dollarValue ?? food.balance)
                + sumLiveValues(room.ejected, food => food.dollarValue ?? food.balance),
            );
            return {
                id: room.id,
                label: `$${room.entryFeeUsd} shared Agar / Slither`,
                entryFeeUsd: room.entryFeeUsd,
                players,
                playerBalanceUsd: sumLiveValues(players, player => player.balanceUsd),
                activeBotCount: bots.length,
                activeBotBalanceUsd: sumLiveValues(bots, liveEntityBalance),
                mapFoodUsd,
                unspawnedFoodUsd: roundLiveUsd(room.foodPoolBalance),
                unspawnedBotBudgetUsd: roundLiveUsd(room.aiBudgetBalance),
                ownerAccruedUsd: roundLiveUsd(room.ownerBalance),
                reservedCashoutUsd: roundLiveUsd(room.reservedCashoutUsd),
                playerCashoutsUsd: roundLiveUsd(room.sessionPlayerCashoutUsd),
                botCashoutCount: Number(room.botCashoutCount) || 0,
                botCashoutsUsd: roundLiveUsd(room.botCashoutUsd),
            };
        });

        const survivSnapshots = survivRooms
            .filter(room => !room.isPersonalFreePlay && !room.isSandbox)
            .map(room => {
                const economySnapshot = calculateSurvivRoomValue(room);
                const players = (room.players || []).filter(player => !player.isBot).map(player => ({
                    id: player.mongoId?.toString() || player.id,
                    username: player.username || 'Unknown',
                    mode: 'Surviv',
                    balanceUsd: liveEntityBalance(player),
                    disconnected: !!player.disconnected,
                    cashingOut: !!player.isCashingOut || !!player.cashoutSettling,
                    simulated: !!player.personalFreePlay || !!player.adminFreeSurvivEntry,
                })).sort((a, b) => b.balanceUsd - a.balanceUsd);
                return {
                    id: room.id,
                    label: `$${room.entryFeeUsd} Surviv`,
                    entryFeeUsd: room.entryFeeUsd,
                    players,
                    playerBalanceUsd: roundLiveUsd(economySnapshot.playersUsd),
                    activeBotCount: (room.bots || []).length,
                    activeBotBalanceUsd: roundLiveUsd(economySnapshot.botsUsd),
                    mapFoodUsd: roundLiveUsd(economySnapshot.groundMoneyUsd + economySnapshot.containerMoneyUsd),
                    unspawnedFoodUsd: roundLiveUsd(economySnapshot.lootPoolUsd),
                    unspawnedBotBudgetUsd: 0,
                    ownerAccruedUsd: 0,
                    reservedCashoutUsd: roundLiveUsd(economySnapshot.reservedCashoutUsd),
                    playerCashoutsUsd: roundLiveUsd(room.sessionPlayerCashoutUsd),
                    botCashoutCount: 0,
                    botCashoutsUsd: 0,
                    fundedEntryUsd: roundLiveUsd(economySnapshot.fundedEntryUsd),
                    paidCashoutUsd: roundLiveUsd(economySnapshot.paidCashoutUsd),
                    accountedUsd: roundLiveUsd(economySnapshot.accountedUsd),
                    excessUsd: roundLiveUsd(economySnapshot.excessUsd),
                };
            });

        const competitiveSnapshots = competitiveSlitherRooms
            .filter(room => !room.isPersonalFreePlay && !room.isSandbox)
            .map(room => {
                const humans = (room.players || []).filter(player => !!player.mongoId && !player.isBot);
                const bots = (room.players || []).filter(player => !player.mongoId || player.isBot);
                const players = humans.map(player => ({
                    id: player.mongoId?.toString() || player.id,
                    username: player.username || 'Unknown',
                    mode: 'Slither Arena',
                    balanceUsd: liveEntityBalance(player),
                    disconnected: !!player.disconnected,
                    cashingOut: !!player.isCashingOut || !!player.cashoutSettling,
                })).sort((a, b) => b.balanceUsd - a.balanceUsd);
                return {
                    id: room.id,
                    label: `$${room.entryFeeUsd} Slither Arena`,
                    entryFeeUsd: room.entryFeeUsd,
                    players,
                    playerBalanceUsd: sumLiveValues(players, player => player.balanceUsd),
                    activeBotCount: bots.length,
                    activeBotBalanceUsd: sumLiveValues(bots, liveEntityBalance),
                    mapFoodUsd: sumLiveValues(room.slitherFood, food => food.dollarValue ?? food.balance),
                    unspawnedFoodUsd: 0,
                    unspawnedBotBudgetUsd: 0,
                    ownerAccruedUsd: 0,
                    reservedCashoutUsd: 0,
                    playerCashoutsUsd: roundLiveUsd(room.sessionPlayerCashoutUsd),
                    botCashoutCount: 0,
                    botCashoutsUsd: 0,
                };
            });

        const allRooms = [...roomSnapshots, ...survivSnapshots, ...competitiveSnapshots];
        const totals = allRooms.reduce((result, room) => {
            result.playerBalanceUsd += room.playerBalanceUsd;
            result.activeBotBalanceUsd += room.activeBotBalanceUsd;
            result.mapFoodUsd += room.mapFoodUsd;
            result.unspawnedFoodUsd += room.unspawnedFoodUsd;
            result.unspawnedBotBudgetUsd += room.unspawnedBotBudgetUsd;
            result.ownerAccruedUsd += room.ownerAccruedUsd;
            result.reservedCashoutUsd += room.reservedCashoutUsd;
            result.playerCashoutsUsd += room.playerCashoutsUsd;
            result.botCashoutsUsd += room.botCashoutsUsd;
            result.activePlayers += room.players.length;
            result.activeBots += room.activeBotCount;
            result.botCashoutCount += room.botCashoutCount;
            return result;
        }, {
            playerBalanceUsd: 0,
            activeBotBalanceUsd: 0,
            mapFoodUsd: 0,
            unspawnedFoodUsd: 0,
            unspawnedBotBudgetUsd: 0,
            ownerAccruedUsd: 0,
            reservedCashoutUsd: 0,
            playerCashoutsUsd: 0,
            botCashoutsUsd: 0,
            activePlayers: 0,
            activeBots: 0,
            botCashoutCount: 0,
        });
        for (const key of Object.keys(totals)) {
            if (key.endsWith('Usd')) totals[key] = roundLiveUsd(totals[key]);
        }
        totals.currentTrackedUsd = roundLiveUsd(
            totals.playerBalanceUsd
            + totals.activeBotBalanceUsd
            + totals.mapFoodUsd
            + totals.unspawnedFoodUsd
            + totals.unspawnedBotBudgetUsd
            + totals.ownerAccruedUsd,
        );

        return res.json({
            wallet: {
                address: HOUSE_WALLET_ADDRESS || null,
                balanceSol: onChainBalanceSol,
                balanceUsd: onChainBalanceSol == null ? null : roundLiveUsd(onChainBalanceSol * SOL_PRICE_USD),
                error: onChainError,
            },
            sessionStartedAt: GLOBAL_ARENA_START,
            serverTime: Date.now(),
            totals,
            rooms: allRooms,
        });
    } catch (error) {
        console.error('Admin main-house live error:', error);
        return res.status(500).json({ message: 'Could not load the live main-house session.' });
    }
});

app.get('/api/admin/dashboard/sweeps', authenticateAdmin, async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
        const sweepEvents = {
            $or: [
                { 'meta.event': 'pool_sweep' },
                { 'meta.event': 'br_owner_sweep' },
                { 'meta.event': 'reward_owner_surplus_sweep' },
                { 'meta.event': 'reward_pool_factory_reset' },
                { 'meta.event': 'affiliate_pool_factory_reset' },
                { 'meta.reason': 'Room Reset Wallet Sweep' },
                { 'meta.reason': 'BR Owner Cut Sweep' },
                { 'meta.event': 'reset_start' },
                { 'meta.event': 'reset_complete' },
                { 'meta.event': 'failure', 'meta.reason': 'pool_sweep_failed' },
                { 'meta.event': 'failure', 'meta.reason': 'br_owner_sweep_failed' },
            ],
        };
        const match = await reportedTxMatch(sweepEvents);
        const sweeps = await Transaction.find(match).sort({ createdAt: -1 }).limit(limit).lean();

        const history = sweeps.map(tx => {
            const sol = tx.meta?.solAmount ?? (tx.currency === 'SOL' ? tx.amount : null);
            const usd = sol != null ? sol * SOL_PRICE_USD : tx.amount;
            let kind = 'sweep';
            if (tx.meta?.event === 'br_owner_sweep') kind = 'br_owner_sweep';
            else if (tx.meta?.event === 'reward_owner_surplus_sweep') kind = 'reward_owner_surplus_sweep';
            else if (tx.meta?.event === 'reward_pool_factory_reset') kind = 'reward_pool_factory_reset';
            else if (tx.meta?.event === 'affiliate_pool_factory_reset') kind = 'affiliate_pool_factory_reset';
            else if (tx.meta?.event === 'reset_start') kind = 'reset_start';
            else if (tx.meta?.event === 'reset_complete') kind = 'reset_complete';
            else if (tx.meta?.reason === 'pool_sweep_failed' || tx.meta?.reason === 'br_owner_sweep_failed') kind = 'sweep_failed';

            return {
                id: tx._id,
                kind,
                solAmount: sol != null ? Number(sol.toFixed(6)) : null,
                usdAmount: usd != null ? Number(usd.toFixed(2)) : null,
                signature: tx.meta?.signature || null,
                from: tx.meta?.from || HOUSE_WALLET_ADDRESS || null,
                destination: tx.meta?.destination || OWNER_VAULT_ADDRESS || null,
                reason: tx.meta?.reason || tx.meta?.event || '—',
                status: tx.status,
                createdAt: tx.createdAt,
            };
        });

        const ownerEarnings = await computeOwnerEarnings();

        res.json({
            sweeps: history,
            totalSweptUsd: ownerEarnings.totalUsd,
            totalSweptSol: ownerEarnings.totalSol,
            total: history.length,
        });
    } catch (err) {

        console.error('Admin sweeps error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/dashboard/live-feed', authenticateAdmin, async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 60, 200);
        const sinceRaw = req.query.since;
        const since = sinceRaw ? new Date(sinceRaw) : null;
        const hasSince = since && !Number.isNaN(since.getTime());

        const noiseFilter = {
            'meta.event': { $nin: ['reset_start', 'reset_complete', 'failure'] },
        };
        const reportedMatch = await reportedTxMatch(noiseFilter);
        const baseMatch = {
            $or: [
                reportedMatch,
                { $and: [noiseFilter, FREE_PLAY_ACTIVITY_MATCH] },
            ],
        };
        const timeClause = hasSince ? { createdAt: { $gt: since } } : {};
        const filter = Object.keys(timeClause).length
            ? { $and: [baseMatch, timeClause] }
            : baseMatch;

        const [txs, inGamePlayers] = await Promise.all([
            Transaction.find(filter).sort({ createdAt: -1 }).limit(limit).lean(),
            (async () => {
                const players = [];
                for (const room of rooms) {
                    for (const p of room.players) {
                        if (!p.isBot && p.mongoId) {
                            players.push({
                                id: p.mongoId.toString(),
                                username: p.username,
                                mode: room.mode || p.mode || 'agar',
                                entryFeeUsd: room.entryFeeUsd,
                                ...getAdminArenaPlayType(p, room),
                            });
                        }
                    }
                }
                for (const room of competitiveSlitherRooms) {
                    for (const p of room.players) {
                        if (p.mongoId) {
                            players.push({
                                id: p.mongoId.toString(),
                                username: p.username,
                                mode: 'competitive-slither',
                                entryFeeUsd: room.entryFeeUsd,
                                ...getAdminArenaPlayType(p, room),
                            });
                        }
                    }
                }
                for (const room of survivRooms) {
                    for (const p of room.players) {
                        if (!p.isBot && p.mongoId) {
                            players.push({
                                id: p.mongoId.toString(),
                                username: p.username,
                                mode: 'surviv',
                                entryFeeUsd: room.entryFeeUsd,
                                ...getAdminArenaPlayType(p, room),
                            });
                        }
                    }
                }
                const brMatches = typeof getActiveBRMatchesRaw === 'function' ? getActiveBRMatchesRaw() : [];
                for (const room of brMatches) {
                    for (const p of room.players) {
                        if (!p.isBot && p.mongoId) {
                            players.push({
                                id: p.mongoId.toString(),
                                username: p.username,
                                mode: `br-${room.variant}`,
                                entryFeeUsd: room.entryFeeUsd,
                                ...getAdminArenaPlayType(p, room),
                            });
                        }
                    }
                }
                return players;
            })(),
        ]);

        const userIds = [...new Set(txs.map(t => t.userId?.toString()).filter(Boolean))];
        const users = await User.find({ _id: { $in: userIds } }).select('username').lean();
        const userMap = Object.fromEntries(users.map(u => [u._id.toString(), u.username]));

        const feed = txs.map(tx => {
            const row = mapTxToAdminRow(tx, userMap);
            return {
                ...row,
                game: tx.meta?.mode || tx.meta?.variant || null,
                entryFeeUsd: tx.meta?.entryFeeUsd ?? null,
            };
        });

        res.json({
            feed,
            inGamePlayers,
            currentlyInGame: inGamePlayers.length,
            serverTime: new Date().toISOString(),
            since: hasSince ? since.toISOString() : null,
        });
    } catch (err) {
        console.error('Admin live-feed error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/dashboard/transactions', authenticateAdmin, async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 500, 1000);
        const showExcluded = req.query.showExcluded === 'true';
        const filter = await buildAdminTxQuery({
            userId: req.query.userId,
            showExcluded,
            type: req.query.type || '',
            category: req.query.category || '',
            search: req.query.search || '',
        });

        if (filter._id === null) {
            return res.json({ transactions: [], total: 0, showExcluded });
        }

        const txs = await Transaction.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
        const userIds = [...new Set(txs.map(t => t.userId?.toString()).filter(Boolean))];
        const users = await User.find({ _id: { $in: userIds } }).select('username').lean();
        const userMap = Object.fromEntries(users.map(u => [u._id.toString(), u.username]));

        const rows = txs.map(tx => mapTxToAdminRow(tx, userMap));

        res.json({
            transactions: rows,
            total: rows.length,
            showExcluded,
            filters: {
                userId: req.query.userId || null,
                type: req.query.type || null,
                category: req.query.category || null,
                search: req.query.search || null,
            },
        });
    } catch (err) {
        console.error('Admin transactions error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/dashboard/game-history', authenticateAdmin, async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
        const eventFilter = {
            $or: [
                { type: 'game', 'meta.event': 'join' },
                { type: 'game', 'meta.event': 'br_join' },
                { type: 'game', 'meta.event': 'free_ticket_join' },
                { type: 'withdraw', 'meta.event': ADMIN_FREE_TICKET_CASHOUT_EVENT },
                { type: 'game', 'meta.reason': 'Arena Death' },
                { type: 'game', 'meta.reason': 'Surviv Death' },
                { type: 'game', 'meta.reason': 'BR Eliminated' },
                { type: 'game', 'meta.reason': 'Competitive Slither Death' },
                { type: 'game', 'meta.event': 'br_refund' },
                { type: 'withdraw', 'meta.reason': { $regex: /Arena Cashout|Admin Forced Cashout|Auto Room Reset|BR Victory/i } },
            ]
        };
        const skipUserExclusion = !!req.query.userId;
        const reported = await reportedTxMatch({}, { skipUserExclusion });
        const visibleActivity = { $or: [reported, FREE_PLAY_ACTIVITY_MATCH] };
        const andClauses = [eventFilter, visibleActivity];
        if (req.query.userId) andClauses.push({ userId: req.query.userId });

        const eventType = req.query.eventType || '';
        if (eventType === 'entry') {
            andClauses.push({ type: 'game', 'meta.event': { $in: ADMIN_GAME_JOIN_EVENTS } });
        } else if (eventType === 'death') {
            andClauses.push({ type: 'game', 'meta.reason': { $in: GAME_DEATH_REASONS } });
        } else if (eventType === 'cashout') {
            andClauses.push(buildGameCashoutTxFilter());
        } else if (eventType === 'refund') {
            andClauses.push({ type: 'game', 'meta.event': 'br_refund' });
        }

        const filter = { $and: andClauses };

        const events = await Transaction.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
        const userIds = [...new Set(events.map(e => e.userId?.toString()).filter(Boolean))];
        const users = await User.find({ _id: { $in: userIds } }).select('username').lean();
        const userMap = Object.fromEntries(users.map(u => [u._id.toString(), u.username]));

        const history = events.map(tx => {
            let eventType = tx.meta?.event || tx.meta?.reason || tx.type;
            if (tx.meta?.event === 'free_ticket_join') eventType = 'free_ticket_entry';
            else if (tx.meta?.event === 'join' || tx.meta?.event === 'br_join') eventType = 'join';
            else if (GAME_DEATH_REASONS.includes(tx.meta?.reason)) eventType = 'death';
            else if (tx.meta?.event === ADMIN_FREE_TICKET_CASHOUT_EVENT) eventType = 'free_ticket_reward';
            else if (/BR Victory/i.test(tx.meta?.reason || '')) eventType = 'br_win';
            else if (/Arena Cashout/i.test(tx.meta?.reason || '')) eventType = 'cashout';
            else if (/Auto Room Reset/i.test(tx.meta?.reason || '')) eventType = 'reset_cashout';
            else if (/Admin Forced/i.test(tx.meta?.reason || '')) eventType = 'admin_cashout';

            const mode = tx.meta?.mode || tx.meta?.variant || '—';
            const entryFee = tx.meta?.entryFeeUsd ?? null;

            return {
                id: tx._id,
                userId: tx.userId?.toString() || null,
                username: tx.userId ? (userMap[tx.userId.toString()] || 'Unknown') : '—',
                eventType,
                game: mode,
                amountUsd: Number(txAmountUsd(tx).toFixed(2)),
                entryFeeUsd: entryFee,
                freePlay: tx.meta?.simulated === true,
                meta: tx.meta,
                createdAt: tx.createdAt,
            };
        });

        res.json({ history, total: history.length });
    } catch (err) {
        console.error('Admin game-history error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/transactions/exclude', authenticateAdmin, async (req, res) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ message: 'ids array required' });
        }
        const objectIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));
        const result = await Transaction.updateMany(
            { _id: { $in: objectIds } },
            { $set: { excludedFromReports: true } }
        );
        res.json({
            success: true,
            modified: result.modifiedCount,
            message: `${result.modifiedCount} transaction(s) excluded from reports (not deleted).`,
        });
    } catch (err) {
        console.error('Admin exclude transactions error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/transactions/restore', authenticateAdmin, async (req, res) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ message: 'ids array required' });
        }
        const objectIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));
        const result = await Transaction.updateMany(
            { _id: { $in: objectIds } },
            { $set: { excludedFromReports: false } }
        );
        res.json({
            success: true,
            modified: result.modifiedCount,
            message: `${result.modifiedCount} transaction(s) restored to reports.`,
        });
    } catch (err) {
        console.error('Admin restore transactions error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/users/owner-status', authenticateAdmin, async (req, res) => {
    try {
        const { ids, isOwnerAccount } = req.body;
        if (!Array.isArray(ids) || ids.length === 0 || typeof isOwnerAccount !== 'boolean') {
            return res.status(400).json({ message: 'ids array and isOwnerAccount boolean required' });
        }
        const objectIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));
        if (objectIds.length === 0) return res.status(400).json({ message: 'No valid user ids' });

        const result = await setOwnerAccountStatus(objectIds, isOwnerAccount);
        res.json({
            success: true,
            modified: result.modifiedCount,
            alertsRemoved: result.alertsRemoved,
            message: isOwnerAccount
                ? `${objectIds.length} account(s) marked as yours and exempted from shared-wallet reward alerts.`
                : `${objectIds.length} account(s) removed from your accounts and checked against shared-wallet rules.`,
        });
    } catch (err) {
        console.error('Admin owner account update error:', err);
        res.status(500).json({ error: err.message });
    }
});
app.put('/api/admin/users/:userId/password', authenticateAdmin, sensitiveRateLimit({ limit: 10, windowMs: 60 * 60_000 }), async (req, res) => {
    try {
        const { userId } = req.params;
        const password = String(req.body?.password || '');
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user id' });
        if (password.length < 8 || password.length > 128) return res.status(400).json({ message: 'Password must be 8–128 characters' });

        const user = await User.findById(userId);
        if (!user) return res.status(404).json({ message: 'User not found' });
        user.password = await bcrypt.hash(password, 12);
        user.authVersion = Number(user.authVersion || 0) + 1;
        await user.save();
        await Transaction.create({
            userId: user._id,
            type: 'game',
            amount: 0,
            meta: { event: 'admin_action', action: 'password_reset', adminActorId: String(req.adminUser._id) },
        }).catch(err => console.error('Password reset audit write failed:', err.message));
        res.json({ success: true, message: `Password changed for ${user.username}. Existing sessions were signed out.` });
    } catch (err) {
        console.error('Admin password reset error:', err);
        res.status(500).json({ message: 'Could not change password' });
    }
});

app.post('/api/admin/users/bulk-withdraw', authenticateAdmin, sensitiveRateLimit({ limit: 10, windowMs: 60 * 60_000 }), async (req, res) => {
    try {
        const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
        const ids = [...new Set(rawIds.map(id => String(id)))];
        if (!ids.length) return res.status(400).json({ message: 'Select at least one account.' });
        if (ids.length > 25) return res.status(400).json({ message: 'Withdraw from at most 25 accounts at a time.' });
        if (ids.some(id => !mongoose.Types.ObjectId.isValid(id))) {
            return res.status(400).json({ message: 'The selection contains an invalid account id.' });
        }
        if (req.body?.confirmation !== `WITHDRAW ALL ${ids.length}`) {
            return res.status(400).json({ message: 'Bulk withdrawal confirmation did not match.' });
        }

        let destination;
        try {
            destination = new solanaWeb3.PublicKey(String(req.body?.destinationAddress || '').trim()).toBase58();
        } catch {
            return res.status(400).json({ message: 'Invalid Solana destination address.' });
        }

        const accounts = await User.find({ _id: { $in: ids } })
            .select('username balance isOwnerAccount')
            .lean();
        if (accounts.length !== ids.length) {
            return res.status(404).json({ message: 'One or more selected accounts no longer exist.' });
        }
        const nonOwnerAccounts = accounts.filter(account => !account.isOwnerAccount);
        if (nonOwnerAccounts.length) {
            return res.status(403).json({
                message: `Only accounts marked as yours can be bulk withdrawn. Remove from selection: ${nonOwnerAccounts.map(account => account.username).join(', ')}`,
            });
        }

        const accountById = new Map(accounts.map(account => [String(account._id), account]));
        const orderedAccounts = ids.map(id => accountById.get(id));
        const results = new Array(orderedAccounts.length);
        let cursor = 0;
        const worker = async () => {
            while (cursor < orderedAccounts.length) {
                const index = cursor++;
                const account = orderedAccounts[index];
                const userId = String(account._id);
                if ((Number(account.balance) || 0) <= 0) {
                    results[index] = { userId, username: account.username, status: 'skipped', message: 'Balance is already empty.' };
                    continue;
                }
                if (isUserJoining(userId) || processingCashouts.has(userId) || findPlayerInArena(userId) || getBRMatchForMongo(userId)) {
                    results[index] = { userId, username: account.username, status: 'failed', message: 'Account is joining, playing, or cashing out.' };
                    continue;
                }
                try {
                    const withdrawal = await executeAccountWithdrawal({
                        userId,
                        destinationAddress: destination,
                        adminActorId: req.adminUser._id,
                        withdrawAll: true,
                    });
                    results[index] = {
                        userId,
                        username: account.username,
                        status: withdrawal.processing ? 'processing' : 'confirmed',
                        signature: withdrawal.signature || null,
                        sentSolAmount: Number(withdrawal.sentSolAmount) || 0,
                        networkFeeSol: Number(withdrawal.networkFeeSol) || 0,
                        message: withdrawal.message || null,
                    };
                } catch (error) {
                    results[index] = {
                        userId,
                        username: account.username,
                        status: 'failed',
                        message: error?.status ? error.message : 'Blockchain transaction failed.',
                    };
                }
            }
        };

        await Promise.all(Array.from({ length: Math.min(3, orderedAccounts.length) }, () => worker()));

        const confirmed = results.filter(result => result.status === 'confirmed');
        const processing = results.filter(result => result.status === 'processing');
        const skipped = results.filter(result => result.status === 'skipped');
        const failed = results.filter(result => result.status === 'failed');
        const sentSolAmount = confirmed.reduce((sum, result) => sum + result.sentSolAmount, 0);
        const summary = `${confirmed.length} confirmed, ${processing.length} processing, ${skipped.length} empty, ${failed.length} failed.`;
        return res.status(failed.length ? 207 : 200).json({
            success: failed.length === 0,
            partial: failed.length > 0,
            destinationAddress: destination,
            confirmed: confirmed.length,
            processing: processing.length,
            skipped: skipped.length,
            failed: failed.length,
            sentSolAmount: Number(sentSolAmount.toFixed(9)),
            results,
            message: `Bulk withdrawal finished: ${summary}`,
        });
    } catch (err) {
        console.error('Admin bulk owner withdrawal error:', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Bulk withdrawal failed.' });
    }
});

app.post('/api/admin/users/:userId/withdraw', authenticateAdmin, sensitiveRateLimit({ limit: 10, windowMs: 60 * 60_000 }), async (req, res) => {
    try {
        const { userId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user id' });
        const user = await User.findOne({ _id: userId, isOwnerAccount: true }).select('walletAddress username');
        if (!user) return res.status(403).json({ message: 'Only accounts marked as yours can be withdrawn by admin' });
        if (isUserJoining(userId) || processingCashouts.has(userId) || findPlayerInArena(userId) || getBRMatchForMongo(userId)) {
            return res.status(409).json({ message: 'Account is joining, playing, or already cashing out. Try again when it is idle.' });
        }
        const destinationAddress = String(req.body?.destinationAddress || user.walletAddress || '').trim();
        const result = await executeAccountWithdrawal({
            userId,
            amountUSD: req.body?.amountUSD,
            destinationAddress,
            adminActorId: req.adminUser._id,
            withdrawAll: req.body?.withdrawAll === true,
        });
        res.status(result.processing ? 202 : 200).json({
            ...result,
            message: result.processing
                ? `Withdrawal from ${user.username} is being reconciled automatically.`
                : `Withdrawal from ${user.username} was confirmed on-chain.`,
        });
    } catch (err) {
        console.error('Admin owner withdrawal error:', err);
        res.status(err.status || 500).json({ message: err.status ? err.message : 'Blockchain transaction failed' });
    }
});

app.delete('/api/admin/users/:userId', authenticateAdmin, sensitiveRateLimit({ limit: 10, windowMs: 60 * 60_000 }), async (req, res) => {
    try {
        const { userId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(400).json({ message: 'Invalid user id' });
        const user = await User.findById(userId);
        if (!user) return res.status(404).json({ message: 'User not found' });
        if (isAdminUserRecord(user) || String(user._id) === String(req.adminUser._id)) {
            return res.status(403).json({ message: 'The active admin account cannot be deleted' });
        }
        if (req.body?.confirmation !== user.username) {
            return res.status(400).json({ message: `Type ${user.username} exactly to confirm deletion` });
        }
        if (isUserJoining(userId) || processingCashouts.has(userId) || findPlayerInArena(userId) || getBRMatchForMongo(userId)) {
            return res.status(409).json({ message: 'Account is joining, playing, or cashing out and cannot be deleted yet' });
        }
        if (user.rewardClaimInProgress || user.tournamentRewardClaimInProgress) {
            return res.status(409).json({ message: 'Account has a reward claim in progress and cannot be deleted yet' });
        }
        if (await Transaction.exists({
            userId: user._id,
            status: 'pending',
            'meta.event': 'account_withdrawal',
        })) {
            return res.status(409).json({ message: 'Account has a withdrawal being reconciled and cannot be deleted yet' });
        }
        const liabilities = [
            user.balance,
            user.sponsoredRewardsBalance,
            (Number(user.permanentRewardsBalanceUsdMicros) || 0) / 1_000_000,
            user.rentFallbackBalanceUsd,
            user.tournamentRewardsBalance,
            user.tournamentRewardsLamports,
            user.rewardClaimReservedUsd,
            user.tournamentRewardClaimReservedUsd,
        ].map(Number).some(value => Number.isFinite(value) && value > 0.000000001);
        if (liabilities) {
            return res.status(409).json({ message: 'Account still has balance or rewards. Withdraw or clear them before deletion.' });
        }

        await Transaction.create({
            userId: user._id,
            type: 'game',
            amount: 0,
            meta: { event: 'admin_action', action: 'account_deleted', username: user.username, adminActorId: String(req.adminUser._id) },
        });
        await User.deleteOne({ _id: user._id });
        res.json({ success: true, message: `Account ${user.username} was permanently deleted. Transaction history was preserved.` });
    } catch (err) {
        console.error('Admin delete account error:', err);
        res.status(500).json({ message: 'Could not delete account' });
    }
});
app.post('/api/admin/users/exclude', authenticateAdmin, async (req, res) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ message: 'ids array required' });
        }
        const objectIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));
        const result = await User.updateMany(
            { _id: { $in: objectIds } },
            { $set: { excludedFromReports: true } }
        );
        res.json({
            success: true,
            modified: result.modifiedCount,
            message: `${result.modifiedCount} account(s) excluded from reports — all their transactions are hidden from stats (not deleted).`,
        });
    } catch (err) {
        console.error('Admin exclude users error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/users/restore', authenticateAdmin, async (req, res) => {
    try {
        const { ids } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ message: 'ids array required' });
        }
        const objectIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));
        const result = await User.updateMany(
            { _id: { $in: objectIds } },
            { $set: { excludedFromReports: false } }
        );
        res.json({
            success: true,
            modified: result.modifiedCount,
            message: `${result.modifiedCount} account(s) restored to reports.`,
        });
    } catch (err) {
        console.error('Admin restore users error:', err);
        res.status(500).json({ error: err.message });
    }
});

// --- ADMIN TOOLS ---
app.get('/api/admin/room-balances', authenticateAdmin, (req, res) => {
    res.json({
        rooms: rooms.map(r => ({
            entryFeeUsd: r.entryFeeUsd,
            foodPoolBalance: r.foodPoolBalance,
            aiBudgetBalance: r.aiBudgetBalance,
            ownerBalance: r.ownerBalance,
            players: r.players.filter(p => !p.isBot).length,
        })),
    });
});

app.post('/api/admin/set-competitive-dollar-balance', authenticateAdmin, async (req, res) => {
    const { userId, dollarBalance } = req.body;
    const balance = Number(dollarBalance);
    if (!userId || !Number.isFinite(balance) || balance < 0) {
        return res.status(400).json({ message: 'userId and non-negative dollarBalance required' });
    }
    try {
        let compFound = null;
        for (const room of competitiveSlitherRooms) {
            const compPlayer = room.players.find(pl => pl.mongoId?.toString() === userId);
            if (compPlayer) {
                compFound = { room, player: compPlayer };
                break;
            }
        }
        if (!compFound) {
            return res.status(404).json({ message: 'Player not active in Competitive Slither' });
        }
        compFound.player.dollarBalance = balance;
        await Transaction.create({
            type: 'game',
            amount: 0,
            meta: {
                event: 'admin_action',
                action: 'set_competitive_dollar_balance',
                target: userId,
                newValue: balance,
            },
        });
        res.json({ success: true, dollarBalance: balance });
    } catch (err) {
        res.status(500).send(err.message);
    }
});

app.post('/api/admin/set-player-balance', authenticateAdmin, async (req, res) => {
    const { userId, balance } = req.body;
    try {
        const user = await User.findById(userId);
        if (!user) return res.status(404).send("User not found");
        user.balance = balance;
        await user.save();

        // Also update if they are active in-game
        for (const room of rooms) {
            const p = room.players.find(pl => pl.mongoId && pl.mongoId.toString() === userId);
            if (p) {
                p.dollarBalance = balance;
                p.balance = balance;
                break;
            }
        }

        await Transaction.create({ type: 'game', amount: 0, meta: { event: 'admin_action', action: 'set_balance', target: userId, newValue: balance } });
        res.json({ success: true });
    } catch (err) { res.status(500).send(err.message); }
});

app.post('/api/admin/set-bot-balance', authenticateAdmin, (req, res) => {
    const { botId, balance } = req.body;
    for (const room of rooms) {
        const bot = room.bots.find(b => b.id === botId);
        if (bot) {
            bot.dollarBalance = balance;
            bot.balance = balance;
            return res.json({ success: true, entryFeeUsd: room.entryFeeUsd });
        }
    }
    res.status(404).send("Bot not found");
});

app.get('/api/admin/dashboard/server-status', authenticateAdmin, async (req, res) => {
    const now = Date.now();
    const resetAt = GLOBAL_ARENA_START + c.roomDuration;
    const msUntilReset = Math.max(0, resetAt - now);
    const resetting = isArenaResetting();

    const queuedRelease = await ScheduledRelease.findOne({ key: 'production' }).lean();
    res.json({
        serverTime: now,
        arenaStartedAt: GLOBAL_ARENA_START,
        arenaDurationMs: c.roomDuration,
        arenaResetAt: resetAt,
        msUntilReset: resetting ? 0 : msUntilReset,
        msElapsed: now - GLOBAL_ARENA_START,
        isResetting: resetting,
        newGameJoinsLocked: isNewGameJoinLocked(),
        manualJoinLock: newGameJoinsLocked,
        serverReady,
        release: publicReleaseState({
            runningSha: currentReleaseSha(),
            pendingSha: queuedRelease?.pendingSha || null,
            deployingSha: queuedRelease?.deployingSha || null,
            deploymentId: queuedRelease?.deploymentId || null,
            lastError: queuedRelease?.lastError || null,
        }),
        devFreePlay: DEV_FREE_PLAY,
        sweepScope: 'main_house_wallet_only',
        brUntouchedOnArenaReset: true,
        mainHouseWallet: HOUSE_WALLET_ADDRESS || null,
        ownerVault: OWNER_VAULT_ADDRESS || null,
        arenaRooms: rooms.map(room => ({
            entryFeeUsd: room.entryFeeUsd,
            playerCount: room.players.filter(p => !p.isBot).length,
            foodPoolBalance: room.foodPoolBalance,
            aiBudgetBalance: room.aiBudgetBalance,
            ownerBalance: room.ownerBalance,
            isResetting: room.isResetting,
        })),
        competitiveSlitherRooms: competitiveSlitherRooms.map(room => ({
            entryFeeUsd: room.entryFeeUsd,
            playerCount: room.players.filter(p => !p.disconnected).length,
            isResetting: room.isResetting,
        })),
        battleRoyale: getBRServerStatus(),
    });
});

app.post('/api/admin/trigger-reset', authenticateAdmin, (req, res) => {
    if (globalArenaResetting || rooms.some(r => r.isResetting)) {
        return res.status(409).json({ message: 'Arena reset already in progress' });
    }
    performGlobalArenaReset();
    res.json({
        success: true,
        message: 'Global arena reset started. Main house wallet will be swept and any pending backend release will deploy after the safe drain. BR wallets and active BR matches are not affected.',
    });
});

app.post('/api/admin/trigger-sweep', sensitiveRateLimit({ limit: 5, windowMs: 60 * 60_000 }), authenticateAdmin, async (req, res) => {
    if (globalArenaResetting || rooms.some(r => r.isResetting)) {
        return res.status(409).json({ message: 'Cannot sweep while arena reset is in progress' });
    }
    try {
        const result = await performGlobalArenaReset();
        if (!result?.success) {
            return res.status(409).json({
                message: 'Reset + sweep deferred until every player cashout has settled.',
                reason: result?.reason || 'reset_in_progress',
            });
        }
        if (result.deployment?.status === 'failed' || result.deployment?.status === 'deferred') {
            return res.status(result.deployment.status === 'failed' ? 502 : 409).json({
                success: false, resetCompleted: true, deployment: result.deployment,
                message: `Reset and sweep completed, but backend deployment ${result.deployment.status}: ${result.deployment.error || result.deployment.reason}. The release remains queued.`,
            });
        }
        res.json({
            success: true,
            deployment: result.deployment,
            message: result.deployment?.status === 'started'
                ? 'Reset and sweep completed. Backend deployment started in Railway; waiting for the new version to become ready.'
                : 'Reset and sweep completed. No new backend deployment was needed.',
            wallet: HOUSE_WALLET_ADDRESS || null,
        });
    } catch (err) {
        console.error('Admin manual sweep failed:', err);
        res.status(500).json({ error: err.message });
    }
});

async function sweepTournamentWalletToOwner() {
    if (!TOURNAMENT_WALLET_ADDRESS || !TOURNAMENT_WALLET_SECRET || !OWNER_VAULT_ADDRESS) {
        throw new Error('Tournament wallet or Owner Vault is not configured');
    }
    const tournamentPubKey = new solanaWeb3.PublicKey(TOURNAMENT_WALLET_ADDRESS);
    const ownerPubKey = new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS);
    
    const balanceLamports = await connection.getBalance(tournamentPubKey);
    const rentExempt = await getSystemAccountRentLamports();
    const feeBuffer = 15000;
    
    const sweepLamports = balanceLamports - rentExempt - feeBuffer;
    if (sweepLamports <= 0) {
        throw new Error('Insufficient balance in tournament wallet to sweep (must exceed rent exemption + fee)');
    }
    
    const tournamentKeypair = solanaWeb3.Keypair.fromSecretKey(
        Uint8Array.from(Buffer.from(TOURNAMENT_WALLET_SECRET, 'hex'))
    );
    
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
    const sweepTx = new solanaWeb3.Transaction({ recentBlockhash: blockhash, feePayer: tournamentPubKey }).add(
        solanaWeb3.SystemProgram.transfer({
            fromPubkey: tournamentPubKey,
            toPubkey: ownerPubKey,
            lamports: sweepLamports,
        })
    );
    
    const signature = await solanaWeb3.sendAndConfirmTransaction(
        connection,
        sweepTx,
        [tournamentKeypair],
        { commitment: 'confirmed', maxRetries: 3, lastValidBlockHeight }
    );
    
    const solAmount = sweepLamports / solanaWeb3.LAMPORTS_PER_SOL;
    const amountUsd = solAmount * SOL_PRICE_USD;
    await Transaction.create({
        type: 'withdraw',
        amount: amountUsd,
        status: 'confirmed',
        user: null,
        meta: {
            event: 'tournament_owner_sweep',
            reason: 'Tournament Wallet Sweep',
            solAmount,

            signature,
            verifiedOnChain: true,
            sourceWallet: TOURNAMENT_WALLET_ADDRESS,
            destinationWallet: OWNER_VAULT_ADDRESS
        }
    });
    
    return { signature, solAmount, amountUsd };
}

app.post('/api/admin/tournaments/trigger-sweep', sensitiveRateLimit({ limit: 5, windowMs: 60 * 60_000 }), authenticateAdmin, async (req, res) => {
    try {
        const result = await sweepTournamentWalletToOwner();
        res.json({
            success: true,
            message: `Tournament wallet swept successfully. Sent ${result.solAmount.toFixed(6)} SOL ($${result.amountUsd.toFixed(2)}) to owner vault.`,
            signature: result.signature,
        });
    } catch (err) {
        console.error('Tournament manual sweep failed:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/affiliate-pool/factory-reset', sensitiveRateLimit({ limit: 3, windowMs: 60 * 60_000 }), authenticateAdmin, async (req, res) => {
    if (req.body?.confirmation !== 'RESET AFFILIATE POOL') {
        return res.status(400).json({ message: 'Exact confirmation phrase required.' });
    }
    if (affiliatePoolAdminResetting) {
        return res.status(409).json({ message: 'Affiliate pool maintenance is already running.' });
    }

    affiliatePoolAdminResetting = true;
    try {
        if (joiningUsers.size > 0) {
            return res.status(409).json({ message: 'Wait for current player joins to finish before resetting.' });
        }
        const activeHumans = [...rooms, ...competitiveSlitherRooms, ...survivRooms]
            .reduce((total, room) => total + room.players.filter(player => !player.isBot).length, 0);
        if (activeHumans > 0) {
            return res.status(409).json({ message: 'Cannot reset while ' + activeHumans + ' human arena player(s) are still active.' });
        }

        const activePayouts = await AffiliatePayout.countDocuments({
            status: { $in: ['requested', 'processing'] },
        });
        if (activePayouts > 0) {
            return res.status(409).json({
                message: 'Resolve ' + activePayouts + ' active affiliate payout(s) before resetting.',
            });
        }

        const liabilityUsdMicros = await getOutstandingAffiliateLiabilityUsdMicros();
        const liabilityUsd = microsToUsd(liabilityUsdMicros);
        const resetSolPriceUsd = liabilityUsdMicros > 0
            ? await getSettlementSolPrice()
            : SOL_PRICE_USD;
        let signature = null;
        let sweptLamports = 0;

        if (liabilityUsdMicros > 0) {
            if (!HOUSE_WALLET_ADDRESS || !HOUSE_WALLET_SECRET || !OWNER_VAULT_ADDRESS) {
                return res.status(400).json({ message: 'House wallet or owner vault is not configured.' });
            }
            const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
                Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex'))
            );
            if (houseKeypair.publicKey.toBase58() !== HOUSE_WALLET_ADDRESS) {
                return res.status(500).json({ message: 'House wallet address does not match configured secret.' });
            }

            const rewardState = await hydrateRewardPoolState();
            const pendingRewardUsd = Math.max(0, Number(rewardState.pendingHouseUsd) || 0);
            const [walletLamports, blockhashInfo] = await Promise.all([
                connection.getBalance(houseKeypair.publicKey),
                connection.getLatestBlockhash('confirmed'),
            ]);
            const operatingBufferLamports = Math.ceil((1 / resetSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);
            const rewardReserveLamports = Math.ceil((pendingRewardUsd / resetSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);
            sweptLamports = Math.ceil((liabilityUsd / resetSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);

            const feeProbe = new solanaWeb3.Transaction({
                recentBlockhash: blockhashInfo.blockhash,
                feePayer: houseKeypair.publicKey,
            }).add(solanaWeb3.SystemProgram.transfer({
                fromPubkey: houseKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports: Math.max(1, sweptLamports),
            }));
            const feeResult = await connection.getFeeForMessage(feeProbe.compileMessage(), 'confirmed');
            const feeLamports = feeResult.value ?? 5_000;
            const requiredLamports = sweptLamports + feeLamports + operatingBufferLamports + rewardReserveLamports;
            if (walletLamports < requiredLamports) {
                return res.status(409).json({
                    message: 'House wallet cannot fully sweep the affiliate liability while preserving the $1 operating buffer and pending reward reserve.',
                });
            }
            if (!await canReceiveSystemTransfer(OWNER_VAULT_ADDRESS, sweptLamports)) {
                return res.status(409).json({
                    message: 'The affiliate sweep is below Solana rent minimum for an empty owner vault.',
                });
            }

            const transaction = new solanaWeb3.Transaction({
                recentBlockhash: blockhashInfo.blockhash,
                feePayer: houseKeypair.publicKey,
            }).add(solanaWeb3.SystemProgram.transfer({
                fromPubkey: houseKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports: sweptLamports,
            }));
            signature = await solanaWeb3.sendAndConfirmTransaction(
                connection,
                transaction,
                [houseKeypair],
                { commitment: 'confirmed', lastValidBlockHeight: blockhashInfo.lastValidBlockHeight, maxRetries: 3 },
            );
        }

        const reset = await factoryResetAffiliateProgram(req.adminUser._id);
        const sweptSol = sweptLamports / solanaWeb3.LAMPORTS_PER_SOL;
        await Transaction.create({
            userId: req.user.id,
            type: 'withdraw',
            amount: sweptSol,
            currency: 'SOL',
            meta: {
                event: 'affiliate_pool_factory_reset',
                reason: 'Admin Affiliate Pool Factory Reset',
                signature: signature || 'no_transfer_required',
                solAmount: sweptSol,
                amountUsd: sweptSol * resetSolPriceUsd,
                solPriceUsd: resetSolPriceUsd,
                discardedAffiliateRewardUsd: liabilityUsd,
                resetCounts: reset,
                from: HOUSE_WALLET_ADDRESS || null,
                destination: OWNER_VAULT_ADDRESS || null,
            },
            status: 'confirmed',
        }).catch(err => console.error('Affiliate pool reset audit log failed:', err.message));

        return res.json({
            success: true,
            message: 'Affiliate program reset for ' + reset.profiles + ' profile(s). Swept $' + liabilityUsd.toFixed(2) + ' in unpaid affiliate rewards (' + sweptSol.toFixed(6) + ' SOL) to the owner vault. Financial audit history was preserved.',
            signature,
            reset,
        });
    } catch (err) {
        await logSolanaTransactionError('Affiliate pool factory reset failed:', err);
        return res.status(err.status || 500).json({ message: err.message, code: err.code });
    } finally {
        affiliatePoolAdminResetting = false;
    }
});

app.post('/api/admin/reward-pool/sweep-surplus', sensitiveRateLimit({ limit: 5, windowMs: 60 * 60_000 }), authenticateAdmin, async (req, res) => {
    if (rewardPoolAdminResetting) {
        return res.status(409).json({ message: 'Reward pool maintenance is already running.' });
    }
    rewardPoolAdminResetting = true;
    let sweepId = null;
    let signature = null;
    try {
        if (!REWARD_WALLET_ADDRESS || !REWARD_WALLET_SECRET || !OWNER_VAULT_ADDRESS) {
            return res.status(400).json({ message: 'Reward wallet or owner vault is not configured.' });
        }
        const surplusSolPriceUsd = await getSettlementSolPrice();
        if (await RewardClaim.exists({ status: { $in: ['reserved', 'broadcast'] } })) {
            return res.status(409).json({ message: 'Wait for active reward claims to finish.' });
        }

        const currentState = await hydrateRewardPoolState();
        const existingSweep = currentState.ownerSurplusSweep;
        if (existingSweep?.status === 'broadcast' && existingSweep.signature) {
            const snapshot = await getSettlementChainSnapshot(
                existingSweep.signature,
                existingSweep.lastValidBlockHeight,
            );
            const settlementState = classifySettlement({
                signatureStatus: snapshot.signatureStatus,
                currentBlockHeight: snapshot.currentBlockHeight,
                lastValidBlockHeight: existingSweep.lastValidBlockHeight,
                updatedAt: existingSweep.createdAt,
            });
            if (settlementState === 'pending') return res.status(409).json({ message: 'The previous surplus withdrawal is still awaiting confirmation.' });
            if (['failed', 'expired'].includes(settlementState)) {
                await RewardPoolState.updateOne(
                    { key: 'global', 'ownerSurplusSweep.sweepId': existingSweep.sweepId },
                    { $set: {
                        ownerSurplusReservedUsd: 0,
                        'ownerSurplusSweep.status': 'failed',
                        'ownerSurplusSweep.error': settlementState === 'expired'
                            ? 'Signed transaction expired before confirmation'
                            : JSON.stringify(snapshot.signatureStatus?.err),
                    } },
                );
                return res.status(409).json({ message: 'The previous surplus withdrawal failed on-chain and was released.' });
            }
            const completedUsd = Math.max(0, Number(existingSweep.amountUsd) || 0);
            await RewardPoolState.updateOne(
                { key: 'global', 'ownerSurplusSweep.sweepId': existingSweep.sweepId, 'ownerSurplusSweep.status': 'broadcast' },
                {
                    $inc: { ownerSurplusUsd: -completedUsd, totalOwnerSurplusSweptUsd: completedUsd },
                    $set: { ownerSurplusReservedUsd: 0, 'ownerSurplusSweep.status': 'confirmed', 'ownerSurplusSweep.error': null },
                },
            );
            const existingAudit = await Transaction.findOne({
                'meta.event': 'reward_owner_surplus_sweep',
                'meta.signature': existingSweep.signature,
            }).select('_id').lean();
            if (!existingAudit) {
                await Transaction.create({
                    userId: req.user.id,
                    type: 'withdraw',
                    amount: Number(existingSweep.solAmount) || 0,
                    currency: 'SOL',
                    meta: {
                        event: 'reward_owner_surplus_sweep',
                        reason: 'Reward Safety Surplus Withdrawal',
                        amountUsd: completedUsd,
                        solAmount: Number(existingSweep.solAmount) || 0,
                        signature: existingSweep.signature,
                        from: REWARD_WALLET_ADDRESS,
                        destination: OWNER_VAULT_ADDRESS,
                    },
                    status: 'confirmed',
                }).catch(error => console.error('[Reward Surplus] Reconciled audit log failed:', error.message));
            }
            return res.json({ success: true, message: `Reward safety surplus withdrawn: $${completedUsd.toFixed(4)}.`, signature: existingSweep.signature });
        }
        if (['reserved', 'broadcast'].includes(existingSweep?.status)) {
            return res.status(409).json({ message: 'A reward surplus withdrawal is already in progress.' });
        }

        const trackedSurplusUsd = Math.max(0, Number(currentState.ownerSurplusUsd) || 0);
        if (trackedSurplusUsd <= 0) return res.status(400).json({ message: 'No reward safety surplus is available.' });

        const rewardKeypair = solanaWeb3.Keypair.fromSecretKey(Uint8Array.from(Buffer.from(REWARD_WALLET_SECRET, 'hex')));
        if (rewardKeypair.publicKey.toBase58() !== REWARD_WALLET_ADDRESS) {
            return res.status(500).json({ message: 'Reward wallet address does not match configured secret.' });
        }
        const [walletLamports, liabilityUsd, rentMinimum, latest] = await Promise.all([
            connection.getBalance(rewardKeypair.publicKey),
            getRewardWalletLiabilityUsd(),
            getSystemAccountRentLamports(),
            connection.getLatestBlockhash('confirmed'),
        ]);
        const liabilityLamports = Math.ceil((liabilityUsd / surplusSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);
        const feeBufferLamports = 15_000;
        const onChainSurplusLamports = Math.max(0, walletLamports - rentMinimum - liabilityLamports - feeBufferLamports);
        const trackedSurplusLamports = Math.floor((trackedSurplusUsd / surplusSolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);
        const sweepLamports = Math.min(onChainSurplusLamports, trackedSurplusLamports);
        if (sweepLamports <= 0) {
            return res.status(409).json({ message: 'The tracked surplus has not reached the reward wallet yet or is needed as liquidity.' });
        }
        if (!await canReceiveSystemTransfer(OWNER_VAULT_ADDRESS, sweepLamports)) {
            return res.status(409).json({ message: 'The surplus is still below the receiving wallet rent minimum.' });
        }

        const amountUsd = (sweepLamports / solanaWeb3.LAMPORTS_PER_SOL) * surplusSolPriceUsd;
        sweepId = randomBytes(16).toString('hex');
        const reserved = await RewardPoolState.findOneAndUpdate(
            { key: 'global', 'ownerSurplusSweep.status': { $nin: ['reserved', 'broadcast'] } },
            { $set: {
                ownerSurplusReservedUsd: amountUsd,
                ownerSurplusSweep: {
                    sweepId,
                    amountUsd,
                    solAmount: sweepLamports / solanaWeb3.LAMPORTS_PER_SOL,
                    status: 'reserved',
                    signature: null,
                    blockhash: latest.blockhash,
                    lastValidBlockHeight: latest.lastValidBlockHeight,
                    error: null,
                    createdAt: new Date(),
                },
            } },
            { new: true },
        );
        if (!reserved) return res.status(409).json({ message: 'Another surplus withdrawal started first.' });

        const transaction = new solanaWeb3.Transaction({ feePayer: rewardKeypair.publicKey, recentBlockhash: latest.blockhash })
            .add(solanaWeb3.SystemProgram.transfer({
                fromPubkey: rewardKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports: sweepLamports,
            }));
        transaction.sign(rewardKeypair);
        signature = bs58.encode(transaction.signature);
        await RewardPoolState.updateOne(
            { key: 'global', 'ownerSurplusSweep.sweepId': sweepId, 'ownerSurplusSweep.status': 'reserved' },
            { $set: { 'ownerSurplusSweep.status': 'broadcast', 'ownerSurplusSweep.signature': signature } },
        );
        const submittedSignature = await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: false, maxRetries: 3 });
        if (submittedSignature !== signature) throw new Error('Reward surplus transaction signature mismatch');
        const confirmation = await connection.confirmTransaction({
            signature,
            blockhash: latest.blockhash,
            lastValidBlockHeight: latest.lastValidBlockHeight,
        }, 'confirmed');
        if (confirmation.value.err) throw new Error(`Surplus withdrawal failed on-chain: ${JSON.stringify(confirmation.value.err)}`);

        await RewardPoolState.updateOne(
            { key: 'global', 'ownerSurplusSweep.sweepId': sweepId, 'ownerSurplusSweep.status': 'broadcast' },
            {
                $inc: { ownerSurplusUsd: -amountUsd, totalOwnerSurplusSweptUsd: amountUsd },
                $set: { ownerSurplusReservedUsd: 0, 'ownerSurplusSweep.status': 'confirmed', 'ownerSurplusSweep.error': null },
            },
        );
        await Transaction.create({
            userId: req.user.id,
            type: 'withdraw',
            amount: sweepLamports / solanaWeb3.LAMPORTS_PER_SOL,
            currency: 'SOL',
            meta: {
                event: 'reward_owner_surplus_sweep',
                reason: 'Reward Safety Surplus Withdrawal',
                amountUsd,
                solAmount: sweepLamports / solanaWeb3.LAMPORTS_PER_SOL,
                signature,
                from: REWARD_WALLET_ADDRESS,
                destination: OWNER_VAULT_ADDRESS,
            },
            status: 'confirmed',
        }).catch(error => console.error('[Reward Surplus] Audit log failed:', error.message));
        return res.json({ success: true, message: `Reward safety surplus withdrawn: $${amountUsd.toFixed(4)}.`, signature });
    } catch (error) {
        if (sweepId) {
            await RewardPoolState.updateOne(
                { key: 'global', 'ownerSurplusSweep.sweepId': sweepId },
                { $set: {
                    ...(signature ? {} : { ownerSurplusReservedUsd: 0 }),
                    ...(signature ? { 'ownerSurplusSweep.signature': signature } : {}),
                    'ownerSurplusSweep.status': signature ? 'broadcast' : 'failed',
                    'ownerSurplusSweep.error': String(error.message || error).slice(0, 500),
                } },
            ).catch(() => {});
        }
        await logSolanaTransactionError('[Reward Surplus] Withdrawal failed:', error);
        return res.status(signature ? 202 : 500).json({
            message: signature
                ? 'Surplus withdrawal was submitted and remains locked while confirmation is checked.'
                : error.message,
            signature,
        });
    } finally {
        rewardPoolAdminResetting = false;
    }
});

app.post('/api/admin/reward-pool/factory-reset', sensitiveRateLimit({ limit: 3, windowMs: 60 * 60_000 }), authenticateAdmin, async (req, res) => {
    if (credits.mode !== 'off') return res.status(409).json({ message: 'Disable credit payouts and reconcile outstanding claims first.' });
    if (req.body?.confirmation !== 'RESET REWARD POOL') {
        return res.status(400).json({ message: 'Exact confirmation phrase required.' });
    }
    if (rewardPoolAdminResetting) {
        return res.status(409).json({ message: 'Reward pool maintenance is already running.' });
    }

    rewardPoolAdminResetting = true;
    try {
        if (joiningUsers.size > 0) {
            return res.status(409).json({ message: 'Wait for current player joins to finish before resetting.' });
        }
        const activeHumans = [...rooms, ...competitiveSlitherRooms, ...survivRooms]
            .reduce((total, room) => total + room.players.filter(player => !player.isBot).length, 0);
        if (activeHumans > 0) {
            return res.status(409).json({ message: `Cannot reset while ${activeHumans} human arena player(s) are still active.` });
        }

        const [liabilityUsd, activeClaims, currentRewardState] = await Promise.all([
            getRewardWalletLiabilityUsd(),
            RewardClaim.countDocuments({ status: { $in: ['reserved', 'broadcast'] } }),
            RewardPoolState.findOne({ key: 'global' }).lean(),
        ]);
        if (['reserved', 'broadcast'].includes(currentRewardState?.ownerSurplusSweep?.status)) {
            return res.status(409).json({ message: 'Wait for the active owner-surplus sweep to finish first.' });
        }
        if (activeClaims > 0) {
            if (await RewardClaim.exists({ payoutAsset: 'ARC', status: 'broadcast' })) {
                return res.status(409).json({ message: 'Wait for pending credit payouts before resetting.' });
            }
            await RewardClaim.updateMany(
                { payoutAsset: { $ne: 'ARC' }, status: { $in: ['reserved', 'broadcast'] } },
                { $set: { status: 'failed', error: 'Cancelled by admin factory reset' } }
            );
        }
        if (!REWARD_WALLET_ADDRESS || !REWARD_WALLET_SECRET || !OWNER_VAULT_ADDRESS) {
            return res.status(400).json({ message: 'Reward wallet or owner vault is not configured.' });
        }

        const rewardKeypair = solanaWeb3.Keypair.fromSecretKey(
            Uint8Array.from(Buffer.from(REWARD_WALLET_SECRET, 'hex'))
        );
        if (rewardKeypair.publicKey.toBase58() !== REWARD_WALLET_ADDRESS) {
            return res.status(500).json({ message: 'Reward wallet address does not match configured secret.' });
        }

        const [walletLamports, rentMinimum, blockhashInfo] = await Promise.all([
            connection.getBalance(rewardKeypair.publicKey),
            getSystemAccountRentLamports(),
            connection.getLatestBlockhash('confirmed'),
        ]);
        const grossSurplus = Math.max(0, walletLamports - rentMinimum);
        const bufferLamports = Math.ceil(grossSurplus * 0.05);
        const retainedLamports = rentMinimum + bufferLamports;
        let signature = null;
        let sweptLamports = 0;

        if (walletLamports > retainedLamports) {
            const feeProbe = new solanaWeb3.Transaction({
                recentBlockhash: blockhashInfo.blockhash,
                feePayer: rewardKeypair.publicKey,
            }).add(solanaWeb3.SystemProgram.transfer({
                fromPubkey: rewardKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                lamports: 1,
            }));
            const feeResult = await connection.getFeeForMessage(feeProbe.compileMessage(), 'confirmed');
            const feeLamports = feeResult.value ?? 5_000;
            sweptLamports = Math.max(0, walletLamports - retainedLamports - feeLamports);

            if (sweptLamports > 0) {
                if (!await canReceiveSystemTransfer(OWNER_VAULT_ADDRESS, sweptLamports)) {
                    return res.status(409).json({
                        message: 'The amount is below Solana rent minimum for an empty owner vault. Let it accumulate first.',
                    });
                }
                const transaction = new solanaWeb3.Transaction({
                    recentBlockhash: blockhashInfo.blockhash,
                    feePayer: rewardKeypair.publicKey,
                }).add(solanaWeb3.SystemProgram.transfer({
                    fromPubkey: rewardKeypair.publicKey,
                    toPubkey: new solanaWeb3.PublicKey(OWNER_VAULT_ADDRESS),
                    lamports: sweptLamports,
                }));
                signature = await solanaWeb3.sendAndConfirmTransaction(
                    connection,
                    transaction,
                    [rewardKeypair],
                    { commitment: 'confirmed', lastValidBlockHeight: blockhashInfo.lastValidBlockHeight, maxRetries: 3 },
                );
            }
        }

        await User.updateMany({ rewardsDisabled: { $ne: true } }, { $set: {
            hasFreeTicket: false,
            freeTicketUsed: false,
            freeTicketChallengeCompleted: false,
            freeTicketChallengeCompletedAt: null,
            freeTicketChallengeCheckedAt: new Date(),
            completedFiveDollarNormalGames: 0,
            completedTenDollarNormalGames: 0,
            sponsoredRewardsUnlocked: false,
            sponsoredRewardsCompleted: false,
            sponsoredRewardsBalance: 0,
            fundedRewardsUsd: 0,
            permanentRewardProgressVolumeUsdMicros: 0,
            permanentRewardProgressEarnedUsdMicros: 0,
            permanentRewardModelVersion: 4,
            permanentRewardsBalanceUsdMicros: 0,
            permanentRewardLifetimeVolumeUsdMicros: 0,
            permanentRewardLifetimeEarnedUsdMicros: 0,
            permanentRewardCyclesCompleted: 0,
            rentFallbackBalanceUsd: 0,
            rewardClaimInProgress: false,
            rewardClaimReservedUsd: 0,
            activeRewardClaimId: null,
        } });

        await User.updateMany({ rewardsDisabled: true }, { $set: {
            hasFreeTicket: false,
            freeTicketUsed: true,
            freeTicketChallengeCompleted: false,
            freeTicketChallengeCompletedAt: null,
            freeTicketChallengeCheckedAt: new Date(),
            completedFiveDollarNormalGames: 0,
            completedTenDollarNormalGames: 0,
            sponsoredRewardsUnlocked: false,
            sponsoredRewardsCompleted: false,
            sponsoredRewardsBalance: 0,
            fundedRewardsUsd: 0,
            permanentRewardProgressVolumeUsdMicros: 0,
            permanentRewardProgressEarnedUsdMicros: 0,
            permanentRewardModelVersion: 4,
            permanentRewardsBalanceUsdMicros: 0,
            permanentRewardLifetimeVolumeUsdMicros: 0,
            permanentRewardLifetimeEarnedUsdMicros: 0,
            permanentRewardCyclesCompleted: 0,
            rentFallbackBalanceUsd: 0,
            rewardClaimInProgress: false,
            rewardClaimReservedUsd: 0,
            activeRewardClaimId: null,
        } });
        await RewardSecurityAlert.updateMany(
            { 'snapshots.0': { $exists: true } },
            { $set: {
                'snapshots.$[].hasFreeTicket': false,
                'snapshots.$[].freeTicketUsed': false,
                'snapshots.$[].freeTicketChallengeCompleted': false,
                'snapshots.$[].freeTicketChallengeCompletedAt': null,
                'snapshots.$[].completedFiveDollarNormalGames': 0,
                'snapshots.$[].completedTenDollarNormalGames': 0,
                'snapshots.$[].sponsoredRewardsUnlocked': false,
                'snapshots.$[].sponsoredRewardsCompleted': false,
                'snapshots.$[].sponsoredRewardsBalance': 0,
                'snapshots.$[].fundedRewardsUsd': 0,
                'snapshots.$[].permanentRewardProgressVolumeUsdMicros': 0,
                'snapshots.$[].permanentRewardProgressEarnedUsdMicros': 0,
                'snapshots.$[].permanentRewardsBalanceUsdMicros': 0,
                'snapshots.$[].permanentRewardLifetimeVolumeUsdMicros': 0,
                'snapshots.$[].permanentRewardLifetimeEarnedUsdMicros': 0,
                'snapshots.$[].permanentRewardCyclesCompleted': 0,
            } },
        );
        await resetRewardPoolAccounting();

        await Transaction.create({
            userId: req.user.id,
            type: 'withdraw',
            amount: sweptLamports / solanaWeb3.LAMPORTS_PER_SOL,
            currency: 'SOL',
            meta: {
                event: 'reward_pool_factory_reset',
                reason: 'Admin Reward Pool Factory Reset',
                signature: signature || 'no_transfer_required',
                solAmount: sweptLamports / solanaWeb3.LAMPORTS_PER_SOL,
                amountUsd: (sweptLamports / solanaWeb3.LAMPORTS_PER_SOL) * SOL_PRICE_USD,
                retainedBufferUsd: (bufferLamports / solanaWeb3.LAMPORTS_PER_SOL) * SOL_PRICE_USD,
                discardedPlayerRewardUsd: liabilityUsd,
                from: REWARD_WALLET_ADDRESS,
                destination: OWNER_VAULT_ADDRESS,
            },
            status: 'confirmed',
        }).catch(err => console.error('Reward pool reset audit log failed:', err.message));

        return res.json({
            success: true,
            message: `Reward pool and all account reward states reset to pre-free-ticket. Swept ${(sweptLamports / solanaWeb3.LAMPORTS_PER_SOL).toFixed(6)} SOL and retained a 5% buffer ($${((bufferLamports / solanaWeb3.LAMPORTS_PER_SOL) * SOL_PRICE_USD).toFixed(2)}).`,
            signature,
        });
    } catch (err) {
        await logSolanaTransactionError('Reward pool factory reset failed:', err);
        return res.status(500).json({ message: err.message });
    } finally {
        rewardPoolAdminResetting = false;
    }
});


// Dev-only reset endpoint (no JWT — uses DEV_RESET_SECRET header)
app.post('/api/dev/trigger-reset', async (req, res) => {
    const secret = req.headers['x-dev-reset-secret'];
    if (!process.env.DEV_RESET_SECRET || secret !== process.env.DEV_RESET_SECRET) {
        return res.status(403).json({ message: 'Invalid or missing DEV_RESET_SECRET' });
    }
    if (globalArenaResetting || rooms.some(r => r.isResetting)) {
        return res.status(409).json({ message: 'Reset already in progress' });
    }
    performGlobalArenaReset();
    res.json({ success: true, message: 'Global reset sequence initiated' });
});

app.get('/api/dev/room-status', async (req, res) => {
    const secret = req.headers['x-dev-reset-secret'];
    if (!process.env.DEV_RESET_SECRET || secret !== process.env.DEV_RESET_SECRET) {
        return res.status(403).json({ message: 'Invalid or missing DEV_RESET_SECRET' });
    }
    const arenaResetting = globalArenaResetting || rooms.some(r => r.isResetting);
    let houseBalanceSol = null;
    if (HOUSE_WALLET_ADDRESS) {
        const lamports = await connection.getBalance(new solanaWeb3.PublicKey(HOUSE_WALLET_ADDRESS));
        houseBalanceSol = lamports / solanaWeb3.LAMPORTS_PER_SOL;
    }
    const brHouseWallets = {};
    for (const w of listBRHouseWallets()) {
        const key = `${w.variant}_${w.entryFeeUsd}`;
        const lamports = await connection.getBalance(new solanaWeb3.PublicKey(w.address));
        brHouseWallets[key] = {
            variant: w.variant,
            entryFeeUsd: w.entryFeeUsd,
            address: w.address,
            balanceSol: lamports / solanaWeb3.LAMPORTS_PER_SOL,
        };
    }
    res.json({
        isResetting: arenaResetting,
        globalArenaStart: GLOBAL_ARENA_START,
        roomDurationMs: c.roomDuration,
        rooms: rooms.map(room => ({
            id: room.id,
            entryFeeUsd: room.entryFeeUsd,
            playerCount: room.players.filter(p => !p.isBot).length,
            foodPoolBalance: room.foodPoolBalance,
            aiBudgetBalance: room.aiBudgetBalance,
            ownerBalance: room.ownerBalance,
        })),
        houseWalletSol: houseBalanceSol,
        brHouseWallets,
        ownerVaultConfigured: !!OWNER_VAULT_ADDRESS,
    });
});

app.post('/api/admin/force-cashout', authenticateAdmin, async (req, res) => {
    const { userId } = req.body;
    try {
        let found = null;
        for (const room of rooms) {
            const p = room.players.find(pl => pl.mongoId && pl.mongoId.toString() === userId);
            if (p) { found = { room, player: p }; break; }
        }
        if (!found) {
            for (const room of competitiveSlitherRooms) {
                const compP = room.players.find(pl => pl.mongoId && pl.mongoId.toString() === userId);
                if (compP) {
                    found = { room, player: compP };
                    break;
                }
            }
        }
        if (!found) return res.status(404).send("Player not in arena");

        const { room, player: p } = found;
        if (p.mode === 'competitive-slither') {
            if (!acquireCashoutLock(p.mongoId)) {
                return res.status(409).json({ message: 'Cashout already in progress for this player' });
            }
            try {
                await executeCompetitiveCashout(p, room, 'Admin Forced Cashout');
                return res.json({ success: true, competitive: true });
            } finally {
                releaseCashoutLock(p.mongoId);
            }
        }

        if (!acquireCashoutLock(p.mongoId)) {
            return res.status(409).json({ message: 'Cashout already in progress for this player' });
        }

        try {
            await executeArenaCashout(p, room, 'Admin Forced Cashout');
            return res.json({ success: true });
        } finally {
            releaseArenaCashoutReservation(room, p);
            releaseCashoutLock(p.mongoId);
        }
    } catch (err) { res.status(500).send(err.message); }
});

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/agario_db";

let databaseStartupPromise = null;

async function initializeDatabaseBackedSystems() {
    if (serverReady) return;
    if (databaseStartupPromise) return databaseStartupPromise;

    databaseStartupPromise = (async () => {
        console.log('[Startup] Initializing database-backed systems...');
        const [permanentRewardMigration, , , , displaySettings, rejectedRequestCleanup, expectedCashoutCleanup] = await Promise.all([
            User.updateMany(
                { permanentRewardModelVersion: { $ne: 4 } },
                { $set: {
                    permanentRewardProgressVolumeUsdMicros: 0,
                    permanentRewardProgressEarnedUsdMicros: 0,
                    permanentRewardModelVersion: 4,
                } },
            ),
            // Google only returns account emails after authenticating them.
            // Backfill legacy Google users so they are not asked to verify the
            // same address again when changing username or withdrawing.
            User.updateMany(
                {
                    googleId: { $type: 'string', $ne: '' },
                    email: { $type: 'string', $ne: '' },
                    emailVerifiedAt: null,
                },
                { $set: { emailVerifiedAt: new Date() } },
            ),
            hydrateRewardPoolState(),
            ensureAffiliateTiers(),
            SiteDisplaySettings.findOne({ key: 'pregame' }).lean(),
            AdminIssue.updateMany(
                {
                    status: 'open',
                    code: 'unhandled_http_error',
                    message: /^(Bad Request|Expected property name|Unexpected token|Unexpected end of JSON input)/i,
                },
                {
                    $set: {
                        status: 'resolved',
                        resolvedAt: new Date(),
                        message: 'Rejected malformed client request; no backend payout failure occurred.',
                    },
                    $unset: { activeKey: 1 },
                },
            ),
            AdminIssue.updateMany(
                {
                    status: 'open',
                    category: 'cashout',
                    code: { $in: ['surviv_manual_cashout_failed', 'competitive_manual_cashout_failed', 'arena_manual_cashout_failed'] },
                    message: /^Cashout is too small to activate the destination account/i,
                },
                {
                    $set: {
                        status: 'resolved',
                        resolvedAt: new Date(),
                        message: 'Expected Solana destination rent constraint; no game balance was removed.',
                    },
                    $unset: { activeKey: 1 },
                },
            ),
        ]);
        newGameJoinsLocked = !!displaySettings?.newGameJoinsLocked;
        await loadReleaseStateOnStartup();
        serverReady = true;
        emitReleaseState();
        console.log(
            `Core startup complete. Permanent reward migration: ${permanentRewardMigration.modifiedCount}. `
            + `Rejected-request issues resolved: ${rejectedRequestCleanup.modifiedCount}. `
            + `Expected rent-limit cashout issues resolved: ${expectedCashoutCleanup.modifiedCount}.`,
        );

        // Historical repair/reconciliation can involve hundreds of sequential
        // database operations. It is idempotent and is not required to safely
        // accept game traffic, so it must never keep /ready closed after a
        // successful Railway restart.
        void (async () => {
            const restoredSharedWalletBlocks = await restoreAutomaticSharedWalletBlocks();
            await releaseMatureAffiliateCommissions();
            const reconciliation = await reconcileAffiliateCommissions(Transaction);
            console.log(`Background startup maintenance complete. Shared-wallet blocks restored: ${restoredSharedWalletBlocks}. Affiliate reconciliation: ${reconciliation.created}/${reconciliation.scanned} created.`);
        })().catch(error => {
            console.error('[Startup] Background reward/affiliate maintenance failed:', error);
        });
    })();

    try {
        await databaseStartupPromise;
    } catch (err) {
        serverReady = false;
        console.error('[Startup] Database-backed initialization failed:', err);
        throw err;
    } finally {
        databaseStartupPromise = null;
    }
}

function retryDatabaseStartupAfterConnection() {
    if (mongoose.connection.readyState !== 1 || serverReady || databaseStartupPromise) return;
    void initializeDatabaseBackedSystems().catch(() => {
        // A later `connected` event or the retry timer below gets another
        // chance. Readiness stays closed until the complete sequence succeeds.
    });
}

mongoose.connection.on('connected', retryDatabaseStartupAfterConnection);

mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 15_000 })
    .then(retryDatabaseStartupAfterConnection)
    .catch(err => {
        serverReady = false;
        console.error('Kunde inte ansluta till MongoDB initialt; väntar på automatisk återanslutning:', err);
    });

// Mongoose can reconnect after the initial connect promise has rejected. The
// old startup path never ran again in that case, leaving `/ready` at 503
// forever even though `database` had recovered to true.
setInterval(retryDatabaseStartupAfterConnection, 5_000).unref();

setInterval(() => {
    if (mongoose.connection.readyState !== 1) return;
    Promise.all([
        releaseMatureAffiliateCommissions(),
        reconcileAffiliateCommissions(Transaction),
    ]).catch(error => {
        console.error('[Affiliate Reconciliation] Failed:', error.message);
    });
}, 5 * 60_000).unref();

// 3. REGISTRERING (Spara ny användare)
app.post('/api/register', sensitiveRateLimit({ limit: 5, windowMs: 60 * 60_000 }), async (req, res) => {
    try {
        const email = normalizeEmail(req.body?.email);
        const username = String(req.body?.username || '').trim();
        const password = String(req.body?.password || '');
        const referralCode = String(req.body?.referralCode || '').trim();
        const referralClickId = mongoose.isValidObjectId(req.body?.referralClickId)
            ? req.body.referralClickId
            : null;
        const referralDeviceId = String(req.body?.referralDeviceId || '').slice(0, 200);
        const referralSource = req.body?.referralSource === 'link' ? 'link' : 'manual';
        if (!email) return res.status(400).json({ message: 'Enter a valid email address' });
        if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return res.status(400).json({ message: 'Username must be 3–20 letters, numbers, or underscores' });
        if (password.length < 8 || password.length > 128) return res.status(400).json({ message: 'Password must be at least 8 characters' });

        const existingUser = await User.findOne({ $or: [{ username }, { email }] });
        if (existingUser) return res.status(400).json({ message: 'Username or email already taken' });
        if (referralCode && !await resolveReferralCode(referralCode)) {
            return res.status(400).json({ message: 'Referral code is invalid or unavailable' });
        }
        const keypair = solanaWeb3.Keypair.generate();
        const newUser = new User({
            email,
            username,
            password: await bcrypt.hash(password, 10),
            balance: 0,
            depositAddress: keypair.publicKey.toBase58(),
            depositSecret: encryptWalletSecret(keypair.secretKey),
            analyticsVisitorKey: visitorKey(req.headers['x-presence-id'], JWT_SECRET),
        });
        await newUser.save();
        await ensureAffiliateProfile(newUser);
        let referralAttributed = false;
        if (referralCode) {
            const signals = getReferralRequestSignals(req, referralDeviceId);
            const result = await createReferralAttribution({
                referredUser: newUser,
                code: referralCode,
                source: referralSource,
                referralClickId,
                registrationIpHash: signals.ipHash,
                deviceHash: signals.deviceHash,
            });
            referralAttributed = result.created;
        }
        let verificationEmailSent = false;
        try {
            await emailVerificationService.start(newUser, email);
            verificationEmailSent = true;
        } catch (verificationError) {
            console.error('[Registration] Verification email could not be sent:', verificationError.message);
        }
        return res.status(201).json({
            message: verificationEmailSent
                ? 'Account created. Check your inbox to verify your email.'
                : 'Account created. Log in to resend your verification email.',
            userId: newUser._id.toString(),
            username: newUser.username,
            email,
            verificationEmailSent,
            referralAttributed,
        });
    } catch (err) {
        console.error('Registration error:', err.message);
        return res.status(500).json({ error: err.message });
    }
});
// 4. INLOGGNING (Verifiera användare)
app.post('/api/login', sensitiveRateLimit({ limit: 12, windowMs: 15 * 60_000 }), async (req, res) => {
    try {
        const username = String(req.body?.username || '').trim().slice(0, 254);
        const password = String(req.body?.password || '');
        if (!username || !password || password.length > 128) {
            return res.status(400).json({ message: 'Invalid username/email or password' });
        }

        // Hitta användaren via username ELLER email
        const user = await User.findOne({ $or: [{ username: username }, { email: username }] });

        if (!user) {
            // Perform comparable password work so missing accounts are harder
            // to distinguish by response timing.
            await bcrypt.compare(password, '$2b$10$7EqJtq98hPqEX7fNZaFWoO5kYJgYgBlXk3RmyX7ZzA6jWQeL5uJTu');
            return res.status(400).json({ message: 'Invalid username/email or password' });
        }

        // Jämför lösenordet med det i databasen
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ message: 'Invalid username/email or password' });
        }
        await ensureUserDepositWallet(user);

        // Skapa en JWT (Inloggningskvitto). Använd en hemlig nyckel från .env
        const secret = JWT_SECRET;
        const token = jwt.sign({ id: user._id, authVersion: user.authVersion || 0 }, secret, { expiresIn: '7d' });
        const affiliateStatus = await getAffiliateStatus(user);

        res.json({
            token,
            user: {
                id: user._id,
                username: user.username,
                balanceSol: user.balance,
                balanceUsd: user.balance * SOL_PRICE_USD,
                solPrice: SOL_PRICE_USD,
                liveSolPrice: getLiveSolPrice(),
                affiliateActive: affiliateStatus.active,
                affiliateRewardsAvailable: affiliateStatus.hasRewards,
                ...serializeEmailVerification(user),
            }
        });
    } catch (err) {
        console.error("Fel vid inloggning:", err.message);
        res.status(500).json({ error: err.message });
    }
});

// Site-wide presence (pregame + any page polling /api/stats with X-Presence-Id)
const sitePresence = new Map();
const PRESENCE_TTL_MS = 90_000;
const persistedUserPresenceAt = new Map();
const USER_ACTIVITY_PERSIST_INTERVAL_MS = 60_000;

function touchSitePresence(req, customKey = null) {
    let ip = 'unknown';
    if (req) {
        let rawIp = (req.headers ? (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) : null) || req.ip;
        if (rawIp) {
            if (rawIp.includes(',')) {
                ip = rawIp.split(',')[0].trim();
            } else {
                ip = rawIp.trim();
            }
        }
    }
    if (ip === '::1' || ip === '::ffff:127.0.0.1') {
        ip = '127.0.0.1';
    }

    // Retrieve presence ID from headers if available
    let presenceId = req && req.headers ? req.headers['x-presence-id'] : null;
    
    // If customKey looks like a valid presence ID (UUID) or is not a socket.id, use it
    if (customKey && !presenceId) {
        if (customKey.includes('-') || customKey.startsWith('p-')) {
            presenceId = customKey;
        }
    }

    // Final key is either the stable presence ID or the IP address. If both are missing, fall back to customKey/unknown.
    const key = presenceId || (ip && ip !== 'unknown' ? ip : (customKey || 'unknown'));
    if (!key || key === 'unknown' || (typeof key === 'string' && key.length === 20 && !key.includes('-'))) {
        // Skip transient socket IDs (alphanumeric, length 20, no hyphens)
        return;
    }

    const existing = sitePresence.get(String(key)) || {};
    const authenticatedUserId = optionalAuthenticatedUserId(req);
    const explicitlyGuest = req?.headers?.['x-presence-guest'] === 'true';
    let country = existing.country || 'Unknown';
    let userAgent = existing.userAgent || 'Unknown';
    let page = existing.page || 'unknown';
    let gamemode = existing.gamemode || 'none';

    if (req && req.headers) {
        country = req.headers['cf-ipcountry'] || country;
        userAgent = req.headers['user-agent'] || userAgent;
        page = req.headers['x-presence-page'] || page;
        gamemode = req.headers['x-presence-gamemode'] || gamemode;
    }

    sitePresence.set(String(key), {
        lastSeen: Date.now(),
        ip,
        country,
        userAgent,
        page,
        gamemode,
        userId: authenticatedUserId || (explicitlyGuest ? null : existing.userId || null),
    });

    if (authenticatedUserId) {
        const now = Date.now();
        const userId = String(authenticatedUserId);
        if (now - (persistedUserPresenceAt.get(userId) || 0) >= USER_ACTIVITY_PERSIST_INTERVAL_MS) {
            persistedUserPresenceAt.set(userId, now);
            User.updateOne({ _id: userId }, { $set: { lastActiveAt: new Date(now) } })
                .catch(error => console.error('Could not persist user activity:', error.message));
        }
    }
}

function getSiteUsersOnline() {
    const cutoff = Date.now() - PRESENCE_TTL_MS;
    const uniqueIps = new Set();
    for (const [key, data] of sitePresence) {
        const seenAt = typeof data === 'number' ? data : data.lastSeen;
        if (seenAt < cutoff) {
            sitePresence.delete(key);
        } else {
            let ip = data.ip || 'unknown';
            if (ip.includes(',')) ip = ip.split(',')[0].trim();
            if (ip === '::1' || ip === '::ffff:127.0.0.1') ip = '127.0.0.1';
            
            if (ip && ip !== 'unknown') {
                uniqueIps.add(ip);
            } else {
                uniqueIps.add(key);
            }
        }
    }
    return Math.max(1, uniqueIps.size);
}

app.post('/api/presence/ping', sensitiveRateLimit({ limit: 180, windowMs: 60_000 }), (req, res) => {
    try {
        touchSitePresence(req);
        void trackVisitor({ id: req.headers['x-presence-id'], userId: optionalAuthenticatedUserId(req),
            userAgent: String(req.headers['user-agent'] || '') });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 6. Exponera live stats för lobby och pre-game
app.get('/api/stats', async (req, res) => {
    try {
        touchSitePresence(req);

        const modeFilter = req.query.mode === 'slither' ? 'slither' : req.query.mode === 'agar' ? 'agar' : null;
        let filteredHumansOnline = 0;
        let filteredAiOnline = 0;
        let topPlayer = null;
        let topBalance = 0;
        const filteredPlayers = [];
        const agarPlayers = [];
        const slitherPlayers = [];
        const playersByEntryFee = { 5: 0, 10: 0, 20: 0 };
        const playersByModeAndFee = {
            agar: { 5: 0, 10: 0, 20: 0 },
            slither: { 5: 0, 10: 0, 20: 0 },
        };
        const playersByGamemode = { agar: 0, slither: 0, brAgar: 0, brSlither: 0, brSurviv: 0, competitiveSlither: 0, surviv: 0 };
        let totalBotsOnline = 0;


        const pushTop = (list, name, balance) => {
            if (name && balance > 0) list.push({ username: name, balance });
        };

        const considerFilteredTop = (name, balance) => {
            const b = balance || 0;
            if (b > topBalance) {
                topBalance = b;
                topPlayer = name;
            }
            if (name && b > 0) filteredPlayers.push({ username: name, balance: b });
        };

        const countBRForMode = (variant) => {
            const br = getBRPlayerCountsByFee();
            const fees = br[variant] || {};
            return Object.values(fees).reduce((sum, n) => sum + (n || 0), 0);
        };

        rooms.forEach(room => {
            const fee = room.entryFeeUsd ?? DEFAULT_ENTRY_FEE;
            room.players.forEach(player => {
                if (!player.disconnected) {
                    const mode = player.mode === 'slither' ? 'slither' : 'agar';
                    if (!playersByEntryFee[fee]) playersByEntryFee[fee] = 0;
                    playersByEntryFee[fee] += 1;
                    if (playersByModeAndFee[mode]) {
                        playersByModeAndFee[mode][fee] = (playersByModeAndFee[mode][fee] || 0) + 1;
                        playersByGamemode[mode] += 1;
                    }
                    pushTop(mode === 'agar' ? agarPlayers : slitherPlayers, player.username, arenaCashoutUsd(player));
                    if (!modeFilter || mode === modeFilter) {
                        filteredHumansOnline += 1;
                        considerFilteredTop(player.username, arenaCashoutUsd(player));
                    }
                }
            });
            room.bots.forEach(bot => {
                totalBotsOnline += 1;
                const botUsd = bot.dollarBalance ?? bot.balance ?? bot.cells?.reduce((s, c) => s + c.balance, 0) ?? 0;
                playersByGamemode.agar += 1;
                pushTop(agarPlayers, bot.username, botUsd);
                if (!modeFilter || modeFilter === 'agar') {
                    filteredAiOnline += 1;
                    considerFilteredTop(bot.username, botUsd);
                }
            });
            room.slitherBots.forEach(bot => {
                totalBotsOnline += 1;
                playersByGamemode.slither += 1;
                const botUsd = bot.dollarBalance ?? bot.balance;
                pushTop(slitherPlayers, bot.username, botUsd);
                if (!modeFilter || modeFilter === 'slither') {
                    filteredAiOnline += 1;
                    considerFilteredTop(bot.username, botUsd);
                }
            });
        });

        const brPlayersByFee = getBRPlayerCountsByFee();
        playersByGamemode.brAgar = (brPlayersByFee.agar?.[5] || 0) + (brPlayersByFee.agar?.[10] || 0);
        playersByGamemode.brSlither = (brPlayersByFee.slither?.[5] || 0) + (brPlayersByFee.slither?.[10] || 0);
        playersByGamemode.brSurviv = (brPlayersByFee.surviv?.[5] || 0) + (brPlayersByFee.surviv?.[10] || 0);
        playersByGamemode.competitiveSlither = competitiveSlitherRooms.reduce(
            (sum, room) => sum + (room.isPersonalFreePlay ? 0 : room.players.filter(p => !p.disconnected).length),
            0,
        );
        const survivHumanCount = survivRooms.reduce(
            (sum, room) => sum + room.players.filter(
                player => !player.disconnected && !player._eliminated && player.hp > 0,
            ).length,
            0,
        );
        const survivBotCount = survivRooms.reduce(
            (sum, room) => sum + room.bots.filter(
                bot => !bot.disconnected && !bot._eliminated && bot.hp > 0,
            ).length,
            0,
        );
        playersByGamemode.surviv = survivHumanCount + survivBotCount;
        totalBotsOnline += survivBotCount;

        // Keep raw activity intact for analytics, but expose one shared visual
        // count for every public surface that displays "Playing".
        const displaySettings = await SiteDisplaySettings.findOne({ key: 'pregame' })
            .select('pregamePlayingOffsets')
            .lean();
        const playingOffsets = normalizePregamePlayingOffsets(displaySettings?.pregamePlayingOffsets);
        const displayPlayersByGamemode = Object.fromEntries(
            PREGAME_PLAYING_KEYS.map(key => [
                key,
                Math.max(0, Number(playersByGamemode[key]) || 0)
                    + Math.max(0, Number(playingOffsets[key]) || 0),
            ]),
        );

        const totalPlayersOnline = playersByGamemode.agar + playersByGamemode.slither
            + playersByGamemode.brAgar + playersByGamemode.brSlither + playersByGamemode.brSurviv
            + playersByGamemode.competitiveSlither + playersByGamemode.surviv;

        if (modeFilter === 'agar') {
            filteredHumansOnline += countBRForMode('agar');
        } else if (modeFilter === 'slither') {
            filteredHumansOnline += countBRForMode('slither');
        }

        const sortTop = (list) => list.sort((a, b) => b.balance - a.balance).slice(0, 3);
        const topPlayers = filteredPlayers.sort((a, b) => b.balance - a.balance).slice(0, 3);
        const topPlayersByGamemode = {
            agar: sortTop(agarPlayers),
            slither: sortTop(slitherPlayers),
        };

        res.json({
            playersOnline: filteredHumansOnline + filteredAiOnline,
            totalPlayersOnline,
            siteUsersOnline: getSiteUsersOnline(),
            totalBotsOnline,
            biggestPayout: Number(topBalance.toFixed(2)),
            topPlayer,
            topBalance: Number(topBalance.toFixed(2)),
            topPlayers,
            topPlayersByGamemode,
            recentBRVictories: getRecentBRVictories(),
            solPrice: SOL_PRICE_USD,
            playersByEntryFee,
            playersByModeAndFee,
            playersByGamemode,
            displayPlayersByGamemode,
            brPlayersByFee,
            globalPlayerEarningsSol,
            globalPlayerEarningsUsd,
            totalUserBalanceSol: globalPlayerEarningsSol,
            totalUserBalanceUsd: globalPlayerEarningsUsd,
            statsMode: modeFilter,
        });
    } catch (err) {
        console.error('Error fetching stats:', err);
        res.status(500).json({ error: 'Unable to fetch stats' });
    }
});

async function buildLeaderboardRankings({ since = null } = {}) {
    const match = await reportedTxMatch({
        ...buildGameCashoutTxFilter(),
        ...(since ? { createdAt: { $gte: since } } : {}),
    });
    const txs = await Transaction.find(match).select('userId amount currency meta excludedFromReports').lean();
    const totalsByUser = {};
    for (const tx of txs) {
        // Defense in depth for legacy rows: simulated/free-play results must
        // never alter an account's public leaderboard position.
        if (isFreePlayTransaction(tx)) continue;
        const uid = tx.userId?.toString();
        if (!uid) continue;
        totalsByUser[uid] = (totalsByUser[uid] || 0) + txAmountUsd(tx);
    }

    const sorted = Object.entries(totalsByUser)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10);
    if (!sorted.length) return [];

    const users = await User.find({ _id: { $in: sorted.map(([id]) => id) } }).select('username').lean();
    const userMap = Object.fromEntries(users.map(u => [u._id.toString(), u.username]));

    return sorted.map(([userId, amount]) => ({
        username: userMap[userId] || 'Unknown',
        amount: Number(amount.toFixed(2)),
    }));
}

// 7. Leaderboard - all time and this week
app.get('/api/leaderboard', async (req, res) => {
    try {
        const weekStart = new Date();
        weekStart.setDate(weekStart.getDate() - 7);

        const [alltime, week, globalEarningsUsd] = await Promise.all([
            buildLeaderboardRankings(),
            buildLeaderboardRankings({ since: weekStart }),
            sumGameCashoutUsd(),
        ]);

        res.json({ alltime, week, globalEarningsUsd });
    } catch (err) {
        console.error('Error fetching leaderboard:', err);
        res.status(500).json({ error: 'Unable to fetch leaderboard' });
    }
});

app.get('/api/leaderboard-live', async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 30, 100);
        const liveEventMatch = {
            $or: [
                buildGameCashoutTxFilter(),
                { type: 'game', 'meta.reason': { $in: GAME_DEATH_REASONS } },
            ],
        };
        const reportedLiveEvents = await reportedTxMatch(liveEventMatch);
        const baseMatch = {
            $or: [
                reportedLiveEvents,
                { $and: [liveEventMatch, FREE_PLAY_ACTIVITY_MATCH] },
            ],
        };

        const txs = await Transaction.find(baseMatch).sort({ createdAt: -1 }).limit(limit).lean();
        const userIds = [...new Set(txs.map(t => t.userId?.toString()).filter(Boolean))];
        const users = await User.find({ _id: { $in: userIds } }).select('username').lean();
        const userMap = Object.fromEntries(users.map(u => [u._id.toString(), u.username]));

        const events = txs.map((tx) => {
            const username = tx.userId ? (userMap[tx.userId.toString()] || 'Unknown') : 'Unknown';
            const amountUsd = Number(txAmountUsd(tx).toFixed(2));
            const isDeath = tx.type === 'game' && GAME_DEATH_REASONS.includes(tx.meta?.reason);
            const freePlay = tx.meta?.simulated === true;
            const text = isDeath
                ? `${username} died with $${amountUsd.toFixed(2)}${freePlay ? ' in Free play' : ''}`
                : `${username} cashed out $${amountUsd.toFixed(2)}${freePlay ? ' in Free play' : ''}`;

            return {
                id: tx._id?.toString(),
                userId: tx.userId?.toString() || null,
                username,
                amountUsd,
                type: isDeath ? 'death' : 'cashout',
                freePlay,
                text,
                createdAt: tx.createdAt,
            };
        });

        res.json({
            events,
            serverTime: new Date().toISOString(),
        });
    } catch (err) {
        console.error('Error fetching live leaderboard:', err);
        res.status(500).json({ error: 'Unable to fetch live leaderboard' });
    }
});

// Hämta användartransaktioner (deposits, withdrawals, game tx)
app.get('/api/transactions', authenticateToken, async (req, res) => {
    try {
        const { filter } = req.query;
        let query = { userId: req.user.id };

        if (filter === 'external') {
            query.$or = [
                {
                    type: 'deposit',
                    'meta.entryFor': { $ne: 'arena-entry' },
                    'meta.isEntryPayment': { $ne: true }
                },
                {
                    type: 'withdraw',
                    'meta.destination': { $exists: true },
                    'meta.reason': { $not: /Arena Cashout|Admin Forced Cashout|Auto Room Reset|BR Victory|BR Refund/i },
                    'meta.event': { $nin: ['pool_sweep', 'br_owner_sweep', 'reward_owner_surplus_sweep', 'reward_pool_factory_reset', 'affiliate_pool_factory_reset'] }
                },
                {
                    type: 'game',
                    'meta.event': { $in: ['sponsored_rewards_claim', 'tournament_reward_claim'] }
                }
            ];
        }

        const txs = await Transaction.find(query).sort({ createdAt: -1 }).limit(200);
        res.json(txs);
    } catch (err) {
        console.error('Error fetching transactions:', err);
        res.status(500).json({ error: 'Unable to fetch transactions' });
    }
});

// Radius beräknas via `util.massToRadius` (sqrt-baserad) för konsistens med klient och Agar.io

function agarFoodDollarValue(f) {
    if (f.dollarValue != null) return Math.max(0, Number(f.dollarValue) || 0);
    return Math.max(0, Number(f.balance) || 0);
}

function playerMassStart(player) {
    return getEconomy(player?.entryFeeUsd ?? DEFAULT_ENTRY_FEE).massStartBalance;
}

function playerDollarStart(player) {
    return getEconomy(player?.entryFeeUsd ?? DEFAULT_ENTRY_FEE).playerStartBalance;
}

function playerTotalMass(player) {
    if (!Array.isArray(player?.cells)) return 0;
    return player.cells.reduce((sum, cell) => sum + (Number(cell?.balance) || 0), 0);
}

function agarCellDollarValue(player, cell) {
    return proportionalAgarCellUsd({
        playerUsd: player?.dollarBalance ?? player?.balance,
        cellMass: cell?.balance,
        totalMass: playerTotalMass(player),
    });
}

function calculateAgarPlayerCellRadius(player, cell) {
    const massStart = playerMassStart(player);
    const economicMass = agarEconomicVisualMass({
        cellUsd: agarCellDollarValue(player, cell),
        startingUsd: playerDollarStart(player),
        startingMass: massStart,
    });
    return calculateCellRadius(
        economicMass || Math.max(0, Number(cell?.balance) || 0),
        economicMass,
        Math.max(1, player?.cells?.length || 1),
        massStart,
    );
}

function getAgarSpawnZone(room) {
    if (room.isBattleRoyale) return room.zone;
    if (room.isSandbox || room.isTournament) return null;
    const zone = getArenaResetZone(room.startTime + c.roomDuration, Date.now(), {
        cx: c.worldWidth / 2, cy: c.worldHeight / 2, radius: Math.hypot(c.worldWidth, c.worldHeight) / 2,
    });
    return zone?.progress > 0 ? zone : null;
}

function pickAgarSpawn(room, radius) {
    return pickRectangularArenaSpawn(c.worldWidth, c.worldHeight, radius, getAgarSpawnZone(room));
}

function createAgarPlayer(id, mongoId, username, skinColor, room, startMass, startDollars, spawn = null) {
    const radius = calculateCellRadius(startMass, startMass, 1, startMass);
    spawn ??= pickAgarSpawn(room, radius);
    if (!spawn) throw new Error(NO_SAFE_SPAWN_MESSAGE);
    const { x: spawnX, y: spawnY } = spawn;
    let color;
    if (skinColor === 'random') {
        color = { fill: 'rainbow', border: 'rainbow' };
    } else if (isFlagSkinColor(skinColor) || skinColor === 'prism') {
        color = { fill: skinColor, border: '#16161d' };
    } else {
        const requestedColor = skinColor === 'random_color' ? util.randomColor() : skinColor;
        const match = typeof requestedColor === 'string'
            ? /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(requestedColor)
            : null;
        if (match) {
            const r = Math.max(0, parseInt(match[1], 16) - 32);
            const g = Math.max(0, parseInt(match[2], 16) - 32);
            const b = Math.max(0, parseInt(match[3], 16) - 32);
            color = {
                fill: requestedColor,
                border: '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1),
            };
        } else {
            color = util.randomColor();
        }
    }

    return {
        id,
        mongoId,
        username,
        mode: 'agar',
        entryFeeUsd: room.entryFeeUsd,
        kills: 0,
        balance: startDollars,
        dollarBalance: startDollars,
        startTime: Date.now(),
        color,
        x: spawnX,
        y: spawnY,
        mouseX: 220,
        mouseY: 0,
        screenWidth: 1920,
        screenHeight: 1080,
        cells: [{
            id: Math.random().toString(36).substr(2, 9),
            x: spawnX,
            y: spawnY,
            balance: startMass,
            radius,
            vx: 0,
            vy: 0,
            lastSplit: Date.now(),
        }],
    };
}

function applyAgarFoodPickup(cell, food, player, room) {
    const eco = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
    let massGain = food.balance;
    let dollarGain = food.dollarValue ?? 0;

    if (food.dollarValue == null) {
        dollarGain = food.balance;
        massGain = food.golden ? eco.goldenBlobMass : eco.massPerPellet;
    }

    cell.balance += massGain;
    if (player.dollarBalance != null) {
        player.dollarBalance = (player.dollarBalance || 0) + dollarGain;
    } else {
        cell.balance += dollarGain;
    }
}

function transferAgarDollars(victim, eater, massTaken) {
    if (massTaken <= 1e-9 || victim.dollarBalance == null) return;
    const victimMass = playerTotalMass(victim);
    if (victimMass <= 1e-9) return;
    const share = (victim.dollarBalance || 0) * (massTaken / victimMass);
    if (share <= 1e-9) return;
    if (eater.dollarBalance != null) {
        eater.dollarBalance = (eater.dollarBalance || 0) + share;
    }
    victim.dollarBalance = Math.max(0, victim.dollarBalance - share);
}

function addFood(room, n) {
    const foodBlobValue = foodBlobValueForRoom(room);
    const eco = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
    for (let i = 0; i < n; i++) {
        if (room.foodPoolBalance < foodBlobValue) break;
        room.foodPoolBalance -= foodBlobValue;
        room.food.push({
            id: Math.random().toString(36).substr(2, 9),
            x: Math.random() * c.worldWidth,
            y: Math.random() * c.worldHeight,
            hue: Math.floor(Math.random() * 360),
            radius: 5,
            balance: eco.massPerPellet,
            dollarValue: foodBlobValue,
        });
    }
}

function countNormalAgarFood(room) {
    return room.food.filter(f => !f.golden).length;
}

function trimNormalAgarFood(room, targetCount) {
    const golden = room.food.filter(f => f.golden || f.adminSpawned);
    const normal = room.food.filter(f => !f.golden && !f.adminSpawned);
    while (normal.length > targetCount) {
        const removed = normal.pop();
        room.foodPoolBalance += agarFoodDollarValue(removed);
    }
    room.food = normal.concat(golden);
}

function clearAgarFood(room) {
    for (const food of room.food) room.foodPoolBalance += agarFoodDollarValue(food);
    room.food.length = 0;
}

/** One high-value blob per human join — value already deducted from food allocation. */
function spawnGoldenAgarBlob(room, dollarValue) {
    if (dollarValue <= 1e-9 || room.foodPoolBalance < dollarValue - 1e-9) return;
    room.foodPoolBalance -= dollarValue;
    const eco = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE);
    const pelletMass = eco.massPerPellet;
    room.food.push({
        id: Math.random().toString(36).substr(2, 9),
        x: Math.random() * c.worldWidth,
        y: Math.random() * c.worldHeight,
        hue: 48,
        golden: true,
        radius: Math.min(13, 7 + Math.sqrt(eco.goldenBlobMass / pelletMass) * 1.4),
        balance: eco.goldenBlobMass,
        dollarValue,
    });
}

function applyAgarWealthTax(player, room, minDollars) {
    // Wealth tax decay completely disabled so players do not lose size/balance over time
    return;
}

function addViruses(room, n) {
    for (let i = 0; i < n; i++) {
        room.viruses.push({
            id: Math.random().toString(36).substr(2, 9),
            x: Math.random() * c.worldWidth,
            y: Math.random() * c.worldHeight,
            radius: util.massToRadius(100), // Originalstorlek för virus
            fill: '#33ff33', stroke: '#22cc22', strokeWidth: 4, mass: 100
        });
    }
}

function getModeFoodBudgets(room, agarActive, slitherActive) {
    if (room.isTournament) {
        // Match the amount of score-food a normal $10 join creates, without
        // treating any pellet or bot balance as a real wallet liability.
        if (room.tournamentGameMode === 'agar') {
            return { agar: Math.max(80, agarActive * 80), slither: 0 };
        }
        return { agar: 0, slither: Math.max(80, slitherActive * 80) };
    }
    const total = agarActive + slitherActive;
    if (total <= 0) {
        return { agar: room.foodPoolBalance, slither: room.foodPoolBalance };
    }
    return {
        agar: room.foodPoolBalance * (agarActive / total),
        slither: room.foodPoolBalance * (slitherActive / total),
    };
}

function getMaxAiBudgetForRoom(room) {
    const stake = botStakeForRoom(room);
    const agarHumans = effectiveHumanCountForBots(room, 'agar');
    const slitherHumans = effectiveHumanCountForBots(room, 'slither');
    return getTargetBots(agarHumans) * stake + getSlitherTargetBots(slitherHumans) * stake;
}

function botStakeForRoom(room) {
    return getEconomy(room.entryFeeUsd).botStartBalance;
}

function foodDensityForRoom(room) {
    return getEconomy(room.entryFeeUsd).foodDensityPerHuman;
}

function foodBlobValueForRoom(room) {
    if (room.isTournament) return 0.02 * ((room.entryFeeUsd ?? DEFAULT_ENTRY_FEE) / DEFAULT_ENTRY_FEE);
    return getEconomy(room.entryFeeUsd).foodBlobValue;
}

function findPlayerInArena(mongoId) {
    const key = mongoId?.toString();
    if (!key) return null;
    for (const room of rooms) {
        const player = room.players.find(p => p.mongoId?.toString() === key);
        if (player) return { room, player };
    }
    for (const room of competitiveSlitherRooms) {
        const player = room.players.find(p => p.mongoId?.toString() === key);
        if (player) return { room, player };
    }
    for (const room of survivRooms) {
        const player = room.players.find(p => p.mongoId?.toString() === key);
        if (player) return { room, player };
    }
    for (const room of tournamentRooms.values()) {
        const player = room.players.find(p => p.mongoId?.toString() === key);
        if (player) return { room, player };
    }
    return null;
}

function getRoomForEntry(entryFeeUsd) {
    const fee = normalizeEntryFee(entryFeeUsd);
    return rooms.find(r => r.entryFeeUsd === fee && !r.isFreeTicketRoom) 
        ?? rooms.find(r => r.entryFeeUsd === DEFAULT_ENTRY_FEE && !r.isFreeTicketRoom);
}

function isArenaResetting() {
    return globalArenaResetting || rooms.some(r => r.isResetting)
        || competitiveSlitherRooms.some(r => r.isResetting)
        || survivRooms.some(r => r.isResetting);
}

function getCurrentArenaEntryWindow() {
    return getArenaEntryWindow(GLOBAL_ARENA_START + c.roomDuration, Date.now(), isArenaResetting(), c.roomDuration);
}

function requireNewArenaEntry() {
    if (getCurrentArenaEntryWindow().closed) throw new Error(ARENA_ENTRY_CLOSED_MESSAGE);
    if (isNewGameJoinLocked()) throw new Error('New game entries are temporarily locked while active matches finish.');
    return GLOBAL_ARENA_START;
}

function requireSameArenaSession(startedAt) {
    // Reset drains already admitted entries before clearing their room.
    if (startedAt !== GLOBAL_ARENA_START) throw new Error(ARENA_ENTRY_CLOSED_MESSAGE);
}

function capAiBudget(room) {
    const max = getMaxAiBudgetForRoom(room);
    if (room.aiBudgetBalance > max) {
        room.foodPoolBalance += room.aiBudgetBalance - max;
        room.aiBudgetBalance = max;
    }
}

function acquireCashoutLock(mongoId) {
    const key = mongoId?.toString();
    if (!key || processingCashouts.has(key)) return false;
    processingCashouts.add(key);
    return true;
}

function releaseCashoutLock(mongoId) {
    processingCashouts.delete(mongoId?.toString());
}

function rebuildQuadTree(room, allUsers) {
    rebuildAgarSpatialTree(room.qt, room, allUsers);
}

function addBots(room, n, botStake = null) {
    const botCost = botStake ?? botStakeForRoom(room);
    const startMass = getEconomy(room.entryFeeUsd ?? DEFAULT_ENTRY_FEE).massStartBalance;
    const isRewardFunded = room.isFreeTicketRoom === true;
    const automaticBotCount = room.bots.filter(bot => !bot.adminSpawned).length;
    const requestedCount = isRewardFunded
        ? Math.min(n, Math.max(0, FREE_TICKET_MAX_BOTS_PER_MODE - automaticBotCount))
        : n;
    const spawnCount = isRewardFunded
        ? requestedCount
        : Math.min(requestedCount, Math.floor(room.aiBudgetBalance / botCost));
    for (let i = 0; i < spawnCount; i++) {
        const radius = calculateCellRadius(startMass, startMass, 1, startMass);
        const spawn = pickAgarSpawn(room, radius);
        if (!spawn) break;
        const id = 'bot_' + Math.random().toString(36).substr(2, 5);
        if (!isRewardFunded) room.aiBudgetBalance -= botCost;
        room.bots.push({
            id: id,
            username: ' ',
            entryFeeUsd: room.entryFeeUsd,
            balance: botCost,
            dollarBalance: botCost,
            botStake: botCost,
            freeTicketRewardFunded: isRewardFunded,
            kills: 0,
            color: util.randomColor(),
            isBot: true,
            targetX: Math.random() * c.worldWidth,
            targetY: Math.random() * c.worldHeight,
            lastTargetUpdate: 0,
            cells: [{
                id: Math.random().toString(36).substr(2, 9),
                x: spawn.x,
                y: spawn.y,

                balance: startMass,
                radius,
            }],
        });
    }
}

function maintainNormalDemoBots(room, mode, bots, resetTime) {
    const slither = mode === 'slither';
    const bounds = slither ? { radius: SLITHER.worldHalf } : {
        cx: c.worldWidth / 2, cy: c.worldHeight / 2, radius: Math.hypot(c.worldWidth, c.worldHeight) / 2,
    };
    const zone = getArenaResetZone(resetTime, Date.now(), bounds);
    if (zone?.fullyClosed || (zone?.progress > 0 && zone.radius < 800)) return;
    maintainDemoBots(room, mode, bots, slot => {
        const economy = getEconomy(room.entryFeeUsd);
        const { dollars, massRatio } = demoNormalBotProfile(economy.playerStartBalance);
        if (slither) {
            const bot = createSlitherBot(room, dollars, { massRatio });
            if (!bot) return null;
            bots.push(bot);
            return bot;
        }
        const mass = economy.massStartBalance * massRatio;
        const spawn = pickAgarSpawn(room, calculateCellRadius(mass, mass, 1, mass));
        if (!spawn) return null;
        const bot = createAgarPlayer('demo_bot_' + randomUUID(), null, ' ', null, room, mass, dollars, spawn);
        Object.assign(bot, { isBot: true, botStake: dollars, targetX: bot.x, targetY: bot.y });
        bots.push(bot);
        return bot;
    });
}

// Initiera alla rum
rooms.forEach(room => {
    addViruses(room, c.virusCount);
    // No free AI budget — bots are funded only from entry-fee splits
    room.aiBudgetBalance = 0;
    // Food comes from entry-fee pool when players join — no free seed
    room.foodPoolBalance = 0;
});

function trimAgarBots(room, targetCount) {
    const stake = botStakeForRoom(room);
    while (room.bots.length > targetCount) {
        const index = room.bots.findIndex(b => !b.adminSpawned);
        if (index === -1) break; // Only admin-spawned bots left
        const [removed] = room.bots.splice(index, 1);
        if (!removed?.freeTicketRewardFunded) {
            const removedValue = removed?.dollarBalance ?? removed?.botStake ?? removed?.cells?.[0]?.balance ?? stake;
            room.ownerBalance = (Number(room.ownerBalance) || 0) + Math.max(0, Number(removedValue) || 0);
        }
    }
}

function getTargetBots(humanCount) {
    if (humanCount <= 0) return 0;

    // Desired population only. Actual spawns are separately capped by the
    // room's funded AI budget, so this target can never mint bot value.
    const targetEntities = 8;
    if (humanCount >= targetEntities) return 0;

    return Math.min(5, targetEntities - humanCount);
}

function countHumansInMode(room, mode) {
    return room.players.filter(p => p.mode === mode || (mode === 'agar' && !p.mode)).length;
}

/** Keep bots alive while humans are disconnected or after death until arena reset. */
function effectiveHumanCountForBots(room, mode) {
    return countActiveHumansByMode(room, mode);
}

function countActiveHumansByMode(room, mode) {
    return room.players.filter(p => !p.disconnected && (p.mode === mode || (mode === 'agar' && !p.mode))).length;
}

// Helper för att beräkna radie med extra tillväxt-effekt
function playerStartBalance(player) {
    return playerDollarStart(player);
}

function ensureAgarMovementInput(player) {
    if (!player || player.isBot || player.mode === 'slither' || player.mode === 'surviv') return;
    const hasRecentInput = player.lastAgarInputAt && Date.now() - player.lastAgarInputAt < 1500;
    const x = Number(player.mouseX);
    const y = Number(player.mouseY);
    if (!Number.isFinite(x) || !Number.isFinite(y) || (!hasRecentInput && Math.hypot(x || 0, y || 0) < 8)) {
        player.mouseX = 220;
        player.mouseY = 0;
    }
}

function splitAgarCells(player, angle, now = Date.now(), options = {}) {
    if (!player?.cells?.length || player.cells.length >= c.maxCells) return 0;

    const massStart = playerMassStart(player);
    const availableSlots = Math.min(
        c.maxCells - player.cells.length,
        Math.max(1, Number(options.maxNewCells) || c.maxCells),
    );
    const newCells = [];

    // Use a snapshot so newly-created pieces cannot split again in the same action.
    const sourceCells = [...player.cells].sort((a, b) => (
        a.id === options.preferredCellId ? -1 : b.id === options.preferredCellId ? 1 : 0
    ));
    for (const cell of sourceCells) {
        if (newCells.length >= availableSlots) break;
        if (cell.balance < massStart * 2) continue;

        cell.balance /= 2;
        cell.lastSplit = now;
        newCells.push({
            id: Math.random().toString(36).substr(2, 9),
            x: cell.x,
            y: cell.y,
            balance: cell.balance,
            radius: cell.radius,
            vx: Math.cos(angle) * 25,
            vy: Math.sin(angle) * 25,
            lastSplit: now,
        });
    }

    if (newCells.length === 0) return 0;

    player.cells.push(...newCells);
    player.cells.forEach(cell => {
        cell.radius = calculateAgarPlayerCellRadius(player, cell);
    });
    return newCells.length;
}

function resolveAgarOwnCells(player, now, massStart) {
    if (!Array.isArray(player.cells) || player.cells.length < 2) return;

    const cells = player.cells;
    const mergedIds = new Set();
    const mergeDelayMs = c.mergeTimer * 1000;

    for (let i = 0; i < cells.length; i++) {
        const first = cells[i];
        if (mergedIds.has(first.id)) continue;

        for (let j = i + 1; j < cells.length; j++) {
            const second = cells[j];
            if (mergedIds.has(second.id)) continue;

            let dx = second.x - first.x;
            let dy = second.y - first.y;
            let distance = Math.hypot(dx, dy);
            const combinedRadius = first.radius + second.radius;
            if (distance >= combinedRadius) continue;

            if (distance < 0.0001) {
                const direction = first.id < second.id ? 1 : -1;
                dx = direction;
                dy = 0;
                distance = 1;
            }

            const ux = dx / distance;
            const uy = dy / distance;
            const firstMass = Math.max(0.0001, first.balance);
            const secondMass = Math.max(0.0001, second.balance);
            const combinedMass = firstMass + secondMass;
            const firstShare = secondMass / combinedMass;
            const secondShare = firstMass / combinedMass;
            const overlap = combinedRadius - distance;
            const firstAge = now - (first.lastSplit || now);
            const secondAge = now - (second.lastSplit || now);
            const readyToMerge = firstAge >= mergeDelayMs && secondAge >= mergeDelayMs;

            if (!readyToMerge) {
                const mergeReadiness = Math.max(0, Math.min(1, Math.min(firstAge, secondAge) / mergeDelayMs));
                const push = overlap * (0.17 - mergeReadiness * 0.11);
                first.x -= ux * push * firstShare;
                first.y -= uy * push * firstShare;
                second.x += ux * push * secondShare;
                second.y += uy * push * secondShare;
                continue;
            }

            // Ready cells should pull together slightly to create the squishy 'snap' effect
            // when merging, rather than pushing apart.
            const mergeDistance = combinedRadius - Math.min(first.radius, second.radius) * 0.42;
            if (distance > mergeDistance) {
                const pull = 1.5; // Attraction force
                first.x += ux * pull * secondShare;
                first.y += uy * pull * secondShare;
                second.x -= ux * pull * firstShare;
                second.y -= uy * pull * firstShare;
                continue;
            }


            const survivor = firstMass >= secondMass ? first : second;
            const absorbed = survivor === first ? second : first;
            survivor.x = (first.x * firstMass + second.x * secondMass) / combinedMass;
            survivor.y = (first.y * firstMass + second.y * secondMass) / combinedMass;
            survivor.vx = ((first.vx || 0) * firstMass + (second.vx || 0) * secondMass) / combinedMass;
            survivor.vy = ((first.vy || 0) * firstMass + (second.vy || 0) * secondMass) / combinedMass;
            survivor.balance = combinedMass;
            survivor.lastSplit = Math.min(first.lastSplit || now, second.lastSplit || now);
            mergedIds.add(absorbed.id);

            if (absorbed === first) break;
        }
    }

    if (mergedIds.size === 0) return;
    player.cells = cells.filter(cell => !mergedIds.has(cell.id));
    player.cells.forEach(cell => {
        cell.radius = calculateAgarPlayerCellRadius(player, cell);
    });
}
function calculateCellRadius(cellMass, playerTotalMass, cellCount, massStart = c.playerStartBalance) {
    const startMassPerCell = massStart / cellCount;
    const extraMass = Math.max(0, cellMass - startMassPerCell);
    const visualMass = cellMass + (extraMass * (c.growthBoost - 1));
    return util.massToRadius(visualMass * c.sizeMult);
}

async function rollbackJoinEconomy(pending, reason) {
    if (!pending) return;
    const { room } = pending;
    room.aiBudgetBalance = pending.aiBudgetBalance;
    room.foodPoolBalance = pending.foodPoolBalance;
    room.fundedEntryUsd = pending.fundedEntryUsd;
    room.ownerBalance = pending.ownerBalance;
    room.bots.splice(0, room.bots.length, ...pending.bots);
    room.slitherBots.splice(0, room.slitherBots.length, ...pending.slitherBots);
    room.freeTicketBotTargets = { ...pending.freeTicketBotTargets };

    if (pending.rewardFundingUsd > 0) {
        await rollbackRewardFundingUsd(pending.rewardFundingUsd);
        if (pending.rewardUserState) {
            await User.updateOne(
                { _id: pending.userId },
                { $set: pending.rewardUserState },
            ).catch(err => console.error('Join rollback reward-state restore failed:', err.message));
        }
        await Transaction.create({
            userId: pending.userId,
            type: 'game',
            amount: -(pending.rewardFundingUsd / SOL_PRICE_USD),
            currency: 'SOL',
            meta: {
                event: 'reward_pool_correction',
                correctionUsd: -pending.rewardFundingUsd,
                reason: `join_rollback:${String(reason || 'unknown').slice(0, 120)}`,
            },
            status: 'confirmed',
        }).catch(err => console.error('Join rollback correction log failed:', err.message));
    }
}

async function refundPaidJoin(pending, reason) {
    return houseWalletOperations.run(() => refundPaidJoinUnlocked(pending, reason));
}

async function refundPaidJoinUnlocked(pending, reason) {
    if (!pending || DEV_FREE_PLAY) return;
    const refundKey = `entry-refund:${String(pending.signature || '').trim()}`;
    if (!pending.signature) throw new Error('Cannot safely identify the paid entry being refunded');
    try {
        const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
            Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex'))
        );
        const existing = await Transaction.findOne({ 'meta.refundSettlementKey': refundKey });
        if (existing?.status === 'confirmed') return true;
        if (existing?.status === 'pending') return true;

        const latest = await connection.getLatestBlockhash('confirmed');
        const refundTx = new solanaWeb3.Transaction({
            feePayer: houseKeypair.publicKey,
            recentBlockhash: latest.blockhash,
        }).add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: houseKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(pending.destination),
                lamports: pending.lamports,
            })
        );
        refundTx.sign(houseKeypair);
        const signature = bs58.encode(refundTx.signature);
        const record = await Transaction.create({
            userId: pending.userId,
            type: 'withdraw',
            amount: pending.lamports / solanaWeb3.LAMPORTS_PER_SOL,
            currency: 'SOL',
            meta: {
                event: 'entry_refund',
                settlementKind: 'entry_refund',
                refundSettlementKey: refundKey,
                reason,
                originalSignature: pending.signature,
                signature,
                destination: pending.destination,
                lamports: pending.lamports,
                blockhash: latest.blockhash,
                lastValidBlockHeight: latest.lastValidBlockHeight,
                broadcastPreparedAt: new Date().toISOString(),
            },
            status: 'pending',
        });
        try {
            const submitted = await connection.sendRawTransaction(refundTx.serialize(), {
                skipPreflight: false,
                maxRetries: 3,
            });
            if (submitted !== signature) throw new Error('Entry refund signature mismatch');
            const confirmation = await connection.confirmTransaction({
                signature,
                blockhash: latest.blockhash,
                lastValidBlockHeight: latest.lastValidBlockHeight,
            }, 'confirmed');
            if (confirmation.value.err) {
                await Transaction.updateOne(
                    { _id: record._id, status: 'pending' },
                    { $set: { 'meta.lastFailure': JSON.stringify(confirmation.value.err) } },
                );
                return true;
            }
            await Transaction.updateOne({ _id: record._id, status: 'pending' }, { $set: { status: 'confirmed' } });
            return true;
        } catch (error) {
            console.warn('[Entry Refund] Awaiting reconciliation:', error.message);
            return true;
        }
    } catch (err) {
        console.error('CRITICAL: automatic paid-entry refund failed:', err.message, pending);
        return false;
    }
}

async function retryTrackedEntryRefund(record) {
    const houseKeypair = solanaWeb3.Keypair.fromSecretKey(
        Uint8Array.from(Buffer.from(HOUSE_WALLET_SECRET, 'hex')),
    );
    const destination = new solanaWeb3.PublicKey(record.meta.destination);
    const lamports = Math.max(0, Math.floor(Number(record.meta.lamports) || 0));
    if (!lamports) throw new Error('Tracked entry refund has no lamport amount');
    const [balance, latest] = await Promise.all([
        connection.getBalance(houseKeypair.publicKey),
        connection.getLatestBlockhash('confirmed'),
    ]);
    if (balance < lamports + 15_000) {
        throw new Error('House wallet needs funding before the tracked entry refund can retry');
    }
    const transaction = new solanaWeb3.Transaction({
        feePayer: houseKeypair.publicKey,
        recentBlockhash: latest.blockhash,
    }).add(solanaWeb3.SystemProgram.transfer({
        fromPubkey: houseKeypair.publicKey,
        toPubkey: destination,
        lamports,
    }));
    transaction.sign(houseKeypair);
    const signature = bs58.encode(transaction.signature);
    const claimed = await Transaction.updateOne(
        { _id: record._id, status: 'pending', 'meta.signature': record.meta.signature },
        { $set: {
            'meta.signature': signature,
            'meta.blockhash': latest.blockhash,
            'meta.lastValidBlockHeight': latest.lastValidBlockHeight,
            'meta.broadcastPreparedAt': new Date().toISOString(),
            'meta.lastFailure': null,
        }, $inc: { 'meta.retryCount': 1 } },
    );
    if (!claimed.modifiedCount) return;
    const submitted = await connection.sendRawTransaction(transaction.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
    });
    if (submitted !== signature) throw new Error('Retried entry refund signature mismatch');
    const confirmation = await connection.confirmTransaction({
        signature,
        blockhash: latest.blockhash,
        lastValidBlockHeight: latest.lastValidBlockHeight,
    }, 'confirmed');
    if (!confirmation.value.err) {
        await Transaction.updateOne(
            { _id: record._id, status: 'pending', 'meta.signature': signature },
            { $set: { status: 'confirmed', 'meta.confirmedByReconciler': true } },
        );
    }
}

async function reconcileTrackedEntryRefunds() {
    if (mongoose.connection.readyState !== 1 || DEV_FREE_PLAY || !HOUSE_WALLET_SECRET) return;
    const refunds = await Transaction.find({
        status: 'pending',
        'meta.settlementKind': 'entry_refund',
        'meta.signature': { $ne: null },
    }).sort({ createdAt: 1 }).limit(50);
    for (const refund of refunds) {
        await houseWalletOperations.run(async () => {
            const current = await Transaction.findOne({ _id: refund._id, status: 'pending' });
            if (!current) return;
            const snapshot = await getSettlementChainSnapshot(
                current.meta.signature,
                current.meta.lastValidBlockHeight,
            );
            if (!snapshot.rpcChecked && snapshot.currentBlockHeight == null) return;
            const state = classifySettlement({
                signatureStatus: snapshot.signatureStatus,
                currentBlockHeight: snapshot.currentBlockHeight,
                lastValidBlockHeight: current.meta.lastValidBlockHeight,
                updatedAt: current.meta.broadcastPreparedAt || current.createdAt,
            });
            if (state === 'confirmed') {
                await Transaction.updateOne(
                    { _id: current._id, status: 'pending' },
                    { $set: { status: 'confirmed', 'meta.confirmedByReconciler': true } },
                );
            } else if (['failed', 'expired'].includes(state)) {
                await retryTrackedEntryRefund(current);
            }
        }).catch(error => {
            console.error('[Entry Refund] Reconciliation deferred:', refund._id, error.message);
        });
    }
}
async function refundTournamentJoin(pending, reason) {
    if (!pending || DEV_FREE_PLAY || !TOURNAMENT_WALLET_SECRET) return;
    try {
        const tournamentKeypair = solanaWeb3.Keypair.fromSecretKey(
            Uint8Array.from(Buffer.from(TOURNAMENT_WALLET_SECRET, 'hex')),
        );
        const refundTx = new solanaWeb3.Transaction().add(
            solanaWeb3.SystemProgram.transfer({
                fromPubkey: tournamentKeypair.publicKey,
                toPubkey: new solanaWeb3.PublicKey(pending.destination),
                lamports: pending.lamports,
            }),
        );
        const signature = await solanaWeb3.sendAndConfirmTransaction(connection, refundTx, [tournamentKeypair]);
        await Transaction.create({
            userId: pending.userId,
            type: 'withdraw',
            amount: pending.lamports / solanaWeb3.LAMPORTS_PER_SOL,
            currency: 'SOL',
            meta: { event: 'tournament_entry_refund', reason, tournamentId: pending.tournamentId, signature },
            status: 'confirmed',
        });
    } catch (err) {
        console.error('CRITICAL: tournament entry refund failed:', err.message, pending);
    }
}

io.on('connection', (socket) => {
    const presenceId = socket.handshake.auth?.presenceId || socket.handshake.headers['x-presence-id'] || socket.handshake.address || socket.id;
    const securitySignals = getReferralRequestSignals(socket.request, presenceId);
    touchSitePresence(socket.request, presenceId);
    const antiCheat = createAntiCheatSession({
        report: async details => {
            const userId = details.userId || socket.accountUserId || null;
            const inGameUsername = String(details.username || '').trim();
            let username = socket.accountUsername || '';
            if (!username && userId && mongoose.Types.ObjectId.isValid(String(userId))) {
                const account = await User.findById(userId).select('username').lean().catch(() => null);
                username = account?.username || '';
                if (username) socket.accountUsername = username;
            }
            return recordAdminIssue({
                ...details,
                fingerprint: `anticheat:${details.code}:${userId || socket.id}:${details.gameSessionId || details.roomId || 'session'}`,
                category: 'anticheat',
                userId,
                username: username || inGameUsername,
                context: {
                    ...(details.context || {}),
                    ...(inGameUsername && username && inGameUsername !== username ? { inGameUsername } : {}),
                },
            });
        },
    });
    const socketToken = socket.handshake.auth?.token;
    if (typeof socketToken === 'string' && socketToken.length > 0) {
        verifyAccountToken(socketToken)
            .then((decoded) => {
                if (!socket.connected || !decoded?.id) return;
                socket.accountUserId = String(decoded.id);
                socket.accountUsername = decoded.username || '';
                socket.join(accountSocketRoom(decoded.id));
                const addToSet = {};
                if (securitySignals.ipHash) addToSet.securityIpHashes = securitySignals.ipHash;
                if (securitySignals.deviceHash) addToSet.securityDeviceHashes = securitySignals.deviceHash;
                if (securitySignals.userAgentHash) addToSet.securityUserAgentHashes = securitySignals.userAgentHash;
                User.updateOne(
                    { _id: decoded.id },
                    {
                        ...(Object.keys(addToSet).length ? { $addToSet: addToSet } : {}),
                        $set: { securityLastSeenAt: new Date() },
                    },
                ).catch(error => console.error('[Security signals] Could not update account:', error.message));
            })
            .catch(() => {});
    }
    const survivInputRate = { windowStartedAt: 0, count: 0 };
    const survivSpectateRate = { windowStartedAt: 0, count: 0 };
    const socialRate = { chatWindowAt: 0, chatCount: 0, emoteWindowAt: 0, emoteCount: 0 };
    const safeViewportWidth = value => Math.max(320, Math.min(3840, Number(value) || 1920));
    const safeViewportHeight = value => Math.max(240, Math.min(2160, Number(value) || 1080));

    socket.on('joinTournamentGame', async ({ username, token, tournamentId, skinColor, skinId }) => {
        let userKey = null;
        let ownsTournamentJoinLock = false;
        let walletOperationUserId = null;
        let walletOperationId = null;
        let paidJoin = null;
        let entryRecorded = false;
        try {
            const decoded = await verifyAccountToken(token);
            let user = await User.findById(decoded.id);
            if (!user) throw new Error('User not found');
            user = await ensureUserDepositWallet(user);
            let tournament = await Tournament.findById(tournamentId);
            const now = Date.now();
            if (!tournament || tournament.status !== 'live' || new Date(tournament.endAt).getTime() <= now) {
                throw new Error('This tournament is not live');
            }
            const settings = tournamentSettings(tournament);
            const tournamentMode = settings.gameMode;
            let tournamentSkinColor = typeof skinColor === 'string' && (
                skinColor === 'random'
                || skinColor === 'random_color'
                || isFlagSkinColor(skinColor)
                || (tournamentMode === 'slither' && isSpecialSlitherSkinColor(skinColor))
                || /^#[0-9a-fA-F]{6}$/.test(skinColor)
            )
                ? skinColor
                : tournamentMode === 'slither' ? util.randomSlitherColor() : util.randomColor();
            const wantsRainbow = skinId === 'rainbow' || tournamentSkinColor === 'random';
            if (wantsRainbow && !await hasSkinAccess(user, tournamentMode, 'rainbow')) {
                throw new Error(`Rainbow for ${tournamentMode === 'slither' ? 'Slither' : 'Agar'} must be purchased in the AGAR shop first.`);
            }
            const wantsFlags = skinId === 'flags' || isFlagSkinColor(tournamentSkinColor);
            if (wantsFlags && !await hasSkinAccess(user, tournamentMode, 'flags')) {
                throw new Error('Flag Pack must be purchased in the AGAR shop first.');
            }
            const tournamentSpecialSkinId = getSpecialSlitherSkinId(skinId) || getSpecialSlitherSkinId(tournamentSkinColor);
            if (tournamentSpecialSkinId && (tournamentMode !== 'slither' || !await hasSkinAccess(user, 'slither', tournamentSpecialSkinId))) {
                throw new Error((tournamentSpecialSkinId === 'aurora' ? 'Aurora Veil' : 'Solar Eclipse') + ' must be purchased in the AGAR shop first.');
            }
            if (tournamentSpecialSkinId) tournamentSkinColor = tournamentSpecialSkinId;
            tournamentSkinColor = await resolveSignatureSkin({ mode: tournamentMode, skinId, skinColor, hasAccess: (gameMode, id) => hasSkinAccess(user, gameMode, id) }) || tournamentSkinColor;
            userKey = `tournament:${tournamentId}:${user._id}`;
            if (joiningUsers.has(userKey)) throw new Error('Tournament entry is already processing');
            joiningUsers.add(userKey);
            ownsTournamentJoinLock = true;
            walletOperationUserId = user._id.toString();
            walletOperationId = `tournament_entry:${randomBytes(16).toString('hex')}`;
            if (!await acquireWalletOperation(user._id, 'tournament_entry', walletOperationId, 180_000)) {
                throw new Error('Another wallet operation is already processing for this account.');
            }

            let room = getTournamentRoom(tournament._id);
            if (!room) room = createTournamentArenaRoom(tournament);

            const existingPlayer = room.players.find(p => p.mongoId?.toString() === user._id.toString());
            if (existingPlayer) {
                existingPlayer.id = socket.id;
                existingPlayer.disconnected = false;
                if (existingPlayer.removeTimeout) {
                    clearTimeout(existingPlayer.removeTimeout);
                    delete existingPlayer.removeTimeout;
                }
                socket.roomId = room.id;
                const participant = tournament.participants.find(p => p.userId.toString() === user._id.toString());
                applyValidatedSlitherSkin(existingPlayer, tournamentMode, tournamentSkinColor);
                socket.emit('welcome', existingPlayer, {
                    width: tournamentMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldWidth,
                    height: tournamentMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldHeight,
                    mode: tournamentMode,
                    rejoin: true,
                    entryFeeUsd: settings.entryFeeUsd,
                    solPrice: SOL_PRICE_USD,
                    tournament: true,
                    tournamentId: tournament._id.toString(),
                    tournamentName: tournament.name,
                    tournamentBalanceUsd: participant?.tournamentBalanceUsd || 0,
                    attemptsUsed: participant?.entries || 0,
                    maxAttempts: settings.maxAttempts,
                    tournamentEndAt: tournament.endAt,
                });
                return;
            }

            if (isNewGameJoinLocked()) {
                throw new Error('New game entries are temporarily locked while active matches finish.');
            }

            const activeGame = findPlayerInArena(user._id);
            if (activeGame) throw new Error('Finish or leave your active game before entering the tournament');
            const participant = tournament.participants.find(p => p.userId.toString() === user._id.toString());
            if ((participant?.entries || 0) >= settings.maxAttempts) {
                throw new Error(`You have used all ${settings.maxAttempts} tournament attempts`);
            }

            const tournamentEntrySolPriceUsd = DEV_FREE_PLAY
                ? SOL_PRICE_USD
                : await getSettlementSolPrice();
            const feeLamports = Math.round((settings.entryFeeUsd / tournamentEntrySolPriceUsd) * solanaWeb3.LAMPORTS_PER_SOL);
            if (!DEV_FREE_PLAY) {
                if (!TOURNAMENT_WALLET_ADDRESS || !TOURNAMENT_WALLET_SECRET) throw new Error('Tournament wallet not configured');
                const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
                let currentLamports;
                try {
                    currentLamports = await connection.getBalance(userPubKey);
                } catch (rpcErr) {
                    if (rpcErr.message && (rpcErr.message.includes('429') || rpcErr.message.includes('Too Many Requests'))) {
                        const fallbackConn = new solanaWeb3.Connection('https://api.mainnet-beta.solana.com', 'confirmed');
                        currentLamports = await fallbackConn.getBalance(userPubKey);
                    } else {
                        throw rpcErr;
                    }
                }
                const requiredLamports = feeLamports + 15_000 + await getSystemAccountRentLamports();
                if (currentLamports < requiredLamports) {
                    throw new Error(`Insufficient SOL for the $${settings.entryFeeUsd} tournament entry plus the Solana account reserve`);
                }
                const userKeypair = solanaWeb3.Keypair.fromSecretKey(
                    decryptWalletSecret(user.depositSecret),
                );
                const tournamentPubKey = new solanaWeb3.PublicKey(TOURNAMENT_WALLET_ADDRESS);
                const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
                const joinTx = new solanaWeb3.Transaction({ recentBlockhash: blockhash, feePayer: userPubKey }).add(
                    solanaWeb3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000_000 }),
                    solanaWeb3.SystemProgram.transfer({
                        fromPubkey: userPubKey,
                        toPubkey: tournamentPubKey,
                        lamports: feeLamports,
                    }),
                );
                const signature = await solanaWeb3.sendAndConfirmTransaction(
                    connection,
                    joinTx,
                    [userKeypair],
                    { commitment: 'confirmed', maxRetries: 3, lastValidBlockHeight },
                );
                paidJoin = {
                    userId: user._id,
                    destination: user.depositAddress,
                    lamports: feeLamports,
                    tournamentId: tournament._id.toString(),
                    signature,
                };
                // Immediately sync on-chain balance so the UI updates without
                // waiting for the background scanner to run
                try {
                    const newLamports = await getBalanceWithFallback(userPubKey);
                    user.balance = newLamports / solanaWeb3.LAMPORTS_PER_SOL;
                    await user.save();
                } catch (syncErr) {
                    console.warn('[tournament join] post-payment balance sync failed:', syncErr.message);
                }
            } else {
                const feeSol = settings.entryFeeUsd / tournamentEntrySolPriceUsd;
                user.balance = Math.max(0, user.balance - feeSol);
                await user.save();
            }

            const commonUpdate = {
                $inc: {
                    totalEntryFeesUsd: settings.entryFeeUsd,
                    totalCollectedLamports: feeLamports,
                    totalAttempts: 1,
                },
            };
            tournament = await Tournament.findOneAndUpdate(
                {
                    _id: tournament._id,
                    status: 'live',
                    endAt: { $gt: new Date() },
                    participants: { $elemMatch: { userId: user._id, entries: { $lt: settings.maxAttempts } } },
                },
                { ...commonUpdate, $inc: { ...commonUpdate.$inc, 'participants.$.entries': 1 } },
                { new: true },
            );
            if (!tournament) {
                tournament = await Tournament.findOneAndUpdate(
                    {
                        _id: tournamentId,
                        status: 'live',
                        endAt: { $gt: new Date() },
                        'participants.userId': { $ne: user._id },
                    },
                    {
                        ...commonUpdate,
                        $push: { participants: { userId: user._id, username: user.username, entries: 1 } },
                    },
                    { new: true },
                );
            }
            if (!tournament) {
                await refundTournamentJoin(paidJoin, 'tournament_entry_rejected');
                paidJoin = null;
                throw new Error(`Tournament entry closed or all ${settings.maxAttempts} attempts have been used`);
            }
            entryRecorded = true;

            const economy = getEconomy(settings.gameplayEntryFeeUsd);
            const player = tournamentMode === 'slither'
                ? createSlitherPlayer(
                    socket.id,
                    user._id,
                    username || user.username,
                    tournamentSkinColor,
                    room,
                    economy.massStartBalance,
                    settings.gameplayStartBalanceUsd,
                )
                : createAgarPlayer(
                    socket.id,
                    user._id,
                    username || user.username,
                    tournamentSkinColor,
                    room,
                    economy.massStartBalance,
                    settings.gameplayStartBalanceUsd,
                );
            player.isTournament = true;
            player.tournamentId = tournament._id.toString();
            player.tournamentEntryFeeUsd = settings.entryFeeUsd;
            player.tournamentAttempt = tournament.participants.find(p => p.userId.toString() === user._id.toString())?.entries || 1;
            room.players.push(player);
            socket.roomId = room.id;

            await Transaction.create({
                userId: user._id,
                type: 'game',
                amount: feeLamports / solanaWeb3.LAMPORTS_PER_SOL,
                currency: 'SOL',
                meta: {
                    event: 'tournament_entry',
                    reason: 'Tournament Entry',
                    tournamentId: tournament._id.toString(),
                    tournamentName: tournament.name,
                    entryFeeUsd: settings.entryFeeUsd,
                    gameMode: tournamentMode,
                    lamports: feeLamports,
                    attempt: player.tournamentAttempt,
                    signature: paidJoin?.signature || 'simulated_tournament_entry',
                    ...(DEV_FREE_PLAY ? { simulated: true } : {}),
                },
                status: 'confirmed',
            });
            paidJoin = null;

            const latestParticipant = tournament.participants.find(p => p.userId.toString() === user._id.toString());
            socket.emit('welcome', player, {
                width: tournamentMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldWidth,
                height: tournamentMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldHeight,
                mode: tournamentMode,
                rejoin: false,
                entryFeeUsd: settings.entryFeeUsd,
                solPrice: SOL_PRICE_USD,
                tournament: true,
                tournamentId: tournament._id.toString(),
                tournamentName: tournament.name,
                tournamentBalanceUsd: latestParticipant?.tournamentBalanceUsd || 0,
                attemptsUsed: latestParticipant?.entries || 1,
                maxAttempts: settings.maxAttempts,
                tournamentEndAt: tournament.endAt,
            });
        } catch (err) {
            if (paidJoin) await refundTournamentJoin(paidJoin, err.message || 'tournament_join_failed');
            if (entryRecorded) console.error('Tournament entry was recorded before a later join failure:', err);
            socket.emit('error', err.message || 'Unable to join tournament');
        } finally {
            if (walletOperationUserId && walletOperationId) {
                await releaseWalletOperation(walletOperationUserId, walletOperationId).catch(() => {});
            }
            if (ownsTournamentJoinLock) joinWaiters.finish(userKey);
        }
    });

    let nextGuestJoinAt = 0;
    socket.use(([event], next) => {
        if (!socket.guestDemoId || guestDemoEvents.has(event)) next();
        // Guest sockets never dispatch account-only game events.
    });
    async function handleGuestDemoJoin(payload) {
        const now = Date.now();
        if (now < nextGuestJoinAt) {
            socket.emit('error', 'Please wait a moment before joining again.');
            return;
        }
        nextGuestJoinAt = now + 500;
        const mode = guestDemoJoinMode(payload);
        const identity = guestDemoAuth.verify(payload?.token);
        if (!identity || !mode || socket.accountUserId || socketToken || (socket.guestDemoId && socket.guestDemoId !== identity.id)) {
            socket.emit('error', 'This guest session can only enter Free Demo. Return to the lobby to start again.');
            return;
        }
        if (guestDemoJoins.has(identity.id)) return;
        if (guestDemoJoins.size >= 32 || (!socket.guestDemoId && guestDemoSockets.size >= 180)) {
            socket.emit('error', 'Free Demo is at capacity right now. Try again shortly.');
            return;
        }
        guestDemoJoins.add(identity.id);
        try {
            if (isArenaResetting() || rewardPoolAdminResetting) throw new Error('The arena is updating. Try again shortly.');
            const socketRoom = getArenaRoomById(socket.roomId);
            if (socketRoom && !isGuestDemoRoom(socketRoom)) throw new Error('Leave your current match before playing the demo.');
            let previous;
            for (const candidate of [...rooms, ...competitiveSlitherRooms, ...survivRooms]) {
                if (!isGuestDemoRoom(candidate)) continue;
                const player = candidate.players.find(p => p[guestDemoIdentity] === identity.id);
                if (player) { previous = { room: candidate, player }; break; }
            }
            const rejoin = previous?.player.mode === mode;
            if (payload.resumeOnly && !rejoin) throw new Error('Your previous demo ended. Return to the lobby to play again.');
            if (!rejoin) requireNewArenaEntry();
            const room = rejoin ? previous.room : await getPublicFreePlayRoom(mode);
            if (!socket.connected) return;
            if (!rejoin) requireNewArenaEntry();
            if (!isGuestDemoRoom(room) || isArenaResetting() || room.isResetting || (!rejoin && isNewGameJoinLocked())) {
                throw new Error('The demo arena is temporarily unavailable.');
            }
            const entryFeeUsd = room.entryFeeUsd;
            const surviv = mode === 'surviv';
            const competitive = mode === 'competitive-slither';
            const normalSlither = mode === 'slither';
            const worldSize = surviv ? SURVIV.worldHalf * 2 : competitive ? COMPETITIVE_SLITHER.worldHalf * 2 : SLITHER.worldHalf * 2;
            let player = rejoin ? previous.player : null;
            if (!player) {
                if (room.players.filter(p => p[guestDemoIdentity] && p.mode === mode).length >= 60) {
                    throw new Error('This demo is full right now. Try another game or wait a moment.');
                }
                const economy = getEconomy(entryFeeUsd);
                const color = util.randomSlitherColor();
                player = surviv
                    ? createSurvivPlayer(socket.id, null, identity.nickname, color, room)
                    : competitive
                        ? createCompetitiveSlitherPlayer(socket.id, null, identity.nickname, color, room)
                        : normalSlither
                            ? createSlitherPlayer(socket.id, null, identity.nickname, color, room, economy.massStartBalance, economy.playerStartBalance)
                            : createAgarPlayer(socket.id, null, identity.nickname, null, room, economy.massStartBalance, economy.playerStartBalance);
                player[guestDemoIdentity] = identity.id;
                player.personalFreePlay = true;
                player.gameSessionId = randomBytes(12).toString('hex');
                if (surviv) {
                    fundSurvivEntry(room, player, getSurvivJoinLootFunding(entryFeeUsd, { freePlay: true }));
                } else if (!competitive) {
                    const split = getJoinPoolSplit(entryFeeUsd, countHumansInMode(room, mode) + 1);
                    const golden = getGoldenBlobValue(entryFeeUsd);
                    room.foodPoolBalance += Math.max(0, split.food + split.ai - golden);
                    if (normalSlither) spawnGoldenSlitherBlob(room, golden);
                    else spawnGoldenAgarBlob(room, golden);
                }
                if (previous) {
                    const oldSocket = io.sockets.sockets.get(previous.player.id);
                    if (oldSocket?.id !== socket.id) oldSocket?.emit('forcedDisconnect');
                    if (previous.player.removeTimeout) clearTimeout(previous.player.removeTimeout);
                    if (previous.player.mode === 'slither') flushSlitherBoostReserve(previous.room, previous.player);
                    previous.room.players = previous.room.players.filter(p => p !== previous.player);
                }
                room.players.push(player);
            } else {
                const oldSocket = io.sockets.sockets.get(player.id);
                if (oldSocket?.id !== socket.id) oldSocket?.emit('forcedDisconnect');
                if (player.removeTimeout) clearTimeout(player.removeTimeout);
                delete player.removeTimeout;
                player.id = socket.id;
                player.disconnected = false;
            }
            if (room.spectators) room.spectators = room.spectators.filter(s => s.id !== socket.id);
            if (room.agarSpectators) room.agarSpectators = room.agarSpectators.filter(s => s.id !== socket.id);
            if (competitive) removeCompetitiveSpectator(room, socket.id);
            if (surviv) removeSurvivSpectator(room, socket.id);
            socket.roomId = room.id;
            socket.guestDemoId = identity.id;
            guestDemoSockets.add(socket.id);
            socket.emit('welcome', player, {
                mode, entryFeeUsd, rejoin, guestDemo: true, freeDemo: true, surviv,
                competitiveSlither: competitive, circularMap: competitive, solPrice: SOL_PRICE_USD,
                width: mode === 'agar' ? c.worldWidth : worldSize,
                height: mode === 'agar' ? c.worldHeight : worldSize,
                ...(surviv ? { zone: getSurvivZone(room.startTime + c.roomDuration) } : {}),
            });
        } catch (error) {
            socket.emit('error', error.message || 'Unable to join the demo.');
        } finally {
            guestDemoJoins.delete(identity.id);
        }
    }

    async function handleJoinGame(payload) {
        if (guestDemoAuth.recognizes(payload?.token)) return handleGuestDemoJoin(payload);
        if (socket.guestDemoId) return socket.emit('error', 'Reconnect with your account to enter a paid match.');
        const { username, token, mode, entryFeeUsd: rawEntryFee, skinColor, skinId, useFreeTicket, adminFreeSurvivEntry, publicFreeMode, resumeOnly } = payload || {};
        if (rewardPoolAdminResetting) {
            socket.emit('error', 'Reward pool maintenance is in progress. Try again shortly.');
            return;
        }
        let userKey = null;
        let ownsJoinLock = false;
        let walletOperationId = null;
        let pendingPaidJoin = null;
        let pendingTicketUserId = null;
        let pendingTicketTransactionId = null;
        let pendingJoinEconomy = null;
        const joinStartedAt = Date.now();
        const joinStages = [];
        const reportJoinProgress = (message) => {
            const elapsedMs = Date.now() - joinStartedAt;
            joinStages.push({ message, elapsedMs });
            socket.emit('joinProgress', { message, elapsedMs });
        };
        try {
            if (mode === 'br-agar' || mode === 'br-slither' || mode === 'br-surviv') {
                socket.emit('error', 'Use the Battle Royale queue to join.');
                return;
            }
            let validatedSkinColor = null;
            if (skinColor && typeof skinColor === 'string' && (skinColor === 'random' || skinColor === 'random_color' || isFlagSkinColor(skinColor) || isSpecialSlitherSkinColor(skinColor) || /^#[0-9a-fA-F]{6}$/.test(skinColor))) {
                validatedSkinColor = skinColor;
            }
            reportJoinProgress('Checking your account…');
            const decoded = await verifyAccountToken(token, { includeUser: true });
            let user = decoded.account;
            if (!user) {
                socket.emit('error', 'Account not found — please log in again.');
                return;
            }
            const entitlementMode = mode === 'competitive-slither' || mode === 'slither'
                ? 'slither'
                : mode === 'agar'
                    ? 'agar'
                    : null;
            if (!entitlementMode && isFlagSkinColor(validatedSkinColor)) validatedSkinColor = null;
            if (entitlementMode !== 'slither' && isSpecialSlitherSkinColor(validatedSkinColor)) validatedSkinColor = null;
            const wantsRainbow = skinId === 'rainbow' || (skinColor === 'random' && entitlementMode);
            if (wantsRainbow && !await hasSkinAccess(user, entitlementMode, 'rainbow')) {
                socket.emit('error', 'Rainbow for ' + (entitlementMode === 'slither' ? 'Slither' : 'Agar') + ' must be purchased in the AGAR shop first.');
                return;
            }
            const wantsFlags = skinId === 'flags' || isFlagSkinColor(validatedSkinColor);
            if (wantsFlags && (!entitlementMode || !await hasSkinAccess(user, entitlementMode, 'flags'))) {
                socket.emit('error', 'Flag Pack must be purchased in the AGAR shop first.');
                return;
            }
            const specialSlitherSkinId = getSpecialSlitherSkinId(skinId) || getSpecialSlitherSkinId(validatedSkinColor);
            if (specialSlitherSkinId && (entitlementMode !== 'slither' || !await hasSkinAccess(user, 'slither', specialSlitherSkinId))) {
                socket.emit('error', (specialSlitherSkinId === 'aurora' ? 'Aurora Veil' : 'Solar Eclipse') + ' must be purchased in the AGAR shop first.');
                return;
            }
            if (specialSlitherSkinId) validatedSkinColor = specialSlitherSkinId;
            validatedSkinColor = await resolveSignatureSkin({ mode, skinId, skinColor, hasAccess: (gameMode, id) => hasSkinAccess(user, gameMode, id) }) || validatedSkinColor;
            if (user.rewardsDisabled && useFreeTicket) {
                socket.emit('error', 'Rewards have been disabled by an administrator.');
                return;
            }
            user = await ensureUserDepositWallet(user);
            reportJoinProgress('Preparing your arena entry…');
            const personalFreePlayContext = await getPersonalFreePlayContext(user);
            const personalFreePlay = personalFreePlayContext.enabled;
            const publicFreePlay = publicFreeMode === true;
            const sessionFreePlay = personalFreePlay || publicFreePlay;
            const freePlay = DEV_FREE_PLAY || sessionFreePlay;
            const isAdminAccount = isAdminUserRecord(user);
            const useAdminFreeSurvivEntry = mode === 'surviv'
                && adminFreeSurvivEntry === true
                && isAdminAccount
                && !sessionFreePlay;


            if (isPlayerInBR(user._id.toString())) {
                socket.emit('error', 'Leave your Battle Royale queue or finish your match first.');
                return;
            }

            if (isArenaResetting()) {
                socket.emit('error', 'The arena is currently resetting. Please wait a moment.');
                return;
            }

            userKey = user._id.toString();
            if (joiningUsers.has(userKey)) {
                reportJoinProgress('Your entry is still processing. Reconnecting when it is ready…');
                if (!await joinWaiters.wait(userKey)) {
                    socket.emit('error', 'Your previous entry is still processing. Wait a moment before rejoining.');
                    return;
                }
                if (socket.connected) return await handleJoinGame({ ...payload, resumeOnly: true });
                return;
            }
            if (resumeOnly && !findPlayerInArena(userKey)) {
                socket.emit('error', 'The previous entry did not produce an active match. Please return to the lobby and try again.');
                return;
            }
            joiningUsers.add(userKey);
            ownsJoinLock = true;
            walletOperationId = `game_entry:${randomBytes(16).toString('hex')}`;
            if (!await acquireWalletOperation(user._id, 'game_entry', walletOperationId, 180_000)) {
                throw new Error('Another wallet operation is already processing for this account.');
            }

            // ── Competitive Slither ($1 / $2 / $5 separate pools) ──
            if (mode === 'competitive-slither') {
                const entryFeeUsd = sessionFreePlay
                    ? getPublicFreePlayEntryFee('competitive-slither')
                    : normalizeCompetitiveEntryFee(rawEntryFee);
                const existing = findPlayerInArena(userKey);
                if (existing) {
                    if (!existing.room.isCompetitiveSlither) {
                        socket.emit('error', 'You have an active game in another mode. Finish or cash out first.');
                        return;
                    }
                    if (existing.room.entryFeeUsd !== entryFeeUsd) {
                        socket.emit('error', `You have an active $${existing.room.entryFeeUsd} Competitive Slither game. Rejoin that stake tier first.`);
                        return;
                    }
                }

                const existingPlayer = existing?.player ?? null;
                requireResumeTarget(resumeOnly, existingPlayer);
                if (!existingPlayer) requireNewArenaEntry();
                const room = existing?.room ?? (sessionFreePlay
                    ? await getPublicFreePlayRoom('competitive-slither')
                    : getCompetitiveSlitherRoom(entryFeeUsd));
                removeCompetitiveSpectatorsForUser(room, userKey);
                if (existingPlayer) {
                    const oldSocketId = existingPlayer.id;
                    const oldSocket = io.sockets.sockets.get(oldSocketId);
                    if (oldSocket?.connected && oldSocket.id !== socket.id) {
                        oldSocket.emit('forcedDisconnect');
                    }
                    if (existingPlayer.removeTimeout) {
                        clearTimeout(existingPlayer.removeTimeout);
                        delete existingPlayer.removeTimeout;
                    }
                    existingPlayer.id = socket.id;
                    existingPlayer.disconnected = false;
                    socket.roomId = room.id;
                    let remaining = 0;
                    if (existingPlayer.isCashingOut && existingPlayer.cashOutEndTime) {
                        remaining = Math.max(0, Math.ceil((existingPlayer.cashOutEndTime - Date.now()) / 1000));
                    }
                    applyValidatedSlitherSkin(existingPlayer, 'competitive-slither', validatedSkinColor);
                    socket.emit('welcome', existingPlayer, {
                        width: COMPETITIVE_SLITHER.worldHalf * 2,
                        height: COMPETITIVE_SLITHER.worldHalf * 2,
                        cashOutRemaining: remaining,
                        mode: 'competitive-slither',
                        rejoin: true,
                        entryFeeUsd: existingPlayer.entryFeeUsd ?? room.entryFeeUsd,
                        solPrice: SOL_PRICE_USD,
                        competitiveSlither: true,
                        circularMap: true,
                        zone: getCompetitiveZone(room.startTime + c.roomDuration),
                    });
                    if (existingPlayer.cashoutSettling) socket.emit('cashOutProcessing');
                    return;
                }

                let entryEpoch = requireNewArenaEntry();
                const entrySolPriceUsd = freePlay ? SOL_PRICE_USD : await getSettlementSolPrice();
                const entryFeeInSol = entryFeeUsd / entrySolPriceUsd;

                if (!freePlay) {
                    reportJoinProgress('Checking your SOL balance…');
                    const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
                    const feeLamports = Math.round(entryFeeInSol * solanaWeb3.LAMPORTS_PER_SOL);
                    const [currentLamports, rentLamports, entryBlockhash] = await Promise.all([
                        connection.getBalance(userPubKey),
                        getSystemAccountRentLamports(),
                        connection.getLatestBlockhash('confirmed'),
                    ]);
                    const requiredLamports = feeLamports + 15000 + rentLamports;
                    if (currentLamports < requiredLamports) {
                        socket.emit('error', `Insufficient SOL for $${entryFeeUsd} entry plus the Solana account reserve. Deposit a little extra SOL and try again.`);
                        return;
                    }
                    entryEpoch = requireNewArenaEntry();
                    try {
                        reportJoinProgress('Confirming your entry on Solana…');
                        const userKeypair = solanaWeb3.Keypair.fromSecretKey(decryptWalletSecret(user.depositSecret));
                        const housePubKey = new solanaWeb3.PublicKey(HOUSE_WALLET_ADDRESS);
                        const { blockhash, lastValidBlockHeight } = entryBlockhash;
                        const joinTx = new solanaWeb3.Transaction({
                            recentBlockhash: blockhash,
                            feePayer: userPubKey,
                        }).add(
                            solanaWeb3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000000 }),
                            solanaWeb3.SystemProgram.transfer({
                                fromPubkey: userPubKey,
                                toPubkey: housePubKey,
                                lamports: feeLamports,
                            })
                        );
                        const sig = await sendAndConfirmEntryTransaction(
                            connection,
                            joinTx,
                            [userKeypair],
                            { commitment: 'confirmed', maxRetries: 3, lastValidBlockHeight }
                        );
                        pendingPaidJoin = { userId: user._id, destination: user.depositAddress, lamports: feeLamports, signature: sig };
                        reportJoinProgress('Preparing the Slither arena…');
                        console.log(`🎟️ Competitive Slither Entry: ${user.username} paid $${entryFeeUsd}. Sig: ${sig}`);
                    } catch (txErr) {
                        await logSolanaTransactionError('Competitive join transaction failed:', txErr);
                        socket.emit('error', 'Blockchain transfer failed. Please try again.');
                        return;
                    }
                } else {
                    entryEpoch = requireNewArenaEntry();
                    if (DEV_FREE_PLAY) {
                        user.balance = Math.max(0, user.balance - entryFeeInSol);
                        await user.save();
                    }
                    console.log(`🎮 [FREE PLAY] ${user.username} joined Competitive Slither (simulated $${entryFeeUsd} entry)`);
                }

                await Transaction.create({
                    userId: user._id,
                    type: 'game',
                    amount: entryFeeInSol,
                    meta: {
                        event: 'join',
                        roomId: room.id,
                        entryFeeUsd,
                        mode: 'competitive-slither',
                        ...(freePlay ? { simulated: true } : {}),
                    },
                    excludedFromReports: sessionFreePlay,
                    status: 'confirmed',
                });

                requireSameArenaSession(entryEpoch);
                socket.roomId = room.id;
                const newPlayer = createCompetitiveSlitherPlayer(
                    socket.id,
                    user._id,
                    username || user.username,
                    validatedSkinColor === 'random_color' ? util.randomSlitherColor() : (validatedSkinColor || util.randomSlitherColor()),
                    room,
                );

                const raced = room.players.find(p => p.mongoId?.toString() === userKey);
                if (raced) {
                    if (pendingPaidJoin) {
                        await refundPaidJoin(pendingPaidJoin, 'duplicate_join_race');
                        pendingPaidJoin = null;
                    }
                    raced.id = socket.id;
                    raced.disconnected = false;
                    applyValidatedSlitherSkin(raced, 'competitive-slither', validatedSkinColor);
                    socket.emit('welcome', raced, {
                        width: COMPETITIVE_SLITHER.worldHalf * 2,
                        height: COMPETITIVE_SLITHER.worldHalf * 2,
                        mode: 'competitive-slither',
                        rejoin: true,
                        entryFeeUsd,
                        solPrice: SOL_PRICE_USD,
                        competitiveSlither: true,
                        circularMap: true,
                        zone: getCompetitiveZone(room.startTime + c.roomDuration),
                    });
                    return;
                }

                newPlayer.personalFreePlay = sessionFreePlay;

                room.players.push(newPlayer);
                pendingPaidJoin = null;
                syncCompetitiveSlitherFood(room, room.players.length);

                socket.emit('welcome', newPlayer, {
                    width: COMPETITIVE_SLITHER.worldHalf * 2,
                    height: COMPETITIVE_SLITHER.worldHalf * 2,
                    mode: 'competitive-slither',
                    rejoin: false,
                    paidEntry: !freePlay,
                    entryFeeUsd,
                    solPrice: SOL_PRICE_USD,
                    competitiveSlither: true,
                    circularMap: true,
                    zone: getCompetitiveZone(room.startTime + c.roomDuration),
                });
                return;
            }

            // ── Surviv ($5 pool) ──
            if (mode === 'surviv') {
                const entryFeeUsd = sessionFreePlay
                    ? getPublicFreePlayEntryFee('surviv')
                    : normalizeSurvivEntryFee(rawEntryFee);
                const room = useAdminFreeSurvivEntry
                    ? getSurvivRoom(entryFeeUsd)
                    : sessionFreePlay
                    ? await getPublicFreePlayRoom('surviv')
                    : getSurvivRoom(entryFeeUsd);
                removeSurvivSpectator(room, socket.id);
                const existing = findPlayerInArena(userKey);
                if (existing) {
                    if (!existing.room.isSurviv) {
                        socket.emit('error', 'You have an active game in another mode. Finish or cash out first.');
                        return;
                    }
                }

                const existingPlayer = existing?.player ?? null;
                requireResumeTarget(resumeOnly, existingPlayer);
                if (existingPlayer) {
                    const activeRoom = existing.room;
                    const oldSocketId = existingPlayer.id;
                    const oldSocket = io.sockets.sockets.get(oldSocketId);
                    if (oldSocket?.connected && oldSocket.id !== socket.id) {
                        oldSocket.emit('forcedDisconnect');
                    }
                    if (existingPlayer.removeTimeout) {
                        clearTimeout(existingPlayer.removeTimeout);
                        delete existingPlayer.removeTimeout;
                    }
                    removeSurvivSpectator(activeRoom, oldSocketId);
                    removeSurvivSpectator(activeRoom, socket.id);
                    existingPlayer.id = socket.id;
                    existingPlayer.disconnected = false;
                    delete existingPlayer.disconnectedAt;
                    socket.roomId = activeRoom.id;
                    let remaining = 0;
                    if (existingPlayer.isCashingOut && existingPlayer.cashOutEndTime) {
                        remaining = Math.max(0, Math.ceil((existingPlayer.cashOutEndTime - Date.now()) / 1000));
                    }
                    socket.emit('welcome', existingPlayer, {
                        width: SURVIV.worldHalf * 2,
                        height: SURVIV.worldHalf * 2,
                        cashOutRemaining: remaining,
                        mode: 'surviv',
                        rejoin: true,
                        entryFeeUsd: existingPlayer.entryFeeUsd ?? activeRoom.entryFeeUsd,
                        adminFreeSurvivEntry: !!existingPlayer.adminFreeSurvivEntry,
                        solPrice: SOL_PRICE_USD,
                        surviv: true,
                        zone: getSurvivZone(activeRoom.startTime + c.roomDuration),
                    });
                    if (existingPlayer.cashoutSettling) socket.emit('cashOutProcessing');
                    return;
                }

                let entryEpoch = requireNewArenaEntry();
                const entrySolPriceUsd = (freePlay || useAdminFreeSurvivEntry)
                    ? SOL_PRICE_USD
                    : await getSettlementSolPrice();
                const entryFeeInSol = entryFeeUsd / entrySolPriceUsd;

                if (!freePlay && !useAdminFreeSurvivEntry) {
                    reportJoinProgress('Checking your SOL balance…');
                    const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
                    const feeLamports = Math.round(entryFeeInSol * solanaWeb3.LAMPORTS_PER_SOL);
                    const [currentLamports, rentLamports, entryBlockhash] = await Promise.all([
                        connection.getBalance(userPubKey),
                        getSystemAccountRentLamports(),
                        connection.getLatestBlockhash('confirmed'),
                    ]);
                    const requiredLamports = feeLamports + 15000 + rentLamports;
                    if (currentLamports < requiredLamports) {
                        socket.emit('error', `Insufficient SOL for $${entryFeeUsd} entry plus the Solana account reserve. Deposit a little extra SOL and try again.`);
                        return;
                    }
                    entryEpoch = requireNewArenaEntry();
                    try {
                        reportJoinProgress('Confirming your entry on Solana…');
                        const userKeypair = solanaWeb3.Keypair.fromSecretKey(decryptWalletSecret(user.depositSecret));
                        const housePubKey = new solanaWeb3.PublicKey(HOUSE_WALLET_ADDRESS);
                        const { blockhash, lastValidBlockHeight } = entryBlockhash;
                        const joinTx = new solanaWeb3.Transaction({
                            recentBlockhash: blockhash,
                            feePayer: userPubKey,
                        }).add(
                            solanaWeb3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000000 }),
                            solanaWeb3.SystemProgram.transfer({
                                fromPubkey: userPubKey,
                                toPubkey: housePubKey,
                                lamports: feeLamports,
                            })
                        );
                        const sig = await sendAndConfirmEntryTransaction(
                            connection,
                            joinTx,
                            [userKeypair],
                            { commitment: 'confirmed', maxRetries: 3, lastValidBlockHeight }
                        );
                        pendingPaidJoin = { userId: user._id, destination: user.depositAddress, lamports: feeLamports, signature: sig };
                        reportJoinProgress('Preparing the Surviv arena…');
                        console.log(`🎟️ Surviv Entry: ${user.username} paid $${entryFeeUsd}. Sig: ${sig}`);
                    } catch (txErr) {
                        await logSolanaTransactionError('Surviv join transaction failed:', txErr);
                        socket.emit('error', 'Blockchain transfer failed. Please try again.');
                        return;
                    }
                } else if (useAdminFreeSurvivEntry) {
                    entryEpoch = requireNewArenaEntry();
                    console.log(`ADMIN FREE SURVIV: ${user.username} joined public $${entryFeeUsd} Surviv with $0 funding`);
                } else {
                    entryEpoch = requireNewArenaEntry();
                    if (DEV_FREE_PLAY) {
                        user.balance = Math.max(0, user.balance - entryFeeInSol);
                        await user.save();
                    }
                    console.log(`🎮 [FREE PLAY] ${user.username} joined Surviv (simulated $${entryFeeUsd} entry)`);
                }

                await Transaction.create({
                    userId: user._id,
                    type: 'game',
                    amount: useAdminFreeSurvivEntry ? 0 : entryFeeInSol,
                    meta: {
                        event: 'join',
                        roomId: room.id,
                        entryFeeUsd,
                        mode: 'surviv',
                        ...(useAdminFreeSurvivEntry ? { adminFreeEntry: true, fundedEntryUsd: 0, simulated: true } : {}),
                        ...(freePlay ? { simulated: true } : {}),
                    },
                    excludedFromReports: sessionFreePlay || useAdminFreeSurvivEntry,
                    status: 'confirmed',
                });

                socket.roomId = room.id;
                const survivSkinColor = (validatedSkinColor === 'random' || validatedSkinColor === 'random_color')
                    // Surviv's canvas renderer expects a CSS color string. randomColor()
                    // returns an Agar-style { fill, border } object, which Canvas ignores.
                    ? util.randomSlitherColor()
                    : (validatedSkinColor || util.randomSlitherColor());
                requireSameArenaSession(entryEpoch);
                const newPlayer = createSurvivPlayer(
                    socket.id,
                    user._id,
                    username || user.username,
                    survivSkinColor,
                    room,
                );

                const raced = room.players.find(p => p.mongoId?.toString() === userKey);
                if (raced) {
                    if (pendingPaidJoin) {
                        await refundPaidJoin(pendingPaidJoin, 'duplicate_join_race');
                        pendingPaidJoin = null;
                    }
                    raced.id = socket.id;
                    raced.disconnected = false;
                    socket.emit('welcome', raced, {
                        width: SURVIV.worldHalf * 2,
                        height: SURVIV.worldHalf * 2,
                        mode: 'surviv',
                        rejoin: true,
                        entryFeeUsd,
                        adminFreeSurvivEntry: !!raced.adminFreeSurvivEntry,
                        solPrice: SOL_PRICE_USD,
                        surviv: true,
                        zone: getSurvivZone(room.startTime + c.roomDuration),
                    });
                    return;
                }

                const joinLootFunding = getSurvivJoinLootFunding(entryFeeUsd, {
                    adminFreeEntry: useAdminFreeSurvivEntry,
                    freePlay,
                });
                fundSurvivEntry(room, newPlayer, joinLootFunding);
                if (!freePlay && !useAdminFreeSurvivEntry) {
                    room.fundedEntryUsd = (Number(room.fundedEntryUsd) || 0) + joinLootFunding;
                }
                const ownerContribution = getSurvivEconomy(entryFeeUsd).entryOwnerCutUsd;
                if (!freePlay && !useAdminFreeSurvivEntry && ownerContribution > 0) {
                    Transaction.create({
                        userId: user._id,
                        type: 'game',
                        amount: ownerContribution / SOL_PRICE_USD,
                        meta: {
                            event: 'owner_vault_contribution',
                            entryFeeUsd,
                            contributionUsd: ownerContribution,
                            roomId: room.id,
                            mode: 'surviv',
                        },
                        status: 'confirmed',
                    }).catch(err => console.error('Surviv owner vault TX log error:', err.message));
                }
                newPlayer.personalFreePlay = sessionFreePlay || useAdminFreeSurvivEntry;
                newPlayer.adminFreeSurvivEntry = useAdminFreeSurvivEntry;
                newPlayer.fundedEntryUsd = (!freePlay && !useAdminFreeSurvivEntry) ? joinLootFunding : 0;
                newPlayer.gameSessionId = randomBytes(12).toString('hex');
                room.players.push(newPlayer);
                pendingPaidJoin = null;

                socket.emit('welcome', newPlayer, {
                    width: SURVIV.worldHalf * 2,
                    height: SURVIV.worldHalf * 2,
                    mode: 'surviv',
                    rejoin: false,
                    paidEntry: !freePlay && !useAdminFreeSurvivEntry,
                    entryFeeUsd,
                    adminFreeSurvivEntry: useAdminFreeSurvivEntry,
                    solPrice: SOL_PRICE_USD,
                    surviv: true,
                    zone: getSurvivZone(room.startTime + c.roomDuration),
                });
                return;
            }

            const entryFeeUsd = sessionFreePlay
                ? getPublicFreePlayEntryFee(mode)
                : normalizeEntryFee(rawEntryFee);
            const gameMode = mode === 'slither' ? 'slither' : 'agar';
            const economy = getEconomy(entryFeeUsd);

            const existing = findPlayerInArena(userKey);
            const isFreeTicketPlay = !sessionFreePlay && (!!useFreeTicket || !!(existing && existing.room.isFreeTicketRoom));
            const adminStartingBalanceOnly = isAdminAccount
                && !sessionFreePlay
                && !isFreeTicketPlay;
            const adminEntryFunding = adminStartingBalanceOnly
                ? getAdminNormalEntryFunding(entryFeeUsd)
                : null;

            if (!existing) requireNewArenaEntry();

            if (isFreeTicketPlay && !existing) {
                // First time joining with a free ticket
                if (!user.freeTicketChallengeCompleted) {
                    throw new Error('Complete one Normal game before using your free ticket. Slither Arena does not count.');
                }
                if (!user.hasFreeTicket || user.freeTicketUsed) {
                    throw new Error('You do not have an active free ticket or it has already been used.');
                }
                if (entryFeeUsd !== 5) {
                    throw new Error('Free ticket is only valid for $5 games.');
                }
                if (gameMode !== 'agar' && gameMode !== 'slither') {
                    throw new Error('Free ticket is only valid for Agar or Slither normal games.');
                }
            }

            if (existing && existing.room.isCompetitiveSlither) {
                socket.emit('error', 'You have an active Competitive Slither game. Rejoin or cash out first.');
                return;
            }
            if (existing && existing.room.isSurviv) {
                socket.emit('error', 'You have an active Surviv game. Rejoin or cash out first.');
                return;
            }
            if (existing && existing.room.entryFeeUsd !== entryFeeUsd) {
                socket.emit('error', `You have an active $${existing.room.entryFeeUsd} game. Rejoin that stake tier first.`);
                return;
            }
            const existingMode = existing?.player?.mode || null;
            const switchingNormalMode = existing?.room && existingMode && existingMode !== gameMode;
            const gameSessionId = existing?.player?.gameSessionId || randomBytes(12).toString('hex');

            const room = existing?.room ?? (sessionFreePlay
                ? await getPublicFreePlayRoom(gameMode)
                : (isFreeTicketPlay ? rooms.find(r => r.id === 'arena-free-ticket') : getRoomForEntry(entryFeeUsd)));
            const existingPlayer = switchingNormalMode ? null : (existing?.player ?? null);
            requireResumeTarget(resumeOnly, existingPlayer);
            const switchedDollarBalance = switchingNormalMode
                ? (existing.player.dollarBalance ?? existing.player.balance ?? null)
                : null;

            if (existingPlayer) {
                const oldSocketId = existingPlayer.id;
                const oldSocket = io.sockets.sockets.get(oldSocketId);
                if (oldSocket?.connected && oldSocket.id !== socket.id) {
                    console.log(`♻️ User ${user.username} rejoining — replacing live socket ${oldSocketId}`);
                    oldSocket.emit('forcedDisconnect');
                } else {
                    console.log(`♻️ User ${user.username} rejoining session (${existingPlayer.disconnected ? 'was disconnected' : 'same tab'})`);
                }

                if (existingPlayer.removeTimeout) {
                    clearTimeout(existingPlayer.removeTimeout);
                    delete existingPlayer.removeTimeout;
                }

                existingPlayer.id = socket.id;
                existingPlayer.disconnected = false;
                socket.roomId = room.id;
                let remaining = 0;
                if (existingPlayer.isCashingOut && existingPlayer.cashOutEndTime) {
                    remaining = Math.max(0, Math.ceil((existingPlayer.cashOutEndTime - Date.now()) / 1000));
                }
                const rejoinMode = existingPlayer.mode || 'agar';
                applyValidatedSlitherSkin(existingPlayer, rejoinMode, validatedSkinColor);
                socket.emit('welcome', existingPlayer, {
                    width: rejoinMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldWidth,
                    height: rejoinMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldHeight,
                    cashOutRemaining: remaining,
                    mode: rejoinMode,
                    rejoin: true,
                    entryFeeUsd: existingPlayer.entryFeeUsd ?? DEFAULT_ENTRY_FEE,
                    solPrice: SOL_PRICE_USD,
                });
                if (existingPlayer.cashoutSettling) socket.emit('cashOutProcessing');
                return;
            }

            // FINANCIAL: Check SOL balance for entry fee
            let entryEpoch = requireNewArenaEntry();
            const entrySolPriceUsd = (!switchingNormalMode && !freePlay && !isFreeTicketPlay)
                ? await getSettlementSolPrice()
                : SOL_PRICE_USD;
            const paidEntryUsd = adminEntryFunding?.paidEntryUsd ?? entryFeeUsd;
            const entryFeeInSol = paidEntryUsd / entrySolPriceUsd;

            if (!switchingNormalMode && !freePlay && !isFreeTicketPlay) {
                // 1. Kontrollera on-chain balans direkt innan start
                reportJoinProgress('Checking your SOL balance…');
                const userPubKey = new solanaWeb3.PublicKey(user.depositAddress);
                const feeLamports = Math.round(entryFeeInSol * solanaWeb3.LAMPORTS_PER_SOL);

                const [currentLamports, rentLamports, entryBlockhash] = await Promise.all([
                    connection.getBalance(userPubKey),
                    getSystemAccountRentLamports(),
                    connection.getLatestBlockhash('confirmed'),
                ]);
                entryEpoch = requireNewArenaEntry();
                const requiredLamports = feeLamports + 15000 + rentLamports;
                if (currentLamports < requiredLamports) {
                    socket.emit('error', `Insufficient SOL for $${paidEntryUsd.toFixed(2)}${adminStartingBalanceOnly ? ' admin starting balance' : ` entry`} plus the Solana account reserve. Deposit a little extra SOL and try again.`);
                    return;
                }

                // 2. Utför on-chain transfer: Deposit Address -> House Wallet
                try {
                    reportJoinProgress('Confirming your entry on Solana…');
                    const userKeypair = solanaWeb3.Keypair.fromSecretKey(decryptWalletSecret(user.depositSecret));
                    const housePubKey = new solanaWeb3.PublicKey(HOUSE_WALLET_ADDRESS);
                    const { blockhash, lastValidBlockHeight } = entryBlockhash;
                    const joinTx = new solanaWeb3.Transaction({
                        recentBlockhash: blockhash,
                        feePayer: userPubKey,
                    }).add(
                        solanaWeb3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000000 }),
                        solanaWeb3.SystemProgram.transfer({
                            fromPubkey: userPubKey,
                            toPubkey: housePubKey,
                            lamports: feeLamports,
                        })
                    );
                    const sig = await sendAndConfirmEntryTransaction(
                        connection,
                        joinTx,
                        [userKeypair],
                        { commitment: 'confirmed', maxRetries: 3, lastValidBlockHeight }
                    );
                    pendingPaidJoin = { userId: user._id, destination: user.depositAddress, lamports: feeLamports, signature: sig };
                    reportJoinProgress(`Preparing the ${gameMode === 'slither' ? 'Slither' : 'Agar'} arena…`);
                    console.log(`🎟️ Arena Entry: ${user.username} paid $${paidEntryUsd.toFixed(2)}${adminStartingBalanceOnly ? ' (admin starting balance only)' : ''}. Sig: ${sig}`);
                } catch (txErr) {
                    await logSolanaTransactionError('Join transaction failed:', txErr);
                    socket.emit('error', 'Blockchain transfer failed. Please try again.');
                    return;
                }
            } else if (!switchingNormalMode) {
                if (isFreeTicketPlay) {
                    console.log(`[FREE TICKET] ${user.username} joined Slither/Agar normal $${entryFeeUsd} match using free ticket.`);
                } else {
                    if (DEV_FREE_PLAY) {
                        user.balance = Math.max(0, user.balance - entryFeeInSol);
                        await user.save();
                    }
                    console.log(`[FREE PLAY] ${user.username} joined (simulated $${entryFeeUsd} entry)`);
                }
            }

            // Log Join
            requireSameArenaSession(entryEpoch);
            if (isFreeTicketPlay || switchingNormalMode) requireNewArenaEntry();
            if (!switchingNormalMode) {
                if (isFreeTicketPlay) {
                    // Atomically consume the ticket across every server instance.
                    const consumedTicket = await User.findOneAndUpdate(
                        { _id: user._id, freeTicketChallengeCompleted: true, hasFreeTicket: true, freeTicketUsed: { $ne: true }, rewardsDisabled: { $ne: true } },
                        { $set: { hasFreeTicket: false, freeTicketUsed: true } },
                        { new: true },
                    );
                    if (!consumedTicket) throw new Error('Free ticket is unavailable or already used.');
                    user = consumedTicket;
                    pendingTicketUserId = user._id;

                    const ticketJoinTransaction = await Transaction.create({
                        userId: user._id,
                        type: 'game',
                        amount: 0,
                        meta: {
                            event: 'free_ticket_join',
                            roomId: room.id,
                            entryFeeUsd,
                            mode: mode === 'slither' ? 'slither' : 'agar',
                            isFreeTicketPlay: true,
                            gameSessionId,
                        },
                        excludedFromReports: sessionFreePlay,
                        status: 'confirmed'
                    });
                    pendingTicketTransactionId = ticketJoinTransaction._id;

                } else {
                    await Transaction.create({
                        userId: user._id,
                        type: 'game',
                        amount: entryFeeInSol,
                        meta: {
                            event: 'join',
                            roomId: room.id,
                            entryFeeUsd,
                            paidEntryUsd,
                            mode: mode === 'slither' ? 'slither' : 'agar',
                            gameSessionId,
                            ...(adminStartingBalanceOnly ? { adminStartingBalanceOnly: true } : {}),
                            ...(freePlay ? { simulated: true } : {}),
                        },
                        excludedFromReports: sessionFreePlay,
                        status: 'confirmed'
                    });
                }
            }

            // DYNAMIC ECONOMY SPLIT (scaled to entry tier, per mode population).
            // Entry funding is only retained while finishing the one-time
            // starter reward. Recurring rewards now come from confirmed
            // cashout fees, never from the player's entry value.
            const modeHumansAfterJoin = countHumansInMode(room, gameMode) + 1;
            const goldenBlobValue = adminEntryFunding?.goldenBlobValue ?? getGoldenBlobValue(entryFeeUsd);
            let foodAlloc, aiAlloc, rewardContribution = 0, ownerContribution = 0;
            let starterFundingUsd = 0;

            if (adminStartingBalanceOnly) {
                // Admin funds only the value placed on their own character in
                // the shared paid room. No food, bot, reward, or owner entry
                // allocation is created from this reduced payment.
                foodAlloc = adminEntryFunding.food;
                aiAlloc = adminEntryFunding.ai;
            } else if (!freePlay && !isFreeTicketPlay) {
                const remainingToFund = !user.rewardsDisabled && !user.sponsoredRewardsCompleted
                    ? Math.max(0, (user.sponsoredRewardsBalance || 0) - (user.fundedRewardsUsd || 0))
                    : 0;
                if (remainingToFund > 0) {
                    const rpSplit = getRewardPoolSplit(entryFeeUsd);
                    starterFundingUsd = Math.min(rpSplit.rewardPoolContribution, remainingToFund);
                    rewardContribution = starterFundingUsd;
                    foodAlloc = rpSplit.food + (rpSplit.rewardPoolContribution - starterFundingUsd);
                    aiAlloc = rpSplit.ai;
                    ownerContribution = rpSplit.ownerVaultContribution;
                } else {
                    const stdSplit = getJoinPoolSplit(entryFeeUsd, modeHumansAfterJoin);
                    foodAlloc = stdSplit.food;
                    aiAlloc = stdSplit.ai;
                    ownerContribution = stdSplit.ownerVaultContribution;
                }
            } else {
                const stdSplit = getJoinPoolSplit(entryFeeUsd, modeHumansAfterJoin);
                const demoBots = usesDemoBots(room);
                foodAlloc = stdSplit.food + (demoBots ? stdSplit.ai : 0);
                aiAlloc = demoBots ? 0 : stdSplit.ai;
            }

            const foodToPool = Math.max(0, foodAlloc - goldenBlobValue);

            // Only fund bots up to the cap for current population; surplus → food pool
            const agarAfter = countHumansInMode(room, 'agar') + (gameMode === 'agar' ? 1 : 0);
            const slitherAfter = countHumansInMode(room, 'slither') + (gameMode === 'slither' ? 1 : 0);
            const joinBotStake = economy.botStartBalance;
            const maxAi = getTargetBots(agarAfter) * joinBotStake + getSlitherTargetBots(slitherAfter) * joinBotStake;
            const aiDeficit = Math.max(0, maxAi - room.aiBudgetBalance);
            const aiToAdd = Math.min(aiAlloc, aiDeficit);

            // Snapshot every mutable join-funded field until the player is safely in the room.
            pendingJoinEconomy = {
                room,
                userId: user._id,
                aiBudgetBalance: room.aiBudgetBalance,
                foodPoolBalance: room.foodPoolBalance,
                fundedEntryUsd: room.fundedEntryUsd,
                ownerBalance: room.ownerBalance,
                bots: [...room.bots],
                slitherBots: [...room.slitherBots],
                freeTicketBotTargets: { ...(room.freeTicketBotTargets || { agar: 0, slither: 0 }) },
                rewardFundingUsd: 0,
                rewardUserState: starterFundingUsd > 0 ? {
                    fundedRewardsUsd: Number(user.fundedRewardsUsd) || 0,
                } : null,
            };

            // Bot budget: if room already has >1 bot, only 10% of AI allocation funds bots
            const existingBotCount = gameMode === 'slither' ? room.slitherBots.length : room.bots.length;
            if (!switchingNormalMode) {
                if (isFreeTicketPlay) {
                    // Reward-funded free-ticket bots never consume the arena's AI or food balance.
                    room.foodPoolBalance += foodToPool + aiAlloc;
                } else if (existingBotCount > 1) {
                    const usableAi = aiToAdd * 0.10;
                    const overflowAi = aiToAdd - usableAi;
                    room.aiBudgetBalance += usableAi;
                    room.foodPoolBalance += foodToPool + overflowAi + (aiAlloc - aiToAdd);
                } else {
                    room.aiBudgetBalance += aiToAdd;
                    room.foodPoolBalance += foodToPool + (aiAlloc - aiToAdd);
                }
                room.fundedEntryUsd += paidEntryUsd;

                // Reward pool / owner vault contributions
                if (rewardContribution > 0) {
                    await addRewardFundingUsd(rewardContribution);
                    pendingJoinEconomy.rewardFundingUsd = rewardContribution;
                    await User.updateOne({ _id: user._id }, { $inc: { fundedRewardsUsd: starterFundingUsd } });
                    console.log(`🏆 STARTER REWARD POOL: +$${rewardContribution.toFixed(2)} from ${user.username} ($${entryFeeUsd} entry). Pool total: $${getCachedPendingRewardUsd().toFixed(2)}`);
                    Transaction.create({
                        userId: user._id,
                        type: 'game',
                        amount: rewardContribution / entrySolPriceUsd,
                        meta: {
                            event: 'reward_pool_contribution',
                            entryFeeUsd,
                            contributionUsd: rewardContribution,
                            starterFundingUsd,
                            roomId: room.id,
                            mode: gameMode,
                        },
                        excludedFromReports: sessionFreePlay,
                    status: 'confirmed',
                    }).catch(err => console.error('Reward pool TX log error:', err.message));
                }
                if (ownerContribution > 0) {
                    room.ownerBalance += ownerContribution;
                    console.log(`💼 OWNER VAULT: +$${ownerContribution.toFixed(2)} from ${user.username} ($${entryFeeUsd} entry)`);
                    Transaction.create({
                        userId: user._id,
                        type: 'game',
                        amount: ownerContribution / entrySolPriceUsd,
                        meta: {
                            event: 'owner_vault_contribution',
                            entryFeeUsd,
                            contributionUsd: ownerContribution,
                            roomId: room.id,
                            mode: gameMode,
                        },
                        excludedFromReports: sessionFreePlay,
                    status: 'confirmed',
                    }).catch(err => console.error('Owner vault TX log error:', err.message));
                }
            }

            // Free-ticket joins receive four reward-funded bots, capped at ten
            // automatic bots for the selected game mode. Rejoins returned above.
            let targetBots = isFreeTicketPlay
                ? registerFreeTicketBotJoin(room, gameMode)
                : gameMode === 'slither'
                    ? getSlitherTargetBots(modeHumansAfterJoin)
                    : getTargetBots(modeHumansAfterJoin);

            if (!usesDemoBots(room) && gameMode === 'slither') {
                targetBots += room.slitherBots.filter(b => b.adminSpawned).length;
                const botsToSpawn = isFreeTicketPlay
                    ? Math.min(4, Math.max(0, targetBots - room.slitherBots.length))
                    : getFundedBotSpawnCount({
                        targetCount: targetBots,
                        activeCount: room.slitherBots.length,
                        pendingCount: room.pendingSlitherBotSpawns,
                        aiBudget: room.aiBudgetBalance,
                        botStake: joinBotStake,
                    });
                if (botsToSpawn > 0) {
                    addSlitherBots(room, botsToSpawn, joinBotStake);
                } else if (room.slitherBots.length > targetBots) {
                    trimSlitherBots(room, targetBots);
                }
            } else if (!usesDemoBots(room)) {
                targetBots += room.bots.filter(b => b.adminSpawned).length;
                const botsToSpawn = isFreeTicketPlay
                    ? Math.min(4, Math.max(0, targetBots - room.bots.length))
                    : getFundedBotSpawnCount({
                        targetCount: targetBots,
                        activeCount: room.bots.length,
                        pendingCount: room.pendingBotSpawns,
                        aiBudget: room.aiBudgetBalance,
                        botStake: joinBotStake,
                    });
                if (botsToSpawn > 0) {
                    addBots(room, botsToSpawn, joinBotStake);
                } else if (room.bots.length > targetBots) {
                    trimAgarBots(room, targetBots);
                }
            }

            socket.roomId = room.id;
            if (room.spectators) {
                room.spectators = room.spectators.filter(s => s.id !== socket.id);
            }
            if (room.agarSpectators) {
                room.agarSpectators = room.agarSpectators.filter(s => s.id !== socket.id);
            }

            const startMass = economy.massStartBalance;
            const startDollars = switchedDollarBalance ?? economy.playerStartBalance;
            requireSameArenaSession(entryEpoch);
            let newPlayer;

            if (gameMode === 'slither') {
                newPlayer = createSlitherPlayer(
                    socket.id,
                    user._id,
                    username || user.username,
                    validatedSkinColor || util.randomSlitherColor(),
                    room,
                    startMass,
                    startDollars,
                );
                if (switchedDollarBalance != null) {
                    newPlayer.dollarBalance = switchedDollarBalance;
                    newPlayer.balance = Math.max(newPlayer.balance, getEconomy(room.entryFeeUsd).massStartBalance);
                }
                if (isFreeTicketPlay) {
                    newPlayer.isFreeTicketPlay = true;
                }
            } else {
                newPlayer = createAgarPlayer(
                    socket.id,
                    user._id,
                    username || user.username,
                    validatedSkinColor,
                    room,
                    startMass,
                    startDollars,
                );
                if (switchedDollarBalance != null) {
                    newPlayer.dollarBalance = switchedDollarBalance;
                    newPlayer.balance = switchedDollarBalance;
                }
                if (isFreeTicketPlay) {
                    newPlayer.isFreeTicketPlay = true;
                }
            }

            newPlayer.gameSessionId = gameSessionId;
            newPlayer.adminStartingBalanceOnly = adminStartingBalanceOnly;

            if (switchingNormalMode) {
                const oldPlayer = existing.player;
                if (oldPlayer.mode === 'slither') flushSlitherBoostReserve(room, oldPlayer);
                if (oldPlayer.removeTimeout) clearTimeout(oldPlayer.removeTimeout);
                const oldSocket = io.sockets.sockets.get(oldPlayer.id);
                if (oldSocket?.connected && oldSocket.id !== socket.id) oldSocket.emit('forcedDisconnect');
                room.players = room.players.filter(p => p !== oldPlayer);
                socket.emit('modeSwitched', { from: existingMode, to: gameMode });
            }
            // Race guard: another join may have completed while we awaited payment
            const raced = room.players.find(p => p.mongoId?.toString() === userKey);
            if (raced) {
                await rollbackJoinEconomy(pendingJoinEconomy, 'duplicate_join_race');
                pendingJoinEconomy = null;
                if (pendingPaidJoin) {
                    await refundPaidJoin(pendingPaidJoin, 'duplicate_join_race');
                    pendingPaidJoin = null;
                }
                if (pendingTicketUserId) {
                    await User.updateOne(
                        { _id: pendingTicketUserId, freeTicketUsed: true, hasFreeTicket: false },
                        { $set: { freeTicketUsed: false, hasFreeTicket: true } },
                    );
                    if (pendingTicketTransactionId) {
                        await Transaction.updateOne(
                            { _id: pendingTicketTransactionId, status: 'confirmed' },
                            { $set: {
                                status: 'failed',
                                'meta.failureReason': 'duplicate_join_race',
                                'meta.failedAt': new Date().toISOString(),
                            } },
                        );
                    }
                    pendingTicketUserId = null;
                    pendingTicketTransactionId = null;
                }
                raced.id = socket.id;
                raced.disconnected = false;
                socket.roomId = room.id;
                if (raced.removeTimeout) {
                    clearTimeout(raced.removeTimeout);
                    delete raced.removeTimeout;
                }
                const racedMode = raced.mode || 'agar';
                applyValidatedSlitherSkin(raced, racedMode, validatedSkinColor);
                socket.emit('welcome', raced, {
                    width: racedMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldWidth,
                    height: racedMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldHeight,
                    mode: racedMode,
                    rejoin: true,
                    entryFeeUsd: raced.entryFeeUsd ?? DEFAULT_ENTRY_FEE,
                    solPrice: SOL_PRICE_USD,
                });
                return;
            }

            newPlayer.personalFreePlay = sessionFreePlay;
            room.players.push(newPlayer);
            pendingJoinEconomy = null;
            pendingPaidJoin = null;
            pendingTicketUserId = null;
            pendingTicketTransactionId = null;

            // Seed arena food from this join's pool share (same as agar — funded by entry, not free)
            {
                const agarActive = countActiveHumansByMode(room, 'agar');
                const slitherActive = countActiveHumansByMode(room, 'slither');
                const budgets = getModeFoodBudgets(room, agarActive, slitherActive);
                if (gameMode === 'slither') {
                    syncSlitherFood(
                        room, foodBlobValueForRoom(room), budgets.slither,
                        countHumansInMode(room, 'slither'),
                        foodDensityForRoom(room),
                    );
                } else {
                    const agarInArena = countHumansInMode(room, 'agar');
                    const pelletValue = foodBlobValueForRoom(room);
                    const agarFoodTarget = Math.min(agarInArena * foodDensityForRoom(room)
                        + (room.adminFoodExtraTargets?.agar || 0) * pelletValue, budgets.agar);
                    const agarTargetFoodCount = Math.floor(agarFoodTarget / pelletValue);
                    const normalCount = countNormalAgarFood(room);
                    if (normalCount < agarTargetFoodCount) {
                        addFood(room, Math.min(50, agarTargetFoodCount - normalCount));
                    }
                }
                if (goldenBlobValue > 1e-9) {
                    if (gameMode === 'slither') {
                        spawnGoldenSlitherBlob(room, goldenBlobValue);
                    } else {
                        spawnGoldenAgarBlob(room, goldenBlobValue);
                    }
                }
            }

            socket.emit('welcome', newPlayer, {
                width: gameMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldWidth,
                height: gameMode === 'slither' ? SLITHER.worldHalf * 2 : c.worldHeight,
                mode: gameMode,
                rejoin: false,
                paidEntry: !freePlay && !isFreeTicketPlay && !switchingNormalMode,
                entryFeeUsd,
                solPrice: SOL_PRICE_USD,
            });
        } catch (err) {
            await rollbackJoinEconomy(pendingJoinEconomy, err.message || 'join_failed');
            pendingJoinEconomy = null;
            if (pendingPaidJoin) await refundPaidJoin(pendingPaidJoin, err.message || 'join_failed_after_payment');
            if (pendingTicketUserId) {
                await User.updateOne(
                    { _id: pendingTicketUserId, freeTicketUsed: true, hasFreeTicket: false },
                    { $set: { freeTicketUsed: false, hasFreeTicket: true } },
                ).catch(restoreErr => console.error('Ticket restore failed:', restoreErr.message));
                if (pendingTicketTransactionId) {
                    await Transaction.updateOne(
                        { _id: pendingTicketTransactionId, status: 'confirmed' },
                        { $set: {
                            status: 'failed',
                            'meta.failureReason': String(err.message || 'join_failed').slice(0, 300),
                            'meta.failedAt': new Date().toISOString(),
                        } },
                    ).catch(logErr => console.error('Ticket join audit rollback failed:', logErr.message));
                }
            }
            console.error('joinGame error:', err.message);
            if (err.name === 'TokenExpiredError') {
                socket.emit('error', 'Session expired — please log in again.');
            } else if (err.name === 'JsonWebTokenError') {
                socket.emit('error', 'Invalid session — please log in again.');
            } else {
                socket.emit('error', err.message || 'Failed to join game');
            }
        } finally {
            if (walletOperationId && userKey) {
                await releaseWalletOperation(userKey, walletOperationId).catch(() => {});
            }
            if (ownsJoinLock) joinWaiters.finish(userKey);
            if (ownsJoinLock && Date.now() - joinStartedAt >= 5000) {
                console.warn('[Join latency]', JSON.stringify({
                    mode: ['agar', 'slither', 'surviv', 'competitive-slither'].includes(mode) ? mode : 'unknown',
                    elapsedMs: Date.now() - joinStartedAt, stages: joinStages,
                }));
            }
        }
    }
    socket.on('joinGame', handleJoinGame);

    socket.on('adminSpawnBotNearMe', async ({ token, mode }, ack) => {
        const reply = (result) => { if (typeof ack === 'function') ack(result); };
        console.log(`[Admin Spawn] Received request. Mode parameter: ${mode}, Socket ID: ${socket.id}, Room ID: ${socket.roomId}`);
        try {
            const decoded = await verifyAccountToken(token);
            const user = await User.findById(decoded.id);
            if (!user) {
                console.log(`[Admin Spawn] Rejected: User not found for ID ${decoded.id}`);
                return reply({ ok: false, message: 'Account not found. Sign in again.' });
            }
            const isAdmin = isAdminUserRecord(user);
            if (!isAdmin) {
                console.log(`[Admin Spawn] Rejected: User ${user.username} is not an admin`);
                return reply({ ok: false, message: 'Admin access required.' });
            }

            const room = getArenaRoomById(socket.roomId);
            if (!room) {
                console.log(`[Admin Spawn] Rejected: Room ${socket.roomId} not found`);
                return reply({ ok: false, message: 'Join a match first.' });
            }
            if (!DEV_FREE_PLAY && !room.isPersonalFreePlay && !room.isSandbox) {
                console.log(`[Admin Spawn] Rejected: free play is disabled for this room`);
                return reply({ ok: false, message: 'Bot controls require Free Play.' });
            }

            const p = room.players.find(pl => pl.id === socket.id);
            const isSurviv = room.isSurviv;
            const isCompSlither = room.isCompetitiveSlither;
            const isSlither = isCompSlither || mode === 'slither' || (p && p.mode === 'slither') || room.id.includes('slither');
            // This manual spawn places bots near the requesting player. Don't
            // use that placement while a live danger zone can cover the target.
            if (room.sandboxZone || room.zone?.radius != null || (!room.isSandbox && !room.isTournament &&
                Date.now() >= room.startTime + c.roomDuration - RESET_ZONE_DURATION_MS)) {
                return reply({ ok: false, message: 'Manual bot spawning is unavailable while the zone is closing.' });
            }
            const stake = botStakeForRoom(room);
            const startMass = getEconomy(room.entryFeeUsd ?? 0.10).massStartBalance;

            const spawnX = p ? ((isSlither || isSurviv ? p.x : p.cells?.[0]?.x) || 0) : (Math.random() * (isSlither ? SLITHER.worldHalf * 2 : isSurviv ? SURVIV.worldHalf * 0.8 : c.worldWidth));
            const spawnY = p ? ((isSlither || isSurviv ? p.y : p.cells?.[0]?.y) || 0) : (Math.random() * (isSlither ? SLITHER.worldHalf * 2 : isSurviv ? SURVIV.worldHalf * 0.8 : c.worldHeight));

            let finalX = spawnX;
            let finalY = spawnY;

            if (isSurviv) {
                const offsetX = p ? (Math.random() - 0.5) * 600 : 0;
                const offsetY = p ? (Math.random() - 0.5) * 600 : 0;
                finalX = spawnX + offsetX;
                finalY = spawnY + offsetY;
                console.log(`[Admin Spawn] Spawning Surviv bot at (${finalX.toFixed(0)}, ${finalY.toFixed(0)})`);
                spawnSurvivBotNear(room, finalX, finalY);
            } else if (isCompSlither) {
                let foundClear = false;
                for (let attempt = 0; attempt < 50; attempt++) {
                    const r = 250 + Math.random() * 300;
                    const angle = Math.random() * Math.PI * 2;
                    const testX = spawnX + Math.cos(angle) * r;
                    const testY = spawnY + Math.sin(angle) * r;
                    const effectiveRadius = getCompetitiveEffectiveRadius(room.startTime + c.roomDuration);
                    const distToCenter = Math.hypot(testX, testY);
                    if (distToCenter < effectiveRadius - 100 && isCompetitiveSpawnClear(room, testX, testY, 150)) {
                        finalX = testX;
                        finalY = testY;
                        foundClear = true;
                        break;
                    }
                }
                if (!foundClear) {
                    finalX = 0;
                    finalY = 0;
                }
                console.log(`[Admin Spawn] Spawning CompetitiveSlither bot at (${finalX.toFixed(0)}, ${finalY.toFixed(0)})`);
                const effectiveRadius = getCompetitiveEffectiveRadius(room.startTime + c.roomDuration);
                room.players.push(createCompetitiveSlitherAdminBot(
                    room,
                    effectiveRadius,
                    finalX,
                    finalY,
                ));
            } else if (isSlither) {
                let foundClear = false;
                for (let attempt = 0; attempt < 50; attempt++) {
                    const r = 300 + Math.random() * 400;
                    const angle = Math.random() * Math.PI * 2;
                    const testX = spawnX + Math.cos(angle) * r;
                    const testY = spawnY + Math.sin(angle) * r;
                    if (isSpawnClear(room, testX, testY, 180)) {
                        finalX = testX;
                        finalY = testY;
                        foundClear = true;
                        break;
                    }
                }
                if (!foundClear) {
                    const fallback = pickSlitherSpawn(room);
                    finalX = fallback.x;
                    finalY = fallback.y;
                }
                console.log(`[Admin Spawn] Spawning Slither bot at (${finalX.toFixed(0)}, ${finalY.toFixed(0)})`);
                const dollarStart = getEconomy(room.entryFeeUsd ?? 0.10).botStartBalance;
                const angle = Math.random() * Math.PI * 2;
                room.slitherBots.push({
                    id: 'bot_' + Math.random().toString(36).substr(2, 5),
                    username: ' ',
                    mode: 'slither',
                    kills: 0,
                    balance: startMass,
                    dollarBalance: dollarStart,
                    botStake: stake,
                    entryFeeUsd: room.entryFeeUsd,
                    startTime: Date.now(),
                    color: util.randomSlitherColor(),
                    x: finalX,
                    y: finalY,
                    inputDx: Math.cos(angle),
                    inputDy: Math.sin(angle),
                    boost: false,
                    angle,
                    fam: 0,
                    segments: createSegments(finalX, finalY, startMass, angle),
                    screenWidth: 1920,
                    screenHeight: 1080,
                    isBot: true,
                    adminSpawned: true,
                });
            } else {
                const offsetX = p ? (Math.random() - 0.5) * 600 : 0;
                const offsetY = p ? (Math.random() - 0.5) * 600 : 0;
                room.bots.push({
                    id: 'bot_' + Math.random().toString(36).substr(2, 5),
                    username: ' ',
                    balance: stake,
                    dollarBalance: stake,
                    botStake: stake,
                    kills: 0,
                    color: util.randomColor(),
                    isBot: true,
                    adminSpawned: true,
                    targetX: spawnX + offsetX,
                    targetY: spawnY + offsetY,
                    lastTargetUpdate: Date.now(),
                    cells: [{
                        id: Math.random().toString(36).substr(2, 9),
                        x: spawnX + offsetX,
                        y: spawnY + offsetY,
                        balance: startMass,
                        radius: util.massToRadius(startMass),
                    }],
                });
            }
            reply({ ok: true, message: 'Bot spawned nearby.' });
        } catch (err) {
            console.error('[Admin Spawn] Error:', err);
            reply({ ok: false, message: 'Bot spawn failed. Sign in again and rejoin.' });
        }
    });

    socket.on('adminFreePlayAction', async (payload = {}, ack) => {
        const reply = (result) => { if (typeof ack === 'function') ack(result); };
        try {
            if (!payload || typeof payload !== 'object') return;
            const { token, action } = payload;
            if (action !== 'food' && action !== 'grow') return;
            const decoded = await verifyAccountToken(token);
            const user = await User.findById(decoded.id);
            if (!user || !isAdminUserRecord(user)) return reply({ ok: false, message: 'Admin access required.' });
            const room = getArenaRoomById(socket.roomId);
            if (!room || (!DEV_FREE_PLAY && !room.isPersonalFreePlay && !room.isSandbox)
                || room.isSurviv || room.isBattleRoyale) return reply({ ok: false, message: 'Join an Agar or Slither Free Play match first.' });
            const player = room.players.find(p => p.id === socket.id && !p.isBot);
            if (!player || player.hp === 0 || player.cashoutSettling) return reply({ ok: false, message: 'You must be alive in the match.' });
            const now = Date.now();
            if (now - (player._adminWorldActionAt || 0) < 500) return reply({ ok: false, message: 'Wait a moment before trying again.' });
            player._adminWorldActionAt = now;
            const slither = player.mode === 'slither' || player.mode === 'competitive-slither';
            if (!slither && (player.mode || 'agar') !== 'agar') return reply({ ok: false, message: 'Unsupported game mode.' });
            if (action === 'food') {
                const queued = queueAdminFood(room, player.mode || 'agar');
                if (!queued) return reply({ ok: false, message: 'Food queue limit reached.' });
            } else if (slither && player.segments?.length) {
                grantAdminSlitherGrowth(player, room);
            } else if (player.cells?.length) {
                const total = playerTotalMass(player) * 1.5;
                for (const cell of player.cells) {
                    cell.balance *= 1.5;
                    cell.radius = calculateCellRadius(cell.balance, total, player.cells.length, playerMassStart(player));
                }
            }
            socket.emit('adminFreePlayActionOk', { action });
            reply({ ok: true, message: action === 'food' ? 'Food pool topped up. Normal food spawns queued; map limits apply.' : 'Size increased.' });
        } catch (err) {
            console.error('[Admin Free Play]', err.message);
            reply({ ok: false, message: 'Admin action failed. Rejoin the match or sign in again.' });
        }
    });

    socket.on('adminClearBots', async ({ token }, ack) => {
        const reply = (result) => { if (typeof ack === 'function') ack(result); };
        try {
            const decoded = await verifyAccountToken(token);
            const user = await User.findById(decoded.id);
            if (!user) return reply({ ok: false, message: 'Account not found.' });
            const isAdmin = isAdminUserRecord(user);
            if (!isAdmin) return reply({ ok: false, message: 'Admin access required.' });

            const room = getArenaRoomById(socket.roomId);
            if (!room) return reply({ ok: false, message: 'Join a match first.' });
            if (!DEV_FREE_PLAY && !room.isPersonalFreePlay && !room.isSandbox) return reply({ ok: false, message: 'Bot controls require Free Play.' });

            if (room.isCompetitiveSlither) {

                room.players = room.players.filter(pl => !pl.isBot);
            } else {
                room.bots = [];
                room.slitherBots = [];
            }
            console.log(`[Admin Clear] All bots removed from room ${room.id} by ${user.username}`);
            socket.emit('adminClearBotsOk');
            reply({ ok: true, message: 'Bots cleared.' });
        } catch (err) {
            console.error('[Admin Clear] Error:', err);
            reply({ ok: false, message: 'Could not clear bots. Sign in again and rejoin.' });
        }
    });

    // Protokoll-matchning: 0 = rörelse
    socket.on('0', (data) => {
        const br = findBRPlayerBySocket(socket.id);
        if (br) {
            const inputX = Number(data?.x);
            const inputY = Number(data?.y);
            antiCheat.observePacketRate({ kind: 'agar_aim', limit: 150, player: br.player, room: br.room, mode: 'br-agar' });
            if (!Number.isFinite(inputX) || !Number.isFinite(inputY)) {
                antiCheat.observeInvalidInput({
                    reason: 'non-finite aim vector',
                    player: br.player,
                    room: br.room,
                    mode: 'br-agar',
                    context: {
                        hasX: Object.hasOwn(data || {}, 'x'),
                        hasY: Object.hasOwn(data || {}, 'y'),
                        xType: typeof data?.x,
                        yType: typeof data?.y,
                    },
                });
                return;
            }
            br.player.mouseX = Math.max(-8192, Math.min(8192, inputX));
            br.player.mouseY = Math.max(-8192, Math.min(8192, inputY));
            if (Number.isFinite(Number(data?.screenWidth)) && Number(data.screenWidth) > 0) {
                br.player.screenWidth = safeViewportWidth(data.screenWidth);
            }
            if (Number.isFinite(Number(data?.screenHeight)) && Number(data.screenHeight) > 0) {
                br.player.screenHeight = safeViewportHeight(data.screenHeight);
            }
            return;
        }
        const room = getArenaRoomById(socket.roomId);
        const p = room?.players.find(pl => pl.id === socket.id);
        if (p) {
            const inputX = Number(data?.x);
            const inputY = Number(data?.y);
            antiCheat.observePacketRate({ kind: 'agar_aim', limit: 150, player: p, room, mode: 'agar' });
            if (!Number.isFinite(inputX) || !Number.isFinite(inputY)) {
                antiCheat.observeInvalidInput({
                    reason: 'non-finite aim vector',
                    player: p,
                    room,
                    mode: 'agar',
                    context: {
                        hasX: Object.hasOwn(data || {}, 'x'),
                        hasY: Object.hasOwn(data || {}, 'y'),
                        xType: typeof data?.x,
                        yType: typeof data?.y,
                    },
                });
                return;
            }
            p.mouseX = Math.max(-8192, Math.min(8192, inputX));
            p.mouseY = Math.max(-8192, Math.min(8192, inputY));
            p.lastAgarInputAt = Date.now();
            if (Number.isFinite(Number(data?.screenWidth)) && Number(data.screenWidth) > 0) {
                p.screenWidth = safeViewportWidth(data.screenWidth);
            }
            if (Number.isFinite(Number(data?.screenHeight)) && Number(data.screenHeight) > 0) {
                p.screenHeight = safeViewportHeight(data.screenHeight);
            }
        }
    });

    // Protokoll-matchning: 2 = split
    socket.on('2', () => {
        const room = rooms.find(r => r.id === socket.roomId);
        const p = room?.players.find(pl => pl.id === socket.id);
        if (!p) return;
        antiCheat.observeActionRate({ action: 'split', limit: 8, windowMs: 1000, player: p, room, mode: 'agar' });
        splitAgarCells(p, Math.atan2(p.mouseY, p.mouseX));

    });

    // Protokoll-matchning: 1 = eject mass
    socket.on('1', () => {
        const room = rooms.find(r => r.id === socket.roomId);
        const p = room?.players.find(pl => pl.id === socket.id);
        if (!p) return;
        antiCheat.observeActionRate({ action: 'eject', limit: 40, windowMs: 1000, player: p, room, mode: 'agar' });
        p.cells.forEach(cell => {
            const massStart = playerMassStart(p);
            const totalMass = playerTotalMass(p);
            if (cell.balance >= massStart * 1.5) {
                const requestedDollarValue = proportionalAgarCellUsd({
                    playerUsd: p.dollarBalance,
                    cellMass: c.ejectMass,
                    totalMass,
                });
                cell.balance -= c.ejectMass;
                const angle = Math.atan2(p.mouseY, p.mouseX);
                const dirX = Number.isFinite(Math.cos(angle)) && (p.mouseX || p.mouseY) ? Math.cos(angle) : 1;
                const dirY = Number.isFinite(Math.sin(angle)) && (p.mouseX || p.mouseY) ? Math.sin(angle) : 0;
                
                const valueSplit = allocateAgarEjectionValue({
                    availableUsd: p.dollarBalance,
                    requestedUsd: requestedDollarValue,
                    retainedRatio: c.ejectMass > 0 ? c.ejectMassGain / c.ejectMass : 0,
                });
                if (p.dollarBalance != null) {
                    p.dollarBalance = Math.max(0, p.dollarBalance - valueSplit.debitedUsd);
                }
                cell.radius = calculateAgarPlayerCellRadius(p, cell);
                room.foodPoolBalance += valueSplit.recycledUsd;

                room.ejected.push({
                    id: Math.random().toString(36).substr(2, 9),
                    x: cell.x + dirX * (cell.radius + 20),
                    y: cell.y + dirY * (cell.radius + 20),
                    radius: 10,
                    vx: dirX * 22,
                    vy: dirY * 22,
                    hue: Math.floor(Math.random() * 360),
                    color: p.color,
                    balance: c.ejectMassGain,
                    dollarValue: valueSplit.ejectedUsd
                });
            }
        });
    });

    // Cash Out Logik
    // Track the deliberate hold-to-cashout gesture. The
    // completed timestamp verifies the cashOut event sent immediately after release.
    socket.on('cashOutHold', (active) => {
        const room = getArenaRoomById(socket.roomId);
        const player = room?.players.find(candidate => candidate.id === socket.id);
        if (!player || player.isCashingOut || room?.isBattleRoyale) return;

        const now = Date.now();
        if (active === true) {
            player.cashoutHoldActive = true;
            player.cashoutHoldStartedAt = now;
            player.cashoutHoldCompletedAt = 0;
            if (player.mode === 'surviv' || room?.isSurviv) {
                player.inputDx = 0;
                player.inputDy = 0;
                player.shooting = false;
                player.useMedkit = false;
                player.pickupWeaponPending = false;
                player.pickupVestId = null;
                player.equipSlotPending = null;
                player.throwGrenadePending = false;
                player.swapWeaponSlots = null;
                player.dropItemPending = null;
                player.openChestId = null;
                player.takeChestItem = null;
            }
            // Slither keeps its last heading with boost disabled. Surviv is frozen
            // above because its hold is an exposed, interruptible gameplay action.
            if (player.mode === 'slither' || player.mode === 'competitive-slither') {
                player.boost = false;
            }
            return;
        }

        const heldFor = now - (player.cashoutHoldStartedAt || now);
        player.cashoutHoldActive = false;
        player.cashoutHoldStartedAt = 0;
        player.cashoutHoldCompletedAt = heldFor >= CASHOUT_HOLD_MS - 100 ? now : 0;
    });
    socket.on('cashOut', async () => {
        const br = findBRPlayerBySocket(socket.id);
        if (br?.player) {
            socket.emit('error', 'Cash out is disabled in Battle Royale.');
            return;
        }
        const room = getArenaRoomById(socket.roomId);
        const p = room?.players.find(pl => pl.id === socket.id);
        if (!p) {
            socket.emit('error', 'Your active match could not be found. Rejoin before cashing out.');
            return;
        }
        if (p.isCashingOut) {
            socket.emit('cashOutProcessing');
            return;
        }
        const completedHoldAt = Number(p.cashoutHoldCompletedAt) || 0;
        if (!completedHoldAt || Date.now() - completedHoldAt > 1_500) {
            p.cashoutHoldActive = false;
            p.cashoutHoldStartedAt = 0;
            p.cashoutHoldCompletedAt = 0;
            socket.emit('error', 'Hold Cash Out for 3 seconds before starting the timer.');
            return;
        }
        p.cashoutHoldActive = false;
        p.cashoutHoldStartedAt = 0;
        p.cashoutHoldCompletedAt = 0;

        if (p[guestDemoIdentity]) {
            finishGuestDemo(room, p);
            return;
        }
        if (!acquireCashoutLock(p.mongoId)) {
            socket.emit('error', 'Cashout already in progress.');
            return;
        }

        console.log(`⏱️ User ${p.username} completed cashout hold; settling immediately`);
        p.isCashingOut = true;
        // The three-second hold is the full cashout risk window.
        const duration = 0;
        p.cashOutEndTime = Date.now() + duration;
        const playerMongoId = p.mongoId.toString();
        const roomId = socket.roomId;
        const isCompetitive = p.mode === 'competitive-slither';
        const isSurviv = p.mode === 'surviv';
        const isTournament = room.isTournament === true || p.isTournament === true;

        // Meddela klienten att timern har börjat
        setTimeout(async () => {
            const activeRoom = getArenaRoomById(roomId);
            // Competitive admin bots live in room.players with mongoId=null.
            // Keep this lookup null-safe so bots can never crash the cashout timer.
            const activePlayer = activeRoom?.players.find(pl => pl.mongoId?.toString() === playerMongoId);

            if (!activePlayer || !activePlayer.isCashingOut) {
                console.log(`❌ Cashout cancelled (died or invalid state)`);
                releaseCashoutLock(playerMongoId);
                return;
            }

            // The three-second hold is the complete risk window. Remove the entity from active
            // simulation immediately while the wallet transfer confirms.
            activePlayer.cashoutSettling = true;
            activePlayer.boost = false;
            activePlayer.inputDx = 0;
            activePlayer.inputDy = 0;
            activePlayer.shooting = false;
            io.to(activePlayer.id).emit('cashOutProcessing');

            if (isTournament || activeRoom?.isTournament || activePlayer.isTournament) {
                try {
                    await executeTournamentCashout(activePlayer, activeRoom);
                } catch (err) {
                    console.error('Tournament cashout error:', err);
                    emitPlayerAccountEvent(activePlayer, activePlayer.id, playerMongoId, 'error', err.message || 'Tournament cashout failed');
                    activePlayer.isCashingOut = false;
                    activePlayer.cashoutSettling = false;
                } finally {
                    releaseCashoutLock(playerMongoId);
                }
                return;
            }
            if (isSurviv || activePlayer.mode === 'surviv') {
                try {
                    await executeSurvivCashout(activePlayer, activeRoom, 'Arena Cashout');
                } catch (err) {
                    releaseArenaCashoutReservation(activeRoom, activePlayer);
                    if (!err?.expected) {
                        await logSolanaTransactionError('❌ Surviv cashout error:', err);
                        await recordCashoutFailure(activePlayer, activeRoom, 'surviv_manual_cashout_failed', err);
                    }
                    emitPlayerAccountEvent(activePlayer, activePlayer.id, playerMongoId, 'error', cashoutClientErrorMessage(err));
                    activePlayer.isCashingOut = false;
                    activePlayer.cashoutSettling = false;
                } finally {
                    releaseCashoutLock(playerMongoId);
                }
                return;
            }

            if (isCompetitive || activePlayer.mode === 'competitive-slither') {
                try {
                    await executeCompetitiveCashout(activePlayer, activeRoom, 'Arena Cashout');
                } catch (err) {
                    if (!err?.expected) {
                        await logSolanaTransactionError('❌ Competitive cashout error:', err);
                        await recordCashoutFailure(activePlayer, activeRoom, 'competitive_manual_cashout_failed', err);
                    }
                    emitPlayerAccountEvent(activePlayer, activePlayer.id, playerMongoId, 'error', cashoutClientErrorMessage(err));
                    activePlayer.isCashingOut = false;
                    activePlayer.cashoutSettling = false;
                } finally {
                    releaseCashoutLock(playerMongoId);
                }
                return;
            }

            try {
                await executeArenaCashout(activePlayer, activeRoom, 'Arena Cashout');
            } catch (err) {
                releaseArenaCashoutReservation(activeRoom, activePlayer);
                if (!err?.expected) {
                    await logSolanaTransactionError('❌ Cashout error:', err);
                    await recordCashoutFailure(activePlayer, activeRoom, 'arena_manual_cashout_failed', err);
                }
                emitPlayerAccountEvent(activePlayer, activePlayer.id, playerMongoId, 'error', cashoutClientErrorMessage(err));
                if (activePlayer) {
                    activePlayer.isCashingOut = false;
                    activePlayer.cashoutSettling = false;
                }
            } finally {
                releaseCashoutLock(playerMongoId);
            }
        }, duration);
    });

    socket.on('disconnect', (reason) => {
        guestDemoSockets.delete(socket.id);
        console.log(`[socket disconnect] id=${socket.id} room=${socket.roomId || 'none'} reason=${reason}`);
        const room = getArenaRoomById(socket.roomId);
        if (!room) return;
        if (room.spectators) {
            room.spectators = room.spectators.filter(spectator => spectator.id !== socket.id);
        }
        if (room.agarSpectators) {
            room.agarSpectators = room.agarSpectators.filter(spectator => spectator.id !== socket.id);
        }
        if (room.isCompetitiveSlither) {
            removeCompetitiveSpectator(room, socket.id);
        }
        if (room.isSurviv) {
            removeSurvivSpectator(room, socket.id);
        }
        const player = room.players.find(candidate => candidate.id === socket.id);
        if (!player) return;

        player.cashoutHoldActive = false;
        player.cashoutHoldStartedAt = 0;
        player.cashoutHoldCompletedAt = 0;
        player.disconnected = true;
        player.disconnectedAt = Date.now();
        if (room.isSurviv || player.mode === 'surviv') {
            player.inputDx = 0;
            player.inputDy = 0;
            player.shooting = false;
            player.useMedkit = false;
            player.pickupWeaponPending = false;
            player.pickupVestId = null;
            player.openChestId = null;
            player.takeChestItem = null;
            player.removeTimeout = setTimeout(() => {
                if (!player.disconnected || player._eliminated || !room.players.includes(player)) return;
                eliminateSurvivPlayer(room, player, io, null);
                console.log(`🗑️ Eliminated disconnected Surviv player ${player.username} after reconnect grace`);
            }, SURVIV.reconnectGraceMs);
            return;
        }

        const disconnectGraceMs = player[guestDemoIdentity] || room.isCompetitiveSlither || player.mode === 'competitive-slither'
            ? 30_000
            : 5 * 60 * 1000;

        player.removeTimeout = setTimeout(() => {
            if (!player.disconnected || !room.players.includes(player)) return;
            if (room.isCompetitiveSlither || player.mode === 'competitive-slither') {
                // A disconnected Arena snake cannot keep a paid round paused
                // indefinitely. Preserve a brief rejoin window, then settle it
                // exactly like an in-game death so the session no longer shows
                // as rejoinable and its value returns to the Arena food pool.
                eliminateCompetitiveSnake(room, player, null, io, User, Transaction);
                console.log(`🗑️ Eliminated disconnected Competitive Slither player ${player.username} after reconnect grace`);
                return;
            }
            room.players = room.players.filter(candidate => candidate !== player);
            console.log(`🗑️ Removed disconnected player ${player.username} after timeout`);
        }, disconnectGraceMs);
    });

    socket.on('agarSpectateCam', ({ x, y, screenWidth, screenHeight }) => {
        const room = getArenaRoomById(socket.roomId);
        if (!room || room.isSurviv || room.isCompetitiveSlither) return;
        const spectator = room.agarSpectators?.find(candidate => candidate.id === socket.id);
        if (!spectator) return;
        if (Number.isFinite(Number(x))) spectator.x = Math.max(0, Math.min(c.worldWidth, Number(x)));
        if (Number.isFinite(Number(y))) spectator.y = Math.max(0, Math.min(c.worldHeight, Number(y)));
        if (Number.isFinite(Number(screenWidth)) && Number(screenWidth) > 0) spectator.screenWidth = safeViewportWidth(screenWidth);
        if (Number.isFinite(Number(screenHeight)) && Number(screenHeight) > 0) spectator.screenHeight = safeViewportHeight(screenHeight);
    });

    socket.on('slitherSpectateCam', ({ x, y }) => {
        const room = getArenaRoomById(socket.roomId);
        if (!room) return;
        if (room.isCompetitiveSlither) {
            const spec = room.competitiveSpectators?.find(s => s.id === socket.id);
            if (spec) {
                spec.x = Number(x) || 0;
                spec.y = Number(y) || 0;
            }
        } else {
            if (!room.spectators) room.spectators = [];
            let spec = room.spectators.find(s => s.id === socket.id);
            if (!spec) {
                spec = { id: socket.id, x: Number(x) || 0, y: Number(y) || 0 };
                room.spectators.push(spec);
            } else {
                spec.x = Number(x) || 0;
                spec.y = Number(y) || 0;
            }
        }
    });

    socket.on('slitherInput', (payload = {}) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
        const { dx, dy, boost } = payload;
        const br = findBRPlayerBySocket(socket.id);
        if (br) {
            if (br.room.variant !== 'slither' || br.room.status !== 'active') return;
            const p = br.player;
            if (p.isCashingOut) return;
            antiCheat.observePacketRate({ kind: 'slither_input', limit: 140, player: p, room: br.room, mode: 'br-slither' });
            const inputX = Number(dx);
            const inputY = Number(dy);
            if (!Number.isFinite(inputX) || !Number.isFinite(inputY)) {
                antiCheat.observeInvalidInput({ reason: 'non-finite steering vector', player: p, room: br.room, mode: 'br-slither' });
                return;
            }
            const magnitude = Math.hypot(inputX, inputY);
            if (magnitude > SLITHER.maxInput * 1.05) antiCheat.observeInvalidInput({ reason: 'oversized steering vector', player: p, room: br.room, mode: 'br-slither' });
            const scale = magnitude > SLITHER.maxInput ? SLITHER.maxInput / magnitude : 1;
            p.inputDx = inputX * scale;
            p.inputDy = inputY * scale;
            p.boost = !!boost;
            return;
        }
        const room = getArenaRoomById(socket.roomId);
        const p = room?.players.find(pl =>
            pl.id === socket.id && (pl.mode === 'slither' || pl.mode === 'competitive-slither')
        );
        if (!p) return;
        if (p.cashoutHoldActive || p.isCashingOut) {
            p.boost = false;
            return;
        }
        const slitherMode = p.mode === 'competitive-slither' ? 'competitive-slither' : 'slither';
        antiCheat.observePacketRate({ kind: 'slither_input', limit: 140, player: p, room, mode: slitherMode });
        const inputX = Number(dx);
        const inputY = Number(dy);
        if (!Number.isFinite(inputX) || !Number.isFinite(inputY)) {
            antiCheat.observeInvalidInput({ reason: 'non-finite steering vector', player: p, room, mode: slitherMode });
            return;
        }
        const magnitude = Math.hypot(inputX, inputY);
        if (magnitude > SLITHER.maxInput * 1.05) antiCheat.observeInvalidInput({ reason: 'oversized steering vector', player: p, room, mode: slitherMode });
        const scale = magnitude > SLITHER.maxInput ? SLITHER.maxInput / magnitude : 1;
        p.inputDx = inputX * scale;
        p.inputDy = inputY * scale;
        p.boost = !!boost;
    });

    socket.on('survivInput', (payload = {}) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;

        const now = Date.now();
        if (now - survivInputRate.windowStartedAt >= 1000) {
            survivInputRate.windowStartedAt = now;
            survivInputRate.count = 0;
        }
        survivInputRate.count += 1;
        const overInputLimit = survivInputRate.count > 90;

        const br = findBRPlayerBySocket(socket.id);
        if (br && (br.room.variant !== 'surviv' || br.room.status !== 'active')) return;
        const room = br?.room || getArenaRoomById(socket.roomId);
        const player = br?.player || room?.players.find(candidate => candidate.id === socket.id && candidate.mode === 'surviv');
        if (!player || player.disconnected || player.hp <= 0 || player._eliminated) return;
        antiCheat.observePacketRate({ kind: 'surviv_input', limit: 90, player, room, mode: br ? 'br-surviv' : 'surviv' });
        antiCheat.observeSurvivInput({
            player,
            room,
            payload,
            visibleRange: SURVIV.viewRange,
            mode: br ? 'br-surviv' : 'surviv',
        });
        const discreteActions = [
            ['reload', payload.reload === true],
            ['medkit', payload.useMedkit === true],
            ['grenade', payload.throwGrenade === true],
            ['pickup', payload.pickupWeapon === true || typeof payload.pickupWeapon === 'string' || typeof payload.pickupVestId === 'string'],
            ['door', typeof payload.toggleDoorId === 'string'],
            ['inventory', payload.swapWeaponSlots != null || payload.dropItem != null || payload.closeChest === true],
        ];
        for (const [action, active] of discreteActions) {
            if (active) antiCheat.observeActionRate({ action, limit: 10, windowMs: 1000, player, room, mode: br ? 'br-surviv' : 'surviv' });
        }
        if (overInputLimit) return;
        applySurvivInputPayload(player, payload);
    });

    const resolveGameSocialContext = () => {
        const battleRoyale = findBRPlayerBySocket(socket.id);
        if (battleRoyale) return battleRoyale;
        const room = getArenaRoomById(socket.roomId);
        const player = room?.players?.find(candidate => candidate.id === socket.id);
        return room && player ? { room, player } : null;
    };

    let lastChatHistoryRead = 0;
    socket.on('gameChatHistory', (request, reply) => {
        if (typeof reply !== 'function') return;
        const now = Date.now();
        if (now - lastChatHistoryRead < 250) return reply(null);
        lastChatHistoryRead = now;
        const context = resolveGameSocialContext();
        if (context && !context.player.disconnected) {
            return reply(readGameChat(context.room, context.player.mode, request?.before));
        }
        const room = getArenaRoomById(socket.roomId);
        if (!room) return reply(null);
        const inList = entries => entries?.some(entry => entry.id === socket.id);
        const mode = inList(room.competitiveSpectators) ? 'competitive-slither'
            : inList(room.agarSpectators) ? 'agar'
                : inList(room.spectators) ? (room.isSurviv ? 'surviv' : 'slither') : null;
        return reply(mode ? readGameChat(room, mode, request?.before) : null);
    });

    socket.on('gameChatSend', (payload = {}) => {
        const now = Date.now();
        if (now - socialRate.chatWindowAt > 5000) {
            socialRate.chatWindowAt = now;
            socialRate.chatCount = 0;
        }
        if (++socialRate.chatCount > 5) return;
        const context = resolveGameSocialContext();
        if (!context || context.player.disconnected) return;
        const message = typeof payload?.message === 'string'
            ? payload.message.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
            : '';
        if (!message) return;
        emitGameSocial(io, context.room, context.player.mode, 'gameChatMessage', {
            id: randomUUID(),
            sender: gameChatPlayerName(context.player),
            message,
            sentAt: now,
            playerId: context.player.id,
        });
    });

    socket.on('gameEmote', (payload = {}) => {
        const now = Date.now();
        if (now - socialRate.emoteWindowAt > 1000) {
            socialRate.emoteWindowAt = now;
            socialRate.emoteCount = 0;
        }
        if (++socialRate.emoteCount > 4) return;
        const allowed = new Set([
            '\u{1F604}', '\u{1F602}', '\u{1F62D}', '\u{1F621}', '?', '\u{1F44D}', '\u{1F44E}', '\u{1F480}',
            // Older clients may still have the previous wheel loaded.
            '\u{1F3AF}', '\u{1F451}', '\u{2764}\u{FE0F}',
        ]);
        const emote = typeof payload?.emote === 'string' && allowed.has(payload.emote) ? payload.emote : null;
        const context = emote ? resolveGameSocialContext() : null;
        if (!context || context.player.disconnected) return;
        emitGameSocial(io, context.room, context.player.mode, 'gameEmote', {
            id: `${socket.id}:${now}`,
            playerId: context.player.id,
            sender: String(context.player.name || context.player.username || 'Player').slice(0, 32),
            emote,
            sentAt: now,
        });
    });

    socket.on('survivSpectateCam', (payload = {}) => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;

        const now = Date.now();
        if (now - survivSpectateRate.windowStartedAt >= 1000) {
            survivSpectateRate.windowStartedAt = now;
            survivSpectateRate.count = 0;
        }
        survivSpectateRate.count += 1;
        if (survivSpectateRate.count > 20) return;

        const room = getArenaRoomById(socket.roomId);
        if (!room?.isSurviv) return;
        const spectator = room.spectators?.find(candidate => candidate.id === socket.id);
        if (!spectator) return;
        const requestedX = Number(payload.x);
        const requestedY = Number(payload.y);
        if (!Number.isFinite(requestedX) || !Number.isFinite(requestedY)) return;

        // The official free camera moves at 480 world units/second. Keep a
        // generous allowance for target switching and network jitter, while
        // preventing a modified spectator client from teleport-scanning every
        // part of the map for exact player positions.
        const previousAt = Number(spectator._lastCameraUpdateAt) || now;
        const elapsedMs = Math.max(0, Math.min(1_000, now - previousAt));
        const maxTravel = 120 + elapsedMs * 0.9;
        const dx = requestedX - (Number(spectator.x) || 0);
        const dy = requestedY - (Number(spectator.y) || 0);
        const travel = Math.hypot(dx, dy);
        const scale = travel > maxTravel ? maxTravel / travel : 1;
        spectator.x = Math.max(-SURVIV.worldHalf, Math.min(SURVIV.worldHalf, (Number(spectator.x) || 0) + dx * scale));
        spectator.y = Math.max(-SURVIV.worldHalf, Math.min(SURVIV.worldHalf, (Number(spectator.y) || 0) + dy * scale));
        spectator._lastCameraUpdateAt = now;
        if (travel > maxTravel * 2) {
            antiCheat.observeInvalidInput({
                reason: 'spectator camera teleport',
                player: spectator,
                room,
                mode: 'surviv-spectator',
                context: { requestedTravel: Math.round(travel), allowedTravel: Math.round(maxTravel) },
            });
        }
    });
});

function getArenaRoomById(roomId) {
    const tournamentRoom = [...tournamentRooms.values()].find(room => room.id === roomId);
    if (tournamentRoom) return tournamentRoom;
    const survivRoom = findSurvivRoomById(roomId);
    if (survivRoom) return survivRoom;
    const compRoom = findCompetitiveSlitherRoomById(roomId);
    if (compRoom) return compRoom;
    return rooms.find(r => r.id === roomId);
}


function processCompetitiveSlitherTick() {
    for (const room of competitiveSlitherRooms) {
        if (room.isResetting) continue;

        let activeHumans = 0;
        for (const p of room.players) {
            if (!p.isBot && !p.disconnected) activeHumans++;
        }
        const spectatorCount = room.competitiveSpectators?.length ?? 0;
        // Bots can remain funded between visits, but simulating invisible rooms
        // steals time from active Slither rooms on the same 40 Hz event loop.
        if (activeHumans === 0 && spectatorCount === 0) continue;

        const resetTime = room.startTime + c.roomDuration;
        if (usesDemoBots(room)) {
            const radius = getCompetitiveEffectiveRadius(resetTime);
            if (radius >= 800) {
                maintainDemoBots(room, 'competitive-slither', room.players, slot => {
                    const start = getCompetitiveEconomy(room.entryFeeUsd).dollarStart;
                    const bot = createCompetitiveSlitherAdminBot(room, radius, null, null,
                        demoCompetitiveBotBalance(start));
                    room.players.push(bot);
                    return bot;
                });
            }
        }
        syncCompetitiveSlitherFood(room, activeHumans);
        const lb = processCompetitiveSlitherRoom(
            room,
            io,
            User,
            Transaction,
            resetTime,
            SOL_PRICE_USD,
        );
        broadcastCompetitiveSlitherState(room, io, lb, {
            resetTime,
            solPrice: SOL_PRICE_USD,
            isResetting: room.isResetting,
            zone: getCompetitiveZone(resetTime),
            competitiveSlither: true,
        });
    }
}

function processSurvivTick() {
    for (const room of survivRooms) {
        if (room.isResetting) continue;
        maybeLogSurvivRoomValueInvariant(room);
        const demo = usesDemoBots(room);
        const spectatorCount = room.spectators?.length ?? 0;
        if (spectatorCount === 0 && !room.players.some(player =>
            !player._eliminated && player.hp > 0 && (!demo || !player.disconnected))) continue;

        const resetTime = room.startTime + c.roomDuration;
        const lbData = processSurvivRoom(room, io, resetTime);
        broadcastSurvivState(room, io, lbData, {
            resetTime,
            solPrice: SOL_PRICE_USD,
            isResetting: room.isResetting,
            surviv: true,
        });
    }
}

function getBattleRoyaleDeps() {

    return {
        User,
        Transaction,
        util,
        c,
        addFood,
        calculateCellRadius,
        rooms: [...rooms, ...competitiveSlitherRooms, ...survivRooms],
        JWT_SECRET,
        verifyAccountToken,
        DEV_FREE_PLAY,
        isPersonalFreePlayUser,
        SOL_PRICE_USD,
        getSettlementSolPrice,
        connection,
        ensureUserDepositWallet,
        OWNER_VAULT_ADDRESS,
        acquireWalletOperation,
        releaseWalletOperation,
        hasSkinEntitlement: hasSkinAccess,
        isNewGameJoinLocked,
    };
}

setupBattleRoyale(io, getBattleRoyaleDeps());
gameSystemsInitialized = true;


setInterval(() => {
    try {
        processBRQueues(io, getBattleRoyaleDeps());
    } catch (err) {
        logGameLoopError('battle royale queue', err);
    }
}, 1000);

setInterval(() => {
    try {
        const age = Date.now() - GLOBAL_ARENA_START;
        if (age > c.roomDuration && !isArenaResetting()) {
            // A delayed final tick must not turn a closed-zone survivor into
            // an automatic reset cashout. Settle normal deaths first; pending
            // cashout reservations are excluded by their existing guards.
            rooms.forEach(room => processRoom(room));
            processCompetitiveSlitherTick();
            processSurvivTick();
            performGlobalArenaReset().catch(error => {
                console.error('[Arena Reset] Scheduled reset failed:', error.message);
            });
            return;
        }
        if (isArenaResetting()) {
            // BR is intentionally outside the arena reset. Keep existing paid
            // matches advancing while a scheduled release waits for them to drain.
            processBattleRoyaleMatches(io, getBattleRoyaleDeps());
            return;
        }

        rooms.forEach(room => {
            try {
                processRoom(room);
            } catch (err) {
                logGameLoopError(`room ${room?.id || 'unknown'}`, err);
            }
        });
        tournamentRooms.forEach(room => {
            try {
                processRoom(room);
            } catch (err) {
                logGameLoopError(`tournament room ${room?.id || 'unknown'}`, err);
            }
        });

        try {
            processCompetitiveSlitherTick();
        } catch (err) {
            logGameLoopError('competitive slither', err);
        }

        try {
            processSurvivTick();
        } catch (err) {
            logGameLoopError('surviv', err);
        }

        try {
            processBattleRoyaleMatches(io, getBattleRoyaleDeps());
        } catch (err) {
            logGameLoopError('battle royale matches', err);
        }
    } catch (err) {
        logGameLoopError('main tick', err);
    }
}, 1000 / 40);

function processRoom(room) {
    if (room.isResetting) return; // Pause during global reset

    const demo = usesDemoBots(room);
    const agarAwake = !demo || (room.agarSpectators?.length || 0) > 0
        || room.players.some(p => !p.disconnected && (!p.mode || p.mode === 'agar'));
    const slitherAwake = !demo || (room.spectators?.length || 0) > 0
        || room.players.some(p => !p.disconnected && p.mode === 'slither');
    if (!agarAwake && !slitherAwake) return;
    const isSandbox = room.isSandbox === true;
    room.resetZone = !isSandbox && !room.isBattleRoyale && !room.isTournament
        ? getArenaResetZone(room.startTime + c.roomDuration, Date.now(), {
            cx: c.worldWidth / 2, cy: c.worldHeight / 2, radius: Math.hypot(c.worldWidth, c.worldHeight) / 2,
        }) : null;
    if (agarAwake) applyAgarResetZone(room, room.resetZone, Date.now(), (player, dollars) => {
        if (player.isBot) return;
        keepAgarSpectator(room, player);
        io.to(player.id).emit('RIP');
        if (!player.personalFreePlay) User.findByIdAndUpdate(player.mongoId, { $inc: { playtime: Date.now() - player.startTime } })
            .catch(error => console.error('Reset zone playtime:', error.message));
        if (player.mongoId) Transaction.create({ userId: player.mongoId, type: 'game', amount: dollars, status: 'confirmed',
            excludedFromReports: !!player.personalFreePlay,
            meta: { event: 'death', reason: 'Arena Death', damageKind: 'reset_zone', mode: 'agar',
                entryFeeUsd: player.entryFeeUsd, inGameBalanceUsd: dollars,
                gameSessionId: player.gameSessionId || null, ...(player.personalFreePlay ? { simulated: true } : {}) },
        }).catch(error => console.error('Reset zone death log:', error.message));
    });
    const agarHumans = agarAwake ? countActiveHumansByMode(room, 'agar') : 0;
    const slitherHumans = slitherAwake ? countActiveHumansByMode(room, 'slither') : 0;

    // IDLE ROOM CLEANUP: paid bot value becomes owner profit. Only unused,
    // never-spawned AI budget is returned to food.
    const activeHumans = agarHumans + slitherHumans;
    if (activeHumans > 0) {
        room.lastHumanTime = Date.now();
    } else if (!demo) {
        if (!room.lastHumanTime) {
            room.lastHumanTime = Date.now();
        }
        if (Date.now() - room.lastHumanTime >= 10 * 60 * 1000) {
            const botsCount = room.bots.length + room.slitherBots.length;
            const hasFreeTicketBotTargets = room.isFreeTicketRoom && (
                getFreeTicketBotTarget(room, 'agar') > 0
                || getFreeTicketBotTarget(room, 'slither') > 0
            );
            if (botsCount > 0 || room.aiBudgetBalance > 0 || hasFreeTicketBotTargets) {
                console.log(`⏳ Room ${room.id} has been empty of humans for 10 minutes. Despawning bots and reclaiming balances.`);
                const unusedAiBudget = room.isFreeTicketRoom ? 0 : Math.max(0, Number(room.aiBudgetBalance) || 0);
                let removedBotValue = 0;

                room.bots.forEach(b => {
                    if (!b.freeTicketRewardFunded) {
                        removedBotValue += b.dollarBalance ?? b.botStake ?? b.balance ?? 0;
                    }
                });

                room.slitherBots.forEach(b => {
                    if (!b.freeTicketRewardFunded) {
                        removedBotValue += b.dollarBalance ?? b.botStake ?? 0;
                    }
                });

                room.bots = [];
                room.slitherBots = [];
                room.aiBudgetBalance = 0;
                room.savedAgarTarget = 0;
                room.savedSlitherTarget = 0;
                resetFreeTicketBotTargets(room);

                room.foodPoolBalance += unusedAiBudget;
                room.ownerBalance = (Number(room.ownerBalance) || 0) + removedBotValue;
                console.log(`💰 Idle cleanup booked $${removedBotValue.toFixed(2)} of bot value as owner profit and returned $${unusedAiBudget.toFixed(2)} of unused AI budget to food.`);
            }
        }
    }

    // Do not spend the shared 40 Hz budget simulating funded bots in rooms that
    // nobody can currently see. State resumes on the next join/spectator tick.
    const roomViewerCount = activeHumans
        + (room.spectators?.length || 0)
        + (room.agarSpectators?.length || 0);
    maybeLogNormalRoomValueInvariant(room);
    if (roomViewerCount === 0) return;

    // DYNAMIC BOT SCALING (mode-specific, continuously maintained)
    if (demo) {
        const resetTime = room.startTime + c.roomDuration;
        if (agarAwake) maintainNormalDemoBots(room, 'agar', room.bots, resetTime);
        if (slitherAwake) maintainNormalDemoBots(room, 'slither', room.slitherBots, resetTime);
    } else if (!isSandbox || room.sandboxAutoBots) {
        const agarHumansInArena = effectiveHumanCountForBots(room, 'agar');
        const slitherHumansInArena = effectiveHumanCountForBots(room, 'slither');

        let agarTargetBots = room.isFreeTicketRoom
            ? getFreeTicketBotTarget(room, 'agar')
            : getTargetBots(agarHumansInArena);
        if (agarHumansInArena > 0) room.savedAgarTarget = agarTargetBots;
        else agarTargetBots = room.savedAgarTarget || 0;
        agarTargetBots += room.bots.filter(b => b.adminSpawned).length;

        const agarBotStake = botStakeForRoom(room);
        const slitherBotStake = botStakeForRoom(room);

        const activeBotCount = room.bots.length + (room.pendingBotSpawns || 0);
        if (activeBotCount < agarTargetBots) {
            const spawnCount = room.isFreeTicketRoom
                ? agarTargetBots - activeBotCount
                : getFundedBotSpawnCount({
                    targetCount: agarTargetBots,
                    activeCount: room.bots.length,
                    pendingCount: room.pendingBotSpawns,
                    aiBudget: room.aiBudgetBalance,
                    botStake: agarBotStake,
                });
            if (spawnCount > 0) addBots(room, spawnCount, agarBotStake);
        } else if (room.bots.length > agarTargetBots) {
            trimAgarBots(room, agarTargetBots);
        }

        let slitherTargetBots = room.isFreeTicketRoom
            ? getFreeTicketBotTarget(room, 'slither')
            : getSlitherTargetBots(slitherHumansInArena);
        if (slitherHumansInArena > 0) room.savedSlitherTarget = slitherTargetBots;
        else slitherTargetBots = room.savedSlitherTarget || 0;
        slitherTargetBots += room.slitherBots.filter(b => b.adminSpawned).length;

        const activeSlitherBotCount = room.slitherBots.length + (room.pendingSlitherBotSpawns || 0);
        if (activeSlitherBotCount < slitherTargetBots) {
            const spawnCount = room.isFreeTicketRoom
                ? slitherTargetBots - activeSlitherBotCount
                : getFundedBotSpawnCount({
                    targetCount: slitherTargetBots,
                    activeCount: room.slitherBots.length,
                    pendingCount: room.pendingSlitherBotSpawns,
                    aiBudget: room.aiBudgetBalance,
                    botStake: slitherBotStake,
                });
            if (spawnCount > 0) addSlitherBots(room, spawnCount, slitherBotStake);
        } else if (room.slitherBots.length > slitherTargetBots) {
            trimSlitherBots(room, slitherTargetBots);
        }

        if (!room.isFreeTicketRoom) capAiBudget(room);
    }

    // Food spawn — funded from pool (entry fees on join), same rules for agar + slither
    if (!isSandbox || room.sandboxAutoFood) {
        const agarInArena = countHumansInMode(room, 'agar');
        const slitherInArena = countHumansInMode(room, 'slither');
        const foodBudgets = getModeFoodBudgets(room, agarHumans, slitherHumans);

        const pelletValue = foodBlobValueForRoom(room);
        const demoFoodScale = demo ? DEMO_AMBIENT_FOOD_MULTIPLIER : 1;
        const agarFoodTarget = Math.min(agarInArena * foodDensityForRoom(room) * demoFoodScale
            + (room.adminFoodExtraTargets?.agar || 0) * pelletValue, foodBudgets.agar);
        const rawAgarTargetFoodCount = Math.floor(agarFoodTarget / pelletValue);
        const protectedAgarFoodCount = room.food.filter(food => food.golden).length;
        const agarTargetFoodCount = cappedAmbientFoodTarget(
            rawAgarTargetFoodCount,
            protectedAgarFoodCount,
            Math.ceil(NORMAL_AGAR_MAX_FOOD * demoFoodScale),
        );
        if (agarAwake && agarInArena <= 0) {
            if ((room.agarSpectators?.length || 0) === 0) clearAgarFood(room);
        } else if (agarAwake) {
            const now = Date.now();
            if (!room._lastAgarFoodSync) room._lastAgarFoodSync = 0;
            if (now - room._lastAgarFoodSync >= 750) {
                room._lastAgarFoodSync = now;
                const normalCount = countNormalAgarFood(room);
                if (normalCount < agarTargetFoodCount) {
                    addFood(room, Math.min(30, agarTargetFoodCount - normalCount));
                } else if (normalCount > agarTargetFoodCount + 25) {
                    trimNormalAgarFood(room, agarTargetFoodCount);
                }
            }
        }
        const baseDensity = foodDensityForRoom(room);
        const slitherDensity = room.isTournament && room.tournamentGameMode === 'slither'
            ? baseDensity * 4.5
            : baseDensity;
        if (slitherAwake) syncSlitherFood(room, pelletValue, foodBudgets.slither, slitherInArena, slitherDensity);

        if (room.viruses.length < c.virusCount) addViruses(room, c.virusCount - room.viruses.length);
    }

    let allUsers = agarAwake ? [
        ...room.players.filter(p => p.mode !== 'slither' && !p.disconnected && !p.cashoutSettling),
        ...room.bots,
    ] : [];
    if (agarAwake) rebuildQuadTree(room, allUsers);
    const userMap = new Map();
    allUsers.forEach(u => userMap.set(u.id, u));
    let demoBotCashedOut = false;

    allUsers.forEach(player => {
        try {
        if (!Array.isArray(player.cells)) return;
        // Slither players use server-side physics in slither-engine — skip Agar cell physics
        if (player.mode === 'slither') return;

        const massStart = playerMassStart(player);
        const dollarStart = player.isBot
            ? (player.botStake ?? player.dollarBalance ?? c.botStartBalance)
            : playerDollarStart(player);
        const demoBot = demo && isManagedDemoBot(room, player);

        // 0. Avancerad AI-logik för bottar
        if (player.isBot) {
            const botCells = player.cells;
            if (botCells.length === 0) return;

            // SJÄLVSANERING: Despawn om botten blir för stor (dollar, not mass)
            const totalBotMass = playerTotalMass(player);
            const botWealth = player.dollarBalance ?? player.balance ?? 0;
            const fundedRoomRemaining = room.isPersonalFreePlay || room.isFreeTicketRoom || room.isTournament
                ? Number.POSITIVE_INFINITY
                : Math.max(
                    0,
                    (Number(room.fundedEntryUsd) || 0)
                    - (Number(room.paidCashoutUsd) || 0)
                    - (Number(room.reservedCashoutUsd) || 0),
                );
            const botMax = Math.min(getEconomy(room.entryFeeUsd).botMaxBalance, fundedRoomRemaining);
            if (!demoBot && botWealth > botMax && !player.adminSpawned) {
                if (player.freeTicketRewardFunded || demo) room.foodPoolBalance += botWealth;
                else room.ownerBalance = (Number(room.ownerBalance) || 0) + botWealth;
                room.bots = room.bots.filter(b => b.id !== player.id);
                const currentHumans = effectiveHumanCountForBots(room, 'agar');
                const autoBotsCount = room.bots.filter(b => !b.adminSpawned).length;
                if (!demo && autoBotsCount < getTargetBots(currentHumans)) addBots(room, 1);
                return;
            }

            if (demoBot && advanceDemoBotCashout(room, player, {
                mode: 'agar', solPriceUsd: SOL_PRICE_USD,
                isUnsafe: () => {
                    if (botCells.length !== 1) return true;
                    const head = botCells[0];
                    const zone = room.resetZone;
                    if (zone?.progress > 0 && Math.hypot(head.x - zone.cx, head.y - zone.cy) + head.radius + 100 >= zone.radius) return true;
                    return allUsers.some(other => other !== player && other.cells?.some(cell => (
                        Math.hypot(cell.x - head.x, cell.y - head.y) < (cell.radius || 0) + head.radius + 190
                        && canAgarCellEat({ eaterCellUsd: agarCellDollarValue(other, cell), victimCellUsd: botWealth })
                    )));
                },
            })) {
                room.foodPoolBalance += botWealth;
                room.bots = room.bots.filter(bot => bot !== player);
                player.cells = []; // Invalidate this tick's cached collision cells.
                demoBotCashedOut = true;
                return;
            }

            // Existing paid-room bot cashouts continue to book owner profit.
            const isFreePlay = demo || room.isSandbox || room.isFreeTicketRoom || process.env.DEV_FREE_PLAY === 'true';
            if (!isFreePlay && !player.adminSpawned) {
                const head = botCells[0];
                const cashoutThreat = allUsers.some(other => {
                    if (other.id === player.id || !Array.isArray(other.cells)) return false;
                    const otherMass = playerTotalMass(other);
                    if (otherMass <= totalBotMass * 1.10) return false;
                    return other.cells.some(cell => Math.hypot(cell.x - head.x, cell.y - head.y) < 900);
                }) || (totalBotMass > 5 && room.viruses.some(virus => (
                    Math.hypot(virus.x - head.x, virus.y - head.y) < head.radius + 150
                )));

                if (player.isCashingOut) {
                    if (cashoutThreat) {
                        player.isCashingOut = false;
                        player.cashoutHoldActive = false;
                        player.cashoutHoldStartedAt = 0;
                        player.cashOutEndTime = 0;
                        player.cashOutRetryAt = Date.now() + BOT_CASHOUT_RETRY_MS;
                    } else if (Date.now() >= player.cashOutEndTime) {
                        room.ownerBalance = (Number(room.ownerBalance) || 0) + botWealth;
                        console.log(`🤖 Agar Bot ${player.username} cashed out $${botWealth.toFixed(2)} to owner profit.`);
                        room.botCashoutCount = (Number(room.botCashoutCount) || 0) + 1;
                        room.botCashoutUsd = (Number(room.botCashoutUsd) || 0) + botWealth;
                        room.bots = room.bots.filter(b => b.id !== player.id);
                        return;
                    }
                } else {
                    if (player.cashOutThreshold === undefined) {
                        const entryFee = room.entryFeeUsd ?? DEFAULT_ENTRY_FEE;
                        player.cashOutThreshold = entryFee * (1.0 + Math.random() * 0.8);
                    }
                    if (botWealth >= player.cashOutThreshold
                        && !cashoutThreat
                        && Date.now() >= (player.cashOutRetryAt || 0)) {
                        player.isCashingOut = true;
                        player.cashoutHoldActive = true;
                        player.cashoutHoldStartedAt = Date.now();
                        player.cashOutEndTime = player.cashoutHoldStartedAt + BOT_CASHOUT_DURATION_MS;
                        console.log(`⏱️ Agar Bot ${player.username} started cashout timer (threshold: $${player.cashOutThreshold.toFixed(2)})`);
                    }
                }
            }

            const head = botCells[0];

            if (!player.lastDecisionTime) player.lastDecisionTime = 0;
            if (!player.decisionDelay) player.decisionDelay = 250 + Math.random() * 300; // Human-like reaction time (250-550ms)

            // Uppdatera mål och beslut endast med jämna mellanrum (reaktionstid)
            if (!(demoBot && player.isCashingOut) && Date.now() - player.lastDecisionTime > player.decisionDelay) {
                player.lastDecisionTime = Date.now();
                player.decisionDelay = 250 + Math.random() * 300;

                let threat = null;
                let threatIsVirus = false;
                let targetPrey = null;
                let minDistThreat = 900; // Se faror på lite längre håll
                let minDistPrey = 600;

                // 1. SKANNA OMGIVNING (Hot och Byte)
                allUsers.forEach(u => {
                    if (u.id === player.id) return;
                    u.cells.forEach(c2 => {
                        const d = Math.hypot(c2.x - head.x, c2.y - head.y);
                        const otherTotalMass = playerTotalMass(u);

                        // HOT: Om någon är 10% större
                        if (otherTotalMass > totalBotMass * 1.10 && d < minDistThreat) {
                            minDistThreat = d;
                            threat = c2;
                            threatIsVirus = false;
                        }
                        // BYTE: Om någon är liten nog att ätas
                        else if (totalBotMass > otherTotalMass * 1.10 && d < minDistPrey) {
                            minDistPrey = d;
                            targetPrey = c2;
                        }
                    });
                });

                // VIRUS: Undvik om vi är stora nog att sprängas
                if (totalBotMass > 5.0) {
                    room.viruses.forEach(v => {
                        const d = Math.hypot(v.x - head.x, v.y - head.y);
                        if (d < head.radius + 150 && d < minDistThreat) {
                            minDistThreat = d;
                            threat = v;
                            threatIsVirus = true;
                        }
                    });
                }

                const now = Date.now();
                const latestCellSplitAt = botCells.reduce((latest, cell) => Math.max(latest, cell.lastSplit || 0), 0);
                const regroupAt = player.botRegroupAt || latestCellSplitAt + 900;
                const regrouping = botCells.length > 1 && now >= regroupAt;

                // 2. BESLUTSFATTANDE (Prioritering)
                if (threat) {
                    // FLY! Beräkna flyktvektor
                    let fleeX = head.x - threat.x;
                    let fleeY = head.y - threat.y;
                    const dist = Math.hypot(fleeX, fleeY) || 1;
                    fleeX /= dist;
                    fleeY /= dist;

                    // Wall avoidance (undvik att fastna i väggar)
                    const wallMargin = 400 + head.radius; // Börja svänga innan väggen
                    if (head.x < wallMargin) fleeX += (wallMargin - head.x) / wallMargin * 1.5;
                    if (head.x > c.worldWidth - wallMargin) fleeX -= (head.x - (c.worldWidth - wallMargin)) / wallMargin * 1.5;
                    if (head.y < wallMargin) fleeY += (wallMargin - head.y) / wallMargin * 1.5;
                    if (head.y > c.worldHeight - wallMargin) fleeY -= (head.y - (c.worldHeight - wallMargin)) / wallMargin * 1.5;

                    const fleeAngle = Math.atan2(fleeY, fleeX);
                    // Lägg till lite "panik-brus" i rörelsen (+- 15 grader)
                    const panicAngle = fleeAngle + (Math.random() - 0.5) * 0.5;
                    player.targetX = head.x + Math.cos(panicAngle) * 600;
                    player.targetY = head.y + Math.sin(panicAngle) * 600;

                    const escapePlan = !threatIsVirus && !player.isCashingOut && planAgarBotEscapeSplit({
                        cells: botCells,
                        threat,
                        now,
                        lastSplitAt: player.lastBotSplitAt || 0,
                        maxCells: c.maxCells,
                        massStart,
                    });
                    if (escapePlan) {
                        const splitCount = splitAgarCells(player, escapePlan.angle, now, {
                            maxNewCells: 1,
                            preferredCellId: escapePlan.sourceCellId,
                        });
                        if (splitCount > 0) {
                            player.lastBotSplitAt = now;
                            player.botRegroupAt = now + 1200;
                        }
                    }

                } else if (regrouping) {
                    // Equivalent to holding the mouse at the center of the screen:
                    // every piece moves toward the shared center and merges as soon
                    // as the normal merge timer permits it.
                    const center = getAgarBotCellCenter(botCells);
                    if (center) {
                        player.targetX = center.x;
                        player.targetY = center.y;
                    }
                } else if (targetPrey) {
                    // JAGA! Spring mot bytet med lite felmarginal för att simulera mänsklighet
                    player.targetX = targetPrey.x;
                    player.targetY = targetPrey.y;

                    const splitPlan = !player.isCashingOut && planAgarBotSplit({
                        cells: botCells,
                        prey: targetPrey,
                        now,
                        lastSplitAt: player.lastBotSplitAt || 0,
                        maxCells: c.maxCells,
                        massStart,
                    });
                    if (splitPlan) {
                        const splitCount = splitAgarCells(player, splitPlan.angle, now, {
                            maxNewCells: 1,
                            preferredCellId: splitPlan.sourceCellId,
                        });
                        if (splitCount > 0) {
                            player.lastBotSplitAt = now;
                            player.botRegroupAt = now + 900;
                        }
                    }

                } else {
                    // MAT: Hitta närmaste matbit
                    let nearestFood = null;
                    let minDistFood = 700;
                    room.food.forEach(f => {
                        const d = Math.hypot(f.x - head.x, f.y - head.y);
                        if (d < minDistFood) { minDistFood = d; nearestFood = f; }
                    });

                    if (nearestFood) {
                        player.targetX = nearestFood.x;
                        player.targetY = nearestFood.y;
                    } else if (Math.hypot((player.targetX || head.x) - head.x, (player.targetY || head.y) - head.y) < 100) {
                        // Vandra slumpmässigt
                        player.targetX = Math.max(200, Math.min(c.worldWidth - 200, head.x + (Math.random() - 0.5) * 1500));
                        player.targetY = Math.max(200, Math.min(c.worldHeight - 200, head.y + (Math.random() - 0.5) * 1500));
                    }
                }
            }

            if (botCells.length <= 1) player.botRegroupAt = 0;

            // Simulera input för fysikmotorn
            player.mouseX = player.targetX - head.x;
            player.mouseY = player.targetY - head.y;
        }

        let totalX = 0;
        let totalY = 0;
        let totalWeight = 0;
        const cellsToDelete = new Set();

        // Calculate absolute target position in the world
        ensureAgarMovementInput(player);
        const demoHolding = demoBot && player.isCashingOut;
        const targetWorldX = demoHolding ? player.cells[0].x : player.isBot ? player.targetX : (player.x + (player.mouseX || 0));
        const targetWorldY = demoHolding ? player.cells[0].y : player.isBot ? player.targetY : (player.y + (player.mouseY || 0));

        // 1. Beräkna rörelse för alla celler
        for (let i = 0; i < player.cells.length; i++) {
            const cell = player.cells[i];
            // Radius and the HUD's per-cell balance use the same proportional
            // USD source of truth. Recompute each tick so rejoins, mode
            // switches, and legacy in-memory cells cannot retain stale size.
            cell.radius = calculateAgarPlayerCellRadius(player, cell);
            
            // PHYSICS: Movement & Friction
            // Använder balans som bas för hastighet (normaliserad med faktor 50)
            const speed = (6 / Math.pow(Math.max(cell.balance, 1), 0.449)) * c.speedMult * (isSandbox ? (room.sandboxSpeedMultiplier ?? 1) : 1);
            
            // Calculate movement angle from individual cell to absolute mouse position
            const cellMouseX = targetWorldX - cell.x;
            const cellMouseY = targetWorldY - cell.y;
            const angle = Math.atan2(cellMouseY, cellMouseX);
            const distToMouse = Math.hypot(cellMouseX, cellMouseY);
            // Each split blob keeps movement speed based on its own size.
            const moveSpeed = distToMouse < 50 ? (speed * distToMouse / 50) : speed;
            
            const velX = (Math.cos(angle) * moveSpeed) + (cell.vx || 0);
            const velY = (Math.sin(angle) * moveSpeed) + (cell.vy || 0);
            cell.x += velX;
            cell.y += velY;
            cell.vX = velX; // Skicka med hastighet för slime-effekt
            cell.vY = velY;
            cell.vx *= 0.85; cell.vy *= 0.85;

            // BOUNDS
            const r = cell.radius;
            cell.x = Math.max(r, Math.min(c.worldWidth - r, cell.x));
            cell.y = Math.max(r, Math.min(c.worldHeight - r, cell.y));
        }


        resolveAgarOwnCells(player, Date.now(), massStart);
        if (!player.isBot) {
            applyAgarWealthTax(player, room, dollarStart);
        }

        // 2. Hantera kollisioner och merging
        for (let i = 0; i < player.cells.length; i++) {
            const cell = player.cells[i];
            if (cellsToDelete.has(cell.id)) continue;

            const r = cell.radius;
            const range = new Rectangle(cell.x, cell.y, r * 2, r * 2);
            const items = room.qt.query(range);

            for (const item of items) {
                if (cellsToDelete.has(cell.id)) break;

                if (item.type === 'food') {
                    const foodRadius = item.data.radius || 5;
                    if (Math.hypot(cell.x - item.data.x, cell.y - item.data.y) < r + foodRadius * 0.5) {
                        // Quadtree entries are a tick snapshot; another cell may
                        // already have consumed this exact blob.
                        if (!room.food.some(f => f.id === item.data.id)) continue;
                        applyAgarFoodPickup(cell, item.data, player, room);
                        cell.radius = calculateAgarPlayerCellRadius(player, cell);
                        room.food = room.food.filter(f => f.id !== item.data.id);
                    }
                } else if (item.type === 'ejected') {
                    const ejectRadius = item.data.radius || 10;
                    if (Math.hypot(cell.x - item.data.x, cell.y - item.data.y) < r + ejectRadius * 0.5) {
                        if (!room.ejected.some(e => e.id === item.data.id)) continue;
                        cell.balance += item.data.balance;
                        const s = playerDollarStart(player);
                        const dollarGain = item.data.dollarValue ?? (item.data.balance * s);
                        if (player.dollarBalance != null) {
                            player.dollarBalance = (player.dollarBalance || 0) + dollarGain;
                        }
                        cell.radius = calculateAgarPlayerCellRadius(player, cell);
                        room.ejected = room.ejected.filter(e => e.id !== item.data.id);
                    }
                } else if (item.type === 'virus') {
                    // Virusexplosion baserat på massa
                    const virusRadius = item.data.radius || 35;
                    if (Math.hypot(cell.x - item.data.x, cell.y - item.data.y) < r + virusRadius * 0.3 && cell.balance > massStart * 2) {
                        if (player.cells.length < c.maxCells) {
                            cell.balance /= 2;
                            player.cells.push({
                                id: Math.random().toString(36).substr(2, 9),
                                x: cell.x, y: cell.y, balance: cell.balance, radius: cell.radius, vx: Math.random() * 40 - 20, vy: Math.random() * 40 - 20, lastSplit: Date.now()
                            });
                            player.cells.forEach(currentCell => {
                                currentCell.radius = calculateAgarPlayerCellRadius(player, currentCell);
                            });
                            room.viruses = room.viruses.filter(v => v.id !== item.data.id);
                        }
                    }
                } else if (item.type === 'player' || item.type === 'bot') {
                    const otherCell = item.cell;
                    if (otherCell.id === cell.id || cellsToDelete.has(otherCell.id)) continue;
                    const d = Math.hypot(cell.x - otherCell.x, cell.y - otherCell.y);

                    if (item.socketId === player.id || item.botId === player.id) {
                        continue;
                    } else {
                        if (isSandbox && room.sandboxInvincible) continue;
                        const victim = room.players.find(p => p.id === item.socketId)
                            || room.bots.find(b => b.id === item.botId);

                        // Reject stale quadtree cells already consumed by another eater.
                        if (!victim?.cells?.some(c => c.id === otherCell.id)) continue;

                        // EXTERNAL: Eat
                        // Compare the same proportional USD shown on each blob.
                        // Raw mass can have a different USD ratio after food,
                        // so using it here allowed a lower-balance blob to eat
                        // a higher-balance one.
                        const eaterCellUsd = agarCellDollarValue(player, cell);
                        const victimCellUsd = agarCellDollarValue(victim, otherCell);
                        if (canAgarCellEat({ eaterCellUsd, victimCellUsd }) && d < r) {

                            // EKONOMI: Absorberar 100% av cellmassan + proportionell dollar-andel
                            cell.balance += otherCell.balance;
                            transferAgarDollars(victim, player, otherCell.balance);
                            cell.radius = calculateAgarPlayerCellRadius(player, cell);
                            if (victim) {
                                const willEliminate = !victim.isBot && victim.cells.length === 1 && victim.cells[0].id === otherCell.id;
                                const balanceAtDeath = willEliminate
                                    ? (victim.dollarBalance ?? victim.cells.reduce((s, c) => s + c.balance, 0))
                                    : 0;

                                victim.cells = victim.cells.filter(c => c.id !== otherCell.id);
                                if (victim.cells.length === 0) {
                                    emitGameKill(io, room, 'agar', player, victim);
                                    if (!victim.isBot) {
                                        keepAgarSpectator(room, victim);
                                        io.to(victim.id).emit('RIP');
                                        const victimMongoId = victim.mongoId;
                                        const sessionPlaytime = Date.now() - victim.startTime;

                                        if (!victim.personalFreePlay) User.findByIdAndUpdate(victimMongoId, { $inc: { playtime: sessionPlaytime } })
                                            .catch(err => console.error("Error updating playtime on death:", err));

                                        if (victimMongoId) Transaction.create({
                                            userId: victimMongoId,
                                            type: 'game',
                                            amount: balanceAtDeath,
                                            meta: {
                                                reason: victim.isTournament ? 'Tournament Death' : 'Arena Death',
                                                event: 'death',
                                                mode: victim.mode || 'agar',
                                                entryFeeUsd: victim.tournamentEntryFeeUsd ?? victim.entryFeeUsd ?? DEFAULT_ENTRY_FEE,
                                                inGameBalanceUsd: balanceAtDeath,
                                                isFreeTicketPlay: !!victim.isFreeTicketPlay,
                                                gameSessionId: victim.gameSessionId || null,
                                                ...(victim.isTournament ? {
                                                    tournamentId: victim.tournamentId,
                                                    attempt: victim.tournamentAttempt,
                                                } : {}),
                                                ...(victim.personalFreePlay ? { simulated: true } : {}),
                                            },
                                            excludedFromReports: !!victim.personalFreePlay,
                                            status: 'confirmed',
                                        }).catch(err => console.error("Error logging agar death:", err));

                                        room.players = room.players.filter(p => p.id !== victim.id);
                                    } else {
                                        // Ta bort botten och spawna en ny direkt
                                        room.bots = room.bots.filter(b => b.id !== victim.id);
                                        const currentHumans = effectiveHumanCountForBots(room, 'agar');
                                        const autoBotsCount = room.bots.filter(b => !b.adminSpawned).length;
                                        if (!demo && autoBotsCount < getTargetBots(currentHumans)) addBots(room, 1);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // 3. Städa upp raderade celler och beräkna nytt centrum
        if (cellsToDelete.size > 0) {
            player.cells = player.cells.filter(c => !cellsToDelete.has(c.id));
        }

        player.cells.forEach(cell => {
            const weight = Math.max(0.0001, cell.balance);
            totalX += cell.x * weight;
            totalY += cell.y * weight;
            totalWeight += weight;
        });

        // Visual mass and funded dollars are deliberately separate ledgers.
        // Food/collisions/ejection update dollarBalance at the moment value is
        // transferred; deriving it again from mass here duplicated food value.
        player.dollarBalance = Math.max(0, Number(player.dollarBalance) || 0);
        player.balance = player.dollarBalance;

        if (player.cells.length > 0) {
            player.x = totalX / totalWeight;
            player.y = totalY / totalWeight;
        }
        } catch (err) {
            logGameLoopError('agar player tick ' + (player?.id || 'unknown'), err);
        }
    });

    if (agarAwake) room.ejected.forEach(e => { e.x += e.vx; e.y += e.vy; e.vx *= 0.9; e.vy *= 0.9; });

    if (demoBotCashedOut) allUsers = allUsers.filter(player => player.cells?.length);
    if (agarAwake) rebuildQuadTree(room, allUsers);

    // Slither server-side physics tick (40Hz) — network broadcast at 40Hz
    room.resetAt = room.startTime + c.roomDuration;
    const slitherLeaderboard = slitherAwake ? processSlitherRoom(room, io, User, Transaction, SOL_PRICE_USD) : null;

    const slitherMeta = {
        zone: room.isSandbox ? room.sandboxZone || null : getArenaResetZone(room.startTime + c.roomDuration, Date.now(), { radius: SLITHER.worldHalf }),
        resetTime: room.startTime + c.roomDuration,
        solPrice: SOL_PRICE_USD,
        isResetting: room.isResetting,
        battleRoyale: room.isBattleRoyale === true,
    };
    if (slitherAwake) broadcastSlitherState(room, io, slitherLeaderboard, slitherMeta);

    // Skicka leaderboard separat för prestanda (Inkludera bottar)
    const leaderboardData = allUsers
        .map(p => ({
            id: p.id,
            name: p.username,
            massTotal: arenaCashoutUsd(p),
            balance: arenaCashoutUsd(p),
        }))
        .sort((a, b) => b.balance - a.balance)
        .slice(0, 10);

    // Skapa en kopia för leaderboard med USD-värden
    const visualLeaderboard = leaderboardData.map(entry => ({
        ...entry,
        massTotal: Number(entry.massTotal).toFixed(2),
        balance: Number(entry.balance).toFixed(2)
    }));

    if (isSandbox) {
        room.sandboxNetworkTick = (room.sandboxNetworkTick || 0) + 1;
        if (room.sandboxNetworkTick % 2 !== 0) return;
    }

    const agarReceivers = [
        ...room.players.filter(p => p.mode !== 'slither' && !p.disconnected),
        ...(room.agarSpectators || []),
    ];
    const serializedAgarUsers = new Map(allUsers.map(player => [player.id, serializeAgarPlayer(player)]));
    const snapshotNow = Date.now();
    agarReceivers.forEach(p => {
        if (!isGameTransportReady(io, p.id)) return;
        const schedule = getAgarSnapshotSchedule(room, p, snapshotNow);

        // Spatial filtering — food range is wider than entity range to reduce edge pop-in.
        const pad = 500;
        const foodPad = 960;
        const rangeX = (p.screenWidth || 1920) / 2 + pad;
        const rangeY = (p.screenHeight || 1080) / 2 + pad;
        const viewRange = new Rectangle(p.x, p.y, rangeX, rangeY);
        const foodRange = new Rectangle(p.x, p.y, rangeX + foodPad, rangeY + foodPad);
        const visibleItems = room.qt.query(viewRange);
        const foodItems = schedule.food ? room.qt.query(foodRange) : [];

        const visibleFood = [];
        const visibleViruses = [];
        const visibleEjected = [];
        const visibleUsersSet = new Set();
        if (!p.cashoutSettling && !p.isAgarSpectator) visibleUsersSet.add(p);
        visibleItems.forEach(item => {
            if (item.type === 'virus') visibleViruses.push(item.data);
            else if (item.type === 'ejected') visibleEjected.push(item.data);
            else if (item.type === 'player' || item.type === 'bot') {
                const id = item.socketId || item.botId;
                const found = userMap.get(id);
                if (found) visibleUsersSet.add(found);
            }
        });
        foodItems.forEach(item => {
            if (item.type === 'food') visibleFood.push(item.data);
        });
        const minimapHalf = Math.max((p.screenWidth || 1920) / 2, (p.screenHeight || 1080) / 2) * 2.35;
        const threatHalf = minimapHalf * 1.55;
        const minimapRange = new Rectangle(p.x, p.y, minimapHalf, minimapHalf);
        const minimapItems = schedule.minimap ? room.qt.query(minimapRange) : [];

        const minimapPlayers = allUsers
            .filter(u => p.isAgarSpectator || u.id === p.id)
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
        const minimapViruses = [];
        const minimapEjected = [];
        minimapItems.forEach(item => {
            if (item.type === 'food') {
                minimapFood.push({
                    x: Math.round(item.data.x),
                    y: Math.round(item.data.y),
                    g: !!item.data.golden,
                    h: item.data.hue,
                });
            } else if (item.type === 'virus') {
                minimapViruses.push({ x: Math.round(item.data.x), y: Math.round(item.data.y) });
            } else if (item.type === 'ejected') {
                minimapEjected.push({ x: Math.round(item.data.x), y: Math.round(item.data.y) });
            }
        });
        if (minimapFood.length > 220) minimapFood.length = 220;

        const minimap = {
            warnings: schedule.minimap ? directionalWarnings(p, allUsers, { minDistance: Math.max(p.screenWidth || 1920, p.screenHeight || 1080) / 2, maxDistance: threatHalf }) : [],
            players: minimapPlayers,
            food: minimapFood,
            viruses: minimapViruses,
            ejected: minimapEjected,
        };

        emitGameSnapshot(io, p.id, 'serverTellPlayerMove', [
            serializedAgarUsers.get(p.id) || serializeAgarPlayer(p),
            Array.from(visibleUsersSet, user => serializedAgarUsers.get(user.id) || serializeAgarPlayer(user)),
            schedule.food ? visibleFood : null,
            visibleEjected,
            visibleViruses,
            {
            snapshotAt: snapshotNow,
            resetTime: room.startTime + c.roomDuration,
            solPrice: SOL_PRICE_USD,
            zone: room.resetZone,
            ...(schedule.minimap ? { minimap } : {}),
            ...(p.isAgarSpectator ? {
                spectating: true,
                spectateTargets: allUsers.map(user => ({
                    id: user.id,
                    name: user.username || user.name || 'Player',
                    x: user.x,
                    y: user.y,
                })),
            } : {}),
            ...(isSandbox ? {
                sandbox: true, zone: room.sandboxZone ? {
                    cx: room.sandboxZone.cx,
                    cy: room.sandboxZone.cy,
                    radius: room.sandboxZone.radius,
                    shrinking: room.sandboxZone.shrinking,
                } : null
            } : {}),
        }]);
        if (schedule.leaderboard) {
            io.to(p.id).emit('leaderboard', { leaderboard: visualLeaderboard });
        }
    });
}

function maybeLogNormalRoomValueInvariant(room, now = Date.now()) {
    if (!room
        || DEV_FREE_PLAY
        || room.isFreeTicketRoom
        || room.isPersonalFreePlay
        || room.isSandbox
        || room.isTournament
        || room.isBattleRoyale) return;
    if (now - (room._lastValueInvariantCheckAt || 0) < 2_000) return;
    room._lastValueInvariantCheckAt = now;

    const snapshot = calculateNormalRoomValue(room);
    const toleranceUsd = Math.max(0.0001, snapshot.fundedEntryUsd * 1e-7);
    const fingerprint = `economy-invariant:${room.id}`;
    if (snapshot.excessUsd <= toleranceUsd) {
        if (room._economyInvariantIssueOpen || !room._economyInvariantHealthySynced) {
            room._economyInvariantIssueOpen = false;
            room._economyInvariantHealthySynced = true;
            void resolveAdminIssue(fingerprint);
        }
        return;
    }
    if (now - (room._lastValueInvariantCriticalAt || 0) < 30_000) return;
    room._lastValueInvariantCriticalAt = now;
    room._economyInvariantIssueOpen = true;
    room._economyInvariantHealthySynced = false;
    console.error(
        `[CRITICAL ECONOMY INVARIANT] ${room.id} contains $${snapshot.accountedUsd.toFixed(6)} `
        + `against $${snapshot.fundedEntryUsd.toFixed(6)} of paid entry funding `
        + `(excess $${snapshot.excessUsd.toFixed(6)}).`,
        snapshot,
    );
    void recordAdminIssue({
        fingerprint,
        severity: 'critical',
        category: 'economy',
        code: 'live_value_exceeds_funding',
        title: 'Live game value exceeds paid funding',
        message: `Room ${room.id} contains $${snapshot.accountedUsd.toFixed(6)} against $${snapshot.fundedEntryUsd.toFixed(6)} of paid entry funding.`,
        roomId: room.id,
        mode: room.mode,
        expectedUsd: snapshot.fundedEntryUsd,
        actualUsd: snapshot.accountedUsd,
        differenceUsd: snapshot.excessUsd,
        context: snapshot,
    });
}

function maybeLogSurvivRoomValueInvariant(room, now = Date.now()) {
    if (!room
        || DEV_FREE_PLAY
        || room.isPersonalFreePlay
        || room.isSandbox
        || room.isTournament
        || room.isBattleRoyale) return;
    if (now - (room._lastValueInvariantCheckAt || 0) < 2_000) return;
    room._lastValueInvariantCheckAt = now;

    const snapshot = calculateSurvivRoomValue(room);
    const toleranceUsd = Math.max(0.0001, snapshot.fundedEntryUsd * 1e-7);
    const fingerprint = `economy-invariant:${room.id}`;
    if (snapshot.excessUsd <= toleranceUsd) {
        if (room._economyInvariantIssueOpen || !room._economyInvariantHealthySynced) {
            room._economyInvariantIssueOpen = false;
            room._economyInvariantHealthySynced = true;
            void resolveAdminIssue(fingerprint);
        }
        return;
    }
    if (now - (room._lastValueInvariantCriticalAt || 0) < 30_000) return;
    room._lastValueInvariantCriticalAt = now;
    room._economyInvariantIssueOpen = true;
    room._economyInvariantHealthySynced = false;
    console.error(
        `[CRITICAL SURVIV ECONOMY INVARIANT] ${room.id} contains $${snapshot.accountedUsd.toFixed(6)} `
        + `against $${snapshot.fundedEntryUsd.toFixed(6)} of paid entry funding `
        + `(excess $${snapshot.excessUsd.toFixed(6)}).`,
        snapshot,
    );
    void recordAdminIssue({
        fingerprint,
        severity: 'critical',
        category: 'economy',
        code: 'surviv_live_value_exceeds_funding',
        title: 'Surviv value exceeds paid funding',
        message: `Room ${room.id} contains $${snapshot.accountedUsd.toFixed(6)} against $${snapshot.fundedEntryUsd.toFixed(6)} of paid entry funding.`,
        roomId: room.id,
        mode: 'surviv',
        expectedUsd: snapshot.fundedEntryUsd,
        actualUsd: snapshot.accountedUsd,
        differenceUsd: snapshot.excessUsd,
        context: snapshot,
    });
}


const PORT = process.env.PORT || 5000;

// Keep CORS headers on unhandled errors (e.g. during Railway restarts)
app.use((err, req, res, next) => {
    applyCorsHeaders(req, res);
    console.error('Unhandled error:', err);
    const status = Number(err?.status || err?.statusCode) || 500;
    // Express reports malformed/aborted client payloads through this handler
    // as 400s. They are rejected requests, not backend payout failures, and
    // should not hide real cashout problems in the Issues tab.
    if (status >= 500) {
        void recordAdminIssue({
            fingerprint: `unhandled-http:${req.method}:${req.route?.path || req.path || 'unknown'}`,
            severity: 'error',
            category: 'system',
            code: 'unhandled_http_error',
            title: 'Unhandled backend request error',
            message: String(err?.message || err || 'Unknown backend error'),
            userId: req.user?.id || null,
            context: { method: req.method, path: req.route?.path || req.path || '' },
        });
    }
    if (!res.headersSent) {
        res.status(status).json({ error: status >= 500 ? 'Internal server error' : String(err?.message || 'Bad Request') });
    }
});

httpServer.listen(PORT, () => console.log(`Servern körs på port ${PORT}`));
