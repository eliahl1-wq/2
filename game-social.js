export function emitGameSocial(io, room, mode, event, payload) {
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

function playerName(player) {
    return String(player.name ?? player.username ?? '').trim().slice(0, 32) || (player.isBot ? 'Bot' : 'Player');
}

export function emitGameKill(io, room, mode, killer, victim) {
    if (!killer || killer.id === victim.id) return;
    const sentAt = Date.now();
    emitGameSocial(io, room, mode, 'gameKillFeed', {
        id: `kill:${victim.id}:${sentAt}`,
        killer: playerName(killer),
        victim: playerName(victim),
        sentAt,
    });
}
