import type { FetcherResult } from '@/types'

/** Sources the site can run without, so a missing key is a choice, not a fault. */
const OPTIONAL_SOURCES = new Set(['reddit', 'librariesio', 'youtube'])
const NOT_CONFIGURED = /not (set|configured)|^skipped/i

export type SourceReading = {
  name: string
  result: Pick<FetcherResult, 'dataPoints' | 'errors'>
}

/**
 * Finds sources that returned errors and not a single data point, such as an
 * expired token. One failing technology is normal; a silent source is not.
 */
export function findDeadSources(readings: SourceReading[]): string[] {
  return readings
    .filter(({ name, result }) => {
      if (result.dataPoints.length > 0 || result.errors.length === 0) return false
      const isUnconfigured = result.errors.every((error) => NOT_CONFIGURED.test(error))
      return !(OPTIONAL_SOURCES.has(name) && isUnconfigured)
    })
    .map(({ name, result }) => `${name} returned no data: ${result.errors[0]}`)
}

export type BatchOutcome = {
  logStatus: 'success' | 'partial' | 'failed'
  /** 424 tells the orchestrator that a retry will not help. */
  httpStatus: 200 | 424
  error: string | null
}

export function getBatchOutcome(readings: SourceReading[]): BatchOutcome {
  const deadSources = findDeadSources(readings)
  if (deadSources.length > 0) {
    return { logStatus: 'failed', httpStatus: 424, error: deadSources.join('; ') }
  }
  const hasErrors = readings.some(({ result }) => result.errors.length > 0)
  return { logStatus: hasErrors ? 'partial' : 'success', httpStatus: 200, error: null }
}
