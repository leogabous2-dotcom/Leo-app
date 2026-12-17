import { env } from "../env.js";
import { createDb } from "./client.js";
import { cleanupSessions } from "../lib/sessions.js";

// Optional: sessions are also cleaned up lazily on login.
const { db, pool } = createDb(env.databaseUrl);
cleanupSessions(db)
  .then((n) => console.log(`Deleted ${n} expired/revoked sessions`))
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => pool.end());
