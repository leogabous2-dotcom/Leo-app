import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { users } from "../db/schema.js";
import { env } from "../env.js";
import { ApiError, unauthorized } from "../lib/errors.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { cleanupSessions, createSession, revokeAllForUser, revokeToken } from "../lib/sessions.js";
import { userOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { LoginBody } from "../schemas.js";

export const SESSION_COOKIE = "sid";

// Verified against when the email is unknown, so login timing doesn't reveal whether an account exists.
let dummyHash: Promise<string> | undefined;

export const authRoutes: FastifyPluginAsync = async (app) => {
  const cookieOpts = () => ({
    path: "/",
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: "lax" as const,
    // Browser keeps the cookie up to the absolute cap; the server enforces the sliding expiry.
    maxAge: env.sessionAbsoluteDays * 86400,
  });
  const clearOpts = () => ({ path: "/", httpOnly: true, secure: env.cookieSecure, sameSite: "lax" as const });

  app.post("/auth/login", async (req, reply) => {
    const { email, password } = parse(LoginBody, req.body);
    const [user] = await app.db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
    const ok = user
      ? await verifyPassword(user.passwordHash, password)
      : (await verifyPassword(await (dummyHash ??= hashPassword("dummy-password")), password), false);
    if (!user || !ok) throw new ApiError(401, "invalid_credentials", "Fel e-postadress eller lösenord");
    if (user.role !== "owner") throw new ApiError(403, "forbidden", "Bara ägaren kan logga in");
    // Rotate: a session presented at login is revoked and replaced by a fresh token.
    await revokeToken(app.db, req.cookies[SESSION_COOKIE]);
    await cleanupSessions(app.db).catch((err) => req.log.warn(err, "session cleanup failed"));
    const { token } = await createSession(app.db, user.id, { userAgent: req.headers["user-agent"], ip: req.ip });
    reply.setCookie(SESSION_COOKIE, token, cookieOpts());
    return { user: userOut(user) };
  });

  app.post("/auth/logout", async (req, reply) => {
    await revokeToken(app.db, req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, clearOpts());
    return reply.status(204).send();
  });

  app.post("/auth/logout-all", async (req, reply) => {
    await revokeAllForUser(app.db, req.ownerId);
    reply.clearCookie(SESSION_COOKIE, clearOpts());
    return reply.status(204).send();
  });

  app.get("/auth/me", async (req) => {
    const [user] = await app.db.select().from(users).where(eq(users.id, req.ownerId));
    if (!user) throw unauthorized("Användaren finns inte längre");
    return { user: userOut(user) };
  });
};
