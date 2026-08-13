// Parameterized queries only — no interpolation into SQL.
import { db } from "./db";

export async function findUserById(id: string) {
  return db.query("SELECT id, email FROM users WHERE id = $1", [id]);
}

export async function findOrdersForUser(userId: string, limit: number) {
  return db.query(
    "SELECT id, total FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
    [userId, limit]
  );
}
