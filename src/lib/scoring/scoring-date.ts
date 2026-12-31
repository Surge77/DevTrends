import type { SupabaseClient } from '@supabase/supabase-js'

/** Past this gap, newer scores without job data beat older complete ones. */
const MAX_COMPLETE_LAG_DAYS = 14
/** "7 days ago" must not silently become "8 months ago" after an outage. */
const MAX_COMPARISON_GAP_DAYS = 14

export function pickCanonicalScoringDate(
  latestDate: string | null,
  latestCompleteDate: string | null
): string | null {
  if (!latestDate || !latestCompleteDate) return latestCompleteDate ?? latestDate
  const isRecent = latestCompleteDate >= getTargetDateDaysAgo(latestDate, MAX_COMPLETE_LAG_DAYS)
  return isRecent ? latestCompleteDate : latestDate
}

export function getTargetDateDaysAgo(date: string, daysAgo: number): string {
  const d = new Date(date)
  d.setDate(d.getDate() - daysAgo)
  return d.toISOString().split('T')[0]
}

export async function getLatestScoreDate(
  supabase: SupabaseClient
): Promise<string | null> {
  const { data } = await supabase
    .from('daily_scores')
    .select('score_date')
    .order('score_date', { ascending: false })
    .limit(1)
    .single()

  return data?.score_date ?? null
}

export async function getLatestCompleteScoreDate(
  supabase: SupabaseClient
): Promise<string | null> {
  const { data } = await supabase
    .from('daily_scores')
    .select('score_date')
    .not('jobs_score', 'is', null)
    .order('score_date', { ascending: false })
    .limit(1)
    .single()

  return data?.score_date ?? null
}

export async function getCanonicalScoringDate(
  supabase: SupabaseClient
): Promise<{ lastUpdated: string | null; scoringDate: string | null }> {
  const [latest, latestComplete] = await Promise.all([
    getLatestScoreDate(supabase),
    getLatestCompleteScoreDate(supabase),
  ])

  // Report the date of the scores on screen, not of a newer partial run.
  const scoringDate = pickCanonicalScoringDate(latest, latestComplete)
  return { lastUpdated: scoringDate, scoringDate }
}

export async function getNearestDateAtOrBefore(
  supabase: SupabaseClient,
  targetDate: string,
  requireComplete = false
): Promise<string | null> {
  let query = supabase
    .from('daily_scores')
    .select('score_date')
    .lte('score_date', targetDate)
    .gte('score_date', getTargetDateDaysAgo(targetDate, MAX_COMPARISON_GAP_DAYS))
    .order('score_date', { ascending: false })
    .limit(1)

  if (requireComplete) {
    query = query.not('jobs_score', 'is', null)
  }

  const { data } = await query.single()
  return data?.score_date ?? null
}

