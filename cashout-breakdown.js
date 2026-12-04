export function cashoutBreakdown(meta) {
    if (!Number.isInteger(meta?.cashoutFeeBps) || !Number.isSafeInteger(meta.grossCashoutUsdMicros)
        || !Number.isSafeInteger(meta.platformFeeUsdMicros)) return undefined;
    const gross = meta.grossCashoutUsdMicros / 1e6;
    return {
        grossUsd: Number.isFinite(meta.requestedDollarBalance) ? meta.requestedDollarBalance : gross,
        feeBps: meta.cashoutFeeBps,
        feeUsd: meta.platformFeeUsdMicros / 1e6,
        ledgerShortfallUsd: Number(meta.roomLedgerShortfallUsd) || 0,
        liquidityShortfallUsd: Number(meta.liquidityShortfallUsd) || 0,
        solPriceUsd: Number(meta.solPriceUsd) || null,
        payoutSol: Number.isSafeInteger(meta.payoutLamports) ? meta.payoutLamports / 1e9 : null,
    };
}
