import { PLATFORM_CASHOUT_FEE_BPS } from '../affiliate-config.js';
import { multiplyMicrosByBps } from '../affiliate-money.js';

// Offline arithmetic only. Do not feed this caller-supplied data or use this as a
// wallet executor. Future callers must read an immutable quote and confirmed holds
// from custody storage after taking a match-level settlement lock.
export function quoteClashStake(stakeLamports, feeBps = PLATFORM_CASHOUT_FEE_BPS) {
    if (!Number.isSafeInteger(stakeLamports) || stakeLamports <= 0 || !Number.isSafeInteger(stakeLamports * 2)) {
        throw new RangeError('Clash stake and pot must be positive safe integers in lamports.');
    }
    const potLamports = stakeLamports * 2;
    // The shared multiplier works in any integer unit, with the same half-up
    // convention as arenifi's cashout fee. Here the unit is lamports, not USD.
    const feeLamports = multiplyMicrosByBps(potLamports, feeBps);
    return { stakeLamports, feeBps, potLamports, feeLamports, payoutLamports: potLamports - feeLamports };
}

export function planClashSettlement({ matchId, playerIds, quote, holds, state, result }) {
    const pending = reason => ({ status: 'hold', reason, transfers: [] });
    if (typeof matchId !== 'string' || !matchId || !Array.isArray(playerIds) || playerIds.length !== 2
        || playerIds.some(id => typeof id !== 'string' || !id) || new Set(playerIds).size !== 2) throw new TypeError('Expected a match with two different players.');
    if (!Number.isSafeInteger(quote?.feeBps)) throw new TypeError('Expected the fee rate locked at entry.');
    const { stakeLamports, feeLamports, payoutLamports } = quoteClashStake(quote.stakeLamports, quote.feeBps);
    const settlementKey = `clash:${matchId}`;
    const plan = transfers => ({ status: 'planned', settlementKey, transfers });
    if (state === 'unfunded_refund' && Array.isArray(holds) && holds.length === 1) {
        const hold = holds[0];
        if (hold?.matchId !== matchId || !playerIds.includes(hold.playerId) || hold.state !== 'confirmed'
            || hold.amountLamports !== stakeLamports || typeof hold.reference !== 'string' || !hold.reference) return pending('custody_not_confirmed');
        return plan([{ key: `${settlementKey}:partial-refund`, kind: 'refund', recipientId: hold.playerId, amountLamports: stakeLamports }]);
    }
    if (!Array.isArray(holds) || holds.length !== 2 || !playerIds.every(id => holds.some(hold => hold?.playerId === id
        && hold.matchId === matchId && hold.state === 'confirmed' && hold.amountLamports === stakeLamports
        && typeof hold.reference === 'string' && hold.reference.length > 0))
        || holds[0].reference === holds[1].reference) return pending('custody_not_confirmed');

    const refund = () => plan([...playerIds].sort().map((recipientId, index) => ({
        key: `${settlementKey}:refund:${index}`, kind: 'refund', recipientId, amountLamports: stakeLamports,
    })));
    if (state === 'cancelled') return refund();
    if (state !== 'completed') return pending(state === 'disputed' || state === 'expired' ? 'requires_review' : 'match_not_complete');
    if (result?.verifiedByBothLogs !== true) return pending('result_not_verified');
    if (result.winnerId === null) return refund();
    if (!playerIds.includes(result.winnerId)) return pending('unknown_winner');
    if (payoutLamports === 0) return pending('no_winner_payout');
    return plan([
        { key: `${settlementKey}:winner`, kind: 'winner', recipientId: result.winnerId, amountLamports: payoutLamports },
        ...(feeLamports ? [{ key: `${settlementKey}:platform`, kind: 'platform', amountLamports: feeLamports }] : []),
    ]);
}
