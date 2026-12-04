import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateCashoutMoney } from './affiliate-money.js';
import { cashoutBreakdown } from './cashout-breakdown.js';

test('demo cashout displays the gross balance and actual fee at the result exchange rate', () => {
    const money = calculateCashoutMoney(360, 800);
    assert.equal(money.playerPayoutUsd, 331.2);
    assert.deepEqual(cashoutBreakdown({ ...money, cashoutFeeBps: 800, solPriceUsd: 60 }), {
        grossUsd: 360, feeBps: 800, feeUsd: 28.8, ledgerShortfallUsd: 0,
        liquidityShortfallUsd: 0, solPriceUsd: 60, payoutSol: null,
    });
});

test('real cashouts keep funding and liquidity adjustments separate from the platform fee', () => {
    const money = calculateCashoutMoney(350, 800);
    const receipt = cashoutBreakdown({ ...money, cashoutFeeBps: 800, requestedDollarBalance: 360, roomLedgerShortfallUsd: 10,
        liquidityShortfallUsd: 2, payoutLamports: 5_333_333_333, solPriceUsd: 60 });
    assert.equal(receipt.feeUsd, 28);
    assert.equal(receipt.grossUsd - receipt.feeUsd - receipt.ledgerShortfallUsd - receipt.liquidityShortfallUsd, 320);
    assert.equal(receipt.payoutSol, 5.333333333);
    assert.equal(cashoutBreakdown({}), undefined);
});
