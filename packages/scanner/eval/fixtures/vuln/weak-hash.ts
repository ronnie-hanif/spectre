// EXPECT: spectre.weak-password-hash
import crypto from "crypto";

export function hashPassword(password: string) {
  return crypto.createHash("md5").update(password).digest("hex");
}

export function hashToken(token: string) {
  return crypto.createHash("sha1").update(token).digest("hex");
}
