import { loadConfig } from './config.js';
import { migrate } from './db/migrations.js';
import { createPool } from './db/repository.js';

const pool = createPool(loadConfig().databaseUrl);
const applied = await migrate(pool);
console.log(applied.length > 0 ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
await pool.end();
