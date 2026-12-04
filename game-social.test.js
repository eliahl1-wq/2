import assert from 'node:assert/strict';
import test from 'node:test';
import { emitGameKill, readGameChat, recordGameChat } from './game-social.js';

function captureEmissions() {
    const sent = [];
    const io = { to: id => ({ emit: (event, payload) => sent.push({ id, event, payload }) }) };
    return { io, sent };
}

test('Agar eliminations go only to Agar players and spectators in the room', () => {
    const { io, sent } = captureEmissions();
    const killer = { id: 'killer', mode: 'agar', name: 'Cell' };
    const victim = { id: 'victim', mode: 'agar', username: 'Blob' };
    const room = {
        players: [killer, victim, { id: 'snake', mode: 'slither' }, { id: 'bot', isBot: true }],
        agarSpectators: [victim, { id: 'viewer' }, { id: 'gone', disconnected: true }],
    };

    emitGameKill(io, room, 'agar', killer, victim);

    assert.deepEqual(sent.map(entry => entry.id), ['killer', 'victim', 'viewer']);
    assert.equal(sent[0].event, 'gameKillFeed');
    assert.equal(sent[0].payload.killer, 'Cell');
    assert.equal(sent[0].payload.victim, 'Blob');
    assert.ok(Number.isFinite(sent[0].payload.sentAt));
});

test('Slither Arena uses its own spectators and skips uncredited deaths', () => {
    const { io, sent } = captureEmissions();
    const killer = { id: 'snake', mode: 'competitive-slither' };
    const victim = { id: 'bot', isBot: true };
    const room = {
        isCompetitiveSlither: true,
        players: [killer],
        competitiveSpectators: [{ id: 'arena-viewer' }],
        spectators: [{ id: 'normal-viewer' }],
    };

    emitGameKill(io, room, 'competitive-slither', null, victim);
    emitGameKill(io, room, 'competitive-slither', killer, killer);
    assert.equal(sent.length, 0);

    emitGameKill(io, room, 'competitive-slither', killer, victim);
    assert.deepEqual(sent.map(entry => entry.id), ['snake', 'arena-viewer']);
    assert.equal(sent[0].payload.victim, '???');
    assert.equal(sent[0].payload.killer, '???');
});

test('only player-relevant bot eliminations appear in chat, with an anonymous bot label', () => {
    const { io, sent } = captureEmissions();
    const human = { id: 'human', username: 'Skater', mode: 'slither' };
    const bot = { id: 'a', username: 'Named bot', isBot: true };
    const otherBot = { id: 'b', isBot: true };
    const room = { players: [human, bot, otherBot] };
    emitGameKill(io, room, 'slither', bot, otherBot);
    assert.equal(sent.length, 0);
    emitGameKill(io, room, 'slither', bot, human);
    assert.equal(sent[0].payload.killer, '???');
    assert.equal(sent[0].payload.victim, 'Skater');
    emitGameKill(io, room, 'slither', { ...human, hideName: true }, bot);
    assert.equal(sent.at(-1).payload.killer, '???');
});

test('history pages keep older entries and isolate matches and modes', () => {
    const room = {};
    for (let id = 0; id < 105; id++) recordGameChat(room, 'agar', { id });
    recordGameChat(room, 'slither', { id: 'snake' });

    const latest = readGameChat(room, 'agar');
    assert.equal(latest.entries.length, 100);
    assert.equal(latest.entries[0].id, 5);
    assert.equal(latest.entries.at(-1).id, 104);
    assert.deepEqual(readGameChat(room, 'agar', latest.before), {
        entries: Array.from({ length: 5 }, (_, id) => ({ id })), before: null,
    });
    assert.deepEqual(readGameChat(room, 'slither').entries, [{ id: 'snake' }]);
    assert.deepEqual(readGameChat({}, 'agar').entries, []);
});
