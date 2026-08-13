// All credentials come from the environment. Nothing hardcoded.
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY;
const DATABASE_URL = process.env.DATABASE_URL;

export function config() {
  if (!ANTHROPIC_KEY || !STRIPE_KEY || !DATABASE_URL) {
    throw new Error("Missing required environment variables");
  }
  return { ANTHROPIC_KEY, STRIPE_KEY, DATABASE_URL };
}
