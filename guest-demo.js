import { createHmac, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';

export const GUEST_DEMO_MODES = Object.freeze(['agar', 'slither', 'surviv', 'competitive-slither']);
const prefix = 'demo:';
const audience = 'arenifi-free-demo';
const ttlSeconds = 12 * 60 * 60;

export function createGuestDemoAuth(accountSecret) {
    // Domain separation: removing the prefix does not turn this into an account JWT.
    const key = createHmac('sha256', accountSecret).update('arenifi/guest-demo/v1').digest();
    return {
        recognizes: token => typeof token === 'string' && token.startsWith(prefix),
        issue() {
            const id = randomBytes(16).toString('hex');
            const token = jwt.sign({}, key, { algorithm: 'HS256', audience, subject: id, expiresIn: ttlSeconds });
            return { token: prefix + token, expiresAt: Date.now() + ttlSeconds * 1000 };
        },
        verify(token) {
            if (typeof token !== 'string' || !token.startsWith(prefix) || token.length > 768) return null;
            try {
                const { sub } = jwt.verify(token.slice(prefix.length), key, { algorithms: ['HS256'], audience });
                if (typeof sub !== 'string' || !/^[a-f0-9]{32}$/.test(sub)) return null;
                return { id: sub, nickname: `Guest-${sub.slice(0, 6).toUpperCase()}` };
            } catch {
                return null;
            }
        },
    };
}

export function guestDemoJoinMode(payload) {
    if (payload?.publicFreeMode !== true || payload.useFreeTicket || payload.adminFreeSurvivEntry) return null;
    return GUEST_DEMO_MODES.includes(payload.mode) ? payload.mode : null;
}

export function isGuestDemoRoom(room) {
    return room?.isPersonalFreePlay === true && !room.isTournament && !room.isFreeTicketRoom && !room.isBattleRoyale;
}
