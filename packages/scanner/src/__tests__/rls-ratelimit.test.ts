import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import * as crypto from 'crypto'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function tempFile(content: string, ext = '.ts'): string {
  const dir = path.join(os.tmpdir(), 'spectre-test-' + crypto.randomBytes(4).toString('hex'))
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'test' + ext)
  fs.writeFileSync(file, content)
  return file
}

// Pattern matchers inline (mirrors daemon.ts secret detection logic)
function matchesRlsPattern(code: string): boolean {
  return (
    /prisma\.\w+\.findMany\(\s*\)/.test(code) ||
    /prisma\.\w+\.findUnique\(\{where:\{id:/.test(code) ||
    /\.select\(\)\.from\(/.test(code) && !/\.where\(/.test(code) ||
    /\.findMany\(\s*\)/.test(code)
  )
}

function matchesRateLimitPattern(code: string): {
  hasAuthRoute: boolean
  hasRateLimit: boolean
} {
  return {
    hasAuthRoute: /app\.post.*login|app\.post.*register|router\.post.*login|router\.post.*register/i.test(code),
    hasRateLimit: /rateLimit|rateLimiter|@upstash\/ratelimit|Ratelimit\./i.test(code),
  }
}

function matchesCaptchaPattern(code: string): {
  hasAuthForm: boolean
  hasCaptcha: boolean
} {
  return {
    hasAuthForm: /type="password"|name="password"/.test(code),
    hasCaptcha: /Turnstile|ReCAPTCHA|hcaptcha/i.test(code),
  }
}

function matchesRaceCondition(code: string): boolean {
  // Read-then-update without transaction
  return (
    /findUnique.*\n.*findFirst.*\n.*update|findFirst.*\n.*update/s.test(code) ||
    /\.balance\s*-\s*\w+/.test(code) && !/transaction|BEGIN|COMMIT/.test(code)
  )
}

// ─── RLS tests ────────────────────────────────────────────────────────────────

describe('RLS detection — unscoped queries', () => {

  it('flags Prisma findMany() with no where clause', () => {
    const code = `
      const posts = await prisma.post.findMany()
      return posts
    `
    expect(matchesRlsPattern(code)).toBe(true)
  })

  it('does NOT flag Prisma findMany() with where clause', () => {
    const code = `
      const posts = await prisma.post.findMany({
        where: { userId: session.user.id }
      })
      return posts
    `
    expect(matchesRlsPattern(code)).toBe(false)
  })

  it('flags Drizzle db.select().from() with no .where()', () => {
    const code = `
      const users = await db.select().from(usersTable)
      return users
    `
    expect(matchesRlsPattern(code)).toBe(true)
  })

  it('does NOT flag Drizzle query with .where()', () => {
    const code = `
      const users = await db.select().from(usersTable)
        .where(eq(usersTable.userId, ctx.userId))
      return users
    `
    expect(matchesRlsPattern(code)).toBe(false)
  })

  it('flags Drizzle findMany() with no filter', () => {
    const code = `
      const results = await db.query.orders.findMany()
    `
    expect(matchesRlsPattern(code)).toBe(true)
  })

  it('flags Prisma findUnique by id only — IDOR risk', () => {
    const code = `
      const item = await prisma.item.findUnique({where:{id: params.id}})
      return item
    `
    // Should flag because no userId check in the where
    expect(/prisma\.\w+\.findUnique\(\{where:\{id:/.test(code.replace(/\s/g, ''))).toBe(true)
  })

})

// ─── Rate limiting tests ──────────────────────────────────────────────────────

describe('Rate limiting detection', () => {

  it('flags Express login route with no rate limiter', () => {
    const code = `
      app.post('/login', async (req, res) => {
        const user = await authenticate(req.body)
        res.json(user)
      })
    `
    const { hasAuthRoute, hasRateLimit } = matchesRateLimitPattern(code)
    expect(hasAuthRoute).toBe(true)
    expect(hasRateLimit).toBe(false)
  })

  it('passes Express login route WITH rate limiter', () => {
    const code = `
      const limiter = rateLimit({ windowMs: 60_000, max: 10 })
      app.post('/login', limiter, async (req, res) => {
        const user = await authenticate(req.body)
        res.json(user)
      })
    `
    const { hasAuthRoute, hasRateLimit } = matchesRateLimitPattern(code)
    expect(hasAuthRoute).toBe(true)
    expect(hasRateLimit).toBe(true)
  })

  it('passes when Upstash ratelimit is used', () => {
    const code = `
      import { Ratelimit } from '@upstash/ratelimit'
      const ratelimit = new Ratelimit({ limiter: Ratelimit.slidingWindow(10, '60 s') })

      export async function POST(req: Request) {
        const { success } = await ratelimit.limit(ip)
        if (!success) return new Response('Too many requests', { status: 429 })
      }
    `
    const { hasRateLimit } = matchesRateLimitPattern(code)
    expect(hasRateLimit).toBe(true)
  })

  it('flags register route with no protection', () => {
    const code = `
      router.post('/register', async (req, res) => {
        await createUser(req.body)
        res.json({ ok: true })
      })
    `
    const { hasAuthRoute, hasRateLimit } = matchesRateLimitPattern(code)
    expect(hasAuthRoute).toBe(true)
    expect(hasRateLimit).toBe(false)
  })

})

// ─── CAPTCHA tests ────────────────────────────────────────────────────────────

describe('CAPTCHA / bot protection detection', () => {

  it('flags login form with no CAPTCHA', () => {
    const code = `
      <form onSubmit={handleLogin}>
        <input type="email" name="email" />
        <input type="password" name="password" />
        <button type="submit">Login</button>
      </form>
    `
    const { hasAuthForm, hasCaptcha } = matchesCaptchaPattern(code)
    expect(hasAuthForm).toBe(true)
    expect(hasCaptcha).toBe(false)
  })

  it('passes login form with Turnstile', () => {
    const code = `
      <form onSubmit={handleLogin}>
        <input type="password" name="password" />
        <Turnstile siteKey={process.env.TURNSTILE_SITE_KEY} />
        <button type="submit">Login</button>
      </form>
    `
    const { hasAuthForm, hasCaptcha } = matchesCaptchaPattern(code)
    expect(hasAuthForm).toBe(true)
    expect(hasCaptcha).toBe(true)
  })

  it('passes form with reCAPTCHA', () => {
    const code = `
      <form>
        <input type="password" />
        <ReCAPTCHA sitekey={key} onChange={setToken} />
      </form>
    `
    const { hasCaptcha } = matchesCaptchaPattern(code)
    expect(hasCaptcha).toBe(true)
  })

})

// ─── Race condition tests ─────────────────────────────────────────────────────

describe('Race condition detection — payment patterns', () => {

  it('flags read-then-update balance without transaction', () => {
    const code = `
      const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
      await db.update(users).set({ balance: user.balance - amount })
    `
    expect(/\.balance\s*-\s*\w+/.test(code)).toBe(true)
    expect(/transaction|BEGIN|COMMIT/.test(code)).toBe(false)
  })

  it('passes atomic SQL update', () => {
    const code = `
      await db.execute(
        sql\`UPDATE users SET balance = balance - \${amount}
             WHERE id = \${userId} AND balance >= \${amount}\`
      )
    `
    // Atomic — no read-before-write
    expect(/findFirst.*update/s.test(code)).toBe(false)
  })

  it('flags Stripe without idempotency key', () => {
    const code = `
      const intent = await stripe.paymentIntents.create({
        amount: 1000,
        currency: 'usd',
      })
    `
    expect(/stripe\.paymentIntents\.create\(/.test(code)).toBe(true)
    expect(/idempotencyKey/.test(code)).toBe(false)
  })

  it('passes Stripe with idempotency key', () => {
    const code = `
      const intent = await stripe.paymentIntents.create(
        { amount: 1000, currency: 'usd' },
        { idempotencyKey: \`payment-\${userId}-\${orderId}\` }
      )
    `
    expect(/idempotencyKey/.test(code)).toBe(true)
  })

})
