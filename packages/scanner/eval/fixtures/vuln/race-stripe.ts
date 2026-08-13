// EXPECT: spectre.race-condition-stripe-no-idempotency
import Stripe from "stripe";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export async function chargeOrder(amount: number, currency: string) {
  return stripe.paymentIntents.create({
    amount,
    currency,
  });
}
