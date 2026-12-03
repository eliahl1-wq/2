const REVIEW = new Set(['awaiting_review', 'funding_review']);

// A release is not a payout: the normal withdrawal flow still controls the
// wallet, the configured destination, reserve and fees.
export async function verifyOwnerTestRelease({ match, payments, settlement }) {
    const { paid, players, quote, result } = match;
    const failedRefund = paid?.status === 'settlement_review' && paid?.decision === 'refund'
        && !paid?.settlementSignature && typeof settlement?.signature === 'string';
    const uncommitted = REVIEW.has(paid?.status) && paid?.decision == null
        && !paid?.settlementSignature && !paid?.failedRefundSignature && !settlement;
    if (!payments || match.entry !== 'sol' || paid?.closed !== false
        || !['completed', 'disputed', 'cancelled', 'expired'].includes(match.state)
        || (!uncommitted && !failedRefund) || result?.verifiedAt
        || !payments.escrowAddress || !payments.platformVault
        || payments.escrowAddress === payments.platformVault
        || paid.escrow !== payments.escrowAddress || paid.vault !== payments.platformVault
        || ![payments.escrowAddress, payments.legacyFeePayerAddress].filter(Boolean).includes(paid.feePayer)
        || !Array.isArray(players) || players.length !== 2
        || !players.every(p => /^[a-f0-9]{24}$/i.test(p?.id || ''))
        || new Set(players.map(p => p.id)).size !== 2
        || !paid.funding || typeof paid.funding !== 'object' || Array.isArray(paid.funding)
        || !Number.isSafeInteger(quote?.stakeLamports) || quote.stakeLamports <= 0) return null;

    const confirmed = [];
    for (const [id, attempt] of Object.entries(paid.funding)) {
        const { intent, hold, signature } = attempt || {};
        if (!players.some(p => p.id === id)) return null;
        if (attempt?.state === 'failed' && !hold) continue;
        if (attempt?.state !== 'confirmed' || !intent?.source || !signature
            || intent.playerId !== id || intent.matchId !== match._id || intent.escrow !== paid.escrow
            || intent.amountLamports !== quote.stakeLamports
            || hold?.state !== 'confirmed' || hold.reference !== signature
            || hold.matchId !== match._id || hold.playerId !== id
            || hold.amountLamports !== quote.stakeLamports) return null;
        confirmed.push(attempt);
    }
    const amountLamports = quote.stakeLamports * confirmed.length;
    if (!confirmed.length || !Number.isSafeInteger(amountLamports)
        || new Set(confirmed.map(a => a.signature)).size !== confirmed.length) return null;

    try {
        // A signed refund is only safe to leave behind if Solana proves that it
        // irreversibly failed and it matches the original funding precisely.
        if (failedRefund && (!Array.isArray(settlement.transfers) || settlement.transfers.length !== confirmed.length
            || confirmed.some(a => !settlement.transfers.some(t => t.kind === 'refund' && t.recipientId === a.intent.playerId
                && t.to === a.intent.source && t.amountLamports === a.intent.amountLamports))
            || await payments.inspectSettlementAttempt(settlement.signature) !== 'failed')) return null;
        const verdicts = await Promise.all(confirmed.map(attempt => payments.reconcileFunding(attempt, false)));
        if (verdicts.some((v, i) => v?.state !== 'confirmed'
            || v.hold?.reference !== confirmed[i].signature || v.hold?.amountLamports !== quote.stakeLamports
            || v.hold?.playerId !== confirmed[i].intent.playerId || v.hold?.matchId !== match._id)) return null;
        const balance = await payments.escrowBalanceAboveRent();
        if (!Number.isSafeInteger(balance) || balance < amountLamports) return null;
    } catch { return null; }

    return { matchId: match._id, escrow: paid.escrow, vault: paid.vault, amountLamports,
        fundingSignatures: confirmed.map(a => a.signature).sort(),
        existingDecision: paid.decision ?? null, priorFailedSignature: failedRefund ? settlement.signature : null };
}
