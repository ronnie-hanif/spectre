import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as crypto from 'crypto'

// Test the encrypt/decrypt cycle in isolation (no OS keychain)
function encrypt(plaintext: string, key: Buffer): { encrypted: string; iv: string; authTag: string } {
  const iv = crypto.randomBytes(16)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()])
  return {
    encrypted: encrypted.toString('hex'),
    iv: iv.toString('hex'),
    authTag: cipher.getAuthTag().toString('hex'),
  }
}

function decrypt(encrypted: string, iv: string, authTag: string, key: Buffer): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'))
  decipher.setAuthTag(Buffer.from(authTag, 'hex'))
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, 'hex')),
    decipher.final(),
  ]).toString('utf-8')
}

describe('credential encryption cycle', () => {
  const key = crypto.randomBytes(32)

  it('encrypts and decrypts a credential', () => {
    const original = JSON.stringify({ provider: 'anthropic', method: 'byok', apiKey: 'sk-ant-test' })
    const { encrypted, iv, authTag } = encrypt(original, key)
    const decrypted = decrypt(encrypted, iv, authTag, key)
    expect(decrypted).toBe(original)
  })

  it('produces different ciphertext for same plaintext (random IV)', () => {
    const plaintext = 'same-secret-value'
    const a = encrypt(plaintext, key)
    const b = encrypt(plaintext, key)
    expect(a.encrypted).not.toBe(b.encrypted)
    expect(a.iv).not.toBe(b.iv)
  })

  it('throws on tampered ciphertext', () => {
    const { encrypted, iv, authTag } = encrypt('secret', key)
    const tampered = Buffer.from(encrypted, 'hex')
    tampered[0] ^= 0xff
    expect(() => decrypt(tampered.toString('hex'), iv, authTag, key)).toThrow()
  })
})
