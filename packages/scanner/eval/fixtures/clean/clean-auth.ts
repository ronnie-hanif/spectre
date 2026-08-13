// bcrypt compare, jwt with expiry — the approved auth patterns.
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

interface User {
  id: string;
  email: string;
  passwordHash: string;
}

export async function verifyLogin(user: User, password: string) {
  return bcrypt.compare(password, user.passwordHash);
}

export function issueToken(userId: string) {
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET!, { expiresIn: "15m" });
}

export async function hashPassword(plain: string) {
  return bcrypt.hash(plain, 12);
}
