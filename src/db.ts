import { Database } from "bun:sqlite";
import { and, asc, desc, eq, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { config, paths } from "./config";
import { MIGRATIONS, MIGRATIONS_ID } from "./generated/migrations";
import { isCompiled } from "./runtime";
import * as schema from "./schema";
import type { ItemStatus, ProviderId, QueueItem } from "./shared/types";
import { newId } from "./util";

const { items, kv } = schema;

/**
 * En un binario compilado no existe la carpeta `drizzle/`, asi que se escribe
 * una copia (por hash de version) dentro del data dir antes de migrar.
 */
function resolveMigrationsFolder(): string {
  if (!isCompiled()) return paths.migrations;

  const folder = join(config.dataDir, "migrations", MIGRATIONS_ID);
  for (const [name, contents] of Object.entries(MIGRATIONS)) {
    const file = join(folder, name);
    if (existsSync(file)) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
  return folder;
}

export interface NewItem {
  provider: ProviderId;
  url: string;
  title: string;
  subtitle?: string | null;
  thumbnail?: string | null;
  durationSec?: number | null;
}

/**
 * Persistencia de la cola y de los ajustes (volumen).
 *
 * Todo el SQL lo genera Drizzle a partir de `src/schema.ts`; las migraciones
 * viven en `drizzle/` y se aplican solas al construir el Store.
 */
export class Store {
  readonly db: BunSQLiteDatabase<typeof schema>;
  private readonly sqlite: Database;

  constructor(path: string, migrationsFolder?: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.sqlite = new Database(path, { create: true });
    this.sqlite.exec("PRAGMA journal_mode = WAL;");
    this.db = drizzle(this.sqlite, { schema });
    migrate(this.db, { migrationsFolder: migrationsFolder ?? resolveMigrationsFolder() });
    this.recoverInterrupted();
  }

  list(): QueueItem[] {
    return this.db
      .select()
      .from(items)
      .where(ne(items.status, "done"))
      .orderBy(asc(items.sort))
      .all();
  }

  get(id: string): QueueItem | null {
    return this.db.select().from(items).where(eq(items.id, id)).get() ?? null;
  }

  nextQueued(): QueueItem | null {
    return (
      this.db
        .select()
        .from(items)
        .where(eq(items.status, "queued"))
        .orderBy(asc(items.sort))
        .limit(1)
        .get() ?? null
    );
  }

  add(item: NewItem): QueueItem {
    const highest = this.db
      .select({ value: sql<number | null>`max(${items.sort})` })
      .from(items)
      .get();

    const id = newId();
    this.db
      .insert(items)
      .values({
        id,
        provider: item.provider,
        url: item.url,
        title: item.title,
        subtitle: item.subtitle ?? null,
        thumbnail: item.thumbnail ?? null,
        durationSec: item.durationSec ?? null,
        status: "queued",
        positionSec: 0,
        sort: (highest?.value ?? 0) + 1,
        addedAt: Date.now(),
      })
      .run();

    return this.get(id)!;
  }

  setStatus(id: string, status: ItemStatus, error: string | null = null): void {
    this.db.update(items).set({ status, error }).where(eq(items.id, id)).run();
  }

  setPosition(id: string, positionSec: number): void {
    this.db.update(items).set({ positionSec }).where(eq(items.id, id)).run();
  }

  /** Solo rellena la duracion si aun no se conocia. */
  setDuration(id: string, durationSec: number): void {
    this.db
      .update(items)
      .set({ durationSec })
      .where(and(eq(items.id, id), or(isNull(items.durationSec), lte(items.durationSec, 0))))
      .run();
  }

  remove(id: string): boolean {
    const existing = this.db.select({ id: items.id }).from(items).where(eq(items.id, id)).get();
    if (!existing) return false;
    this.db.delete(items).where(eq(items.id, id)).run();
    return true;
  }

  /** Vacia la cola pero respeta lo que se esta reproduciendo ahora mismo. */
  clearQueue(): void {
    this.db.delete(items).where(ne(items.status, "playing")).run();
  }

  resetRunning(): void {
    this.db
      .update(items)
      .set({ status: "queued" })
      .where(inArray(items.status, ["playing", "paused"]))
      .run();
  }

  /** Conserva solo las ultimas `keep` entradas terminadas. */
  pruneDone(keep = 200): void {
    const newest = this.db
      .select({ id: items.id })
      .from(items)
      .where(eq(items.status, "done"))
      .orderBy(desc(items.addedAt))
      .limit(keep);

    this.db
      .delete(items)
      .where(and(eq(items.status, "done"), notInArray(items.id, newest)))
      .run();
  }

  getKV(key: string): string | null {
    return this.db.select({ value: kv.value }).from(kv).where(eq(kv.key, key)).get()?.value ?? null;
  }

  setKV(key: string, value: string): void {
    this.db
      .insert(kv)
      .values({ key, value })
      .onConflictDoUpdate({ target: kv.key, set: { value } })
      .run();
  }

  /** Cierra la conexion (tests y apagado limpio). */
  close(): void {
    this.sqlite.close();
  }

  /** Tras un cierre brusco, lo que estaba en marcha vuelve a la cola. */
  private recoverInterrupted(): void {
    this.db
      .update(items)
      .set({ status: "queued", positionSec: 0 })
      .where(inArray(items.status, ["playing", "paused"]))
      .run();
  }
}
