// EXPECT: spectre.sql-injection-template-literal
import { db } from "./db";

export async function findUser(username: string) {
  return db.query(`SELECT * FROM users WHERE username = '${username}'`);
}
