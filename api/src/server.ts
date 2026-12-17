import { assertConfig } from "./env.js";
import { buildApp } from "./app.js";
import { env } from "./env.js";

assertConfig();

const app = await buildApp({ logger: true });
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => { app.close().then(() => process.exit(0)); });
}
try {
  await app.listen({ port: env.port, host: env.host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
