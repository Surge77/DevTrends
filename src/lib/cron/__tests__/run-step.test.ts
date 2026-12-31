import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getCronStepName, runCronStepWithRetry } from '@/lib/cron/orchestrator'

const mockFetch = vi.fn()
const step = { name: 'batch-1', url: 'https://www.devtrends.pro/api/cron/fetch-daily/batch-1' }

describe('runCronStepWithRetry()', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    vi.stubGlobal('fetch', mockFetch)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('passes when the job confirms it ran', async () => {
    mockFetch.mockResolvedValue(Response.json({ success: true }))
    expect(await runCronStepWithRetry(step)).toMatchObject({ ok: true, attemptCount: 1 })
  })

  it('fails on a redirect to a login page, without retrying', async () => {
    mockFetch.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'https://vercel.com/sso-api?url=x' } })
    )
    const result = await runCronStepWithRetry(step)
    expect(result).toMatchObject({ ok: false, status: 302, attemptCount: 1 })
    expect(result.error).toContain('https://vercel.com/sso-api')
  })

  it('fails on a 200 that is not JSON', async () => {
    mockFetch.mockImplementation(async () =>
      new Response('<html>Log in</html>', { headers: { 'content-type': 'text/html' } })
    )
    expect((await runCronStepWithRetry(step)).ok).toBe(false)
  })

  it('reports the error the job returned', async () => {
    mockFetch.mockImplementation(async () =>
      Response.json({ success: false, error: 'github returned no data' }, { status: 424 })
    )
    const result = await runCronStepWithRetry(step)
    expect(result).toMatchObject({ ok: false, attemptCount: 1 })
    expect(result.error).toContain('github returned no data')
  })

  it('retries a server error', async () => {
    mockFetch
      .mockResolvedValueOnce(Response.json({ error: 'busy' }, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ success: true }))
    expect(await runCronStepWithRetry(step)).toMatchObject({ ok: true, attemptCount: 2 })
  })

  it('does not start when the deadline has passed', async () => {
    const result = await runCronStepWithRetry({ ...step, deadline: Date.now() })
    expect(result).toMatchObject({ ok: false, attemptCount: 0 })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('names a shard by its number', () => {
    expect(getCronStepName(`${step.url}?shardIndex=2&shardCount=6`)).toBe('batch-1#3')
  })
})
