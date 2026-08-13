// Drizzle queries always filtered by the session user.
import { eq, and } from "drizzle-orm";
import { db } from "./db";
import { documents, posts } from "./schema";

export async function listMyDocuments(userId: string) {
  return db.select().from(documents).where(eq(documents.userId, userId));
}

export async function listPublishedPosts(authorId: string) {
  return db
    .select()
    .from(posts)
    .where(and(eq(posts.authorId, authorId), eq(posts.published, true)));
}

export async function listMyPosts(userId: string) {
  return db.query.posts.findMany({ where: eq(posts.userId, userId) });
}
