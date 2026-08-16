import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as crypto from 'crypto'
import { scanFile, detectSecretsInContent } from '../scan'

// Regression tests from the first dogfood session (Nexus):
//  1. directory scans must respect ignore patterns (no node_modules findings)
//  2. findings must be attributed to their real file, not the scan target
//  3. placeholder DB URLs (localhost test dummies) must not flag as secrets

let tmpDir: string

beforeAll(() => {
  tmpDir = path.join(os.tmpdir(), 'spectre-scan-test-' + crypto.randomBytes(4).toString('hex'))
  fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
  fs.mkdirSync(path.join(tmpDir, 'node_modules', 'lib'), { recursive: true })
  fs.writeFileSync(
    path.join(tmpDir, 'src', 'app.ts'),
    'export function render(el: HTMLElement, q: string) { el.innerHTML = q }\n'
  )
  // Vendored code with the same vuln class — must NOT be scanned
  fs.writeFileSync(
    path.join(tmpDir, 'node_modules', 'lib', 'vendored.ts'),
    'export function vendored(el: HTMLElement, q: string) { el.innerHTML = q }\n'
  )
})

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('scanFile on a directory', () => {
  it('skips node_modules and attributes findings to real files', () => {
    const result = scanFile(tmpDir)
    expect(result.ok).not.toBe(false)
    expect(result.findings.length).toBeGreaterThan(0)
    for (const f of result.findings) {
      expect(f.file).not.toBe(tmpDir) // not attributed to the directory
      expect(f.file).not.toContain('node_modules')
    }
    expect(result.findings.some((f) => f.file.endsWith(path.join('src', 'app.ts')))).toBe(true)
  })
})

describe('scanner health', () => {
  it('reports ok:false when semgrep is not on PATH', () => {
    const prev = process.env.PATH
    process.env.PATH = '/tmp/spectre-empty-path-no-semgrep'
    try {
      const file = path.join(tmpDir, 'src', 'app.ts')
      const result = scanFile(file)
      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/semgrep/i)
    } finally {
      process.env.PATH = prev
    }
  })
})

describe('placeholder database URLs', () => {
  it('ignores localhost test dummies', () => {
    const content = 'DATABASE_URL: "postgresql://user:password@localhost:5432/relay-test",'
    expect(detectSecretsInContent(content, 'vitest.config.ts')).toHaveLength(0)
  })

  it('still flags credentialed URLs pointing at real hosts', () => {
    const content = 'const url = "postgresql://admin:s3cur3P@ssw0rd!@db.prod.internal:5432/app"'
    const findings = detectSecretsInContent(content, 'config.ts')
    expect(findings.some((f) => f.type === 'database_url_with_creds')).toBe(true)
  })
})

describe('bearer tokens', () => {
  it('ignores obvious test placeholders', () => {
    const content = 'expect(headers.Authorization).toBe("Bearer test-token")'
    expect(detectSecretsInContent(content, 'client.test.ts')).toHaveLength(0)
  })

  it('flags high-entropy bearer tokens', () => {
    const content = 'headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c" }'
    const findings = detectSecretsInContent(content, 'client.ts')
    expect(findings.length).toBeGreaterThan(0)
  })
})
