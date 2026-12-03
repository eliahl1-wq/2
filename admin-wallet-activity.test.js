import assert from 'node:assert/strict';
import test from 'node:test';
import { describeWalletMovement } from './admin-wallet-activity.js';

test('movement uses actual SOL change and identifies the application record without exposing raw metadata', () => {
    const tx = {
        meta: { preBalances: [1000], postBalances: [899] },
        transaction: { message: { accountKeys: [{ pubkey: { toBase58: () => 'escrow' } }],
            instructions: [{ program: 'system', parsed: { info: { source: 'escrow', destination: 'recipient' } } }] } },
    };
    const row = { signature: 'example', blockTime: 123 };
    const movement = describeWalletMovement('escrow', row, tx, { meta: { event: 'tournament_reward_claim', secret: 'private' } }, 'Example');
    assert.equal(movement.deltaLamports, -101);
    assert.deepEqual(movement.peers, ['recipient']);
    assert.equal(movement.reason, 'tournament reward claim');
    assert.equal(movement.username, 'Example');
    assert.equal(movement.secret, undefined);
    assert.equal(describeWalletMovement('escrow', { ...row, err: {} }, null).status, 'failed');
    assert.equal(describeWalletMovement('escrow', row, null).deltaLamports, null);
});
