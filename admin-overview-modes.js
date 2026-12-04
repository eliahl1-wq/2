const SHARED_CLASH_MODES = ['clash-royale', 'clash-royale-classic', 'clash-royale-triple-draft', 'clash', 'triple-draft', 'classic-1v1'];
export const NOT_CLASH_OVERVIEW_ROW = { _overviewMode: { $nin: ['clash-royale', 'clash-royale-classic'] } };
const cleaned = input => ({ $toLower: { $trim: { input: { $convert: { input, to: 'string', onError: '', onNull: '' } } } } });
const targetModes = ['agar', 'slither', 'surviv', 'competitive-slither', 'br-agar', 'br-slither', 'br-surviv'];
const alias = [
    ['agar', ['agar-normal', 'normal-agar', 'agar normal']],
    ['slither', ['slither-normal', 'normal-slither', 'slither normal']],
    ['surviv', ['surviv-normal', 'surviv normal']],
    ['competitive-slither', ['slither-arena', 'slither arena', 'competitive slither']],
    ['br-agar', ['agar-br', 'agar-battle-royale', 'battle-royale-agar']],
    ['br-slither', ['slither-br', 'slither-battle-royale', 'battle-royale-slither']],
    ['br-surviv', ['surviv-br', 'surviv-battle-royale', 'battle-royale-surviv']],
    ['clash-royale-classic', ['classic-1v1', 'clash-classic', 'clash-royale-classic']],
    ['clash-royale', SHARED_CLASH_MODES.filter(mode => !['clash-royale-classic', 'classic-1v1'].includes(mode))],
];
const rawFields = ['$meta.mode', '$meta.gameMode', '$meta.gamemode'];
const recognized = [...new Set([...targetModes, ...alias.flatMap(([, values]) => values)])];
const br = ['agar', 'slither', 'surviv'];

export function overviewModeExpression() {
    return { $let: {
        vars: {
            modes: rawFields.map(cleaned),
            variant: cleaned('$meta.variant'),
            event: cleaned('$meta.event'),
            reason: cleaned('$meta.reason'),
            room: cleaned('$meta.roomId'),
        },
        in: { $let: {
            vars: { known: { $filter: { input: '$$modes', as: 'mode', cond: { $in: ['$$mode', recognized] } } } },
            in: { $let: {
                vars: { mode: { $ifNull: [{ $arrayElemAt: ['$$known', 0] }, ''] } },
                in: { $switch: {
                    branches: [
                        { case: { $and: [
                            { $or: [{ $eq: ['$$event', 'br_join'] }, { $regexMatch: { input: '$$reason', regex: '^br victory' } }] },
                            { $in: ['$$variant', br] },
                        ] }, then: { $concat: ['br-', '$$variant'] } },
                        { case: { $and: [
                            { $or: [{ $eq: ['$$event', 'br_join'] }, { $regexMatch: { input: '$$reason', regex: '^br victory' } }] },
                            { $in: ['$$mode', br] },
                        ] }, then: { $concat: ['br-', '$$mode'] } },
                        ...alias.map(([name, list]) => ({ case: { $in: ['$$mode', list] }, then: name })),
                        { case: { $in: ['$$mode', targetModes] }, then: '$$mode' },
                        { case: { $regexMatch: { input: '$$room', regex: '^(?:(?:personal-)?freeplay-)?competitive-slither(?:-|$)' } }, then: 'competitive-slither' },
                        { case: { $regexMatch: { input: '$$room', regex: '^(?:(?:personal-)?freeplay-)?surviv(?:-|$)' } }, then: 'surviv' },
                        { case: { $in: ['$$variant', br] }, then: '$$variant' },
                    ],
                    default: 'unrecorded',
                } },
            } },
        } },
    } };
}

const clashMode = { $cond: [{ $eq: ['$mode', 'classic-1v1'] }, 'clash-royale-classic', 'clash-royale'] };
const validModes = { $in: ['classic-1v1', 'triple-draft', null] };
const dateRange = (from, to) => ({ $gte: from, $lte: to });
const number = field => ({ $convert: { input: field, to: 'double', onError: 0, onNull: 0 } });
const matchScope = { provider: 'clash-royale', state: 'completed', practice: { $ne: true },
    testArchivedAt: { $exists: false }, mode: validModes };
const customerId = field => ({ $convert: { input: field, to: 'objectId', onError: null, onNull: null } });
const eligible = excludedUserIds => ({ userId: { $nin: [null, ...excludedUserIds] } });
const pricedSol = (lamports, fallbackPrice) => ({ $multiply: [
    { $divide: [number(lamports), 1_000_000_000] },
    { $cond: [{ $gt: [number('$quote.solPriceUsd'), 0] }, number('$quote.solPriceUsd'), fallbackPrice] },
] });

export function clashOverviewEntriesUnion({ from, to, excludedUserIds, solPrice }) {
    return { $unionWith: { coll: 'external_game_matches', pipeline: [
        { $match: { ...matchScope, 'result.battleAt': dateRange(from, to), 'result.verifiedAt': { $type: 'date' },
            entry: { $in: ['free', 'sol'] } } },
        { $set: { _stakeUsd: { $cond: [{ $gt: [number('$quote.stakeUsd'), 0] }, number('$quote.stakeUsd'), pricedSol('$quote.stakeLamports', solPrice)] },
            _confirmedFunders: { $map: {
                input: { $filter: { input: { $objectToArray: { $ifNull: ['$paid.funding', {}] } }, as: 'funding', cond: {
                    $and: [{ $eq: ['$$funding.v.state', 'confirmed'] }, { $eq: ['$$funding.v.hold.state', 'confirmed'] },
                        { $eq: ['$$funding.v.hold.amountLamports', '$quote.stakeLamports'] },
                        { $gt: ['$quote.stakeLamports', 0] }],
                } } }, as: 'funding', in: '$$funding.k',
            } } } },
        { $unwind: '$players' },
        { $match: { $expr: { $or: [{ $eq: ['$entry', 'free'] }, { $in: ['$players.id', '$_confirmedFunders'] }] } } },
        { $project: { createdAt: '$result.battleAt', userId: customerId('$players.id'), _overviewMode: clashMode,
            _overviewFreePlay: { $eq: ['$entry', 'free'] }, _overviewEntryUsd: { $cond: [{ $eq: ['$entry', 'sol'] }, '$_stakeUsd', 0] } } },
        { $match: eligible(excludedUserIds) },
    ] } };
}

export function clashOverviewCashoutsUnion({ from, to, excludedUserIds, solPrice }) {
    return { $unionWith: { coll: 'external_game_matches', pipeline: [
        { $match: { ...matchScope, entry: 'sol', 'paid.closed': true, 'paid.status': 'settled', 'paid.decision': 'payout',
            'paid.settledAt': dateRange(from, to), 'paid.settlementSignature': { $type: 'string' },
            'result.settlement.status': 'settled', 'result.settlement.amountLamports': { $gt: 0 } } },
        { $match: { $expr: { $and: [{ $eq: ['$paid.settlementSignature', '$result.settlement.signature'] },
            { $eq: ['$result.settlement.recipientId', '$result.winnerId'] }] } } },
        { $project: { createdAt: '$paid.settledAt', userId: customerId('$result.settlement.recipientId'), _overviewMode: clashMode,
            amount: pricedSol('$result.settlement.amountLamports', solPrice),
            meta: { platformFee: pricedSol('$quote.feeLamports', solPrice) } } },
        { $match: eligible(excludedUserIds) },
    ] } };
}
