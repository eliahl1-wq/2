import assert from 'node:assert/strict';
import test from 'node:test';
import { emitGameKill } from './game-social.js';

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
    assert.equal(sent[0].payload.victim, 'Bot');
});
