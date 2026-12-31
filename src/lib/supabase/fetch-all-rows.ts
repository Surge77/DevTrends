/** Supabase returns at most this many rows per request, without an error. */
export const PAGE_SIZE = 1000
const MAX_ROWS = 100_000

type Page<T> = { data: T[] | null; error: { message: string } | null }

/**
 * Reads every row of a query, page by page.
 *
 * The query needs a stable `order`, or rows can repeat or go missing between pages.
 */
export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<Page<T>>
): Promise<T[]> {
  const rows: T[] = []

  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(error.message)

    const page = data ?? []
    rows.push(...page)
    if (page.length < PAGE_SIZE) return rows
  }

  throw new Error(`Query returned more than ${MAX_ROWS} rows`)
}
