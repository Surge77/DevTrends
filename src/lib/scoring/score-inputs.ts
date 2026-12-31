import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/supabase/fetch-all-rows'
import { getTargetDateDaysAgo } from '@/lib/scoring/scoring-date'

/** Jobs are fetched weekly. Older counts than this no longer describe the market. */
const MAX_JOB_AGE_DAYS = 21
const HISTORY_DAYS = 90
const MIN_GITHUB_COVERAGE = 0.5

export type ScoringDataPoint = {
  technology_id: string
  source: string
  metric: string
  value: number
  measured_at: string
}

export type ScoreHistoryRow = {
  technology_id: string
  score_date: string
  composite_score: number
}

const POINT_COLUMNS = 'technology_id, source, metric, value, measured_at'

/** Every data point for one day. A normal day has about 2,450 of them. */
export function fetchDailyDataPoints(
  supabase: SupabaseClient,
  date: string,
  technologyIds: string[]
): Promise<ScoringDataPoint[]> {
  return fetchAllRows<ScoringDataPoint>((from, to) =>
    supabase
      .from('data_points')
      .select(POINT_COLUMNS)
      .eq('measured_at', date)
      .in('technology_id', technologyIds)
      .order('id')
      .range(from, to)
  )
}

/**
 * The latest recent job count for each technology and source that has none today.
 */
export async function fetchCarriedJobPoints(
  supabase: SupabaseClient,
  date: string,
  technologyIds: string[],
  todaysPoints: ScoringDataPoint[]
): Promise<ScoringDataPoint[]> {
  const recentPoints = await fetchAllRows<ScoringDataPoint>((from, to) =>
    supabase
      .from('data_points')
      .select(POINT_COLUMNS)
      .eq('metric', 'job_postings')
      .gte('measured_at', getTargetDateDaysAgo(date, MAX_JOB_AGE_DAYS))
      .lt('measured_at', date)
      .in('technology_id', technologyIds)
      .order('measured_at', { ascending: false })
      .order('id')
      .range(from, to)
  )

  const getKey = (point: ScoringDataPoint) => `${point.technology_id}:${point.source}`
  const seen = new Set(
    todaysPoints.filter((point) => point.metric === 'job_postings').map(getKey)
  )

  return recentPoints.filter((point) => {
    const key = getKey(point)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Up to 90 days of earlier scores, oldest first. */
export function fetchScoreHistory(
  supabase: SupabaseClient,
  date: string,
  technologyIds: string[]
): Promise<ScoreHistoryRow[]> {
  return fetchAllRows<ScoreHistoryRow>((from, to) =>
    supabase
      .from('daily_scores')
      .select('technology_id, score_date, composite_score')
      .gte('score_date', getTargetDateDaysAgo(date, HISTORY_DAYS))
      .lt('score_date', date)
      .in('technology_id', technologyIds)
      .order('score_date', { ascending: true })
      .order('id')
      .range(from, to)
  )
}

/**
 * Returns why a day's data is too thin to score, or null when it is fine.
 *
 * GitHub feeds the largest group of technologies. Scoring without it would shift
 * most of the ranking for a reason that has nothing to do with the technologies.
 */
export function findCoverageProblem(
  points: ScoringDataPoint[],
  trackedRepoCount: number
): string | null {
  const covered = new Set(
    points
      .filter((point) => point.source === 'github' && point.metric === 'stars')
      .map((point) => point.technology_id)
  ).size

  if (covered >= trackedRepoCount * MIN_GITHUB_COVERAGE) return null
  return (
    `GitHub data covers ${covered} of ${trackedRepoCount} technologies; ` +
    'kept the previous scores'
  )
}
