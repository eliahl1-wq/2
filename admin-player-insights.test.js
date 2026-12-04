import test from 'node:test';
import assert from 'node:assert/strict';
import { adminBehaviorWindow, classifyAdminDevice, observedDeviceDaysPipeline, summarizeAdminPlayerBehavior, userStatsScopeKey } from './admin-player-insights.js';

test('user stats cache is isolated by exact IDs and inclusion policy, independent of order', () => {
    assert.equal(userStatsScopeKey(['B', 'A', 'A'], false), userStatsScopeKey(['A', 'B'], false));
    assert.notEqual(userStatsScopeKey(['A', 'B'], false), userStatsScopeKey(['B', 'C'], false));
    assert.notEqual(userStatsScopeKey(['A', 'B'], true), userStatsScopeKey(['A', 'B'], false));
});

test('common device strings reduce to coarse labels, never versions or raw user agents', () => {
    assert.deepEqual(classifyAdminDevice('Mozilla (iPhone; CPU iPhone OS 18_0) CriOS/139.1 Mobile/10 Safari/605.1'), { kind: 'phone', os: 'iOS', browser: 'Chrome' });
    assert.deepEqual(classifyAdminDevice('Mozilla (Macintosh; Intel Mac OS X 10_15) Mobile/15 Safari/605.1'), { kind: 'tablet', os: 'iPadOS', browser: 'Safari' });
    assert.deepEqual(classifyAdminDevice('Mozilla (Linux; Android 14) Chrome/138.0 Mobile Safari/605.1'), { kind: 'phone', os: 'Android', browser: 'Chrome' });
    assert.deepEqual(classifyAdminDevice('Mozilla (Windows NT 10.0) Chrome/139.1 Edg/139.0'), { kind: 'desktop', os: 'Windows', browser: 'Edge' });
    assert.equal(classifyAdminDevice('Unknown').kind, 'unknown');
});

test('behavior covers the selected account and UTC window, separating paid matches and tracked browser days', () => {
    const window = adminBehaviorWindow(new Date('2026-12-03T03:12:34Z'));
    assert.equal(window.from.toISOString(), '2026-11-04T00:00:00.000Z');
    assert.deepEqual(observedDeviceDaysPipeline('user-a', window)[0].$match, { userIds: 'user-a', day: { $gte: window.from, $lte: window.to } });
    const entry = (date, meta = {}, extra = {}) => ({ createdAt: new Date(date), status: 'confirmed', meta: { mode: 'agar', ...meta }, ...extra });
    const behavior = summarizeAdminPlayerBehavior({ window, deposits: 2, isFreePlay: tx => Boolean(tx.meta.freePlay),
        observedDays: [{ devices: ['desktop', 'mobile'] }, { devices: ['mobile'] }],
        entries: [
            entry('2026-11-03T23:59:59Z'), entry('2026-11-04'), entry('2026-11-04', { event: 'free_ticket_join' }),
            entry('2026-11-12', { mode: 'slither', freePlay: true }, { excludedFromReports: true }),
            entry('2026-11-29', {}, { excludedFromReports: true }),
            entry('2026-12-03T05:33:34Z'), entry('2026-12-01', {}, { status: 'pending' }),
        ] });
    assert.deepEqual(behavior, { days: 30, paidEntries: 1, freeEntries: 2, deposits: 2, gameDays: 2, observedDays: 2,
        mobileDays: 2, desktopDays: 1, topModes: [{ mode: 'agar', entries: 2 }, { mode: 'slither', entries: 1 }] });
});
