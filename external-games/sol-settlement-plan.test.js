import test from 'node:test';
import assert from 'node:assert/strict';
import { PLATFORM_CASHOUT_FEE_BPS } from '../affiliate-config.js';
import { quoteClashStake, planClashSettlement } from './sol-settlement-plan.js';

const quote = quoteClashStake(10_000_000, 800);
const playerIds = ['home', 'away'];
const matchId = 'fixture-match';
const holds = playerIds.map(playerId => ({ matchId, playerId, state: 'confirmed', amountLamports: quote.stakeLamports, reference: `hold-${playerId}` }));
const input = { matchId, playerIds, holds, quote, state: 'completed', result: { verifiedByBothLogs: true, winnerId: 'home' } };

test('stakes use the arena fee configuration and exactly conserve lamports', () => {
    assert.equal(quoteClashStake(25_000_000).feeBps, PLATFORM_CASHOUT_FEE_BPS);
    assert.deepEqual(quote, { stakeLamports: 10_000_000, feeBps: 800, potLamports: 20_000_000, feeLamports: 1_600_000, payoutLamports: 18_400_000 });
    assert.equal(quoteClashStake(1, 2500).feeLamports, 1);
    for (const invalid of [-1, 0, '100', 1.1, Number.MAX_SAFE_INTEGER]) assert.throws(() => quoteClashStake(invalid), RangeError);
    assert.throws(() => planClashSettlement({ ...input, quote: { stakeLamports: 20 } }), TypeError);
    const plan = planClashSettlement(input);
    assert.equal(plan.status, 'planned');
    assert.equal(plan.transfers[0].recipientId, 'home');
    assert.equal(plan.transfers.reduce((total, transfer) => total + transfer.amountLamports, 0), quote.potLamports);
    assert.deepEqual(planClashSettlement(input), plan);
});

test('draws and cancellations return both stakes with no platform cut', () => {
    const draw = planClashSettlement({ ...input, result: { ...input.result, winnerId: null } });
    const cancelled = planClashSettlement({ ...input, state: 'cancelled', playerIds: [...playerIds].reverse() });
    assert.deepEqual(draw, cancelled);
    assert.deepEqual(draw.transfers.map(({ kind, recipientId, amountLamports }) => [kind, recipientId, amountLamports]), [
        ['refund', 'away', quote.stakeLamports], ['refund', 'home', quote.stakeLamports],
    ]);
});

test('a definitively unfunded match returns only the stake it received', () => {
    const refund = planClashSettlement({ ...input, state: 'unfunded_refund', holds: [holds[0]] });
    assert.deepEqual(refund.transfers.map(({ kind, recipientId, amountLamports }) => [kind, recipientId, amountLamports]),
        [['refund', holds[0].playerId, quote.stakeLamports]]);
    assert.equal(planClashSettlement({ ...input, state: 'unfunded_refund', holds: [{ ...holds[0], state: 'review' }] }).status, 'hold');
});

test('never plans payments from missing/ambiguous results or incomplete custody', () => {
    for (const patch of [
        { holds: holds.slice(1) }, { holds: [holds[0], { ...holds[1], reference: holds[0].reference }] },
        { holds: [holds[0], { ...holds[1], state: 'pending' }] }, { holds: [holds[0], { ...holds[1], matchId: 'elsewhere' }] },
        { holds: [holds[0], { ...holds[1], amountLamports: 1 }] },
        { state: 'disputed' }, { state: 'expired' }, { state: 'battle' }, { result: { winnerId: 'home' } },
        { result: { ...input.result, winnerId: 'outsider' } },
    ]) {
        const result = planClashSettlement({ ...input, ...patch });
        assert.equal(result.status, 'hold');
        assert.deepEqual(result.transfers, []);
    }
});
