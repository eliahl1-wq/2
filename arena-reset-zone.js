export const RESET_ZONE_DURATION_MS = 10 * 60 * 1000;
export const ARENA_ENTRY_CLOSE_MS = 2 * 60 * 1000;
export const ARENA_ENTRY_CLOSED_MESSAGE = 'New entries are closed for the arena reset. Try again after the reset.';
export const NO_SAFE_SPAWN_MESSAGE = 'No safe spawn remains inside the closing zone. Please wait for the reset.';

export function getArenaEntryWindow(resetAt, now = Date.now(), resetting = false, durationMs = Infinity) {
    const closeMs = Math.min(ARENA_ENTRY_CLOSE_MS, durationMs / 5);
    return {
        closed: resetting || (Number.isFinite(resetAt) && now >= resetAt - closeMs),
        closesInMs: Number.isFinite(resetAt) ? Math.max(0, resetAt - closeMs - now) : null,
        resetsInMs: Number.isFinite(resetAt) ? Math.max(0, resetAt - now) : null,
    };
}

export function isInsideSpawnZone(zone, x, y, margin = 0) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (!zone) return true;
    return !zone.fullyClosed && zone.radius > margin
        && Math.hypot(x - (zone.cx ?? zone.x), y - (zone.cy ?? zone.y)) <= zone.radius - margin;
}

export function sampleZoneSpawn(zone, margin, random = Math.random) {
    const cx = zone.cx ?? zone.x, cy = zone.cy ?? zone.y;
    if (!isInsideSpawnZone(zone, cx, cy, margin)) return null;
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random()) * (zone.radius - margin);
    return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
}

export function pickRectangularArenaSpawn(width, height, radius, zone, random = Math.random) {
    for (let i = 0; i < (zone ? 32 : 1); i++) {
        const point = zone ? sampleZoneSpawn(zone, radius + 16, random) : { x: random() * width, y: random() * height };
        if (!point) return null;
        const x = Math.max(radius, Math.min(width - radius, point.x));
        const y = Math.max(radius, Math.min(height - radius, point.y));
        if (isInsideSpawnZone(zone, x, y, radius + 16)) return { x, y };
    }
    return null;
}

export function getArenaResetZone(resetAt, now, { cx = 0, cy = 0, radius }) {
    if (!Number.isFinite(resetAt) || !Number.isFinite(radius)) return null;
    const startsAt = resetAt - RESET_ZONE_DURATION_MS;
    // Close one simulation second before the maintenance boundary so a final
    // death is processed before the existing settlement/reset transaction.
    const progress = Math.max(0, Math.min(1, (now - startsAt) / (RESET_ZONE_DURATION_MS - 1000)));
    return { cx, cy, x: cx, y: cy, radius: radius * (1 - progress), progress,
        shrinking: progress > 0 && progress < 1, fullyClosed: progress >= 1,
        startsInMs: Math.max(0, startsAt - now), endsInMs: Math.max(0, resetAt - now), resetZone: true };
}

export function isResetZoneLethal(entity, x, y, zone, now) {
    if (!zone || zone.progress <= 0 || entity.cashoutSettling || entity._arenaCashoutReservationUsd > 0) {
        entity._resetZoneOutsideAt = null; return false;
    }
    if (zone.fullyClosed) return true;
    if (Math.hypot(x - zone.cx, y - zone.cy) <= zone.radius) {
        entity._resetZoneOutsideAt = null; return false;
    }
    entity._resetZoneOutsideAt ??= now;
    return now - entity._resetZoneOutsideAt >= 3000;
}

export function applyAgarResetZone(room, zone, now, onDeath = () => {}) {
    if (!zone?.progress || room.isBattleRoyale || room.isTournament || room.isSandbox) return;
    for (const entity of [...room.players, ...room.bots]) {
        if (entity.mode === 'slither' || entity.isAgarSpectator || !entity.cells?.length) continue;
        const mass = entity.cells.reduce((s,c) => s + Math.max(.0001, Number(c.balance) || 0), 0);
        const x = entity.cells.reduce((s,c) => s + c.x * Math.max(.0001, Number(c.balance) || 0), 0) / mass;
        const y = entity.cells.reduce((s,c) => s + c.y * Math.max(.0001, Number(c.balance) || 0), 0) / mass;
        if (!isResetZoneLethal(entity, x, y, zone, now)) continue;
        const dollars = Math.max(0, Number(entity.dollarBalance ?? entity.balance) || 0);
        // Move the existing stake back to funded map reserves, never mint or
        // destroy it. The existing reset sweep later owns uncollected value.
        room.foodPoolBalance = (Number(room.foodPoolBalance) || 0) + dollars;
        entity.dollarBalance = 0; entity.balance = 0; entity.cells = [];
        room.players = room.players.filter(p => p !== entity);
        room.bots = room.bots.filter(p => p !== entity);
        onDeath(entity, dollars);
    }
}
