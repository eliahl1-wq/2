const whole = value => Math.max(0, Math.trunc(Number(value) || 0));
const dollars = value => Math.round(Math.max(0, Number(value) || 0) * 100) / 100;
const total = (list, key) => list.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
const names = {
    agar: 'Agar Normal', slither: 'Slither Normal', surviv: 'Surviv',
    'competitive-slither': 'Slither Arena', 'br-agar': 'Agar Battle Royale',
    'br-slither': 'Slither Battle Royale', 'br-surviv': 'Surviv Battle Royale',
    'clash-royale': 'Clash Royale · Triple Draft', 'clash-royale-classic': 'Clash Royale · Classic 1v1',
    unknown: 'Mode not recorded', unrecorded: 'Mode not recorded',
};
const modeLabel = value => names[value] || String(value || 'Other / unspecified').replace(/-/g, ' ');
const sweepNames = {
    pool_sweep: 'Arena pools',
    br_owner_sweep: 'Battle Royale pools',
    reward_owner_surplus_sweep: 'Reward surplus',
    reward_pool_factory_reset: 'Reward reset',
    affiliate_pool_factory_reset: 'Affiliate reset',
};

export const DEPOSIT_BANDS = [
    ['under5', 'Under $5'], ['5to10', '$5–$9.99'], ['10to20', '$10–$19.99'],
    ['20plus', '$20+'], ['unknown', 'USD value unavailable'],
];
export const CASHOUT_BANDS = [['under5', 'Under $5'], ['5to20', '$5–$19.99'], ['20plus', '$20+']];

// Constant-sized Mongo groups. Converting to cents before comparisons keeps the
// same boundaries that the UI displays. Missing valuations are not counted as $0.
export function overviewMoneyBandStages(value, cuts, keys) {
    return [
        { $set: { _overviewBandValue: { $cond: [{ $gt: [value, 0] }, { $round: [value, 2] }, null] } } },
        { $group: { _id: { $switch: { branches: [
            { case: { $eq: ['$_overviewBandValue', null] }, then: 'unknown' },
            ...cuts.map((cut, index) => ({ case: { $lt: ['$_overviewBandValue', cut] }, then: keys[index] })),
        ], default: keys.at(-1) } }, count: { $sum: 1 }, usd: { $sum: '$_overviewBandValue' } } },
    ];
}

function chart(key, label, title, description, unit, rows, extra = {}) {
    return { key, label, title, description, unit, rows, ...extra };
}
const row = (key, label, value, count) => ({ key, label, value, ...(count == null ? {} : { count }) });

function sizeChart(key, label, description, bands, records, unit) {
    const byKey = new Map(records.map(record => [record._id, record]));
    const allBands = bands.some(([id]) => id === 'unknown') || !byKey.has('unknown')
        ? bands : [...bands, ['unknown', 'USD value unavailable']];
    const rows = allBands.filter(([id]) => id !== 'unknown' || whole(byKey.get(id)?.count) > 0).map(([id, name]) => {
        const record = byKey.get(id);
        return { ...row(id, name, whole(record?.count)), ...(id !== 'unknown' && { usd: dollars(record?.usd) }) };
    });
    const fivePlus = total(rows.filter(item => !['under5', 'unknown'].includes(item.key)), 'value');
    return chart(key, label, label, description, unit, rows,
        { highlight: { label: '$5 or more', value: fivePlus, total: total(rows.filter(item => item.key !== 'unknown'), 'value') } });
}

function modeRows(modes, field, money = false) {
    const convert = money ? dollars : whole;
    const ranked = modes.map(item => row(item._id, modeLabel(item._id), convert(item[field]), money && item.games != null ? whole(item.games) : null))
        .filter(item => item.value > 0).sort((a, b) => b.value - a.value);
    const top = ranked.slice(0, 7), tail = ranked.slice(7);
    if (tail.length) top.push(row('remaining', 'Remaining modes', convert(total(tail, 'value')),
        tail.some(item => item.count != null) ? total(tail, 'count') : null));
    return top;
}

export function buildAdminOverviewBreakdowns({
    newUserCount, newUsersWhoPlayed, newUsersWhoPaid, newUserIds, from,
    visitorData, depositAccounts = [], currentPlayers = [], gameModes = [],
    depositBands = [], cashoutBands = [], feesByMode = [], sweepsBySource = [],
}) {
    const paid = Math.min(whole(newUserCount), whole(newUsersWhoPaid));
    const played = Math.min(whole(newUserCount), Math.max(paid, whole(newUsersWhoPlayed)));
    const depositors = depositAccounts.filter(item => item.currentCount > 0);
    const first = depositors.filter(item => item.firstAt && +new Date(item.firstAt) >= +from);
    const firstNew = first.filter(item => newUserIds.has(String(item._id))).length;
    const multi = depositors.filter(item => item.currentCount > 1).length;
    const visit = device => whole(visitorData.devices?.find(item => item._id === device)?.count);
    const mobile = visit('mobile'), desktop = visit('desktop');
    const other = Math.max(0, whole(visitorData.visitors) - mobile - desktop);
    const sourceRows = sweepsBySource.map(item => row(item.event, sweepNames[item.event] || 'Other sweeps', dollars(item.usd), whole(item.count)))
        .filter(item => item.value > 0 || item.count > 0).sort((a, b) => b.value - a.value);
    return {
        audience: [
            chart('registrations', 'New users', 'What new users did', 'Accounts created in this period, grouped by the furthest recorded game activity in the same period.', 'accounts', [
                row('noGame', 'No game recorded', whole(newUserCount) - played),
                row('freeOnly', 'Played free only', played - paid),
                row('paid', 'Played for money', paid),
            ], { highlight: { label: 'Played at least once', value: played, total: whole(newUserCount) } }),
            chart('visitors', 'Visitors', 'Tracked browsers by device', visitorData.complete ? 'Unique tracked browsers in this period. One category per browser.' : 'Only the tracked portion of this period is included.', 'browsers', [
                row('mobile', 'Mobile / tablet', mobile), row('desktop', 'Desktop', desktop), ...(other ? [row('other', 'Unknown device', other)] : []),
            ], { unavailable: !visitorData.since }),
            chart('depositors', 'Depositors', 'Deposit frequency', 'Each account with a confirmed deposit counts once, based on how many deposits it made this period.', 'accounts', [
                row('one', 'One deposit', depositors.length - multi), row('multiple', 'Two or more deposits', multi),
            ]),
            chart('firstDepositors', 'First-time depositors', 'Who made a first deposit', 'Accounts making their first recorded confirmed deposit this period, split by when they signed up.', 'accounts', [
                row('new', 'Signed up this period', firstNew), row('existing', 'Existing accounts', first.length - firstNew),
            ]),
        ],
        games: [
            chart('mode', 'By mode', 'Game entries by mode', 'Paid and free entries in the selected period, not unique players.', 'entries', modeRows(gameModes, 'games')),
            chart('funding', 'Paid vs free', 'How game entries were funded', 'Free play and free tickets are grouped separately from real-money entries.', 'entries', [
                row('paid', 'Real money', whole(total(gameModes, 'paidGames'))), row('free', 'Free play / free ticket', whole(total(gameModes, 'freeGames'))),
            ]),
            chart('frequency', 'Player frequency', 'How often players returned to play', 'Each player with an entry in the period counts once.', 'players', [
                row('one', '1 entry', currentPlayers.filter(item => item.games === 1).length),
                row('few', '2–4 entries', currentPlayers.filter(item => item.games >= 2 && item.games < 5).length),
                row('many', '5+ entries', currentPlayers.filter(item => item.games >= 5).length),
            ]),
        ],
        money: [
            sizeChart('deposits', 'Deposit sizes', 'Counts by USD per confirmed deposit. Uses recorded USD when available, otherwise the dashboard SOL rate.', DEPOSIT_BANDS, depositBands, 'deposits'),
            chart('played', 'Played volume', 'Paid entry volume by mode', 'USD in recorded real-money entries. Free play is excluded.', 'usd', modeRows(gameModes, 'paidVolumeUsd', true)),
            sizeChart('cashouts', 'Cashout sizes', 'Counts by USD for confirmed game cashouts. This does not include withdrawals from account wallets.', CASHOUT_BANDS, cashoutBands, 'cashouts'),
            chart('fees', 'Fees', 'Cashout fees by mode', 'Reported player cashout fees, grouped by recorded game mode.', 'usd', modeRows(feesByMode, 'usd', true)),
        ],
        earnings: [
            chart('source', 'Sweep sources', 'Where owner sweeps came from', 'USD received through confirmed owner sweeps, grouped by source.', 'usd', sourceRows),
        ],
    };
}
