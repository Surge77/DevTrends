import { SITE_URL } from '@/lib/seo'

type CronEnv = Record<string, string | undefined> & {
  VERCEL_ENV?: string
  CRON_SECRET?: string
}

function getExpectedBearerToken(env: CronEnv): string | null {
  return env.CRON_SECRET ? `Bearer ${env.CRON_SECRET}` : null
}

export function hasCronSecretConfigError(env: CronEnv): boolean {
  return env.VERCEL_ENV === 'production' && !env.CRON_SECRET
}

/**
 * Where the fan-out sends its calls.
 *
 * Production must use the public domain. Vercel calls crons on the deployment's
 * own *.vercel.app URL, which Deployment Protection puts behind a login page, so
 * reusing the incoming request's origin would send every job to that page.
 */
export function resolveCronBaseUrl(request: Request, env: CronEnv): string {
  if (env.VERCEL_ENV === 'production') {
    return (env.NEXT_PUBLIC_APP_URL || SITE_URL).replace(/\/+$/, '')
  }

  try {
    return new URL(request.url).origin
  } catch {
    if (env.NEXT_PUBLIC_APP_URL) return env.NEXT_PUBLIC_APP_URL
    if (env.VERCEL_URL) return `https://${env.VERCEL_URL}`
    return 'http://localhost:3000'
  }
}

export function isAuthorizedScheduledRequest(
  request: Request,
  env: CronEnv
): boolean {
  const expectedBearerToken = getExpectedBearerToken(env)

  // Vercel sends CRON_SECRET as a bearer token. A plain `x-vercel-cron: 1` header
  // is not proof of anything: any caller can add it.
  return (
    expectedBearerToken !== null &&
    request.headers.get('authorization') === expectedBearerToken
  )
}

export function isAuthorizedCronRequest(request: Request, env: CronEnv): boolean {
  return (
    isAuthorizedScheduledRequest(request, env) ||
    (!!env.CRON_SECRET &&
      request.headers.get('x-internal-cron') === env.CRON_SECRET)
  )
}

export function buildInternalCronHeaders(env: CronEnv): Record<string, string> {
  if (!env.CRON_SECRET) return {}
  return { 'x-internal-cron': env.CRON_SECRET }
}

export function buildInternalBearerHeaders(
  env: CronEnv,
  extraHeaders?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = {
    ...buildInternalCronHeaders(env),
    ...(extraHeaders ?? {}),
  }

  if (env.CRON_SECRET) {
    headers.Authorization = `Bearer ${env.CRON_SECRET}`
  }

  return headers
}

export type CronShardConfig = {
  shardIndex: number
  shardCount: number
}

export function resolveCronShardConfig(
  request: Request,
  defaultShardCount = 1
): CronShardConfig {
  try {
    const url = new URL(request.url)
    const shardCountParam = Number(url.searchParams.get('shardCount'))
    const shardIndexParam = Number(url.searchParams.get('shardIndex'))

    const shardCount = Number.isInteger(shardCountParam) && shardCountParam > 0
      ? shardCountParam
      : defaultShardCount
    const shardIndex = Number.isInteger(shardIndexParam) && shardIndexParam >= 0
      ? shardIndexParam
      : 0

    return {
      shardIndex: Math.min(shardIndex, shardCount - 1),
      shardCount,
    }
  } catch {
    return {
      shardIndex: 0,
      shardCount: defaultShardCount,
    }
  }
}

export function selectItemsForCronShard<T>(
  items: T[],
  { shardIndex, shardCount }: CronShardConfig
): T[] {
  if (shardCount <= 1) return items
  return items.filter((_, index) => index % shardCount === shardIndex)
}

export function buildShardedCronStepUrls(
  baseUrl: string,
  path: string,
  shardCount = 1
): string[] {
  if (shardCount <= 1) {
    return [`${baseUrl}${path}`]
  }

  return Array.from({ length: shardCount }, (_, shardIndex) => (
    `${baseUrl}${path}?shardIndex=${shardIndex}&shardCount=${shardCount}`
  ))
}

/** Readable step name for the logs, e.g. `batch-1#3` for the third shard. */
export function getCronStepName(url: string): string {
  const { pathname, searchParams } = new URL(url)
  const job = pathname.split('/').pop() ?? pathname
  const shardIndex = searchParams.get('shardIndex')
  return shardIndex === null ? job : `${job}#${Number(shardIndex) + 1}`
}

export type CronStepResult = {
  name: string
  url: string
  ok: boolean
  status: number | null
  attemptCount: number
  error?: string
}

type RunStepOptions = {
  name: string
  url: string
  init?: RequestInit
  retries?: number
  /** Epoch ms after which no attempt may still be running. */
  deadline?: number
}

const MIN_ATTEMPT_MS = 5_000

/**
 * Returns what went wrong, or null when the job itself confirmed it ran.
 * A 200 alone is not proof: a login page also answers 200.
 */
async function findStepProblem(response: Response): Promise<string | null> {
  if (response.status >= 300 && response.status < 400) {
    const target = response.headers.get('location')?.split('?')[0] ?? 'unknown'
    return `HTTP ${response.status} redirect to ${target}, the job was not reached`
  }

  const isJson = response.headers.get('content-type')?.includes('application/json')
  const body = isJson ? await response.json().catch(() => null) : null
  const jobError = typeof body?.error === 'string' ? body.error.slice(0, 300) : null

  if (!response.ok) {
    return jobError ? `HTTP ${response.status} (${jobError})` : `HTTP ${response.status}`
  }
  if (body === null) return `HTTP ${response.status}, but the reply was not the job's JSON`
  if (body.success === false) return jobError ?? 'job reported a failure'
  return null
}

export async function runCronStepWithRetry(
  options: RunStepOptions
): Promise<CronStepResult> {
  const { name, url, init, retries = 1, deadline } = options
  let lastError = 'ran out of time before the first attempt'
  let lastStatus: number | null = null
  let attemptCount = 0

  for (let i = 0; i <= retries; i += 1) {
    const timeLeft = deadline === undefined ? null : deadline - Date.now()
    if (timeLeft !== null && timeLeft < MIN_ATTEMPT_MS) break

    attemptCount += 1
    try {
      const response = await fetch(url, {
        ...init,
        redirect: 'manual',
        ...(timeLeft === null ? {} : { signal: AbortSignal.timeout(timeLeft) }),
      })
      lastStatus = response.status
      const problem = await findStepProblem(response)
      if (problem === null) {
        return { name, url, ok: true, status: response.status, attemptCount }
      }
      lastError = problem
      // Redirects and 4xx replies will be the same next time.
      if (response.status >= 300 && response.status < 500) break
    } catch (error) {
      lastStatus = null
      lastError = error instanceof Error ? error.message : String(error)
    }
  }

  return { name, url, ok: false, status: lastStatus, attemptCount, error: lastError }
}
