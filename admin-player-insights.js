import { createHash } from 'node:crypto';

const DAY_MS = 86_400_000;

export function userStatsScopeKey(userIds, includeExcluded) {
    const ids = [...new Set(userIds.map(String))].sort();
    return `${includeExcluded ? 'all' : 'reported'}:${createHash('sha256').update(JSON.stringify(ids)).digest('hex')}`;
}

export function classifyAdminDevice(agent = '') {
    if (typeof agent !== 'string' || !agent || agent.toLowerCase() === 'unknown') return { kind: 'unknown', os: '', browser: '' };
    const ipad = /iPad|Macintosh.*Mobile/i.test(agent);
    const android = /Android/i.test(agent);
    const phone = /iPhone|iPod|Windows Phone/i.test(agent) || android && /Mobile/i.test(agent);
    const kind = ipad || android && !phone ? 'tablet' : phone || /Mobile/i.test(agent) ? 'phone' : 'desktop';
    const os = ipad ? 'iPadOS' : /iPhone|iPod/i.test(agent) ? 'iOS' : android ? 'Android'
        : /Windows/i.test(agent) ? 'Windows' : /CrOS/i.test(agent) ? 'ChromeOS' : /Macintosh|Mac OS X/i.test(agent) ? 'macOS'
            : /Linux/i.test(agent) ? 'Linux' : '';
    const browser = /Edg(?:A|iOS)?\//i.test(agent) ? 'Edge' : /OPR\/|OPiOS/i.test(agent) ? 'Opera'
        : /SamsungBrowser/i.test(agent) ? 'Samsung Internet' : /CriOS|Chrome\//i.test(agent) ? 'Chrome'
            : /FxiOS|Firefox\//i.test(agent) ? 'Firefox' : /Safari\//i.test(agent) ? 'Safari' : '';
    return { kind, os, browser };
}

export function adminBehaviorWindow(now = new Date()) {
    const to = new Date(now);
    const start = new Date(to);
    start.setUTCHours(0, 0, 0, 0);
    return { from: new Date(+start - 29 * DAY_MS), to };
}
export function observedDeviceDaysPipeline(userId, { from, to }) {
    return [
        { $match: { userIds: userId, day: { $gte: from, $lte: to } } },
        { $group: { _id: '$day', devices: { $addToSet: '$device' } } },
        { $sort: { _id: -1 } },
    ];
}

export function summarizeAdminPlayerBehavior({ window, observedDays = [], entries = [], deposits = 0, isFreePlay }) {
    const modeCounts = new Map(), entryDays = new Set();
    let paidEntries = 0, freeEntries = 0;
    for (const tx of entries) {
        const created = new Date(tx.createdAt);
        const free = tx.meta?.event === 'free_ticket_join' || tx.meta?.isFreeTicketPlay === true
            || isFreePlay({ ...tx, excludedFromReports: false });
        if (tx.excludedFromReports && !free || tx.status !== 'confirmed' || !Number.isFinite(+created) || created < window.from || created > window.to) continue;
        const mode = String(tx.meta?.mode || tx.meta?.variant || 'unknown');
        modeCounts.set(mode, (modeCounts.get(mode) || 0) + 1);
        entryDays.add(created.toISOString().slice(0, 10));
        if (free) freeEntries++;
        else paidEntries++;
    }
    const mobileDays = observedDays.filter(item => item.devices?.includes('mobile')).length;
    const desktopDays = observedDays.filter(item => item.devices?.includes('desktop')).length;
    return {
        days: 30, paidEntries, freeEntries, deposits, gameDays: entryDays.size,
        observedDays: observedDays.length, mobileDays, desktopDays,
        topModes: [...modeCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([mode, entries]) => ({ mode, entries })),
    };
}
