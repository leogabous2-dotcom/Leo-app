import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { sessions } from "../db/schema.js";
import type { DbOrTx } from "../db/client.js";
import { env } from "../env.js";

const DAY = 86400_000;
export const SLIDING_MS = () => env.sessionTtlDays * DAY;
export const ABSOLUTE_MS = () => env.sessionAbsoluteDays * DAY;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

/** expires_at = min(now + sliding window, created_at + absolute cap) */
function expiryFor(now: Date, createdAt: Date) {
  return new Date(Math.min(now.getTime() + SLIDING_MS(), createdAt.getTime() + ABSOLUTE_MS()));
}

export async function createSession(db: DbOrTx, userId: string, meta: { userAgent?: string; ip?: string }) {
  const token = newToken();
  const now = new Date();
  const [row] = await db.insert(sessions).values({
    userId, tokenHash: hashToken(token), createdAt: now, lastSeenAt: now, expiresAt: expiryFor(now, now),
    userAgent: meta.userAgent?.slice(0, 500) ?? null, ip: meta.ip ?? null,
  }).returning();
  return { token, session: row! };
}

export interface ResolvedSession { id: string; userId: string; expiresAt: Date }

/** Returns the live session for a raw token, sliding its expiry; null if unknown, revoked or expired. */
export async function resolveSession(db: DbOrTx, token: string): Promise<ResolvedSession | null> {
  if (!token || token.length > 100) return null;
  const [s] = await db.select().from(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  if (!s || s.revokedAt) return null;
  const now = new Date();
  const absoluteEnd = s.createdAt.getTime() + ABSOLUTE_MS();
  if (s.expiresAt.getTime() <= now.getTime() || absoluteEnd <= now.getTime()) return null;
  const expiresAt = expiryFor(now, s.createdAt);
  // Write at most once a minute per session.
  if (now.getTime() - s.lastSeenAt.getTime() > 60_000) {
    await db.update(sessions).set({ lastSeenAt: now, expiresAt })
      .where(and(eq(sessions.id, s.id), isNull(sessions.revokedAt)));
  }
  return { id: s.id, userId: s.userId, expiresAt };
}

export async function revokeToken(db: DbOrTx, token: string | undefined) {
  if (!token) return;
  await db.update(sessions).set({ revokedAt: new Date() })
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)));
}

export async function revokeAllForUser(db: DbOrTx, userId: string) {
  const rows = await db.update(sessions).set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt))).returning({ id: sessions.id });
  return rows.length;
}

/** Deletes sessions that are expired (sliding or absolute) or were revoked more than 7 days ago. */
export async function cleanupSessions(db: DbOrTx) {
  const now = new Date();
  const absoluteCutoff = new Date(now.getTime() - ABSOLUTE_MS());
  const revokedCutoff = new Date(now.getTime() - 7 * DAY);
  const rows = await db.delete(sessions).where(or(
    lt(sessions.expiresAt, now),
    lt(sessions.createdAt, absoluteCutoff),
    sql`${sessions.revokedAt} < ${revokedCutoff}`,
  )).returning({ id: sessions.id });
  return rows.length;
}
