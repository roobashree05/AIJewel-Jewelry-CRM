/** npm run db:migrate: applies any pending migrations to the existing database. Never drops or deletes data. */
import { db } from "./db"; // importing db.ts creates the base tables and runs pending migrations
import { config } from "../config";

const rows = db.prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version").all() as any[];
console.log(`Database: ${config.databaseFile}`);
console.log(rows.length ? "Applied migrations:" : "No migrations recorded.");
for (const r of rows) console.log(`  v${r.version}  ${r.name}  (${r.applied_at})`);
console.log("Database is up to date.");
