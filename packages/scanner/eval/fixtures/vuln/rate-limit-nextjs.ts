// EXPECT: spectre.rate-limit-nextjs-route-unprotected
export async function POST(req: Request) {
  const { email, password } = await req.json();
  const ok = await authenticate(email, password);
  if (!ok) return Response.json({ error: "invalid" }, { status: 401 });
  return Response.json({ ok: true });
}

declare function authenticate(email: string, password: string): Promise<boolean>;
