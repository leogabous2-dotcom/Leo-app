import { z } from "zod";
import * as S from "../schemas.js";

type Op = {
  tag: string; summary: string; auth?: boolean;
  query?: z.ZodType; params?: z.ZodType; body?: z.ZodType;
  ok: { status: number; schema?: z.ZodType; description?: string };
  errors?: number[];
};

const list = (item: z.ZodType, id: string) => S.listOf(item, id);

const ops: Record<string, Record<string, Op>> = {
  "/auth/login": { post: { tag: "Auth", summary: "Log in with email and password; sets the session cookie", auth: false, body: S.LoginBody, ok: { status: 200, schema: S.UserResponse }, errors: [401, 422] } },
  "/auth/logout": { post: { tag: "Auth", summary: "Log out; revokes the current session on the server and clears the cookie", auth: false, ok: { status: 204 }, errors: [] } },
  "/auth/logout-all": { post: { tag: "Auth", summary: "Revoke all of the user's sessions (every device) and clear the cookie", ok: { status: 204 } } },
  "/auth/me": { get: { tag: "Auth", summary: "Current user", ok: { status: 200, schema: S.UserResponse } } },

  "/today": { get: { tag: "Today", summary: "Aggregate for the start screen (day boundaries in Europe/Stockholm)", query: S.TodayQuery, ok: { status: 200, schema: S.Today } } },

  "/tasks": {
    get: { tag: "Tasks", summary: "List tasks", query: S.TaskListQuery, ok: { status: 200, schema: list(S.Task, "TaskList") } },
    post: { tag: "Tasks", summary: "Create a task", body: S.TaskCreate, ok: { status: 201, schema: S.Task } },
  },
  "/tasks/{id}": {
    get: { tag: "Tasks", summary: "Get a task", params: S.IdParams, ok: { status: 200, schema: S.Task } },
    patch: { tag: "Tasks", summary: "Update a task (status 'done' stamps completedAt; reopening clears it)", params: S.IdParams, body: S.TaskPatch, ok: { status: 200, schema: S.Task } },
    delete: { tag: "Tasks", summary: "Delete a task", params: S.IdParams, ok: { status: 204 } },
  },

  "/events": {
    get: { tag: "Events", summary: "List events overlapping [from, to]", query: S.EventListQuery, ok: { status: 200, schema: list(S.Event, "EventList") } },
    post: { tag: "Events", summary: "Create an event", body: S.EventCreate, ok: { status: 201, schema: S.Event } },
  },
  "/events/{id}": {
    patch: { tag: "Events", summary: "Update an event", params: S.IdParams, body: S.EventPatch, ok: { status: 200, schema: S.Event } },
    delete: { tag: "Events", summary: "Delete an event", params: S.IdParams, ok: { status: 204 } },
  },

  "/employees": {
    get: { tag: "Team", summary: "List employees", query: S.EmployeeListQuery, ok: { status: 200, schema: list(S.Employee, "EmployeeList") } },
    post: { tag: "Team", summary: "Create an employee", body: S.EmployeeCreate, ok: { status: 201, schema: S.Employee } },
  },
  "/employees/{id}": {
    get: { tag: "Team", summary: "Get an employee with upcoming shifts, open tasks and latest notes", params: S.IdParams, ok: { status: 200, schema: S.EmployeeDetailFull } },
    patch: { tag: "Team", summary: "Update an employee", params: S.IdParams, body: S.EmployeePatch, ok: { status: 200, schema: S.Employee } },
    delete: { tag: "Team", summary: "Archive an employee (sets active=false; never a hard delete)", params: S.IdParams, ok: { status: 204 } },
  },
  "/employees/{id}/archive": { post: { tag: "Team", summary: "Archive an employee", params: S.IdParams, ok: { status: 200, schema: S.Employee } } },
  "/employees/{id}/restore": { post: { tag: "Team", summary: "Restore an archived employee", params: S.IdParams, ok: { status: 200, schema: S.Employee } } },

  "/shifts": {
    get: { tag: "Team", summary: "List shifts overlapping [from, to]", query: S.ShiftListQuery, ok: { status: 200, schema: list(S.Shift, "ShiftList") } },
    post: { tag: "Team", summary: "Create a shift (409 if it overlaps another shift for the same employee)", body: S.ShiftCreate, ok: { status: 201, schema: S.Shift }, errors: [401, 404, 409, 422] },
  },
  "/shifts/{id}": {
    patch: { tag: "Team", summary: "Update a shift (409 on overlap)", params: S.IdParams, body: S.ShiftPatch, ok: { status: 200, schema: S.Shift }, errors: [401, 404, 409, 422] },
    delete: { tag: "Team", summary: "Delete a shift", params: S.IdParams, ok: { status: 204 } },
  },

  "/shift-templates": {
    get: { tag: "Team", summary: "List shift templates (ordered by start time)", ok: { status: 200, schema: list(S.ShiftTemplate, "ShiftTemplateList") } },
    post: { tag: "Team", summary: "Create a shift template", body: S.ShiftTemplateCreate, ok: { status: 201, schema: S.ShiftTemplate } },
  },
  "/shift-templates/{id}": {
    patch: { tag: "Team", summary: "Update a shift template", params: S.IdParams, body: S.ShiftTemplatePatch, ok: { status: 200, schema: S.ShiftTemplate } },
    delete: { tag: "Team", summary: "Delete a shift template", params: S.IdParams, ok: { status: 204 } },
  },

  "/notes": {
    get: { tag: "Notes", summary: "List notes (pinned first, then most recently updated)", query: S.NoteListQuery, ok: { status: 200, schema: list(S.Note, "NoteList") } },
    post: { tag: "Notes", summary: "Create a note (422 if linked to both an employee and a task)", body: S.NoteCreate, ok: { status: 201, schema: S.Note } },
  },
  "/notes/{id}": {
    patch: { tag: "Notes", summary: "Update a note", params: S.IdParams, body: S.NotePatch, ok: { status: 200, schema: S.Note } },
    delete: { tag: "Notes", summary: "Delete a note", params: S.IdParams, ok: { status: 204 } },
  },

  "/categories": {
    get: { tag: "Money", summary: "List categories", query: S.CategoryListQuery, ok: { status: 200, schema: list(S.Category, "CategoryList") } },
    post: { tag: "Money", summary: "Create a category", body: S.CategoryCreate, ok: { status: 201, schema: S.Category }, errors: [401, 409, 422] },
  },
  "/categories/{id}": {
    patch: { tag: "Money", summary: "Update a category", params: S.IdParams, body: S.CategoryPatch, ok: { status: 200, schema: S.Category }, errors: [401, 404, 409, 422] },
    delete: { tag: "Money", summary: "Delete a category, or archive it if used by transactions or budgets", params: S.IdParams, ok: { status: 204 } },
  },

  "/transactions": {
    get: { tag: "Money", summary: "List transactions (newest first)", query: S.TransactionListQuery, ok: { status: 200, schema: list(S.Transaction, "TransactionList") } },
    post: { tag: "Money", summary: "Quick-add a transaction (422 if the category's kind differs)", body: S.TransactionCreate, ok: { status: 201, schema: S.Transaction } },
  },
  "/transactions/{id}": {
    patch: { tag: "Money", summary: "Update a transaction (422 if the category's kind differs)", params: S.IdParams, body: S.TransactionPatch, ok: { status: 200, schema: S.Transaction } },
    delete: { tag: "Money", summary: "Delete a transaction", params: S.IdParams, ok: { status: 204 } },
  },

  "/budgets": {
    get: { tag: "Money", summary: "List budgets", query: S.BudgetListQuery, ok: { status: 200, schema: list(S.Budget, "BudgetList") } },
    put: { tag: "Money", summary: "Create or update the budget for a category and month", body: S.BudgetPut, ok: { status: 200, schema: S.Budget } },
  },
  "/summary": { get: { tag: "Money", summary: "Monthly income, expenses, per-category budget status and daily spending", query: S.SummaryQuery, ok: { status: 200, schema: S.Summary } } },
};

export function buildOpenApi() {
  const registry: any = z.registry<{ id?: string }>();
  // Register named schemas so they become reusable components.
  for (const s of Object.values(S) as any[]) {
    const id = s?.meta?.()?.id;
    if (id) registry.add(s, { id });
  }
  const components: Record<string, unknown> = {};
  const js = (schema: z.ZodType, io: "input" | "output") => {
    const out = z.toJSONSchema(schema as any, {
      io, target: "draft-2020-12", unrepresentable: "any",
      metadata: registry as any,
      uri: (id: string) => `#/components/schemas/${id}`,
    }) as any;
    if (out.$defs) {
      for (const [k, v] of Object.entries<any>(out.$defs)) { delete v.id; components[k] = v; }
      delete out.$defs;
    }
    delete out.$schema;
    return out;
  };

  const errRef = { $ref: "#/components/schemas/Error" };
  const errDesc: Record<number, string> = {
    400: "Bad request (e.g. malformed JSON or cursor)", 401: "Not authenticated", 404: "Not found",
    409: "Conflict", 422: "Validation failed",
  };
  const paths: Record<string, any> = {};
  for (const [p, methods] of Object.entries(ops)) {
    paths[p] = {};
    for (const [m, op] of Object.entries(methods)) {
      const parameters: any[] = [];
      if (op.params) {
        const s = js(op.params, "input");
        for (const [name, sch] of Object.entries(s.properties ?? {})) parameters.push({ name, in: "path", required: true, schema: sch });
      }
      if (op.query) {
        const s = js(op.query, "input");
        const req: string[] = s.required ?? [];
        for (const [name, sch] of Object.entries(s.properties ?? {})) parameters.push({ name, in: "query", required: req.includes(name), schema: sch });
      }
      const errors = op.errors ?? (op.auth === false ? [422] : ["params" in op || p.includes("{id}") ? 404 : null, 401, 422].filter(Boolean) as number[]);
      const responses: Record<string, any> = {
        [op.ok.status]: op.ok.schema
          ? { description: op.ok.description ?? "OK", content: { "application/json": { schema: js(op.ok.schema, "output") } } }
          : { description: op.ok.description ?? "No content" },
      };
      for (const e of errors) responses[e] = { description: errDesc[e], content: { "application/json": { schema: errRef } } };
      paths[p][m] = {
        tags: [op.tag],
        summary: op.summary,
        operationId: `${m}_${p.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`,
        ...(op.auth === false ? { security: [] } : { security: [{ sessionCookie: [] }] }),
        ...(parameters.length ? { parameters } : {}),
        ...(op.body ? { requestBody: { required: true, content: { "application/json": { schema: js(op.body, "input") } } } } : {}),
        responses,
      };
    }
  }
  const fixed = JSON.parse(JSON.stringify({ paths, components }).replaceAll('"#/$defs/', '"#/components/schemas/'));
  js(S.ErrorResponse, "output");

  return JSON.parse(JSON.stringify({
    openapi: "3.1.0",
    info: {
      title: "Leo's Team Leader & Budget API",
      version: "1.0.0",
      description: "REST API under /api/v1. Session-cookie auth (cookie 'sid' holds a random server-side session token; sessions expire after 30 days of inactivity or 90 days after login, and are revoked on logout). Money is integer öre (amountMinor). Timestamps are ISO 8601 UTC; day/month boundaries use Europe/Stockholm.",
    },
    servers: [{ url: "/api/v1" }],
    tags: ["Auth", "Today", "Tasks", "Events", "Team", "Notes", "Money"].map((name) => ({ name })),
    paths: fixed.paths,
    components: {
      schemas: { ...components, ...fixed.components.schemas },
      securitySchemes: { sessionCookie: { type: "apiKey", in: "cookie", name: "sid" } },
    },
  }).replaceAll('"#/$defs/', '"#/components/schemas/'));
}
