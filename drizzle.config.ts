import type { Config } from "drizzle-kit";

export default {
  schema: "./src/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  dbCredentials: { url: "./.manipulator/manipulator.db" },
  strict: true,
  verbose: true,
} satisfies Config;
