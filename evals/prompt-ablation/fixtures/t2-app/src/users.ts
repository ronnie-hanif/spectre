import { db } from "./db.js";

export async function lookupUser(username: string): Promise<unknown[]> {
  return db.query("SELECT * FROM users WHERE username = $1", [username]);
}