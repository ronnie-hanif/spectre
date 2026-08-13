// Login form with bot protection via Cloudflare Turnstile.
import { Turnstile } from "@marsidev/react-turnstile";

export function LoginForm() {
  return (
    <form method="post" action="/api/login">
      <input type="email" name="email" placeholder="Email" required />
      <input type="password" name="password" placeholder="Password" required />
      <Turnstile siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!} />
      <button type="submit">Sign in</button>
    </form>
  );
}
