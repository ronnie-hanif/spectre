// EXPECT: spectre.rls-drizzle-find-many-no-filter
import { db } from "./db";

export async function listPosts() {
  return db.query.posts.findMany();
}
