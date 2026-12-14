import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Convierte `drizzle/` en un modulo TypeScript para que las migraciones viajen
 * dentro del ejecutable. Drizzle sigue siendo quien las aplica: al arrancar se
 * escriben en el data dir y se llama a `migrate()` con esa carpeta.
 */
const root = join(import.meta.dir, "..");
const source = join(root, "drizzle");

const files: Record<string, string> = {};
for (const name of readdirSync(source).sort()) {
  if (name.endsWith(".sql")) {
    files[name] = readFileSync(join(source, name), "utf8");
  }
}
files["meta/_journal.json"] = readFileSync(join(source, "meta", "_journal.json"), "utf8");

const hash = createHash("sha256");
for (const name of Object.keys(files).sort()) {
  hash.update(name).update("\0").update(files[name]);
}
const id = hash.digest("hex").slice(0, 12);

const output = join(root, "src", "generated", "migrations.ts");
mkdirSync(join(output, ".."), { recursive: true });
writeFileSync(
  output,
  `// Generado por scripts/embed-migrations.ts. No editar a mano.\n` +
    `export const MIGRATIONS_ID = ${JSON.stringify(id)};\n\n` +
    `export const MIGRATIONS: Record<string, string> = ${JSON.stringify(files, null, 2)};\n`,
);

console.log(`migraciones embebidas: ${Object.keys(files).length} archivos (${id})`);
