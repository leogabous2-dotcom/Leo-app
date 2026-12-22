import { eq } from "drizzle-orm";
import { responseTemplates } from "../db/schema.js";
import type { DbOrTx } from "../db/client.js";

/** Default Swedish Snabbsvar, seeded only when the owner has none. */
export const DEFAULT_TEMPLATES: { title: string; category: string; body: string }[] = [
  { title: "Hälsning", category: "allmänt", body: "Hej! Tack för att du kontaktar oss. Hur kan jag hjälpa dig idag?" },
  { title: "Vi återkommer", category: "uppföljning", body: "Tack för ditt tålamod! Vi har tagit emot ditt ärende och återkommer till dig så snart vi har mer information." },
  { title: "Eskalering", category: "eskalering", body: "Jag har skickat ditt ärende vidare till ansvarig avdelning. Vi hör av oss när vi har ett svar. Tack för att du väntar!" },
  { title: "Avslut", category: "allmänt", body: "Tack för att du hörde av dig! Är det något mer jag kan hjälpa dig med? Ha en fin dag!" },
];

/** Idempotent: inserts the default templates only if the owner has no templates at all. Returns the number inserted. */
export async function seedDefaultTemplates(db: DbOrTx, ownerId: string): Promise<number> {
  const existing = await db.select({ id: responseTemplates.id }).from(responseTemplates)
    .where(eq(responseTemplates.ownerId, ownerId)).limit(1);
  if (existing.length) return 0;
  await db.insert(responseTemplates).values(DEFAULT_TEMPLATES.map((t, i) => ({ ownerId, ...t, sortOrder: i })));
  return DEFAULT_TEMPLATES.length;
}
