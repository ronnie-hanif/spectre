// EXPECT: spectre.captcha-missing-login-form
export function LoginForm() {
  return (
    <form method="post" action="/api/login">
      <input type="email" name="email" placeholder="Email" required />
      <input type="password" name="password" placeholder="Password" required />
      <button type="submit">Sign in</button>
    </form>
  );
}
