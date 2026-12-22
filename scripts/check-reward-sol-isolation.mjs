// Run as a standalone process on Node 22.15+ with mongodb-memory-server-core.
// Start the real routes using a new local database, synthetic signers and no external network.
import assert from 'node:assert/strict';
import { Server } from 'node:http';
import https from 'node:https';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bs58 from 'bs58';
import { Connection, Keypair, Transaction, SystemInstruction } from '@solana/web3.js';
const { MongoMemoryReplSet } = await import(process.env.MONGO_MEMORY_MODULE || 'mongodb-memory-server-core');
const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
let code = 1;
try {
    for (const name of Object.keys(process.env)) {
        if (!/^(PATH|SystemRoot|TEMP|TMP|HOME|USERPROFILE|WINDIR)$/i.test(name)) delete process.env[name];
    }
    const tournament = Keypair.generate(), account = Keypair.generate(), target = Keypair.generate().publicKey;
    const secret = 'fixture-auth-only-not-for-real-accounts';
    const hex = key => Buffer.from(key.secretKey).toString('hex');
    Object.assign(process.env, {
        NODE_ENV: 'test', DOTENV_CONFIG_PATH: '.nonexistent-reward-test', MONGO_URI: db.getUri(), PORT: '5096',
        FRONTEND_URL: 'http://127.0.0.1:5341', SOLANA_RPC_URL: 'http://127.0.0.1:5097',
        JWT_SECRET: secret, REWARD_CREDIT_MODE: 'public', TOURNAMENT_WALLET_ADDRESS: String(tournament.publicKey),
        TOURNAMENT_WALLET_SECRET: hex(tournament),
    });
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (port, ...args) { return listen.call(this, Number(port), '127.0.0.1', ...args); };
    https.request = https.get = () => { throw new Error('test blocks outbound HTTPS'); };
    syncBuiltinESMExports();
    const localFetch = globalThis.fetch;
    globalThis.fetch = async url => {
        if (String(url).startsWith('https://api.coingecko.com/')) return Response.json({ solana: { usd: 100 } });
        throw new Error('No external API access');
    };
    registerHooks({ resolve(name, context, next) {
        if (name === 'node-fetch' && context.parentURL?.endsWith('/server.js')) {
            return { shortCircuit: true, url: 'data:text/javascript,export default globalThis.fetch' };
        }
        return next(name, context);
    } });
    const transfers = [];
    Object.assign(Connection.prototype, {
        getLatestBlockhash: async () => ({ blockhash: String(Keypair.generate().publicKey), lastValidBlockHeight: 1000 }),
        getBalance: async () => 1e9, getFeeForMessage: async () => ({ value: 5000 }),
        sendRawTransaction: async bytes => {
            const tx = Transaction.from(bytes);
            assert.equal(tx.instructions.length, 1);
            transfers.push(SystemInstruction.decodeTransfer(tx.instructions[0]));
            return bs58.encode(tx.signature);
        },
        confirmTransaction: async () => ({ value: { err: null } }),
    });
    await import('../server.js');
    await mongoose.connection.asPromise();
    const base = 'http://127.0.0.1:5096';
    for (let i = 0; i < 80; i++) {
        if ((await localFetch(base + '/ready')).ok) break;
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    const User = mongoose.model('User');
    const user = await User.create({ username: 'test-player', password: 'fixture-only', email: 'test@example.invalid',
        emailVerifiedAt: new Date(), depositAddress: String(account.publicKey), depositSecret: hex(account),
        balance: 1, tournamentRewardsBalance: 5, tournamentRewardsLamports: 50000000, permanentRewardsBalanceUsdMicros: 2000000 });
    const post = async (path, body = {}, status = 200) => {
        const response = await localFetch(base + '/api/' + path, { method: 'POST', headers: {
            'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt.sign({ id: String(user._id) }, secret),
        }, body: JSON.stringify(body) });
        const data = await response.json();
        assert.equal(response.status, status, JSON.stringify(data));
        return data;
    };
    await post('user/claim-rewards', {}, 409);
    await post('user/claim-rewards', { source: 'credits', preview: 'spoofed' }, 409);
    assert.equal(transfers.length, 0);
    assert.equal((await post('user/claim-tournament-rewards')).success, true);
    assert.equal((await post('withdraw', { amountUSD: 10, destinationAddress: String(target) })).success, true);
    assert.equal(transfers.length, 2);
    assert.ok(transfers[0].fromPubkey.equals(tournament.publicKey) && transfers[0].toPubkey.equals(account.publicKey));
    assert.equal(transfers[0].lamports, 50000000n);
    assert.ok(transfers[1].fromPubkey.equals(account.publicKey) && transfers[1].toPubkey.equals(target));
    assert.equal(transfers[1].lamports, 99995000n);
    const final = await User.findById(user._id);
    assert.equal(final.permanentRewardsBalanceUsdMicros, 2000000);
    assert.equal(final.tournamentRewardsLamports, 0);
    assert.equal(final.balance, .9);
    console.log('Passed HTTP isolation checks for SOL tournament winnings, withdrawals and blocked legacy claim bypass.');
    code = 0;
} catch (error) {
    console.error(error);
} finally {
    await mongoose.disconnect();
    await db.stop();
    process.exit(code);
}
