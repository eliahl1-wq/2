import 'dotenv/config';
import mongoose from 'mongoose';
import { RewardClaim } from '../reward-system.js';

// Additive migration. Never rewrite historical payouts or touch a balance.
// Disable Mongoose's implicit index writes in the inspection-only path.
if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI for the intended database');
const apply = process.argv.includes('--apply');
try {
    await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
    const replica = await mongoose.connection.db.admin().command({ hello: 1 });
    if (!replica.setName && replica.msg !== 'isdbgrid') throw new Error('Credit payouts require MongoDB transactions');
    if (apply) await RewardClaim.createIndexes();
    const indexes = await RewardClaim.collection.indexes().catch(error => {
        if (error.code === 26) return [];
        throw error;
    });
    let missing = false;
    for (const [key, options] of RewardClaim.schema.indexes()) {
        const exists = indexes.some(index => JSON.stringify(index.key) === JSON.stringify(key)
            && !!index.unique === !!options.unique && !!index.sparse === !!options.sparse);
        console.log(exists ? 'Ready' : 'Missing', key);
        if (!exists) missing = true;
    }
    if (missing) {
        console.log('Review existing indexes. Run with --apply to create missing indexes.');
        process.exitCode = 1;
    }
} finally {
    await mongoose.disconnect();
}
