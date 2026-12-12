// Integration: actual Socket.IO and server room clock, isolated guest data.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
const { io } = createRequire(new URL('../../phantom-game/package.json', import.meta.url))('socket.io-client');
const api = 'http://127.0.0.1:5071';
const origin = 'http://127.0.0.1:5176';
const child = fork('./server.js', [], {
    env: { ...process.env, ARENIFI_GUEST_DEMO_TEST: '1', DEV_ROOM_DURATION_MS: '10800000' },
    execArgv: ['--import', './scripts/guest-demo-local-db-stub.mjs'],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
});
const sockets = [];
async function setClock(ms) {
    const done = once(child, 'message', { signal: AbortSignal.timeout(5000) });
    child.send({ type: 'fixture-clock-offset', ms });
    assert.deepEqual((await done)[0], { type: 'fixture-clock-set' });
}
async function getReady() {
    const response = await fetch(api + '/ready');
    assert.ok(response.ok);
    return response.json();
}
async function issueGuest() {
    const response = await fetch(api + '/api/guest-demo/session', { method: 'POST', headers: { Origin: origin } });
    assert.ok(response.ok);
    return (await response.json()).token;
}
async function connect() {
    const socket = io(api, { transports: ['websocket'], autoConnect: false, reconnection: false, forceNew: true,
        extraHeaders: { Origin: origin } });
    sockets.push(socket);
    const ready = once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    socket.connect();
    await ready;
    return socket;
}
function join(socket, token, mode, resumeOnly = false) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { cleanup(); reject(new Error('No join response')); }, 5000);
        const cleanup = () => { clearTimeout(timer); socket.off('welcome', welcome); socket.off('error', error); };
        const welcome = (player, world) => { cleanup(); resolve({ player, world }); };
        const error = message => { cleanup(); resolve({ error: message }); };
        socket.on('welcome', welcome);
        socket.on('error', error);
        socket.emit('joinGame', { token, mode, publicFreeMode: true, resumeOnly });
    });
}

try {
    let ready;
    for (let i = 0; i < 150 && !ready; i++) {
        if (child.exitCode != null) throw new Error('Isolated server exited before readiness');
        try { ready = await getReady(); } catch { await wait(200); }
    }
    assert.ok(ready?.arenaEntry.closesInMs > 30_000);
    // Temporarily move the clock to the final minutes of a real 3-hour arena.
    const offset = ready.arenaEntry.closesInMs - 12_000;
    await setClock(offset);
    assert.equal((await getReady()).arenaEntry.closed, false);
    const existing = await issueGuest();
    const originalSocket = await connect();
    const initial = await join(originalSocket, existing, 'slither');
    assert.equal(initial.world.mode, 'slither');
    originalSocket.disconnect();
    await setClock(offset + 12_100);
    assert.equal((await getReady()).arenaEntry.closed, true);
    const resumedSocket = await connect();
    const resumed = await join(resumedSocket, existing, 'slither', true);
    assert.equal(resumed.world.rejoin, true);
    assert.equal(resumed.player.gameSessionId, initial.player.gameSessionId);
    for (const mode of ['agar', 'slither', 'competitive-slither', 'surviv']) {
        const token = await issueGuest();
        const socket = await connect();
        const response = await join(socket, token, mode);
        assert.match(response.error, /New entries are closed for the arena reset/);
        socket.disconnect();
    }
    console.log('PASS: cutoff visible in readiness, all four new guest entries rejected, existing Slither round resumed.');
} finally {
    sockets.forEach(socket => socket.disconnect());
    child.kill();
}
