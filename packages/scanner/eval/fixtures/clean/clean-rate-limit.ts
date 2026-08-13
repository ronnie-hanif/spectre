// Express auth routes protected by express-rate-limit.
import express from "express";
import rateLimit from "express-rate-limit";

const app = express();

const authLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const apiLimiter = rateLimit({ windowMs: 60_000, max: 100 });

app.post("/login", authLimiter, async (req, res) => {
  res.json({ ok: true });
});

app.post("/register", authLimiter, async (req, res) => {
  res.json({ ok: true });
});

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

export default app;
