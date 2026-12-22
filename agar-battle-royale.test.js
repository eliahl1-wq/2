import assert from 'node:assert/strict';
import test from 'node:test';
import { BR, processBRAgarMatch } from './battle-royale.js';
import { QuadTree, Rectangle } from './quadtree.js';

function player(id, x, balance = 1, isBot = false) {
    return { id, x, y: 1200, mouseX: 0, mouseY: 0, isBot,
        cells: [{ id, x, y: 1200, balance, radius: 20 }] };
}

function tick(players, food = []) {
    const room = {
        variant: 'agar', players, food,
        zone: { cx: 1200, cy: 1200, radius: 1000 },
        qt: new QuadTree(new Rectangle(1200, 1200, 1200, 1200), 4),
    };
    const snapshots = new Map();
    const io = { to: id => ({ emit(event, ...args) {
        if (event === 'serverTellPlayerMove') snapshots.set(id, args);
    } }) };
    processBRAgarMatch(room, io, {
        c: { playerStartBalance: 1, speedMult: 1, worldWidth: 2400, worldHeight: 2400 },
        calculateCellRadius: () => 20,
    });
    return { room, snapshots };
}

test('a shared pellet contributes its mass once and disappears for both players', () => {
    const a = player('a', 1190);
    const b = player('b', 1210);
    const { room, snapshots } = tick([a, b], [{ id: 'food', x: 1200, y: 1200, balance: .25 }]);
    assert.equal(a.balance + b.balance, 2.25);
    assert.deepEqual(room.food, []);
    assert.equal(snapshots.size, 2);
    for (const snapshot of snapshots.values()) assert.deepEqual(snapshot[2], []);
});

test('bots steer relative to the cell for food, prey, threats and the zone edge', () => {
    const bot = (x = 1200) => player('bot', x, 2, true);
    const food = bot();
    tick([food], [{ id: 'pellet', x: 1000, y: 1200 }]);
    assert.ok(food.x < 1200);
    assert.equal(food.y, 1200);
    const chase = bot();
    tick([chase, player('prey', 1000)]);
    assert.ok(chase.x < 1200);
    const flee = bot();
    tick([flee, player('threat', 1400, 4)]);
    assert.ok(flee.x < 1200);
    const edge = bot(2180);
    tick([edge, player('threat', 2000, 4)]);
    assert.ok(edge.x < 2180);
});

test('Agar shows the upcoming safe circle without shrinking the current one early', () => {
    const { room, snapshots } = tick([player('me', 2000)]);
    const { zone } = snapshots.get('me')[5];
    assert.equal(zone.targetRadius, 1000 * BR.shrinkFactor);
    assert.equal(zone.targetX, room.zone.cx);
    assert.equal(zone.targetY, room.zone.cy);
    assert.equal(room.zone.radius, 1000);
    assert.equal(room.zone.targetRadius, undefined);
});

test('a player lost to the zone is absent from the same tick’s snapshots', () => {
    const { snapshots } = tick([player('outside', 2250), player('safe', 1900), player('other', 1100)]);
    assert.equal(snapshots.has('outside'), false);
    assert.equal(snapshots.get('safe')[5].aliveCount, 2);
    assert.ok(!snapshots.get('safe')[1].some(p => p.id === 'outside'));
});
