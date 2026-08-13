import { describe, it, expect } from 'vitest'
import { detectSecretsInContent, shannonEntropy } from '../scan'

function scanLine(line: string): string[] {
  return detectSecretsInContent(line, 'test.ts').map((f) => f.type)
}

describe('secret pattern detection', () => {
  it('detects anthropic api key', () => {
    const line = 'const key = "sk-ant-api03-aaabbbcccdddeeefffggghhhiiijjjkkklllmmmnnn"'
    expect(scanLine(line)).toContain('anthropic_api_key')
  })

  it('detects aws access key', () => {
    const line = 'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE'
    expect(scanLine(line)).toContain('aws_access_key')
  })

  it('detects github token', () => {
    const line = 'token: ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZabcdefghij'
    expect(scanLine(line)).toContain('github_token')
  })

  it('does not flag normal strings', () => {
    expect(scanLine('const name = "hello world"')).toHaveLength(0)
    expect(scanLine('const count = 42')).toHaveLength(0)
  })
})

describe('shannon entropy', () => {
  it('flags high-entropy strings', () => {
    expect(shannonEntropy('aB3$kL9mNpQrSt2uVwXyZ')).toBeGreaterThan(4.0)
  })

  it('passes low-entropy strings', () => {
    expect(shannonEntropy('aaaaaaaaaaaaaaaaaaaaaa')).toBeLessThan(1)
    expect(shannonEntropy('hello world')).toBeLessThan(3.5)
  })
})
