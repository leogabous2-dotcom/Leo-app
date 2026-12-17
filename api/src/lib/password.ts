import { hash, verify, Algorithm } from "@node-rs/argon2";

// argon2id with OWASP-recommended parameters (19 MiB, 2 iterations, parallelism 1)
const opts = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (pw: string) => hash(pw, opts);
export async function verifyPassword(hashed: string, pw: string) {
  try { return await verify(hashed, pw); } catch { return false; }
}
