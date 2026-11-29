// Start server.js with guest-demo-local-db-stub.mjs first. Uses the real
// route, join, transport, arena, and simulated cashout code.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createRequire } from 'node:module';
const requireFrontend = createRequire(new URL('../../phantom-game/package.json', import.meta.url));
const { io } = requireFrontend('socket.io-client');
const api = 'http://127.0.0.1:5071';
const origin = 'http://127.0.0.1:5176';

function once(socket, event) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off(event, onEvent);
            reject(new Error(`Timed out waiting for ${event}`));
        }, 8_000);
        function onEvent(...args) { clearTimeout(timer); resolve(args); }
        socket.once(event, onEvent);
    });
}

const ready = await fetch(`${api}/ready`);
assert.equal(ready.status, 200, 'local test backend ready');
const start = await fetch(`${api}/api/guest-demo/session`, { method: 'POST', headers: { Origin: origin } });
assert.equal(start.status, 200);
const { token } = await start.json();
for (const presented of [token, token.slice('demo:'.length)]) {
    for (const path of ['/api/me', '/api/withdraw', '/api/deposit-verify', '/api/user/claim-rewards']) {
        const response = await fetch(api + path, {
            method: path === '/api/me' ? 'GET' : 'POST',
            headers: { Authorization: `Bearer ${presented}` },
        });
        assert.equal(response.status, 403, `guest credential denied at ${path}`);
    }
}

async function connect() {
    const socket = io(api, { transports: ['websocket'], forceNew: true, reconnection: false,
        extraHeaders: { Origin: origin }, autoConnect: false });
    const connected = once(socket, 'connect');
    socket.connect();
    await connected;
    return socket;
}

async function finishRound(socket) {
    let onDeath, onError, onSuccess;
    let timer;
    let settled = false;
    try {
        const result = new Promise((resolve, reject) => {
            onDeath = () => resolve(null);
            onError = error => reject(new Error(String(error)));
            onSuccess = resolve;
            socket.once('RIP', onDeath);
            socket.once('error', onError);
            socket.once('cashOutSuccess', onSuccess);
            timer = setTimeout(() => reject(new Error('Timed out finishing the demo round')), 8_000);
        });
        socket.emit('cashOutHold', true);
        return await Promise.race([
            result,
            wait(3_200).then(async () => {
                if (settled) return null;
                socket.emit('cashOutHold', false);
                socket.emit('cashOut');
                return result;
            }),
        ]);
    } finally {
        settled = true;
        clearTimeout(timer);
        socket.off('RIP', onDeath).off('error', onError).off('cashOutSuccess', onSuccess);
    }
}

const socket = await connect();
try {
    const mode = 'agar';
    const denied = once(socket, 'error');
    socket.emit('joinGame', { mode, token, publicFreeMode: false, entryFeeUsd: 10 });
    assert.match((await denied)[0], /only enter Free Demo/);
} finally { socket.disconnect(); }

let nickname;
for (const [mode, entryFeeUsd] of [['agar', 10], ['slither', 10], ['surviv', 5], ['competitive-slither', 5]]) {
    let game = await connect();
    const join = async (resumeOnly = false) => {
        const welcome = once(game, 'welcome');
        game.emit('joinGame', { mode, token, publicFreeMode: true, entryFeeUsd: 2, resumeOnly });
        const [player, world] = await welcome;
        assert.equal(world.mode, mode);
        assert.equal(world.entryFeeUsd, entryFeeUsd);
        assert.equal(world.guestDemo, true);
        assert.equal(world.rejoin, resumeOnly);
        assert.equal(player.mongoId, null);
        assert.equal(player.personalFreePlay, true);
        assert.ok(player.cells?.length || player.segments?.length || player.hp > 0);
        nickname ??= player.username;
        assert.equal(player.username, nickname);
        return player;
    };
    try {
        let player = await join();
        game.disconnect();
        game = await connect();
        const rejoined = await join(true);
        assert.equal(rejoined.gameSessionId, player.gameSessionId);
        let result = await finishRound(game);
        // This is a live arena: a bot can eliminate the player before the hold ends.
        for (let retry = 0; !result && retry < 5; retry++) {
            await wait(600);
            player = await join();
            result = await finishRound(game);
        }
        assert.ok(result, `survived the cashout hold in ${mode}`);
        assert.equal(result.gameSessionId, player.gameSessionId);
        assert.ok(result.amount >= 0);
        const playedAgain = await join();
        assert.notEqual(playedAgain.gameSessionId, player.gameSessionId);
        console.log(`PASS ${mode}: actual guest arena, reconnect, simulated cashout and replay`);
    } finally { game.disconnect(); }
}
