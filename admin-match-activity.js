// This operational view is deliberately separate from customer/financial KPIs.
// It includes matches involving the owner's account but not archived Clash tests.
export function adminMatchActivity({ clash, battleRoyale, liveBattleRoyale, usernames }) {
    const name = (id, fallback) => usernames.get(String(id)) || fallback;
    const clashRows = clash.map(room => ({
        id: room._id, mode: room.mode === 'classic-1v1' ? 'clash-royale-classic' : 'clash-royale',
        at: room.result?.battleAt || room.opensAt || room.createdAt,
        entry: room.entry === 'sol' ? 'SOL' : 'Free Demo',
        status: room.state === 'completed' && room.result?.verifiedAt ? 'Verified battle'
            : room.state === 'battle' ? 'Battle window open'
                : ['ready', 'baseline', 'armed'].includes(room.state) ? 'Setting up' : 'No verified result',
        players: (room.players || []).map(player => name(player.id, player.name || 'Unknown player')),
        winner: room.result?.verifiedAt && room.result.winnerId != null
            ? name(room.result.winnerId, room.players?.find(player => player.id === room.result.winnerId)?.name) : null,
    }));
    const live = liveBattleRoyale.filter(room => ['active', 'countdown'].includes(room.status));
    const liveIds = new Set(live.map(room => room.id));
    const battleRows = [
        ...live.map(room => ({ id: room.id, mode: `br-${room.variant}`, at: room.countdownEndsAt,
            entry: room.personalFreePlay ? 'Free Demo' : 'SOL',
            status: room.status === 'countdown' ? 'Starting' : 'In progress',
            players: room.players.filter(player => !player.isBot).map(player => name(player.mongoId, player.username || 'Unknown player')),
            playerCount: room.playerCount })),
        ...battleRoyale.filter(room => !liveIds.has(room._id)).map(room => ({
            id: room._id, mode: `br-${room.variant}`, at: room.at, entry: room.simulated ? 'Free Demo' : 'SOL',
            status: room.winnerId ? 'Winner recorded' : 'Gameplay recorded',
            players: room.players.map(id => name(id, 'Unknown player')),
            winner: room.winnerId ? name(room.winnerId, 'Unknown player') : null,
        })),
    ];
    return { clash: clashRows, battleRoyale: battleRows.slice(0, 12) };
}
