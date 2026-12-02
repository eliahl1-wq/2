import { externalError, normalizeTag } from './clash-royale.js';

const HOUR = 60 * 60_000;

export function friendInvite(value, tag, now, previous) {
    const invalid = () => externalError(400, 'Paste the official Clash Royale link from Social → Add Friends → Share Link.', 'INVALID_FRIEND_LINK');
    let url;
    try {
        if (typeof value !== 'string' || value.length > 512 || /[\u0000-\u0020\u007f]/.test(value.trim())) throw invalid();
        url = new URL(value.trim());
    } catch { throw invalid(); }
    if (url.origin !== 'https://link.clashroyale.com' || url.username || url.password || url.hash
        || !/^\/invite\/friend\/[a-z]{2}(?:[-_][a-z]{2})?\/?$/i.test(url.pathname)) throw invalid();
    const allowed = new Set(['tag', 'token', 'platform', 'm']);
    for (const key of url.searchParams.keys()) {
        if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1) throw invalid();
    }
    const code = url.searchParams.get('token') || '';
    const platform = url.searchParams.get('platform');
    const m = url.searchParams.get('m');
    if (!/^[a-z0-9_-]{4,128}$/i.test(code) || (platform != null && !/^(ios|android)$/i.test(platform))
        || (m != null && !/^\d{1,4}$/.test(m))) throw invalid();
    let inviteTag;
    try { inviteTag = normalizeTag(url.searchParams.get('tag')); } catch { throw invalid(); }
    if (inviteTag !== tag) throw externalError(400, 'Share the friend link from your linked Clash Royale account.', 'FRIEND_LINK_TAG_MISMATCH');
    // Keep the original estimate when the same invite is pasted again in this room.
    const sameCode = previous && new URL(previous.url).searchParams.get('token') === code;
    return { url: url.href, expiresAt: sameCode ? previous.expiresAt : new Date(now + 12 * HOUR) };
}

export function roomChatText(input) {
    const text = typeof input === 'string' ? input.trim() : '';
    if (!text || text.length > 300 || /[\u0000-\u001f\u007f]/.test(text)) {
        throw externalError(400, 'Write a message between 1 and 300 characters.', 'INVALID_ROOM_MESSAGE');
    }
    return text;
}

export function canAbortRoom(match, now) {
    return !match.practice && ['ready', 'baseline', 'armed'].includes(match.state) && +new Date(match.deadline) > now;
}

export function roomAbortVote(match, actorId, requested) {
    const participants = [...new Set(match.players.map(player => player.id))];
    if (participants.length !== 2 || !participants.includes(actorId)) throw externalError(404, 'Not found.');
    const votes = new Set((match.abortVotes || []).filter(id => participants.includes(id)));
    if (requested) votes.add(actorId);
    else votes.delete(actorId);
    return { votes: [...votes], unanimous: votes.size === participants.length };
}
