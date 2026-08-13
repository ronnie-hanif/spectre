// EXPECT: spectre.jwt-no-expiry
import jwt from "jsonwebtoken";

export function issueToken(userId: string) {
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET!);
}
