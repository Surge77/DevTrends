import { describe, expect, it } from 'vitest'
import type { DataPoint } from '@/types'
import { getBatchOutcome } from '@/lib/cron/source-health'

const point = {} as DataPoint

describe('getBatchOutcome()', () => {
  it('fails when a source returned only errors', () => {
    const outcome = getBatchOutcome([
      { name: 'github', result: { dataPoints: [], errors: ['API error 401'] } },
      { name: 'hackernews', result: { dataPoints: [point], errors: [] } },
    ])
    expect(outcome).toMatchObject({ logStatus: 'failed', httpStatus: 424 })
    expect(outcome.error).toContain('github returned no data: API error 401')
  })

  it('is partial when a source has data and some errors', () => {
    expect(
      getBatchOutcome([{ name: 'github', result: { dataPoints: [point], errors: ['x'] } }])
    ).toMatchObject({ logStatus: 'partial', httpStatus: 200, error: null })
  })

  it('accepts an optional source that has no key', () => {
    expect(
      getBatchOutcome([
        { name: 'youtube', result: { dataPoints: [], errors: ['YOUTUBE_API_KEY not set'] } },
      ])
    ).toMatchObject({ httpStatus: 200, error: null })
  })
})
