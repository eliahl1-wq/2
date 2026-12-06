import assert from 'node:assert/strict';
import test from 'node:test';
import { adminMatchActivity } from './admin-match-activity.js';

test('Clash exposes verified matches and who played without calling an open window a result', () => {
    const report = adminMatchActivity({
        usernames: new Map([['owner', 'Owner account']]), battleRoyale: [], liveBattleRoyale: [],
        clash: [{ _id: 'one', state: 'completed', mode: 'classic-1v1', entry: 'free', players: [{ id: 'owner' }, { id: 'other', name: 'Rival' }],
            result: { verifiedAt: new Date(), winnerId: 'owner' } },
        { _id: 'two', state: 'battle', entry: 'sol', players: [] }],
    });
    assert.deepEqual(report.clash[0].players, ['Owner account', 'Rival']);
    assert.equal(report.clash[0].winner, 'Owner account');
    assert.equal(report.clash[0].status, 'Verified battle');
    assert.equal(report.clash[1].status, 'Battle window open');
    assert.equal(report.clash[1].winner, null);
});

test('Battle Royale shows active and historical matches once and distinguishes an elimination from a winner', () => {
    const report = adminMatchActivity({
        usernames: new Map([['a', 'Player']]), clash: [],
        liveBattleRoyale: [{ id: 'live', variant: 'surviv', status: 'active', personalFreePlay: true, players: [{ mongoId: 'a' }, { isBot: true }], playerCount: 10 }],
        battleRoyale: [{ _id: 'live', variant: 'surviv', players: ['a'] },
            { _id: 'old', variant: 'slither', players: ['a'] }, { _id: 'win', variant: 'agar', players: ['a'], winnerId: 'a' }],
    });
    assert.deepEqual(report.battleRoyale.map(row => row.mode), ['br-surviv', 'br-slither', 'br-agar']);
    assert.deepEqual(report.battleRoyale[0].players, ['Player']);
    assert.equal(report.battleRoyale[0].entry, 'Free Demo');
    assert.equal(report.battleRoyale[1].status, 'Gameplay recorded');
    assert.equal(report.battleRoyale[2].winner, 'Player');
});
