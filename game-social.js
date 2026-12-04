const roomHistories = new WeakMap();
const HISTORY_PAGE_SIZE = 100;

function historyFor(room, mode) {
    let histories = roomHistories.get(room);
    if (!histories) roomHistories.set(room, histories = new Map());
    const key = room.isBattleRoyale ? room.variant : mode;
    let entries = histories.get(key);
    if (!entries) histories.set(key, entries = []);
    return entries;
}

export function recordGameChat(room, mode, entry) {
    historyFor(room, mode).push(entry);
}

export function readGameChat(room, mode, before) {
    const entries = historyFor(room, mode);
    const end = Number.isSafeInteger(before) ? Math.min(entries.length, Math.max(0, before)) : entries.length;
    const start = Math.max(0, end - HISTORY_PAGE_SIZE);
    return { entries: entries.slice(start, end), before: start || null };
}

export function emitGameSocial(io, room, mode, event, payload) {
    if (event === 'gameChatMessage' || event === 'gameKillFeed') {
        recordGameChat(room, mode, payload);
    }
    const spectators = room.isCompetitiveSlither
        ? room.competitiveSpectators
        : room.isSurviv || mode === 'slither'
            ? room.spectators
            : mode === 'agar' ? room.agarSpectators : [];
    const emitted = new Set();
    for (const recipient of [...(room.players || []), ...(spectators || [])]) {
        if (!recipient?.id || recipient.isBot || recipient.disconnected) continue;
        if (!room.isBattleRoyale && mode && recipient.mode && recipient.mode !== mode) continue;
        if (emitted.has(recipient.id)) continue;
        emitted.add(recipient.id);
        io.to(recipient.id).emit(event, payload);
    }
}

export function gameChatPlayerName(player) {
    if (player.isBot || player.hideName) return '???';
    return String(player.name ?? player.username ?? '').trim().slice(0, 32) || '???';
}

export function emitGameKill(io, room, mode, killer, victim) {
    if (!killer || killer.id === victim.id || (killer.isBot && victim.isBot)) return;
    const sentAt = Date.now();
    emitGameSocial(io, room, mode, 'gameKillFeed', {
        id: `kill:${victim.id}:${sentAt}`,
        killer: gameChatPlayerName(killer),
        victim: gameChatPlayerName(victim),
        sentAt,
    });
}
