// Report the actual change in SOL balance, including the network fee if this
// wallet paid it. Never guess a player or purpose from a transfer direction.
export function describeWalletMovement(address, row, tx, record, username) {
    const meta = tx?.meta;
    const keys = tx?.transaction.message.accountKeys || [];
    const index = keys.findIndex(key => key.pubkey.toBase58() === address);
    const delta = index < 0 || !meta ? null : meta.postBalances[index] - meta.preBalances[index];
    const peers = new Set();
    const instructions = [...(tx?.transaction.message.instructions || []), ...(meta?.innerInstructions || []).flatMap(group => group.instructions)];
    for (const instruction of instructions) {
        const info = instruction.program === 'system' && instruction.parsed?.info;
        if (info?.source === address && info.destination) peers.add(info.destination);
        if (info?.destination === address && info.source) peers.add(info.source);
    }
    const memo = row.memo || '';
    const matchId = memo.match(/clash:([a-f0-9-]{36})(?![a-f0-9-])/i)?.[1];
    const reason = record?.meta?.reason || record?.meta?.event?.replaceAll('_', ' ') ||
        (delta > 0 ? 'Unclassified SOL inflow' : delta < 0 ? 'Unclassified SOL outflow' : 'Unclassified on-chain activity');
    return { signature: row.signature, at: row.blockTime == null ? null : new Date(row.blockTime * 1000),
        status: row.err ? 'failed' : 'finalized', deltaLamports: Number.isSafeInteger(delta) ? delta : null,
        peers: [...peers].slice(0, 4), reason, username, matchId, tournamentId: record?.meta?.tournamentId,
        clashStakeMemo: memo.includes('arenifi-clash:'), clashWithdrawalMemo: memo.includes('clash-vault:') };
}
