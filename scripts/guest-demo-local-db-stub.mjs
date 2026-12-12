// Explicit local test preload only. Runs the actual HTTP/Socket.IO server and
// engines, with empty database responses and external fetches disabled.
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { Server } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';

if (process.env.ARENIFI_GUEST_DEMO_TEST !== '1') throw new Error('Local guest-demo test only.');
// IPC clock control is only available to a parent process using this
// isolated fixture, never via a production API or socket event.
if (process.send) {
    const realNow = Date.now;
    let offsetMs = 0;
    Date.now = () => realNow() + offsetMs;
    process.on('message', message => {
        if (message?.type !== 'fixture-clock-offset' || !Number.isSafeInteger(message.ms) || message.ms < 0) return;
        offsetMs = message.ms;
        process.send({ type: 'fixture-clock-set' });
    });
}
for (const name of Object.keys(process.env)) {
    if (/^(SOLANA|HOUSE_|BR_HOUSE|OWNER_|MONGO|RAILWAY|JWT|GOOGLE|MAIL_|SMTP|PINATA|JUPITER|RESEND)/i.test(name)) delete process.env[name];
}
Object.assign(process.env, {
    NODE_ENV: 'test', PORT: '5071', DEV_FREE_PLAY: 'false',
    JWT_SECRET: 'isolated-guest-demo-fixture-no-production-access',
    FRONTEND_URL: 'http://127.0.0.1:5176',
    DOTENV_CONFIG_PATH: fileURLToPath(new URL('./.guest-demo-test-no-env', import.meta.url)),
});

const listen = Server.prototype.listen;
Server.prototype.listen = function (port, ...args) {
    return listen.call(this, Number(port), '127.0.0.1', ...args);
};
globalThis.fetch = async () => { throw new Error('External requests disabled in isolated guest demo test'); };
https.request = https.get = () => { throw new Error('External HTTPS disabled in isolated guest demo test'); };
syncBuiltinESMExports();
mongoose.connect = async () => {
    mongoose.connection._readyState = 1;
    return mongoose;
};
mongoose.Model.init = async () => {};
const fixtureId = '000000000000000000000123';
const fixtureName = 'demo-fixture-account';
const fixturePassword = await bcrypt.hash('local-demo-fixture-password', 4);
mongoose.Model.create = async function (record) {
    if (this.modelName === 'Transaction' && String(record?.userId) === fixtureId && record?.meta?.simulated) return record;
    throw new Error(`Unexpected database insert in guest demo test: ${this.modelName}`);
};
mongoose.Query.prototype.exec = async function () {
    if (this.model.modelName === 'RewardPoolState') return { pendingHouseUsd: 0 };
    const filter = this.getFilter();
    if (this.model.modelName === 'WalletOperation' && this.op === 'findOneAndUpdate' && String(filter.userId) === fixtureId) {
        return this.getUpdate().$set;
    }
    if (this.model.modelName === 'User' && this.op === 'findOne' &&
        (String(filter._id) === fixtureId || filter.$or?.some(condition => condition.username === fixtureName))) {
        const account = new this.model({
            _id: fixtureId, username: fixtureName, password: fixturePassword, balance: 1, authVersion: 0,
            depositAddress: '11111111111111111111111111111111', depositSecret: 'fixture-not-a-signing-key',
            freeTicketChallengeCompleted: true, freeTicketUsed: false, hasFreeTicket: true,
        });
        account.save = async () => account;
        return account;
    }
    if (this.op === 'find' || this.op === 'distinct') return [];
    if (this.op === 'countDocuments' || this.op === 'estimatedDocumentCount') return 0;
    if (/^(update|delete|replace)/.test(this.op)) return { modifiedCount: 0, deletedCount: 0 };
    return null;
};
mongoose.Aggregate.prototype.exec = async () => [];
