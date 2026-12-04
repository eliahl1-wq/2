// Separate from the ambient pellet budget. Keep long trails readable without
// spawning thousands of entities at once when several huge snakes die.
export function demoDeathPelletCount(food, requested) {
    let existing = 0;
    for (const pellet of food) if (pellet.deathDrop) existing++;
    return Math.max(1, Math.min(requested, existing >= 3200 ? 24 : existing >= 1600 ? 80 : 320));
}

const dropClocks = new WeakMap();
function getDropClock(room) {
    let clock = dropClocks.get(room);
    if (!clock || clock.epoch !== room.startTime) {
        clock = { epoch: room.startTime, activeMs: 0, lastTick: null, nextPrune: 1000 };
        dropClocks.set(room, clock);
    }
    return clock;
}

export function demoDropExpiry(room, rng = Math.random) {
    return getDropClock(room).activeMs + 120_000 + rng() * 30_000;
}

// Called only by active demo ticks. Age on active simulation time so returning
// after an idle period cannot cause a screenful of loot to expire at once.
export function ageDemoDeathFood(room, now, recycleUsd) {
    const clock = getDropClock(room);
    if (clock.lastTick != null) clock.activeMs += Math.max(0, Math.min(250, now - clock.lastTick));
    clock.lastTick = now;
    if (clock.activeMs < clock.nextPrune) return;
    clock.nextPrune = clock.activeMs + 1000;
    const food = room.slitherFood;
    let kept = 0;
    let returnedUsd = 0;
    for (const pellet of food) {
        if (pellet.deathDrop && pellet.demoDropExpiresAt <= clock.activeMs) {
            if (recycleUsd) returnedUsd += Math.max(0, Number(pellet.dollarValue) || 0);
        } else {
            food[kept++] = pellet;
        }
    }
    food.length = kept;
    if (returnedUsd > 0) room.foodPoolBalance = (Number(room.foodPoolBalance) || 0) + returnedUsd;
}
