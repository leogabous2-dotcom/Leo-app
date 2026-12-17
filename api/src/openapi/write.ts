import { writeFileSync } from "node:fs";
import path from "node:path";
import { buildOpenApi } from "./document.js";

const out = path.resolve(process.cwd(), "openapi.json");
writeFileSync(out, JSON.stringify(buildOpenApi(), null, 2) + "\n");
console.log(`Wrote ${out}`);
