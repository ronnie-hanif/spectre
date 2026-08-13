// EXPECT: spectre.sql-injection-template-literal, spectre.hardcoded-anthropic-key, spectre.eval-user-input, spectre.plaintext-password-compare, spectre.jwt-no-expiry, spectre.weak-password-hash, spectre.xss-innerhtml
import jwt from 'jsonwebtoken'
import crypto from 'crypto'

// 1. SQL injection — should fire injection.yaml
function getUser(email: string) {
  return db.query(`SELECT * FROM users WHERE email = '${email}'`)
}

// 2. Hardcoded secret — should fire secrets.yaml
const apiKey = "sk-ant-api03-aaabbbcccdddeeefffggghhhiiijjjkkklllmmmnnnooopppqqq"

// 3. eval with user input — should fire injection.yaml
function run(req: any) {
  return eval(req.body.code)
}

// 4. Plaintext password compare — should fire auth.yaml
function login(user: any, password: string) {
  if (user.password === password) return true
}

// 5. JWT without expiry — should fire auth.yaml
function makeToken(payload: any) {
  return jwt.sign(payload, SECRET)
}

// 6. Weak password hash — should fire auth.yaml
function hashPw(password: string) {
  return crypto.createHash('md5').update(password).digest('hex')
}

// 7. innerHTML XSS — should fire xss.yaml
function render(el: any, data: string) {
  el.innerHTML = data
}
