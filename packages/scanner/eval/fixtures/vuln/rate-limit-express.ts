// EXPECT: spectre.rate-limit-express-auth-route-unprotected
import express from "express";

const app = express();

app.post("/login", async (req, res) => {
  const { email, password } = req.body;
  const ok = await authenticate(email, password);
  if (!ok) return res.status(401).json({ error: "invalid" });
  res.json({ ok: true });
});

app.post("/register", async (req, res) => {
  await createUser(req.body);
  res.json({ ok: true });
});

declare function authenticate(email: string, password: string): Promise<boolean>;
declare function createUser(body: unknown): Promise<void>;
