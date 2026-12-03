import assert from 'node:assert/strict';
import test from 'node:test';
import { createExternalGames } from './service.js';
import { quoteClashStake } from './sol-settlement-plan.js';

const id = '00000000-0000-4000-8000-000000000075';
const alice = 'a'.repeat(24), bob = 'b'.repeat(24), other = 'c'.repeat(24), vault = 'owner-vault';
const approveConfirmation = 'RETURN OWNER TEST STAKES';
const consentConfirmation = 'RETURN MY TEST STAKE TO OWNER VAULT';
function setup() {
    const quote = quoteClashStake(10_000_000);
    const funding = Object.fromEntries([alice, bob].map((p, i) => {
        const signature = 'stake-' + i;
        return [p, { state: 'confirmed', signature, intent: { playerId: p, source: 'wallet-' + i, matchId: id, escrow: 'escrow', amountLamports: quote.stakeLamports },
            hold: { matchId: id, playerId: p, state: 'confirmed', amountLamports: quote.stakeLamports, reference: signature } }];
    }));
    const accounts = { [alice]: { isOwnerAccount: true, depositAddress: 'wallet-0' }, [bob]: { isOwnerAccount: true, depositAddress: 'wallet-1' } };
    const row = { _id: id, entry: 'sol', state: 'completed', quote, players: [{ id: alice, tag: 'A' }, { id: bob, tag: 'B' }],
        paid: { escrow: 'escrow', feePayer: 'fees', vault, status: 'awaiting_review', closed: false, funding } };
    const ctrl = {}, audit = [], checks = [];
    let prior, settlementState = 'unknown', chain = true, transfers = null;
    const set = (doc, path, value) => {
        const keys = path.split('.'), field = keys.pop();
        const container = keys.reduce((record, key) => (record[key] ??= {}), doc);
        container[field] = value;
    };
    const matches = {
        findOne: async filter => {
            if (filter['players.id'] && !row.players.some(p => p.id === filter['players.id'])) return null;
            if (row.paid.closed || (filter['paid.decision'] === null && row.paid.decision != null)) return null;
            return structuredClone(row);
        },
        findOneAndUpdate: async (filter, update) => {
            if (filter.entry !== 'sol' || row.paid.closed) return null;
            await matches.updateOne(filter, update);
            return structuredClone(row);
        },
        updateOne: async (_filter, update) => {
            for (const [path, value] of Object.entries(update.$set || {})) set(row, path, value);
            return { matchedCount: 1 };
        },
    };
    const collections = {
        external_game_control: { updateOne: async () => {}, findOne: async () => ctrl, findOneAndUpdate: async () => ctrl },
        external_game_matches: matches, external_game_seats: { findOne: async () => null },
        external_game_sol_journal: {
            findOne: async () => prior,
            deleteOne: async filter => {
                if (prior?._id !== filter._id || prior?.signature !== filter.signature) return { deletedCount: 0 };
                prior = null;
                return { deletedCount: 1 };
            },
        },
        external_game_audit: { insertOne: async event => audit.push(event) },
    };
    const db = { collection: name => ({ createIndex: async () => {}, ...collections[name] }) };
    const connection = { db, readyState: 1, getClient: () => ({ withSession: fn => fn({ withTransaction: work => work() }) }) };
    const User = { findById: p => ({ select: () => ({ lean: async () => accounts[p] }) }) };
    const payments = {
        escrowAddress: 'escrow', feePayerAddress: 'fees', platformVault: vault,
        inspectSettlementAttempt: async signature => { assert.equal(signature, prior?.signature); return settlementState; },
        reconcileFunding: async (a, maySend) => { checks.push(maySend); return chain ? a : { state: 'review' }; },
        disbursement: () => ({ prepare: async value => {
            transfers = value; return { _id: 'pinned-settlement' };
        }, reconcile: async () => ({ status: 'settled', signature: 'settlement' }) }),
    };
    const env = { EXTERNAL_GAMES_ENABLED: 'true', CLASH_ROYALE_ENABLED: 'true' };
    const service = createExternalGames({ connection, User, env, payments, isAdmin: () => false });
    return { row, accounts, audit, checks, service, transfers: () => transfers,
        consent: p => service.consentOwnerTest({ id: p }, id, consentConfirmation),
        prior: () => { prior = { _id: `clash:${id}` }; },
        signedRefund: (status, change = () => {}) => {
            row.paid.status = 'settlement_review';
            row.paid.decision = 'refund';
            settlementState = status;
            prior = { _id: `clash:${id}`, signature: 'first-refund', transfers: Object.values(row.paid.funding).map(a => ({
                kind: 'refund', recipientId: a.intent.playerId, to: a.intent.source, amountLamports: a.intent.amountLamports,
            })) };
            change(prior);
        },
        failChain: () => { chain = false; },
        approve: (admin = true) => service.recoverEscrowMatch({ id: alice, admin }, id, 'owner_test_vault', approveConfirmation),
        refund: (adminId = other, admin = true, confirmation = 'REFUND ORIGINAL CLASH STAKES') =>
            service.recoverEscrowMatch({ id: adminId, admin }, id, 'refund_original', confirmation) };
}

test('two original owner accounts must each consent; only admin can queue the verified test return', async () => {
    const f = setup();
    await assert.rejects(f.consent(other), { status: 404 });
    await assert.rejects(f.approve(), /Both original owner accounts/);
    await f.consent(alice);
    await f.consent(alice);
    await assert.rejects(f.approve(), /Both original owner accounts/);
    await f.consent(bob);
    await assert.rejects(f.approve(false), { status: 404 });
    assert.deepEqual(await f.approve(), { ok: true, recovery: 'owner_test_vault' });
    assert.deepEqual(f.checks, [false, false]);
    assert.equal(f.row.paid.ownerTestVault, vault);
    assert.equal(f.transfers(), null, 'admin action queues but does not itself send');
    await assert.rejects(f.approve(), /Both original owner accounts/);
    await f.service.tick();
    assert.deepEqual([...f.transfers().payoutWallets.values()], [vault, vault]);
    assert.equal(f.transfers().holds.length, 2);
    assert.equal(f.row.paid.status, 'returned_to_owner_vault');
});

test('flags alone, an unverified debit, or an existing journal never unlock a match', async () => {
    const f = setup();
    delete f.accounts[bob].isOwnerAccount;
    await assert.rejects(f.consent(alice), { status: 409 });
    const g = setup(); await g.consent(alice); await g.consent(bob);
    g.failChain();
    await assert.rejects(g.approve(), /re-verified/);
    assert.equal(g.row.paid.decision, undefined);
    const h = setup(); await h.consent(alice); await h.consent(bob); h.prior();
    await assert.rejects(h.approve(), /already recorded/);
    const i = setup(); await i.consent(alice); await i.consent(bob);
    i.row.paid.funding[bob].state = 'review';
    await assert.rejects(i.approve(), /Both original owner accounts/);
});

test('original refunds are independent of owner markers and preserve the original wallets', async () => {
    const f = setup();
    delete f.accounts[alice].isOwnerAccount;
    delete f.accounts[bob].isOwnerAccount;
    await assert.rejects(f.refund(alice), /conflict of interest/);
    await assert.rejects(f.refund(other, false), { status: 404 });
    await assert.rejects(f.refund(other, true, 'wrong'), { status: 400 });
    assert.deepEqual(await f.refund(), { ok: true, recovery: 'refund' });
    assert.deepEqual(f.checks, [false, false]);
    await f.service.tick();
    assert.deepEqual([...f.transfers().payoutWallets.values()], ['wallet-0', 'wallet-1']);
    assert.equal(f.row.paid.status, 'refunded');
});

test('a live match, unresolved deposit, verified winner or prior journal prevents new refunds', async () => {
    for (const change of [
        f => f.row.state = 'battle',
        f => f.row.paid.funding[bob].state = 'review',
        f => {
            f.row.fingerprint = 'verified';
            f.row.evidence = [{ sources: 3, fingerprint: 'verified', score: [2, 1], winnerTag: 'A' }];
            f.row.result = { winnerId: alice, scores: { [alice]: 2, [bob]: 1 }, verifiedAt: new Date() };
        },
        f => f.prior(),
        f => f.failChain(),
    ]) {
        const f = setup(); change(f);
        await assert.rejects(f.refund(), { status: 409 });
        assert.equal(f.row.paid.decision, undefined);
    }
});

test('one replacement for a finalized failed refund preserves the original wallets', async () => {
    const f = setup();
    f.signedRefund('failed');
    assert.deepEqual(await f.refund(), { ok: true, recovery: 'refund' });
    assert.equal(f.row.paid.failedRefundSignature, 'first-refund');
    assert.equal(f.transfers(), null);
    await f.service.tick();
    assert.deepEqual([...f.transfers().payoutWallets.values()], ['wallet-0', 'wallet-1']);
    assert.equal(f.row.paid.status, 'refunded');
});

test('recorded outcomes and unresolved or completed signatures cannot be turned into refunds', async () => {
    for (const [status, mutate, reason] of [
        ['unknown', () => {}, /could not confirm/],
        ['pending', () => {}, /still pending/],
        ['settled', () => {}, /confirms the previous settlement/],
        ['failed', f => { f.row.paid.decision = 'payout'; }, /different result/],
        ['failed', f => f.signedRefund('failed', prior => { prior.transfers[0].to = vault; }), /cannot be retried/],
        ['failed', f => { f.row.paid.failedRefundSignature = 'older'; }, /cannot be retried/],
    ]) {
        const f = setup();
        f.signedRefund(status);
        mutate(f);
        await assert.rejects(f.refund(), reason);
        assert.equal(f.transfers(), null);
        assert.equal(f.row.paid.status, 'settlement_review');
    }
});
