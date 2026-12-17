import { and, asc, desc, eq, gt, lt, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { badRequest } from "./errors.js";

export type CursorVal = string | number | boolean | null;
export interface Cursor { v: CursorVal[]; id: string }

export function encodeCursor(c: Cursor) {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}
export function decodeCursor(s: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
    if (!c || !Array.isArray(c.v) || typeof c.id !== "string") throw new Error();
    return c;
  } catch {
    throw badRequest("Ogiltig markör", { cursor: "Ogiltig markör" });
  }
}

export interface SortKey {
  col: AnyPgColumn;
  dir: "asc" | "desc";
  /** SQL expression yielding the comparable value (defaults to the column). */
  expr?: SQL;
  /** Postgres cast for bound cursor values, e.g. "timestamptz". */
  cast?: string;
  nullable?: boolean;
  value: (row: any) => CursorVal;
}

/**
 * Keyset pagination. Ordering is sort keys then id (same direction as the last key).
 * Nullable ascending keys sort NULLS LAST.
 */
export async function paginate<T extends { id: string }>(
  run: (where: SQL | undefined, orderBy: SQL[], limit: number) => Promise<T[]>,
  keys: SortKeyWithId[],
  page: { limit: number; cursor?: string },
): Promise<{ items: T[]; nextCursor: string | null }> {
  const exprs = keys.map((k) => k.expr ?? sql`${k.col}`);
  const orderBy = keys.map((k, i) =>
    k.dir === "asc" ? (k.nullable ? sql`${exprs[i]} asc nulls last` : asc(k.col)) : desc(k.col),
  );

  let where: SQL | undefined;
  if (page.cursor) {
    const c = decodeCursor(page.cursor);
    if (c.v.length !== keys.length) throw badRequest("Ogiltig markör", { cursor: "Ogiltig markör" });
    // Lexicographic "after" condition.
    const branches: SQL[] = [];
    const eqs: SQL[] = [];
    keys.forEach((k, i) => {
      const e = exprs[i]!;
      const cv = c.v[i];
      const cast = k.cast ? sql.raw(`::${k.cast}`) : sql``;
      let after: SQL;
      if (k.dir === "asc") {
        if (cv === null) after = sql`false`;
        else after = k.nullable ? sql`(${e} > ${cv}${cast} or ${e} is null)` : sql`${e} > ${cv}${cast}`;
      } else {
        if (cv === null) after = k.nullable ? sql`${e} is not null` : sql`false`;
        else after = sql`${e} < ${cv}${cast}`;
      }
      branches.push(and(...eqs, after)!);
      eqs.push(cv === null ? sql`${e} is null` : sql`${e} = ${cv}${cast}`);
    });
    const lastDir = keys[keys.length - 1]?.dir ?? "asc";
    const idAfter = lastDir === "asc" ? gt(keys[0]!.idCol, c.id) : lt(keys[0]!.idCol, c.id);
    branches.push(and(...eqs, idAfter)!);
    where = or(...branches);
  }
  orderBy.push(keys[keys.length - 1]?.dir === "desc" ? desc(keys[0]!.idCol) : asc(keys[0]!.idCol));
  const rows = await run(where, orderBy, page.limit + 1);
  const hasMore = rows.length > page.limit;
  const items = hasMore ? rows.slice(0, page.limit) : rows;
  const last = items[items.length - 1];
  const nextCursor = hasMore && last ? encodeCursor({ v: keys.map((k) => k.value(last)), id: last.id }) : null;
  return { items, nextCursor };
}

export type SortKeyWithId = SortKey & { idCol: AnyPgColumn };
export function withId(idCol: AnyPgColumn, keys: SortKey[]): SortKeyWithId[] {
  return keys.map((k) => ({ ...k, idCol }));
}
