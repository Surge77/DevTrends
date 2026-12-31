import { fetchWithTimeout } from '@/lib/http/fetch-with-timeout'

const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql'
const ALIASES_PER_QUERY = 20

/**
 * Asks one question about many items in few requests. The REST search API allows
 * 30 calls a minute, which the daily run always exceeded.
 */
async function queryCounts(
  items: string[],
  token: string,
  buildField: (item: string) => string,
  readCount: (node: unknown) => number | undefined
): Promise<Map<string, number>> {
  const counts = new Map<string, number>()

  for (let start = 0; start < items.length; start += ALIASES_PER_QUERY) {
    const chunk = items.slice(start, start + ALIASES_PER_QUERY)
    const fields = chunk.map((item, index) => `item${index}: ${buildField(item)}`)

    const response = await fetchWithTimeout(GITHUB_GRAPHQL_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `query { ${fields.join(' ')} }` }),
    })
    if (!response.ok) throw new Error(`GitHub GraphQL error ${response.status}`)

    const body: { data?: Record<string, unknown> | null; errors?: Array<{ message: string }> } =
      await response.json()
    if (!body.data) {
      throw new Error(`GitHub GraphQL error: ${body.errors?.[0]?.message ?? 'no data'}`)
    }

    chunk.forEach((item, index) => {
      // A deleted or private repo comes back as null; the rest are still valid.
      const count = readCount(body.data?.[`item${index}`])
      if (count !== undefined) counts.set(item, count)
    })
  }

  return counts
}

/** Closed issue totals, keyed by `owner/repo`. */
export function fetchClosedIssueCounts(
  repos: string[],
  token: string
): Promise<Map<string, number>> {
  return queryCounts(
    repos,
    token,
    (repo) => {
      const [owner, name] = repo.split('/')
      return `repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { issues(states: CLOSED) { totalCount } }`
    },
    (node) => (node as { issues?: { totalCount?: number } } | null)?.issues?.totalCount
  )
}
