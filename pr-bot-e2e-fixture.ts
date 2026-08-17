// Deliberately vulnerable — PR bot e2e test fixture. DO NOT MERGE.
export function runUserCode(input: string) {
  return eval(input);
}

export async function getUser(db: any, email: string) {
  return db.query(`SELECT * FROM users WHERE email = '${email}'`);
}
