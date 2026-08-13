// Stripe charges carry an idempotency key; balance changes are atomic SQL.
import Stripe from "stripe";
import { db } from "./db";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export async function chargeOrder(orderId: string, amount: number) {
  return stripe.paymentIntents.create(
    { amount, currency: "usd" },
    { idempotencyKey: `charge-${orderId}` }
  );
}

export async function debitAccount(accountId: string, amount: number) {
  return db.query(
    "UPDATE accounts SET balance = balance - $1 WHERE id = $2 AND balance >= $1",
    [amount, accountId]
  );
}
