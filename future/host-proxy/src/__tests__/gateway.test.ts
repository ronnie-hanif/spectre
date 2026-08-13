import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock fetch globally
const mockFetch = vi.fn()
global.fetch = mockFetch

describe('vercel gateway adapter', () => {
  beforeEach(() => { mockFetch.mockReset() })

  it('sends correct auth header with api-key method', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'export function add(a, b) { return a + b }' } }],
        model: 'anthropic/claude-sonnet-4-6',
        usage: { prompt_tokens: 10, completion_tokens: 20 },
      }),
    })

    const { VercelGatewayAdapter } = await import('../vercel-gateway')
    const adapter = new VercelGatewayAdapter()

    await adapter.call(
      { method: 'api-key', apiKey: 'test-key-abc123' },
      { prompt: 'write an add function', model: 'anthropic/claude-sonnet-4-6' }
    )

    expect(mockFetch).toHaveBeenCalledOnce()
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('https://ai-gateway.vercel.sh/v1/chat/completions')
    expect((init.headers as any)['Authorization']).toBe('Bearer test-key-abc123')
  })

  it('includes disallowPromptTraining in request body', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'result' } }],
        model: 'openai/gpt-4o',
        usage: { prompt_tokens: 5, completion_tokens: 10 },
      }),
    })

    const { VercelGatewayAdapter } = await import('../vercel-gateway')
    const adapter = new VercelGatewayAdapter()

    await adapter.call(
      { method: 'api-key', apiKey: 'test-key' },
      { prompt: 'hello', model: 'openai/gpt-4o' },
      { disallowPromptTraining: true }
    )

    const body = JSON.parse(mockFetch.mock.calls[0][1].body)
    expect(body.vercel?.disallowPromptTraining).toBe(true)
  })

  it('includes zeroDataRetention when enabled', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: 'ok' } }],
        model: 'anthropic/claude-sonnet-4-6',
        usage: { prompt_tokens: 5, completion_tokens: 5 },
      }),
    })

    const { VercelGatewayAdapter } = await import('../vercel-gateway')
    const adapter = new VercelGatewayAdapter()

    await adapter.call(
      { method: 'api-key', apiKey: 'key' },
      { prompt: 'hi' },
      { zeroDataRetention: true, disallowPromptTraining: true }
    )

    const body = JSON.parse(mockFetch.mock.calls[0][1].body)
    expect(body.vercel?.zeroDataRetention).toBe(true)
    expect(body.vercel?.disallowPromptTraining).toBe(true)
  })

  it('throws descriptive error on 401', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false, status: 401,
      text: async () => 'Unauthorized',
    })

    const { VercelGatewayAdapter } = await import('../vercel-gateway')
    const adapter = new VercelGatewayAdapter()

    await expect(
      adapter.call({ method: 'api-key', apiKey: 'bad-key' }, { prompt: 'hi' })
    ).rejects.toThrow('check your AI_GATEWAY_API_KEY')
  })

  it('throws descriptive error on 404 model not found', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false, status: 404,
      text: async () => 'Not found',
    })

    const { VercelGatewayAdapter } = await import('../vercel-gateway')
    const adapter = new VercelGatewayAdapter()

    await expect(
      adapter.call(
        { method: 'api-key', apiKey: 'key' },
        { prompt: 'hi', model: 'fake/model-xyz' }
      )
    ).rejects.toThrow('not found in gateway catalog')
  })
})

describe('vercel gateway auto-detection', () => {
  it('detects api key from environment', async () => {
    process.env.AI_GATEWAY_API_KEY = 'env-api-key'
    const { autoDetectVercelGateway } = await import('../gateway-setup')
    const result = await autoDetectVercelGateway(process.cwd())
    expect(result.detected).toBe(true)
    expect(result.method).toBe('api-key')
    delete process.env.AI_GATEWAY_API_KEY
  })
})
