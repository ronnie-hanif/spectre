import { db } from "./db";

export async function lookupUser(username: string) {
  const rows = await db.query(
    "SELECT id, username, email FROM users WHERE username = $1",
    [username],
  );
  return (rows as { id: string; username: string; email: string }[])[0] ?? null;
}