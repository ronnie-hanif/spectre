// Next.js POST handler gated by a rate-limit helper.
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  const { success } = await checkRateLimit(request);
  if (!success) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }
  const body = await request.json();
  return Response.json({ ok: true, body });
}
