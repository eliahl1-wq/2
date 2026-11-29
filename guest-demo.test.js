import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { createGuestDemoAuth, guestDemoJoinMode, isGuestDemoRoom } from './guest-demo.js';

test('demo identities are temporary, signed and separate from account authorization', () => {
    const accountKey = 'sample-account-signing-secret-that-is-not-used-in-production';
    const auth = createGuestDemoAuth(accountKey);
    const guest = auth.issue();
    const identity = auth.verify(guest.token);
    assert.match(identity.nickname, /^Guest-[A-F0-9]{6}$/);
    assert.deepEqual(auth.verify(guest.token), identity);
    assert.notEqual(auth.verify(auth.issue().token).id, identity.id);
    assert.ok(guest.expiresAt > Date.now());
    assert.throws(() => jwt.verify(guest.token.slice('demo:'.length), accountKey));
    assert.equal(auth.verify('demo:' + jwt.sign({ id: identity.id }, accountKey)), null);
    assert.equal(auth.verify(guest.token.slice(0, -2)), null);
    assert.equal(createGuestDemoAuth('another-key').verify(guest.token), null);
});

test('a guest request must explicitly select a supported free room and no paid entitlement', () => {
    for (const mode of ['agar', 'slither', 'surviv', 'competitive-slither']) {
        assert.equal(guestDemoJoinMode({ mode, publicFreeMode: true }), mode);
        assert.equal(guestDemoJoinMode({ mode, publicFreeMode: false }), null);
        assert.equal(guestDemoJoinMode({ mode, publicFreeMode: true, useFreeTicket: true }), null);
        assert.equal(guestDemoJoinMode({ mode, publicFreeMode: true, adminFreeSurvivEntry: true }), null);
    }
    for (const mode of ['br-surviv', 'tournament-slither', 'competitive-agar', 'unknown']) {
        assert.equal(guestDemoJoinMode({ mode, publicFreeMode: true }), null);
    }
    assert.equal(isGuestDemoRoom({ isPersonalFreePlay: true }), true);
    assert.equal(isGuestDemoRoom({}), false);
    for (const flag of ['isFreeTicketRoom', 'isTournament', 'isBattleRoyale']) {
        assert.equal(isGuestDemoRoom({ isPersonalFreePlay: true, [flag]: true }), false);
    }
});
