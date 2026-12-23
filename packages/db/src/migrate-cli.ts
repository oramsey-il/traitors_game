/** Runs migrations (getDb migrates on open) and exits. Used as the Railway pre-start command. */
import { closeDb, getDbHandle } from './client';

const h = await getDbHandle();
console.log(`migrations applied (${h.kind})`);
await closeDb();
