import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { ItemStatus, ProviderId } from "./shared/types";

/**
 * Esquema SQLite gestionado con Drizzle.
 *
 * Los cambios de estructura se generan con `bun run db:generate` y se aplican
 * solos al arrancar (ver `migrate` en `src/db.ts`). Nunca edites la base a mano.
 */
export const items = sqliteTable(
  "items",
  {
    id: text("id").primaryKey(),
    provider: text("provider").$type<ProviderId>().notNull(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    thumbnail: text("thumbnail"),
    durationSec: real("durationSec"),
    status: text("status").$type<ItemStatus>().notNull().default("queued"),
    positionSec: real("positionSec").notNull().default(0),
    sort: integer("sort").notNull(),
    addedAt: integer("addedAt").notNull(),
    error: text("error"),
  },
  (table) => [index("items_sort").on(table.sort)],
);

export const kv = sqliteTable("kv", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export type ItemRow = typeof items.$inferSelect;
export type NewItemRow = typeof items.$inferInsert;
