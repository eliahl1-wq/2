// Read-only reconciliation. The reset never broadcasts or creates transactions.
export async function archivedEscrowResolution({ match, settlement, payments }) {
    const { paid, players, quote } = match;
    if (!paid?.resetReconciliation || paid.closed === true) return null;
    const signature = settlement?.signature || paid.settlementSignature;
    if (settlement && !settlement.signature) return null;
    if (paid.settlementSignature && signature !== paid.settlementSignature) return null;
    try {
        if (signature) {
            let status = await payments.inspectSettlementAttempt(signature);
            if (status === 'unknown' && settlement?.signature === signature && payments.inspectArchivedSettlementExpiry) {
                status = await payments.inspectArchivedSettlementExpiry(settlement, match._id);
            }
            if (status === 'settled') return { status: 'settled_before_test_reset', signature };
            if (!['failed', 'expired'].includes(status)) return null;
        }
        // Accept already-confirmed receipts from the server. Legacy pending
        // deposits are checked without broadcast; ambiguity keeps a reserve.
        if (!paid.funding || typeof paid.funding !== 'object' || Array.isArray(paid.funding)
            || !Array.isArray(players) || players.length !== 2 || new Set(players.map(p => p.id)).size !== 2
            || !Number.isSafeInteger(quote?.stakeLamports) || quote.stakeLamports <= 0) return null;
        const references = new Set();
        for (const [id, attempt] of Object.entries(paid.funding)) {
            if (!attempt || !players.some(p => p.id === id)) return null;
            if (attempt.state === 'failed' && !attempt.hold) continue;
            const intent = attempt.intent;
            if (!attempt.signature || references.has(attempt.signature) || intent?.playerId !== id
                || intent.matchId !== match._id || intent.escrow !== paid.escrow || intent.amountLamports !== quote.stakeLamports) return null;
            references.add(attempt.signature);
            const verdict = attempt.state === 'confirmed' ? attempt : await payments.reconcileFunding(attempt, false);
            if (verdict?.state === 'failed' && !verdict.hold && !attempt.hold) continue;
            const hold = verdict?.hold;
            if (verdict?.state !== 'confirmed' || hold?.state !== 'confirmed' || hold.reference !== attempt.signature
                || hold.playerId !== id || hold.matchId !== match._id || hold.amountLamports !== quote.stakeLamports) return null;
        }
        return { status: 'owner_test_reservation_released' };
    } catch { return null; }
}
