import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDatabase, database } from "../src/lib/db.ts";

try {
  await migrate(database(), { migrationsFolder: "drizzle" });
  console.log("Woz database is current.");
} finally {
  await closeDatabase();
}
