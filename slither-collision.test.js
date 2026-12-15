import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bodyCollisionThreshold,
    bodyCollisionThresholdForApproach,
    COMPETITIVE_SLITHER,
    headRadiusForSegmentCount,
    isSlitherSnakeVisibleToViewer,
    randomCoordInRoom,
    radiusScaleForSegmentCount,
    resolveAllSnakeCollisions,
    scangForSegmentCount,
    segmentSpacingForSegmentCount,
    runSlitherBotAI,
    runCompetitiveSlitherBotAI,
    SLITHER,
    shouldExposeExactSlitherMinimapPlayer,
    syncCompetitiveSlitherFood,
    syncSlitherFood,
} from './slither-engine.js';

test('active Slither clients only receive snakes near their viewport', () => {
    const ownSnake = { id: 'viewer', segments: [{ x: 0, y: 0 }] };
    const nearbySnake = { id: 'nearby', segments: [{ x: 600, y: 0 }] };
    const hiddenSnake = { id: 'hidden', segments: [{ x: 6000, y: 0 }, { x: 5900, y: 0 }] };
    const options = { viewX: 0, viewY: 0, range: 1800, viewerId: 'viewer', spectating: false };

    assert.equal(isSlitherSnakeVisibleToViewer(ownSnake, options), true);
    assert.equal(isSlitherSnakeVisibleToViewer(nearbySnake, options), true);
    assert.equal(isSlitherSnakeVisibleToViewer(hiddenSnake, options), false);
});

test('active Slither minimaps never expose exact opponent positions', () => {
    assert.equal(shouldExposeExactSlitherMinimapPlayer('viewer', 'viewer', false), true);
    assert.equal(shouldExposeExactSlitherMinimapPlayer('enemy', 'viewer', false), false);
    assert.equal(shouldExposeExactSlitherMinimapPlayer('enemy', 'viewer', true), true);
});

test('Slither body hitbox keeps a small proportional inset at every snake size', () => {
    const desktopVisualThickness = 0.9;
    const smallRadius = headRadiusForSegmentCount(12);
    const largeRadius = headRadiusForSegmentCount(1200);
    const smallVisualContact = smallRadius * 2 * desktopVisualThickness;
    const largeVisualContact = largeRadius * 2 * desktopVisualThickness;
    const smallLethalCore = bodyCollisionThreshold(smallRadius, smallRadius);
    const largeLethalCore = bodyCollisionThreshold(largeRadius, largeRadius);

    assert.ok(smallLethalCore < smallVisualContact, 'small snakes should survive a tiny visual edge touch');
    assert.ok(largeLethalCore < largeVisualContact, 'large snakes should also survive a visual edge touch');
    assert.ok(largeLethalCore > smallLethalCore, 'the hitbox must still grow with snake width');
    assert.ok(largeVisualContact - largeLethalCore > smallVisualContact - smallLethalCore);
    assert.ok(Math.abs(
        smallLethalCore / smallVisualContact - largeLethalCore / largeVisualContact,
    ) < 1e-9, 'the inset should remain proportional instead of becoming a fixed pixel gap');
});

test('Slither head hitbox is shorter only in front, not at the sides', () => {
    const radius = headRadiusForSegmentCount(SLITHER.spawnSegments);
    const sideReach = bodyCollisionThresholdForApproach(radius, radius, 0);
    const diagonalReach = bodyCollisionThresholdForApproach(radius, radius, Math.SQRT1_2);
    const frontReach = bodyCollisionThresholdForApproach(radius, radius, 1);

    assert.equal(sideReach, bodyCollisionThreshold(radius, radius));
    assert.ok(frontReach < diagonalReach);
    assert.ok(diagonalReach < sideReach);
    assert.ok(sideReach - frontReach > 1.5, 'front needs enough inset to cover render interpolation');
    assert.ok(sideReach - frontReach < radius * 0.35, 'front inset should remain subtle');
});

test('Straight-ahead body approach survives until the visual nose catches up', () => {
    const radius = headRadiusForSegmentCount(SLITHER.spawnSegments);
    const frontReach = bodyCollisionThresholdForApproach(radius, radius, 1);
    const sideReach = bodyCollisionThreshold(radius, radius);
    const bodyX = (frontReach + sideReach) * 0.5;
    const attacker = {
        id: 'attacker',
        balance: 1,
        angle: 0,
        segments: [{ x: 0, y: 0 }, { x: -20, y: 0 }],
    };
    const blocker = {
        id: 'blocker',
        balance: 1,
        angle: Math.PI / 2,
        segments: Array.from({ length: 12 }, (_, index) => ({
            x: bodyX,
            y: -24 + index * 4,
        })),
    };

    const frontDead = resolveAllSnakeCollisions([
        { entity: attacker, isHuman: true },
        { entity: blocker, isHuman: true },
    ]);
    assert.ok(!frontDead.has('attacker'), 'front edge must not kill before the rendered nose arrives');

    attacker.angle = Math.PI / 2;
    const sideDead = resolveAllSnakeCollisions([
        { entity: attacker, isHuman: true },
        { entity: blocker, isHuman: true },
    ]);
    assert.ok(sideDead.has('attacker'), 'the same distance at the side must remain lethal');
});

test('Slither uses a half-area circular arena and circular spawn distribution', () => {
    const oldSquareArea = 6000 * 6000;
    const circularArea = Math.PI * SLITHER.worldHalf * SLITHER.worldHalf;
    assert.ok(Math.abs(circularArea / oldSquareArea - 0.5) < 0.01);

    for (let i = 0; i < 500; i++) {
        const point = randomCoordInRoom({});
        assert.ok(Math.hypot(point.x, point.y) <= SLITHER.worldHalf * 0.85 + 1e-6);
    }
});
test('spectators keep food after the last Slither player dies', () => {
    const normalRoom = {
        slitherFood: [{ id: 'food', balance: 0.04, dollarValue: 0.04 }],
        foodPoolBalance: 0,
        spectators: [{ id: 'viewer' }],
        players: [],
        slitherBots: [],
    };
    syncSlitherFood(normalRoom, 0.04, 10, 0);
    assert.equal(normalRoom.slitherFood.length, 1);
    assert.equal(normalRoom.foodPoolBalance, 0);

    const competitiveRoom = {
        slitherFood: [{ id: 'food', balance: 1 }],
        competitiveSpectators: [{ id: 'viewer' }],
    };
    syncCompetitiveSlitherFood(competitiveRoom, 0);
    assert.equal(competitiveRoom.slitherFood.length, 1);
});

test('food is cleared only when a Slither room is genuinely empty', () => {
    const room = {
        slitherFood: [{ id: 'food', balance: 0.04, dollarValue: 0.04 }],
        foodPoolBalance: 0,
        spectators: [],
        players: [],
        slitherBots: [],
    };
    syncSlitherFood(room, 0.04, 10, 0);
    assert.equal(room.slitherFood.length, 0);
    assert.equal(room.foodPoolBalance, 0.04);
});
test('Large snakes gain far more length than width and keep useful steering', () => {
    const smallRadiusScale = radiusScaleForSegmentCount(12);
    const hugeRadiusScale = radiusScaleForSegmentCount(1200);
    const hugeSpacing = segmentSpacingForSegmentCount(1200);

    assert.ok(hugeRadiusScale < 3, 'maximum-length snake should stay below 3x spawn width');
    assert.ok(hugeRadiusScale > 2.6, 'maximum-length snake should retain a little more body width');
    assert.ok(hugeRadiusScale > smallRadiusScale, 'width should still grow gradually');
    assert.ok(hugeSpacing < 6, 'large body points must stay dense enough for round turns');
    assert.ok(scangForSegmentCount(1200) >= 0.34, 'large snakes must retain useful turning speed');
});

test('Collision radius follows visible segments instead of future balance growth', () => {
    const growing = {
        id: 'growing', balance: 100, angle: 0,
        segments: [{ x: 0, y: 0 }, { x: -15, y: 0 }],
    };
    const passing = {
        id: 'passing', balance: 1, angle: 0,
        segments: [
            { x: 30, y: 11.3 }, { x: 20, y: 11.3 }, { x: 10, y: 11.3 },
            { x: 0, y: 11.3 }, { x: -10, y: 11.3 }, { x: -20, y: 11.3 },
        ],
    };
    const dead = resolveAllSnakeCollisions([
        { entity: growing, isHuman: true },
        { entity: passing, isHuman: true },
    ]);
    assert.ok(!dead.has('growing'), 'unrendered future growth must not create an oversized hitbox');
});

test('Side collision: A runs into B body, A dies and B lives', () => {
    // Snake A (head at 0,0, tail at -10,0)
    const snakeA = {
        id: 'A',
        balance: 1.0,
        angle: 0,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }]
    };

    // Snake B (head at 0, 20, body segment 5 at 0, 0)
    // Distance from A head to B segment 5 is 0.
    // Distance from B head to A segments is > 20, well outside any collision range.
    const snakeB = {
        id: 'B',
        balance: 1.0,
        angle: Math.PI / 2,
        segments: [{ x: 0, y: 20 }, { x: 0, y: 16 }, { x: 0, y: 12 }, { x: 0, y: 8 }, { x: 0, y: 4 }, { x: 0, y: 0 }]
    };

    const allSnakes = [
        { entity: snakeA, isHuman: true },
        { entity: snakeB, isHuman: true }
    ];

    const dead = resolveAllSnakeCollisions(allSnakes);

    assert.ok(dead.has('A'), 'Snake A should be dead');
    assert.equal(dead.get('A').id, 'B', 'Snake B should be the killer of A');
    assert.ok(!dead.has('B'), 'Snake B should survive');
});

test('Side impact inside the neck area is non-lethal', () => {
    // Snake A (head at 0,0, tail at -15,0)
    const snakeA = {
        id: 'A',
        balance: 1.0,
        angle: 0,
        segments: [{ x: 0, y: 0 }, { x: -15, y: 0 }]
    };

    // The heads clear each other and B's second point is inside its non-lethal neck.
    const snakeB = {
        id: 'B',
        balance: 1.0,
        angle: Math.PI / 2,
        segments: [{ x: 4, y: 10 }, { x: 4, y: 0 }]
    };

    const allSnakes = [
        { entity: snakeA, isHuman: true },
        { entity: snakeB, isHuman: true }
    ];

    const dead = resolveAllSnakeCollisions(allSnakes);

    assert.ok(!dead.has('A'), 'Snake A should survive overlap inside B neck area');
    assert.ok(!dead.has('B'), 'Snake B should survive');
});

test('Head-on collision (same size): both snakes die', () => {
    // Head distance is 10, just inside the head-on threshold.
    // Tails are at -10 and 20 respectively, so they are far from heads (> 20, no body collision).
    const snakeA = {
        id: 'A',
        balance: 1.0,
        angle: 0,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }]
    };

    const snakeB = {
        id: 'B',
        balance: 1.0,
        angle: Math.PI,
        segments: [{ x: 10, y: 0 }, { x: 20, y: 0 }]
    };

    const allSnakes = [
        { entity: snakeA, isHuman: true },
        { entity: snakeB, isHuman: true }
    ];

    const dead = resolveAllSnakeCollisions(allSnakes);

    assert.equal(dead.get('A'), snakeB);
    assert.equal(dead.get('B'), snakeA);
});

test('Head-on collision (different size): balance does not save either snake', () => {
    // A has twice the balance, but both have the same visible width.
    // Tails are far, preventing body collision.
    const snakeA = {
        id: 'A',
        balance: 2.0,
        angle: 0,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }]
    };

    const snakeB = {
        id: 'B',
        balance: 1.0,
        angle: Math.PI,
        segments: [{ x: 10, y: 0 }, { x: 20, y: 0 }]
    };

    const allSnakes = [
        { entity: snakeA, isHuman: true },
        { entity: snakeB, isHuman: true }
    ];

    const dead = resolveAllSnakeCollisions(allSnakes);

    assert.equal(dead.get('A'), snakeB);
    assert.equal(dead.get('B'), snakeA);
});

test('Heads crossing between ticks both die even without endpoint overlap', () => {
    const a = { id: 'a', _prevHeadX: -16, segments: [{ x: 16, y: 0 }] };
    const b = { id: 'b', _prevHeadX: 16, segments: [{ x: -16, y: 0 }] };
    const dead = resolveAllSnakeCollisions([{ entity: b }, { entity: a }]);
    assert.equal(dead.get('a'), b);
    assert.equal(dead.get('b'), a);
});

function movingHead(id, x, y, angle, step = 3) {
    return {
        id, angle, segments: [{ x, y }],
        _prevHeadX: x - step * Math.cos(angle),
        _prevHeadY: y - step * Math.sin(angle),
    };
}

function assertOnlyVictim(victim, survivor) {
    for (const pair of [[victim, survivor], [survivor, victim]]) {
        const dead = resolveAllSnakeCollisions(pair.map(entity => ({ entity })));
        assert.equal(dead.size, 1);
        assert.equal(dead.get(victim.id), survivor);
    }
}

test('small edge overlaps are forgiven on both the head and body', () => {
    const r = headRadiusForSegmentCount(2);
    assert.ok(bodyCollisionThreshold(r, r) < 0.78 * 2 * r);
    assert.ok(bodyCollisionThreshold(r, r) > 0.72 * 2 * r);
    const incoming = movingHead('a', 0, 0, 0);
    const opposing = movingHead('b', 0.83 * 2 * r, 0, Math.PI);
    assert.equal(resolveAllSnakeCollisions([{ entity: incoming }, { entity: opposing }]).size, 0);
});

test('oblique contact kills the incoming nose, even with boost and a shared endpoint', () => {
    const incoming = movingHead('incoming', 0, 0, 0, 14);
    const cutter = movingHead('cutter', 0, 0, Math.PI / 2, 6);
    assertOnlyVictim(incoming, cutter);
    incoming.balance = 200;
    assertOnlyVictim(incoming, cutter);
});

test('an exactly simultaneous perpendicular crossing yields to the right', () => {
    const east = movingHead('east', 0, 0, 0, 12);
    const south = movingHead('south', 0, 0, Math.PI / 2, 12);
    assertOnlyVictim(south, east);
});

test('turning into the side of another head rarely causes two deaths', () => {
    let doubles = 0;
    for (let degrees = -90; degrees <= 90; degrees++) {
        const incoming = movingHead('a', 0, 0, 0);
        const turning = movingHead('b', 8, 0, Math.PI + degrees * Math.PI / 180);
        const dead = resolveAllSnakeCollisions([{ entity: incoming }, { entity: turning }]);
        assert.ok(dead.size > 0, 'intersecting heads cannot pass through one another');
        if (dead.size === 2) doubles++;
    }
    assert.ok(doubles > 0 && doubles < 15, 'only a narrow head-on cone should kill both');
});

test('close parallel and separating heads can slide apart without a kill', () => {
    for (const angles of [[0, 0], [-Math.PI / 2, Math.PI / 2]]) {
        const a = movingHead('a', 0, 0, angles[0]);
        const b = movingHead('b', 0, 9.5, angles[1]);
        assert.equal(resolveAllSnakeCollisions([{ entity: a }, { entity: b }]).size, 0);
    }
});

test('exactly opposed trajectories can skim past when both bodies clear', () => {
    const a = movingHead('a', 0, 0, 0, 6);
    const b = movingHead('b', 0, 9.6, Math.PI, 6);
    assert.equal(resolveAllSnakeCollisions([{ entity: a }, { entity: b }]).size, 0);
});

test('overlapping necks in the same turn resolve as one contact', () => {
    const spacing = segmentSpacingForSegmentCount(12);
    const a = { id: 'a', angle: Math.PI, segments: Array.from({ length: 12 }, (_, i) => ({ x: i * spacing, y: 0 })) };
    const b = { id: 'b', angle: -0.3, segments: Array.from({ length: 12 }, (_, i) => ({
        x: 6 - i * spacing * Math.cos(0.3), y: 2 + i * spacing * Math.sin(0.3),
    })) };
    assertOnlyVictim(b, a);
});

test('a head eliminated early in the sweep cannot kill again later in the tick', () => {
    const runner = movingHead('runner', 16, 0, 0, 32);
    const first = { id: 'first', frozen: true, segments: [{ x: -3, y: 0 }] };
    const later = movingHead('later', 16, 0, Math.PI, 3);
    const dead = resolveAllSnakeCollisions([later, runner, first].map(entity => ({ entity })));
    assert.equal(dead.size, 1);
    assert.equal(dead.get(runner.id), first);
});

test('Grazing / Turning away: both survive', () => {
    // Heads are close but moving away from each other.
    const snakeA = {
        id: 'A',
        balance: 1.0,
        angle: Math.PI / 2, // moving up
        segments: [{ x: 0, y: 0 }, { x: 0, y: -15 }]
    };

    const snakeB = {
        id: 'B',
        balance: 1.0,
        angle: -Math.PI / 2, // moving down
        segments: [{ x: 11, y: 0 }, { x: 11, y: 15 }]
    };

    const allSnakes = [
        { entity: snakeA, isHuman: true },
        { entity: snakeB, isHuman: true }
    ];

    const dead = resolveAllSnakeCollisions(allSnakes);

    assert.ok(!dead.has('A'), 'Snake A should survive');
    assert.ok(!dead.has('B'), 'Snake B should survive');
});

test('Parallel brushing past: moving parallel, both survive', () => {
    // Head and body centers stay outside the collision distance.
    const snakeA = {
        id: 'A',
        balance: 1.0,
        angle: 0, // moving right
        segments: [{ x: 0, y: 0 }, { x: -15, y: 0 }]
    };

    const snakeB = {
        id: 'B',
        balance: 1.0,
        angle: 0, // moving right
        segments: [{ x: 10, y: 14 }, { x: -5, y: 14 }]
    };

    const allSnakes = [
        { entity: snakeA, isHuman: true },
        { entity: snakeB, isHuman: true }
    ];

    const dead = resolveAllSnakeCollisions(allSnakes);

    assert.ok(!dead.has('A'), 'Snake A should survive parallel brushing');
    assert.ok(!dead.has('B'), 'Snake B should survive parallel brushing');
});

test('Close side pass inside the visible edges survives', () => {
    const snakeA = { id: 'A', balance: 1.0, angle: 0, segments: [{ x: 0, y: 0 }, { x: -15, y: 0 }] };
    const snakeB = { id: 'B', balance: 1.0, angle: 0, segments: [{ x: 15, y: 11.3 }, { x: 0, y: 11.3 }, { x: -15, y: 11.3 }] };
    const dead = resolveAllSnakeCollisions([{ entity: snakeA, isHuman: true }, { entity: snakeB, isHuman: true }]);
    assert.ok(!dead.has('A'), 'A should be able to skim close to B without dying');
    assert.ok(!dead.has('B'), 'B should survive the close parallel pass');
});
test('A slow sideways drift cannot cross through a parallel snake body between ticks', () => {
    const attacker = {
        id: 'side-drifter',
        balance: 1,
        angle: 0,
        _prevHeadX: 0,
        _prevHeadY: -12,
        segments: [{ x: 0, y: 12 }, { x: -15, y: 12 }],
    };
    const blocker = {
        id: 'parallel-blocker',
        balance: 1,
        angle: 0,
        segments: Array.from({ length: 8 }, (_, index) => ({
            x: 60 - index * 10,
            y: 0,
        })),
    };

    const dead = resolveAllSnakeCollisions([
        { entity: attacker, isHuman: true },
        { entity: blocker, isHuman: true },
    ]);

    assert.equal(dead.get(attacker.id)?.id, blocker.id);
    assert.ok(!dead.has(blocker.id));
});

test('Head and neck crossing resolves as a single cut-off death', () => {
    const snakeA = { id: 'A', balance: 1.0, angle: 0, segments: [{ x: 8, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 0 }, { x: -4, y: 0 }, { x: -8, y: 0 }] };
    const snakeB = { id: 'B', balance: 1.0, angle: Math.PI / 2, segments: [{ x: 0, y: 0 }, { x: 0, y: 4 }, { x: 0, y: 8 }, { x: 0, y: 12 }, { x: 0, y: 16 }] };
    const dead = resolveAllSnakeCollisions([{ entity: snakeA, isHuman: true }, { entity: snakeB, isHuman: true }]);
    assert.equal(dead.size, 1, 'The crossing must not become a double death');
    assert.ok(dead.has('B'), 'The snake driving into A established body should die');
    assert.ok(!dead.has('A'), 'The snake making the cut-off should survive');
});

test('A snake that reaches established body still dies', () => {
    const cutter = { id: 'cutter', balance: 1.0, angle: 0, segments: [{ x: 20, y: 0 }, { x: 16, y: 0 }, { x: 12, y: 0 }, { x: 8, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 0 }] };
    const incoming = { id: 'incoming', balance: 1.0, angle: Math.PI / 2, segments: [{ x: 0, y: 2 }, { x: 0, y: 6 }, { x: 0, y: 10 }, { x: 0, y: 14 }, { x: 0, y: 18 }] };
    const dead = resolveAllSnakeCollisions([{ entity: cutter, isHuman: true }, { entity: incoming, isHuman: true }]);
    assert.ok(dead.has('incoming'), 'The snake driving into established body should die');
    assert.ok(!dead.has('cutter'), 'The snake that completed the cut-off should survive');
});

test('body collisions start inside a segment chord, with no rounded gap after the neck', () => {
    const count = 12;
    const spacing = segmentSpacingForSegmentCount(count);
    const bodyRadius = headRadiusForSegmentCount(count);
    const neckEnd = Math.max(2 * spacing, bodyRadius * SLITHER.lethalBodyStartRadius);
    const roundedGap = Math.ceil(neckEnd / spacing) * spacing - neckEnd;
    assert.ok(roundedGap > 0.1, 'fixture exercises a fractional segment');
    const reach = bodyCollisionThreshold(headRadiusForSegmentCount(2), bodyRadius);
    const headX = neckEnd - reach + roundedGap / 2;
    const attacker = { id: 'hit', angle: Math.PI / 2, segments: [{ x: headX, y: 0 }, { x: headX, y: -16 }] };
    const body = { id: 'body', segments: Array.from({ length: count }, (_, i) => ({ x: i * spacing, y: 0 })) };
    const snakes = [{ entity: attacker }, { entity: body }];
    assert.equal(resolveAllSnakeCollisions(snakes).get(attacker.id), body);
    body.spawnGraceUntil = Date.now() + 10000;
    assert.ok(!resolveAllSnakeCollisions(snakes).has(attacker.id));
    body.spawnGraceUntil = Date.now() - 1;
    assert.equal(resolveAllSnakeCollisions(snakes).get(attacker.id), body);
});

test('a long curved body does not take a collision shortcut across its bend', () => {
    const count = 181;
    const start = Math.max(2, SLITHER.lethalBodyStartRadius * headRadiusForSegmentCount(count) / segmentSpacingForSegmentCount(count));
    // This point would be skipped by every-other-segment collision sampling.
    const bend = Math.floor(start) + 99 + 1;
    const segments = Array.from({ length: count }, (_, i) => ({ x: (i - bend) * 16, y: 80 }));
    segments[bend].y = 0;
    const longSnake = { id: 'long', segments };
    const attacker = { id: 'hit', angle: Math.PI / 2, segments: [{ x: 0, y: 0 }, { x: 0, y: -16 }] };
    assert.equal(resolveAllSnakeCollisions([{ entity: longSnake }, { entity: attacker }]).get(attacker.id), longSnake);
});
test('Slither bots strongly prefer food over weaker prey and keep individual approach arcs', () => {
    const snake = {
        id: 'food-first-bot',
        balance: 10,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }],
        targetX: 0,
        targetY: 0,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: false,
        _botBrain: {
            reactionMs: 180,
            foodScanMs: 340,
            foodValueBias: 1,
            preyChance: 0,
            caution: 1,
            aimOffset: 12,
            weaveSpeed: 0.003,
            phase: 1,
            wanderDirection: 1,
            wanderTurn: 0.6,
            wanderDistance: 300,
            boostGreed: 0.5,
            nextDecisionAt: 0,
            nextFoodScanAt: 0,
            foodTarget: null,
        },
    };
    const prey = {
        id: 'prey',
        balance: 1,
        segments: [{ x: 90, y: 0 }],
    };
    const food = [{ id: 'pellet', x: 0, y: 110, balance: 0.02, dollarValue: 0.02 }];

    runSlitherBotAI(
        snake,
        [{ entity: snake }, { entity: prey }],
        food,
        null,
        { sandboxWorldHalf: SLITHER.worldHalf },
        1000,
    );

    assert.ok(snake.targetY > 90, 'food should beat an available prey target');
    assert.notEqual(snake.targetX, 0, 'personality should add a subtle individual approach arc');
});

test('Slither bots react quickly but not on every server tick', () => {
    const snake = {
        id: 'reaction-bot',
        balance: 5,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }],
        targetX: 0,
        targetY: 100,
        inputDx: 0,
        inputDy: 100,
        angle: 0,
        boost: false,
        _botBrain: {
            reactionMs: 180,
            foodScanMs: 340,
            foodValueBias: 1,
            preyChance: 0,
            caution: 1,
            aimOffset: 8,
            weaveSpeed: 0.003,
            phase: 0.5,
            wanderDirection: -1,
            wanderTurn: 0.5,
            wanderDistance: 300,
            boostGreed: 0.5,
            nextDecisionAt: 1180,
            nextFoodScanAt: 1300,
            foodTarget: { id: 'pellet', x: 0, y: 100, balance: 0.02 },
        },
    };
    const threat = {
        id: 'threat',
        balance: 20,
        segments: [{ x: 40, y: 0 }],
    };
    const allSnakes = [{ entity: snake }, { entity: threat }];
    const room = { sandboxWorldHalf: SLITHER.worldHalf };

    runSlitherBotAI(snake, allSnakes, [], null, room, 1179);
    assert.equal(snake.targetX, 0, 'the bot should not react before its decision window');
    assert.equal(snake.targetY, 100);

    runSlitherBotAI(snake, allSnakes, [], null, room, 1180);
    assert.ok(snake.targetX < 0, 'the bot should flee once the human-like reaction delay expires');
    assert.ok(snake._botBrain.nextDecisionAt >= 1303);
    assert.ok(snake._botBrain.nextDecisionAt <= 1382);
});

test('Slither bots use a faster safety reflex before their next tactical decision', () => {
    const snake = {
        id: 'reflex-bot',
        balance: 5,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }],
        targetX: 300,
        targetY: 0,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: true,
        _botBrain: {
            reactionMs: 170,
            reflexMs: 95,
            caution: 1,
            aimOffset: 8,
            weaveSpeed: 0.003,
            phase: 0,
            wanderDirection: 1,
            wanderTurn: 0.5,
            wanderDistance: 300,
            nextDecisionAt: 1200,
            nextSafetyScanAt: 1000,
            nextFoodScanAt: 1300,
            foodTarget: null,
        },
    };
    const wall = {
        id: 'sudden-wall',
        balance: 5,
        segments: Array.from({ length: 11 }, (_, index) => ({
            x: 75,
            y: -150 + index * 30,
        })),
    };

    runSlitherBotAI(
        snake,
        [{ entity: snake }, { entity: wall }],
        [],
        null,
        { sandboxWorldHalf: SLITHER.worldHalf },
        1075,
    );

    assert.ok(Math.abs(snake.targetY) > 90, 'danger reflex should choose a side route immediately');
    assert.equal(snake.boost, false, 'the bot should release boost while making the emergency turn');
    assert.equal(snake._botBrain.nextDecisionAt, 1200, 'the tactical decision cadence stays human-like');
    assert.ok(snake._botBrain.nextSafetyScanAt > 1075);
});

test('Slither bot play styles use visibly different interception lines', () => {
    const makeBot = (id, style) => ({
        id,
        balance: 8,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }],
        targetX: 0,
        targetY: 0,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: false,
        _botBrain: {
            style,
            reactionMs: 160,
            reflexMs: 75,
            foodScanMs: 330,
            foodValueBias: 1,
            preyChance: 1,
            bigGameDrive: 0,
            caution: 1,
            aimOffset: 10,
            weaveSpeed: 0.003,
            phase: 0,
            wanderDirection: 1,
            wanderTurn: 0.5,
            wanderDistance: 300,
            boostGreed: 0.8,
            maneuverSide: 1,
            maneuverStrength: 1,
            nextManeuverAt: 5000,
            nextDecisionAt: 0,
            nextSafetyScanAt: 0,
            nextFoodScanAt: 0,
            foodTarget: null,
        },
    });
    const prey = {
        id: 'moving-prey',
        balance: 2,
        angle: 0,
        inputDx: 1,
        inputDy: 0,
        segments: [{ x: 150, y: 0 }],
    };
    const hunter = makeBot('hunter-style', 'hunter');
    const ambusher = makeBot('ambusher-style', 'ambusher');

    runSlitherBotAI(hunter, [{ entity: hunter }, { entity: prey }], [], null, null, 1000);
    runSlitherBotAI(ambusher, [{ entity: ambusher }, { entity: prey }], [], null, null, 1000);

    assert.ok(ambusher.targetX > hunter.targetX, 'ambusher should lead the moving prey farther');
    assert.ok(Math.abs(ambusher.targetY) > Math.abs(hunter.targetY), 'ambusher should take a wider cutoff line');
    assert.equal(hunter._botBrain.preyTargetId, prey.id);
    assert.equal(ambusher._botBrain.preyTargetId, prey.id);
});

test('Slither bots immediately boost toward death food before ambient food', () => {
    const snake = {
        id: 'death-food-bot',
        balance: 10,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }],
        targetX: 0,
        targetY: 0,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: false,
        _botBrain: {
            reactionMs: 180,
            foodScanMs: 340,
            foodValueBias: 1,
            preyChance: 0,
            caution: 1,
            aimOffset: 8,
            weaveSpeed: 0.003,
            phase: 0.5,
            wanderDirection: 1,
            wanderTurn: 0.5,
            wanderDistance: 300,
            boostGreed: 0.5,
            nextDecisionAt: 0,
            nextFoodScanAt: 0,
            foodTarget: null,
        },
    };
    const ambientFood = { id: 'ambient', x: 0, y: 100, balance: 0.02, dollarValue: 0.02 };
    const deathFood = {
        id: 'death-food',
        x: 1400,
        y: 0,
        balance: 0.02,
        dollarValue: 0.02,
        deathDrop: true,
    };
    const room = { sandboxWorldHalf: SLITHER.worldHalf };

    runSlitherBotAI(
        snake,
        [{ entity: snake }],
        [ambientFood, deathFood],
        null,
        room,
        2000,
        [deathFood],
        new Set([deathFood.id]),
    );

    assert.ok(snake.targetX > 1300, 'death food should beat much closer ambient food');
    assert.equal(snake.boost, true, 'the bot should hurry toward distant death food');

    snake._botBrain.nextDecisionAt = 0;
    runSlitherBotAI(
        snake,
        [{ entity: snake }],
        [ambientFood],
        null,
        room,
        2300,
        [],
        new Set(),
    );

    assert.ok(snake.targetY > 80, 'the bot should return to ambient food after death food is gone');
    assert.equal(snake.boost, false);
});

test('Slither bots plan around a body wall instead of driving straight into it', () => {
    const snake = {
        id: 'planner-bot',
        balance: 5,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }],
        targetX: 300,
        targetY: 0,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: true,
        _botBrain: {
            reactionMs: 180,
            foodScanMs: 340,
            foodValueBias: 1,
            preyChance: 0,
            caution: 1,
            aimOffset: 0,
            weaveSpeed: 0.003,
            phase: 0,
            wanderDirection: 1,
            wanderTurn: 0.5,
            wanderDistance: 300,
            boostGreed: 0.5,
            nextDecisionAt: 0,
            nextFoodScanAt: 0,
            foodTarget: null,
            avoidDirection: 0,
            avoidBodyUntil: 0,
        },
    };
    const wall = {
        id: 'wall-snake',
        balance: 5,
        segments: [
            { x: 80, y: -160 },
            { x: 80, y: -140 },
            { x: 80, y: -120 },
            { x: 80, y: -90 },
            { x: 80, y: -60 },
            { x: 80, y: -30 },
            { x: 80, y: 0 },
            { x: 80, y: 30 },
            { x: 80, y: 60 },
            { x: 80, y: 90 },
        ],
    };
    const food = [{ id: 'behind-wall', x: 300, y: 0, balance: 0.02, dollarValue: 0.02 }];

    runSlitherBotAI(
        snake,
        [{ entity: snake }, { entity: wall }],
        food,
        null,
        { sandboxWorldHalf: SLITHER.worldHalf },
        3000,
    );

    assert.ok(Math.abs(snake.targetY) > 100, 'the bot should commit to a clear side route');
    assert.equal(snake.boost, false, 'the bot should stop boosting while escaping a body trap');
    assert.notEqual(snake._botBrain.avoidDirection, 0);
});

test('Competitive Slither zone rescue cannot be overridden by body avoidance', () => {
    const snake = {
        id: 'arena-edge-bot',
        entryFeeUsd: 5,
        balance: 5,
        dollarBalance: 5,
        segments: Array.from({ length: 12 }, (_, i) => ({ x: 650 - i * 8, y: 0 })),
        targetX: 900,
        targetY: 0,
        inputDx: 250,
        inputDy: 0,
        angle: 0,
        boost: true,
    };
    const blockingSnake = {
        id: 'inner-wall',
        balance: 5,
        segments: [
            { x: 560, y: -160 },
            { x: 560, y: -140 },
            { x: 560, y: -120 },
            { x: 560, y: -90 },
            { x: 560, y: -60 },
            { x: 560, y: -30 },
            { x: 560, y: 0 },
            { x: 560, y: 30 },
            { x: 560, y: 60 },
            { x: 560, y: 90 },
        ],
    };

    runCompetitiveSlitherBotAI(
        snake,
        [{ entity: snake }, { entity: blockingSnake }],
        [],
        COMPETITIVE_SLITHER.worldHalf,
        [],
        new Set(),
        4000,
    );

    const head = snake.segments[0];
    const inwardDot = snake.inputDx * -head.x + snake.inputDy * -head.y;
    assert.ok(inwardDot > 0, 'arena rescue must retain a strong inward direction');
    assert.ok(snake.targetX < head.x, 'the bot must turn away from the arena edge');
    assert.equal(snake.boost, false, 'boost must stop during an arena-edge rescue');
    assert.equal(snake._botBrain.zoneAvoiding, true);
});

test('Multiple Slither bots coordinate pressure on the same standout large snake', () => {
    const makeHunter = (id, y) => ({
        id,
        balance: 4,
        segments: Array.from({ length: 12 }, (_, i) => ({ x: -i * 8, y })),
        targetX: 0,
        targetY: y,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: false,
        _botBrain: {
            reactionMs: 180,
            foodScanMs: 340,
            foodValueBias: 1,
            preyChance: 0,
            bigGameDrive: 1,
            caution: 1,
            aimOffset: 8,
            weaveSpeed: 0.003,
            phase: 0,
            wanderDirection: 1,
            wanderTurn: 0.5,
            wanderDistance: 300,
            boostGreed: 0.5,
            nextDecisionAt: 0,
            nextFoodScanAt: 0,
            foodTarget: null,
        },
    });
    const hunters = [
        makeHunter('hunter-a', -100),
        makeHunter('hunter-b', 0),
        makeHunter('hunter-c', 100),
    ];
    const giant = {
        id: 'giant-snake',
        balance: 40,
        segments: Array.from({ length: 100 }, (_, i) => ({ x: 650 - i * 6, y: 0 })),
        angle: 0,
        inputDx: 1,
        inputDy: 0,
    };
    const allSnakes = [
        ...hunters.map(entity => ({ entity })),
        { entity: giant },
    ];
    const ambientFood = [{ id: 'easy-food', x: 0, y: 70, balance: 0.02, dollarValue: 0.02 }];

    for (const hunter of hunters) {
        runSlitherBotAI(
            hunter,
            allSnakes,
            ambientFood,
            null,
            { sandboxWorldHalf: SLITHER.worldHalf },
            5000,
        );
    }

    const committedHunters = hunters.filter(
        hunter => hunter._botBrain.huntTargetId === giant.id,
    );
    assert.ok(committedHunters.length >= 2, 'several bots should pressure the standout snake');
});

test('Death food still beats a coordinated large-snake hunt', () => {
    const hunter = {
        id: 'death-food-first-hunter',
        balance: 4,
        segments: Array.from({ length: 12 }, (_, i) => ({ x: -i * 8, y: 0 })),
        targetX: 0,
        targetY: 0,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: false,
        _botBrain: {
            reactionMs: 180,
            foodScanMs: 340,
            foodValueBias: 1,
            preyChance: 0,
            bigGameDrive: 1,
            caution: 1,
            aimOffset: 8,
            weaveSpeed: 0.003,
            phase: 0,
            wanderDirection: 1,
            wanderTurn: 0.5,
            wanderDistance: 300,
            boostGreed: 0.5,
            nextDecisionAt: 0,
            nextFoodScanAt: 0,
            foodTarget: null,
        },
    };
    const giant = {
        id: 'giant-target',
        balance: 40,
        segments: Array.from({ length: 100 }, (_, i) => ({ x: 650 - i * 6, y: 0 })),
        angle: 0,
    };
    const deathFood = {
        id: 'fresh-death-food',
        x: 0,
        y: 300,
        balance: 0.2,
        dollarValue: 0.2,
        deathDrop: true,
    };

    runSlitherBotAI(
        hunter,
        [{ entity: hunter }, { entity: giant }],
        [deathFood],
        null,
        { sandboxWorldHalf: SLITHER.worldHalf },
        6000,
        [deathFood],
        new Set([deathFood.id]),
    );

    assert.equal(hunter._botBrain.huntTargetId, null);
    assert.equal(hunter._deathDropTarget?.id, deathFood.id);
});

test('Competitive Slither bots also join hunts against a standout snake', () => {
    const hunter = {
        id: 'arena-hunter',
        entryFeeUsd: 5,
        balance: 4,
        dollarBalance: 5,
        segments: Array.from({ length: 12 }, (_, i) => ({ x: -200 - i * 8, y: 0 })),
        targetX: -100,
        targetY: 0,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: false,
    };
    const giant = {
        id: 'arena-giant',
        entryFeeUsd: 5,
        balance: 40,
        dollarBalance: 40,
        segments: Array.from({ length: 100 }, (_, i) => ({ x: 300 - i * 6, y: 0 })),
        angle: 0,
        inputDx: 1,
        inputDy: 0,
    };

    runCompetitiveSlitherBotAI(
        hunter,
        [{ entity: hunter }, { entity: giant }],
        [],
        COMPETITIVE_SLITHER.worldHalf,
        [],
        new Set(),
        7000,
    );

    assert.equal(hunter._botBrain.huntTargetId, giant.id);
});

test('Fresh death food shortens the bot reaction window to a fast rush', () => {
    const deathFood = {
        id: 'new-death-cluster',
        x: 180,
        y: 0,
        balance: 0.2,
        dollarValue: 0.2,
        deathDrop: true,
    };
    const snake = {
        id: 'rush-reaction-bot',
        balance: 5,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }],
        targetX: 0,
        targetY: 100,
        inputDx: 0,
        inputDy: 100,
        angle: 0,
        boost: false,
        _botBrain: {
            reactionMs: 180,
            foodScanMs: 340,
            foodValueBias: 1,
            preyChance: 0,
            bigGameDrive: 0,
            caution: 1,
            aimOffset: 8,
            weaveSpeed: 0.003,
            phase: 0,
            wanderDirection: 1,
            wanderTurn: 0.5,
            wanderDistance: 300,
            boostGreed: 0,
            nextDecisionAt: 2000,
            nextFoodScanAt: 0,
            foodTarget: null,
        },
    };
    const room = { sandboxWorldHalf: SLITHER.worldHalf };

    runSlitherBotAI(
        snake,
        [{ entity: snake }],
        [deathFood],
        null,
        room,
        1000,
        [deathFood],
        new Set([deathFood.id]),
    );
    assert.equal(snake._botBrain.nextDecisionAt, 1095);
    assert.equal(snake._deathDropTarget, undefined);

    runSlitherBotAI(
        snake,
        [{ entity: snake }],
        [deathFood],
        null,
        room,
        1095,
        [deathFood],
        new Set([deathFood.id]),
    );
    assert.equal(snake._deathDropTarget?.id, deathFood.id);
    assert.equal(snake.boost, true);
});

test('Competitive bots always boost toward contested paid death food', () => {
    const snake = {
        id: 'arena-death-rush-bot',
        entryFeeUsd: 5,
        balance: 5,
        dollarBalance: 5,
        segments: Array.from({ length: 12 }, (_, i) => ({ x: -i * 8, y: 0 })),
        targetX: 0,
        targetY: 0,
        inputDx: 1,
        inputDy: 0,
        angle: 0,
        boost: false,
    };
    const paidDrop = {
        id: 'paid-death-drop',
        x: 180,
        y: 0,
        balance: 0.2,
        dollarValue: 0.2,
        competitiveDeathDrop: true,
    };

    runCompetitiveSlitherBotAI(
        snake,
        [{ entity: snake }],
        [paidDrop],
        COMPETITIVE_SLITHER.worldHalf,
        [paidDrop],
        new Set([paidDrop.id]),
        8000,
    );

    assert.equal(snake._paidDeathDropTarget?.id, paidDrop.id);
    assert.equal(snake.boost, true);
});


test('Slither bots keep death food as a directional goal while escaping danger', () => {
    const snake = {
        id: 'escape-with-food-goal', balance: 5,
        segments: [{ x: 0, y: 0 }, { x: -10, y: 0 }],
        targetX: 100, targetY: 0, inputDx: 1, inputDy: 0, angle: 0, boost: false,
    };
    const threat = {
        id: 'close-threat', balance: 20,
        segments: [{ x: 40, y: 0 }, { x: 50, y: 0 }],
    };
    const deathFood = {
        id: 'remembered-death-food', x: 0, y: 300,
        balance: 0.2, dollarValue: 0.2, deathDrop: true,
    };

    runSlitherBotAI(
        snake,
        [{ entity: snake }, { entity: threat }],
        [deathFood],
        null,
        { sandboxWorldHalf: SLITHER.worldHalf },
        9000,
        [deathFood],
        new Set([deathFood.id]),
    );

    assert.ok(snake.targetX < 0, 'escape must still lead away from danger');
    assert.ok(snake.targetY > 0, 'escape should retain progress toward death food');
    assert.equal(snake._deathDropTarget?.id, deathFood.id);
});
