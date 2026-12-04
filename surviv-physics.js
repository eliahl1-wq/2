// Continuous small-body collision. Velocities/displacements are in world units
// per simulation step; contact normals always point out of the solid.
const EPS = 1e-8;

export function sweepCircleCircle(x, y, dx, dy, radius, cx, cy, solidRadius) {
    const fx = x - cx, fy = y - cy, r = radius + solidRadius;
    const length = Math.hypot(fx, fy);
    if (length <= r + EPS) {
        const n = length > EPS ? { nx: fx / length, ny: fy / length }
            : { nx: -Math.sign(dx || 1), ny: 0 };
        return dx * n.nx + dy * n.ny < -EPS
            ? { t: 0, ...n, depth: Math.max(0, r - length) } : null;
    }
    const a = dx * dx + dy * dy;
    if (a < EPS) return null;
    const b = fx * dx + fy * dy, c = fx * fx + fy * fy - r * r;
    const discriminant = b * b - a * c;
    if (discriminant < 0) return null;
    const t = (-b - Math.sqrt(discriminant)) / a;
    if (t < 0 || t > 1) return null;
    return { t, nx: (fx + dx * t) / r, ny: (fy + dy * t) / r, depth: 0 };
}

export function sweepCircleRect(x, y, dx, dy, radius, rect) {
    const cos = Math.cos(rect.rotation || 0), sin = Math.sin(rect.rotation || 0);
    const px = (x - rect.x) * cos + (y - rect.y) * sin;
    const py = (y - rect.y) * cos - (x - rect.x) * sin;
    const vx = dx * cos + dy * sin, vy = dy * cos - dx * sin;
    const hw = rect.w / 2, hh = rect.h / 2;
    const qx = Math.max(-hw, Math.min(hw, px)), qy = Math.max(-hh, Math.min(hh, py));
    const distance = Math.hypot(px - qx, py - qy);
    let best = null;
    const accept = hit => {
        if (hit && hit.t >= 0 && hit.t <= 1 && (!best || hit.t < best.t)
            && vx * hit.nx + vy * hit.ny < -EPS) best = hit;
    };
    if (distance <= radius + EPS) {
        let nx, ny, depth;
        if (distance > EPS) {
            nx = (px - qx) / distance; ny = (py - qy) / distance;
            depth = Math.max(0, radius - distance);
        } else if (hw - Math.abs(px) < hh - Math.abs(py)) {
            nx = Math.sign(px || -vx || 1); ny = 0; depth = hw - Math.abs(px) + radius;
        } else {
            nx = 0; ny = Math.sign(py || -vy || 1); depth = hh - Math.abs(py) + radius;
        }
        accept({ t: 0, nx, ny, depth });
        // An overlapping body may escape along the outward normal.
    } else {
        for (const sign of [-1, 1]) {
            if (Math.abs(vx) > EPS) {
                const t = (sign * (hw + radius) - px) / vx;
                if (Math.abs(py + vy * t) <= hh + EPS) accept({ t, nx: sign, ny: 0, depth: 0 });
            }
            if (Math.abs(vy) > EPS) {
                const t = (sign * (hh + radius) - py) / vy;
                if (Math.abs(px + vx * t) <= hw + EPS) accept({ t, nx: 0, ny: sign, depth: 0 });
            }
            for (const sy of [-1, 1]) {
                const hit = sweepCircleCircle(px, py, vx, vy, radius, sign * hw, sy * hh, 0);
                if (hit && sign * (px + vx * hit.t) >= hw - EPS
                    && sy * (py + vy * hit.t) >= hh - EPS) accept(hit);
            }
        }
    }
    return best ? { ...best, nx: best.nx * cos - best.ny * sin, ny: best.nx * sin + best.ny * cos } : null;
}

export function advanceBouncingBody(body, findHit, { restitution = .48, tangentRetention = .82 } = {}) {
    let remaining = 1;
    for (let iteration = 0; iteration < 4 && remaining > EPS; iteration++) {
        const dx = body.vx * remaining, dy = body.vy * remaining;
        if (Math.hypot(dx, dy) < EPS) break;
        const hit = findHit(body.x, body.y, dx, dy);
        if (!hit) { body.x += dx; body.y += dy; return; }
        body.x += dx * hit.t + hit.nx * ((hit.depth || 0) + .02);
        body.y += dy * hit.t + hit.ny * ((hit.depth || 0) + .02);
        const normalSpeed = body.vx * hit.nx + body.vy * hit.ny;
        body.vx = (body.vx - normalSpeed * hit.nx) * tangentRetention - normalSpeed * hit.nx * restitution;
        body.vy = (body.vy - normalSpeed * hit.ny) * tangentRetention - normalSpeed * hit.ny * restitution;
        body.bounceCount = (body.bounceCount || 0) + 1;
        remaining *= 1 - hit.t;
        if (Math.hypot(body.vx, body.vy) < .15) { body.vx = 0; body.vy = 0; return; }
    }
    // A very tight corner must settle, never skip unchecked remaining motion.
    if (remaining > EPS) { body.vx = 0; body.vy = 0; }
}
