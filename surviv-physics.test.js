import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceBouncingBody, sweepCircleCircle, sweepCircleRect } from './surviv-physics.js';
import { SURVIV, WEAPONS, broadcastSurvivState, createSurvivPlayer, eliminateSurvivPlayer,
    equipSurvivWeaponSlot, getSurvivDoorCollisionRect, processSurvivRoom } from './surviv-engine.js';

const io = { to: () => ({ emit() {} }) };
const wall = (x, y, w, h, extra = {}) => ({ id: 'wall', kind: 'wall', x, y, w, h, collidable: true, destructible: false, ...extra });
function fixture(t) {
    let now = 1900000000000;
    t.mock.method(Date, 'now', () => now);
    const room = { id: 'physics', isBattleRoyale: true, entryFeeUsd: 5, players: [], bots: [],
        obstacles: [], loot: [], bullets: [], spectators: [], spawnPoints: [] };
    const player = createSurvivPlayer('player', 'user', 'Tester', '#fff', room);
    Object.assign(player, { x: -120, y: 0 }); room.players.push(player);
    return { room, player, get now() { return now; },
        step(ms = 25) { now += ms; return processSurvivRoom(room, io, now + 600000); } };
}
function grenade(f, extra = {}) {
    const body = { id: 'frag', x: -40, y: 0, vx: 100, vy: 0, isGrenade: true, weaponType: 'grenade',
        ownerId: f.player.id, damage: 140, bornAt: f.now, detonateAt: f.now + 850, ...extra };
    f.room.bullets.push(body); return body;
}
function floor(extra = {}) {
    return { id: 'house', kind: 'houseFloor', x: 0, y: 0, w: 240, h: 240, collidable: false, ...extra };
}
function breakCrate(f, extra = {}) {
    const crate = { id: 'crate', type: 'chest', x: 85, y: 85, hitRadius: 24, hp: 1, maxHp: 1,
        containerType: 'wood_crate', contents: { weaponType: 'm9', ammo: 3, money: 1.27,
            ammoType: '9mm', ammoAmount: 23, medkits: 2, grenades: 1, vestLevel: 2 }, ...extra };
    f.room.loot.push(crate);
    f.room.bullets.push({ id: 'break', ownerId: f.player.id, x: crate.x - 1, y: crate.y,
        vx: 1, vy: 0, damage: 1000, weaponType: 'm416', bornAt: f.now, maxDistance: 500 });
    f.step(); assert.ok(!f.room.loot.includes(crate));
    return f.room.loot.filter(item => item.source === 'chest');
}

test('swept circles catch thin walls, parallel glances and exact rounded corners', () => {
    const rect = wall(0, 0, 2, 100);
    const hit = sweepCircleRect(-100, 0, 300, 0, 6, rect);
    assert.ok(Math.abs(hit.t - 93 / 300) < 1e-8); assert.equal(hit.nx, -1);
    assert.equal(sweepCircleRect(-100, 57, 300, 0, 6, rect), null);
    const corner = sweepCircleRect(-20, -20, 20, 20, 6, wall(0, 0, 10, 10));
    assert.ok(corner.t > .53 && corner.t < .54);
    assert.ok(Math.abs(corner.nx + Math.SQRT1_2) < 1e-8);
    assert.equal(sweepCircleRect(-7, 0, -30, 0, 6, rect), null, 'a contact can move away');
});

test('rotated-wall contacts return world-space normals', () => {
    const a = Math.PI / 3, c = Math.cos(a), s = Math.sin(a);
    const hit = sweepCircleRect(-100*c, -100*s, 300*c, 300*s, 6, wall(0, 0, 2, 100, { rotation: a }));
    assert.ok(Math.abs(hit.t - 93/300) < 1e-8);
    assert.ok(Math.abs(hit.nx + c) < 1e-8 && Math.abs(hit.ny + s) < 1e-8);
    assert.ok(sweepCircleCircle(-100, 0, 300, 0, 6, 0, 0, 24));
});

test('bounded repeated bounces cannot tunnel out of tight corners or create energy', () => {
    const body = { x: 0, y: 0, vx: 10000, vy: 9000 };
    const solids = [wall(-12, 0, 2, 50),wall(12, 0, 2, 50),wall(0, -12, 50, 2),wall(0, 12, 50, 2)];
    for (let i=0;i<60;i++) advanceBouncingBody(body, (x,y,dx,dy) => solids
        .map(r=>sweepCircleRect(x,y,dx,dy,6,r)).filter(Boolean).sort((a,b)=>a.t-b.t)[0]);
    assert.ok(Math.abs(body.x)<=5.01 && Math.abs(body.y)<=5.01);
    assert.ok(Math.hypot(body.vx,body.vy)<1);
});

test('real grenade flight bounces from thin and rotated walls without resetting the fuse', t => {
    for (const angle of [0,Math.PI/4,Math.PI/2]) {
        const f=fixture(t), c=Math.cos(angle), s=Math.sin(angle);
        f.room.obstacles=[wall(0,0,2,200,{rotation:angle})];
        const body=grenade(f,{x:-40*c,y:-40*s,vx:150*c,vy:150*s});
        const fuse=body.detonateAt;f.step();
        assert.ok(body.x*c+body.y*s < -7); assert.ok(body.vx*c+body.vy*s < 0);
        assert.equal(body.bounceCount,1); assert.equal(body.detonateAt,fuse);
    }
});

test('throwing against a wall cannot spawn the grenade beyond it from the hand offset', t => {
    const f=fixture(t);f.player.x=-25;f.room.obstacles=[wall(0,0,4,300)];
    f.player.inventory.grenades=1;f.player.aimAngle=0;f.player.aimDistance=440;f.player.throwGrenadePending=true;
    f.step();const body=f.room.bullets.find(b=>b.isGrenade);
    assert.ok(body && body.x < -8 && body.vx<0);
    assert.equal(f.player.inventory.grenades,0); assert.equal(body.throwDistance,440);
});

test('closed doors block, an open doorway passes and its moved leaf still blocks', t => {
    const f=fixture(t);
    const door=wall(0,0,10,90,{id:'door',kind:'door',isOpen:false});f.room.obstacles=[door];
    let body=grenade(f);f.step();assert.ok(body.vx<0);
    f.room.bullets=[];door.isOpen=true;
    body=grenade(f);f.step();assert.ok(body.x>0 && body.vx>0);assert.equal(body.bounceCount,undefined);
    const leaf=getSurvivDoorCollisionRect(door);f.room.bullets=[];
    body=grenade(f,{x:leaf.x,y:leaf.y-40,vx:0,vy:100});f.step();assert.ok(body.vy<0);
});

test('grenades collide with loot crates, props and world limits but ignore decorative floors', t => {
    const f=fixture(t); f.room.obstacles=[floor()];
    f.room.loot=[{id:'solid',type:'chest',containerType:'wood_crate',x:0,y:0,hitRadius:24,contents:{}}];
    let body=grenade(f);f.step();assert.ok(body.vx<0 && body.x < -30);
    f.room.loot=[];f.room.obstacles=[wall(0,0,25,100,{kind:'furniture'})];f.room.bullets=[];
    body=grenade(f);f.step();assert.ok(body.vx<0);
    f.room.obstacles=[floor()];f.room.bullets=[];body=grenade(f);f.step();assert.ok(body.x>0);
    f.room.bullets=[];body=grenade(f,{x:SURVIV.worldHalf-8,y:500,vx:100});f.step();
    assert.ok(body.x<SURVIV.worldHalf-6 && body.vx<0);assert.ok(f.room.bullets.includes(body));
});

test('a bounced grenade detonates once at its actual position and retains normal damage', t => {
    const f=fixture(t);f.room.obstacles=[wall(0,0,2,200)];
    const body=grenade(f);f.step();const x=body.x;
    body.vx=0;body.vy=0;f.player.x=x;f.player.y=0;f.step(850);
    assert.equal(f.room.bullets.length,0);assert.equal(f.room._survivExplosions.length,1);
    assert.equal(f.room._survivExplosions[0].x,x);assert.ok(f.player.hp<=0);
    f.step();assert.equal(f.room._survivExplosions.length,1);
});

test('crate drops infer missing house metadata, obey walls and preserve every item', t => {
    const f=fixture(t);f.player.x=-200;
    f.room.obstacles=[floor(),wall(116,0,8,240,{id:'east'}),wall(0,116,240,8,{id:'south'})];
    const drops=breakCrate(f);
    assert.equal(drops.length,6);assert.ok(drops.every(d=>d.x<=98 && d.y<=98));
    assert.equal(drops.find(d=>d.type==='money').dollarValue,1.27);
    assert.equal(drops.find(d=>d.type==='weapon').ammo,3);
    assert.equal(drops.find(d=>d.type==='ammo').amount,23);
});

test('loot cannot jump through a partition just because the landing point is clear', t => {
    const f=fixture(t);f.player.x=-200;
    f.room.obstacles=[floor(),wall(0,0,4,240)];
    const drops=breakCrate(f,{x:-20,y:0});
    assert.equal(drops.length,6);assert.ok(drops.every(d=>d.x<=-16));
});

test('rotated and concave house drops remain on their real floor', t => {
    const f=fixture(t);f.player.x=-250;
    const a=Math.PI/4,c=Math.cos(a),s=Math.sin(a);
    f.room.obstacles=[floor({rotation:a})];
    let drops=breakCrate(f,{x:85*c-85*s,y:85*s+85*c});
    assert.ok(drops.every(d=>Math.abs(d.x*c+d.y*s)<=98.001 && Math.abs(d.y*c-d.x*s)<=98.001));
    f.room.loot=[];
    f.room.obstacles=[floor({footprint:[{x:-120,y:-120},{x:120,y:-120},{x:120,y:-20},{x:-20,y:-20},{x:-20,y:120},{x:-120,y:120}]})];
    drops=breakCrate(f,{x:-45,y:-45});
    assert.equal(drops.length,6);assert.ok(drops.every(d=>d.x<=-42 || d.y<=-42));
});

test('manual and death drops stay on the same side of walls with ammo and money conserved', t => {
    const f=fixture(t);f.player.x=-22;f.room.obstacles=[wall(0,0,4,300),floor()];
    f.player.inventory.weapons=['m9'];f.player.weaponSlotAmmo=[3];equipSurvivWeaponSlot(f.player,0);
    f.player.dropItemPending={itemKey:'weapon',slotIdx:0};f.step();
    assert.equal(f.room.loot.length,1);assert.ok(f.room.loot[0].x<=-16);assert.equal(f.room.loot[0].ammo,3);
    f.player.dollarBalance=4.37;f.player.inventory.ammoReserves['9mm']=27;
    eliminateSurvivPlayer(f.room,f.player,io);
    assert.ok(f.room.loot.every(d=>d.x<=-16));
    assert.equal(f.room.loot.find(d=>d.type==='money').dollarValue,4.37);
    assert.equal(f.room.loot.find(d=>d.type==='ammo').amount,27);
    eliminateSurvivPlayer(f.room,f.player,io);assert.equal(f.room.loot.filter(d=>d.type==='money').length,1);
});

test('automatic and explicit pickups cannot reach through a wall or closed door', t => {
    const f=fixture(t);f.player.x=-16;
    const door=wall(0,0,6,100,{id:'door',kind:'door'});f.room.obstacles=[door];
    f.room.loot=[{id:'gun',type:'weapon',weaponType:'m9',x:16,y:0,ammo:4},
        {id:'coin',type:'money',dollarValue:2.31,x:16,y:0},
        {id:'vest',type:'vest',vestLevel:2,x:16,y:0}];
    f.player.pickupWeaponPending='gun';f.player.pickupVestId='vest';f.step();
    assert.equal(f.room.loot.length,3);assert.equal(f.player.dollarBalance,0);assert.equal(f.player.vestLevel,0);
    door.isOpen=true;f.player.pickupWeaponPending='gun';f.player.pickupVestId='vest';f.step();
    assert.equal(f.player.weapon.type,'m9');assert.equal(f.player.weapon.ammo,4);
    assert.equal(f.player.dollarBalance,2.31);assert.equal(f.player.vestLevel,2);assert.equal(f.room.loot.length,0);
});

test('grenade snapshots expose the authoritative bounce counter for honest client interpolation', t => {
    const f=fixture(t);f.room.obstacles=[wall(0,0,2,300)];grenade(f);const state=f.step();
    let snapshot;broadcastSurvivState(f.room,{to:()=>({emit(type,data){if(type==='survivTick')snapshot=data;}})},state,{});
    assert.equal(snapshot.bullets[0].bounceCount,1);assert.ok(snapshot.bullets[0].vx<0);
});
