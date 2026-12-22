import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import { ZodError, type z } from "zod";
import { env, sessionSecret } from "./env.js";
import { createDb, type Db } from "./db/client.js";
import { ApiError } from "./lib/errors.js";
import { authRoutes, SESSION_COOKIE } from "./routes/auth.js";
import { resolveSession } from "./lib/sessions.js";
import { taskRoutes } from "./routes/tasks.js";
import { eventRoutes } from "./routes/events.js";
import { employeeRoutes, shiftRoutes } from "./routes/team.js";
import { noteRoutes } from "./routes/notes.js";
import { reminderRoutes } from "./routes/reminders.js";
import { workAreaRoutes } from "./routes/work-areas.js";
import { absenceRoutes } from "./routes/absences.js";
import { checklistRoutes } from "./routes/checklists.js";
import { todayRoutes } from "./routes/today.js";
import { shiftTemplateRoutes } from "./routes/shift-templates.js";
import { templateRoutes } from "./routes/templates.js";
import { searchRoutes } from "./routes/search.js";
import { calendarRoutes } from "./routes/calendar.js";
import { coachingRoutes } from "./routes/coaching.js";
import { kpiRoutes } from "./routes/kpis.js";
import { onboardingRoutes } from "./routes/onboarding.js";
import { breakRoutes } from "./routes/breaks.js";
import { incidentRoutes } from "./routes/incidents.js";
import { skillsRoutes } from "./routes/skills.js";
import { pulseRoutes } from "./routes/pulses.js";
import { contactTrendRoutes } from "./routes/contact-trends.js";
import { contactRoutes } from "./routes/contacts.js";
import { quickCaptureRoutes } from "./routes/quick-captures.js";
import { reportRoutes } from "./routes/reports.js";
import { buildOpenApi } from "./openapi/document.js";
import { registerWebStatic } from "./static.js";

declare module "fastify" {
  interface FastifyRequest { ownerId: string }
  interface FastifyInstance { db: Db }
}

export interface AppOptions { databaseUrl?: string; logger?: boolean; webDistDir?: string }

function statusMessageSv(status: number) {
  switch (status) {
    case 400: return "Ogiltig begäran";
    case 401: return "Du måste logga in";
    case 403: return "Åtkomst nekad";
    case 404: return "Rutten hittades inte";
    case 413: return "Begäran är för stor";
    case 415: return "Innehållstypen stöds inte";
    case 429: return "För många förfrågningar, försök igen senare";
    default: return "Ogiltig begäran";
  }
}

function zodFields(err: ZodError) {
  const fields: Record<string, string> = {};
  for (const i of err.issues) fields[i.path.join(".") || "_"] ??= i.message;
  return fields;
}

/** Validate with zod; failures are 422 with per-field messages. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw new ApiError(422, "validation_error", "Valideringen misslyckades", zodFields(r.error));
  return r.data;
}

export async function buildApp(opts: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 1_000_000,
    trustProxy: env.trustProxy as any,
  });
  const { db, pool } = createDb(opts.databaseUrl ?? env.databaseUrl);
  app.decorate("db", db);
  app.addHook("onClose", async () => { await pool.end(); });

  await app.register(cookie);
  if (env.corsOrigins.length) {
    await app.register(cors, { origin: env.corsOrigins, credentials: true });
  }

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof ApiError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) } });
    }
    if (err instanceof ZodError) {
      return reply.status(422).send({ error: { code: "validation_error", message: "Valideringen misslyckades", fields: zodFields(err) } });
    }
    const pgCode = err?.code ?? err?.cause?.code;
    if (pgCode === "23514") {
      return reply.status(422).send({ error: { code: "check_violation", message: "Värdet bryter mot en regel i databasen" } });
    }
    if (pgCode === "23505") {
      return reply.status(409).send({ error: { code: "conflict", message: "Resursen finns redan" } });
    }
    if (pgCode === "22P02") {
      return reply.status(422).send({ error: { code: "validation_error", message: "Ogiltigt värde" } });
    }
    if (err?.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      const code = err.statusCode === 404 ? "not_found" : "bad_request";
      return reply.status(err.statusCode).send({ error: { code, message: statusMessageSv(err.statusCode) } });
    }
    req.log.error(err);
    return reply.status(500).send({ error: { code: "internal_error", message: "Något gick fel på servern" } });
  });


  // Basic CSRF defence for cookie auth: cross-site writes carrying a browser Origin must match.
  app.addHook("onRequest", async (req) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
    const origin = req.headers.origin;
    if (!origin) return;
    const allowed = new Set(env.corsOrigins);
    const host = req.headers.host;
    let originHost = "";
    try { originHost = new URL(origin).host; } catch { /* invalid origin */ }
    if (originHost !== host && !allowed.has(origin)) throw new ApiError(403, "forbidden", "Begäran från en annan webbplats blockerades");
  });

  let openapi: unknown;
  await app.register(async (api) => {
    api.get("/openapi.json", { config: { public: true } }, async () => (openapi ??= buildOpenApi()));

    api.addHook("onRequest", async (req: FastifyRequest, _reply: FastifyReply) => {
      const url = req.url.split("?")[0] ?? "";
      if (url.endsWith("/openapi.json")) return;
      if (url.endsWith("/auth/login") && req.method === "POST") return;
      if (url.endsWith("/auth/logout") && req.method === "POST") return;
      const raw = req.cookies[SESSION_COOKIE];
      if (!raw) throw new ApiError(401, "unauthorized", "Du måste logga in");
      const session = await resolveSession(req.server.db, raw);
      if (!session) throw new ApiError(401, "unauthorized", "Sessionen är ogiltig eller har gått ut. Logga in igen");
      req.ownerId = session.userId;
      (req as any).sessionId = session.id;
    });

    await api.register(authRoutes);
    await api.register(todayRoutes);
    await api.register(taskRoutes);
    await api.register(eventRoutes);
    await api.register(employeeRoutes);
    await api.register(shiftRoutes);
    await api.register(shiftTemplateRoutes);
    await api.register(noteRoutes);
    await api.register(reminderRoutes);
    await api.register(workAreaRoutes);
    await api.register(absenceRoutes);
    await api.register(checklistRoutes);
    await api.register(templateRoutes);
    await api.register(searchRoutes);
    await api.register(calendarRoutes);
    await api.register(coachingRoutes);
    await api.register(kpiRoutes);
    await api.register(onboardingRoutes);
    await api.register(breakRoutes);
    await api.register(incidentRoutes);
    await api.register(skillsRoutes);
    await api.register(pulseRoutes);
    await api.register(contactTrendRoutes);
    await api.register(contactRoutes);
    await api.register(quickCaptureRoutes);
    await api.register(reportRoutes);
  }, { prefix: "/api/v1" });

  app.get("/health", async (_req, reply) => {
    try {
      await pool.query("select 1");
      return { status: "ok" };
    } catch {
      return reply.status(503).send({ status: "unavailable" });
    }
  });

  if (env.webDistDir || opts.webDistDir) {
    await registerWebStatic(app, opts.webDistDir ?? env.webDistDir);
  } else {
    app.setNotFoundHandler((_req, reply) => {
      reply.status(404).send({ error: { code: "not_found", message: "Rutten hittades inte" } });
    });
  }
  return app;
}
