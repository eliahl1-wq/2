import assert from 'node:assert/strict';
import test from 'node:test';
import { ageDemoDeathFood, demoDeathPelletCount, demoDropExpiry } from './demo-food.js';
import { collectSlitherFoodInView, enforceSlitherFoodCap, syncSlitherFood, SLITHER } from './slither-engine.js';

test('demo death trails never displace ambient pellets on the map or in a viewport', () => {
    const ambient = Array.from({ length: 10 }, (_, i) => ({ id: `food-${i}`, x: 120 + i, y: 0, dollarValue: 1 }));
    const deaths = Array.from({ length: 50 }, (_, i) => ({ id: `death-${i}`, x: i, y: 0, dollarValue: 100, deathDrop: true }));
    const room = { isPersonalFreePlay: true, slitherFood: [...ambient, ...deaths], players: [], foodPoolBalance: 100 };
    enforceSlitherFoodCap(room, 10);
    assert.equal(room.slitherFood.length, 60);
    assert.equal(room.foodPoolBalance, 100);
    const visible = collectSlitherFoodInView(room.slitherFood, null, 0, 0, 500, 10, SLITHER.foodRadius, 20);
    assert.deepEqual(visible.filter(f => !f.deathDrop).map(f => f.id), ambient.map(f => f.id));
    assert.equal(visible.filter(f => f.deathDrop).length, 20);
    syncSlitherFood(room, 1, 100, 1);
    assert.ok(room.slitherFood.filter(f => !f.deathDrop).length > 10, 'death dollars do not count against the ambient value budget');
    assert.equal(room.slitherFood.filter(f => f.deathDrop).length, 50);
});

test('demo loot ages only while the room runs; standard Slither returns expired value to its pool', () => {
    const room = { startTime: 0, foodPoolBalance: 0, slitherFood: [] };
    const normal = { dollarValue: 1 };
    room.slitherFood.push(normal, { deathDrop: true, dollarValue: 9, demoDropExpiresAt: demoDropExpiry(room, () => 0) });
    ageDemoDeathFood(room, 0, true);
    ageDemoDeathFood(room, 900_000, true);
    assert.equal(room.slitherFood.length, 2);
    for (let i = 1; i <= 485; i++) ageDemoDeathFood(room, 900_000 + i * 250, true);
    assert.deepEqual(room.slitherFood, [normal]);
    assert.equal(room.foodPoolBalance, 9);
    assert.equal(demoDeathPelletCount([], 1200), 320);
    assert.equal(demoDeathPelletCount(Array(3200).fill({ deathDrop: true }), 1200), 24);
});
