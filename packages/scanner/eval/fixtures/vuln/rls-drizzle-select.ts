// EXPECT: spectre.rls-drizzle-no-user-filter
import { db } from "./db";
import { documents } from "./schema";

export async function listDocuments() {
  return db.select().from(documents);
}
