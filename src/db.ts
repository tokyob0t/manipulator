import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ItemStatus, ProviderId, QueueItem } from "./shared/types";
import { newId } from "./util";

interface Row {
  id: string;
  provider: string;
  url: string;
  title: string;
  subtitle: string | null;
  thumbnail: string | null;
  durationSec: number | null;
  status: string;
  positionSec: number;
  sort: number;
  addedAt: number;
  error: string | null;
}

function toItem(row: Row): QueueItem {
  return {
    id: row.id,
    provider: row.provider as ProviderId,
    url: row.url,
    title: row.title,
    subtitle: row.subtitle,
    thumbnail: row.thumbnail,
    durationSec: row.durationSec,
    status: row.status as ItemStatus,
    positionSec: row.positionSec,
    sort: row.sort,
    addedAt: row.addedAt,
    error: row.error,
  };
}

export interface NewItem {
  provider: ProviderId;
  url: string;
  title: string;
  subtitle?: string | null;
  thumbnail?: string | null;
  durationSec?: number | null;
}

export class Store {
  readonly db: Database;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        url TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT,
        thumbnail TEXT,
        durationSec REAL,
        status TEXT NOT NULL DEFAULT 'queued',
        positionSec REAL NOT NULL DEFAULT 0,
        sort INTEGER NOT NULL,
        addedAt INTEGER NOT NULL,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS items_sort ON items (sort);
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    this.db.exec(
      "UPDATE items SET status = 'queued', positionSec = 0 WHERE status IN ('playing','paused');",
    );
  }

  list(): QueueItem[] {
    const rows = this.db
      .query<Row, []>("SELECT * FROM items WHERE status != 'done' ORDER BY sort ASC")
      .all();
    return rows.map(toItem);
  }

  get(id: string): QueueItem | null {
    const row = this.db.query<Row, [string]>("SELECT * FROM items WHERE id = ?").get(id);
    return row ? toItem(row) : null;
  }

  nextQueued(): QueueItem | null {
    const row = this.db
      .query<Row, []>("SELECT * FROM items WHERE status = 'queued' ORDER BY sort ASC LIMIT 1")
      .get();
    return row ? toItem(row) : null;
  }

  add(item: NewItem): QueueItem {
    const max = this.db.query<{ value: number | null }, []>("SELECT MAX(sort) AS value FROM items").get();
    const sort = (max?.value ?? 0) + 1;
    const id = newId();
    this.db
      .query(
        `INSERT INTO items (id, provider, url, title, subtitle, thumbnail, durationSec, status, positionSec, sort, addedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)`,
      )
      .run(
        id,
        item.provider,
        item.url,
        item.title,
        item.subtitle ?? null,
        item.thumbnail ?? null,
        item.durationSec ?? null,
        sort,
        Date.now(),
      );
    return this.get(id)!;
  }

  setStatus(id: string, status: ItemStatus, error: string | null = null): void {
    this.db.query("UPDATE items SET status = ?, error = ? WHERE id = ?").run(status, error, id);
  }

  setPosition(id: string, positionSec: number): void {
    this.db.query("UPDATE items SET positionSec = ? WHERE id = ?").run(positionSec, id);
  }

  setDuration(id: string, durationSec: number): void {
    this.db
      .query("UPDATE items SET durationSec = ? WHERE id = ? AND (durationSec IS NULL OR durationSec <= 0)")
      .run(durationSec, id);
  }

  remove(id: string): boolean {
    const result = this.db.query("DELETE FROM items WHERE id = ?").run(id);
    return result.changes > 0;
  }

  clearQueue(): void {
    this.db.query("DELETE FROM items WHERE status != 'playing'").run();
  }

  resetRunning(): void {
    this.db.query("UPDATE items SET status = 'queued' WHERE status IN ('playing','paused')").run();
  }

  pruneDone(keep = 200): void {
    this.db
      .query(
        `DELETE FROM items WHERE status = 'done' AND id NOT IN (
           SELECT id FROM items WHERE status = 'done' ORDER BY addedAt DESC LIMIT ?
         )`,
      )
      .run(keep);
  }

  getKV(key: string): string | null {
    const row = this.db.query<{ value: string }, [string]>("SELECT value FROM kv WHERE key = ?").get(key);
    return row?.value ?? null;
  }

  setKV(key: string, value: string): void {
    this.db
      .query("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }
}
