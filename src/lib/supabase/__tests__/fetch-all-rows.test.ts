import { describe, expect, it } from 'vitest'
import { fetchAllRows } from '@/lib/supabase/fetch-all-rows'

describe('fetchAllRows()', () => {
  it('reads past the 1,000 row limit', async () => {
    const table = Array.from({ length: 2455 }, (_, id) => id)
    const rows = await fetchAllRows(async (from, to) => ({
      data: table.slice(from, to + 1),
      error: null,
    }))
    expect(rows).toEqual(table)
  })

  it('throws on a query error instead of returning part of the data', async () => {
    await expect(
      fetchAllRows(async () => ({ data: null, error: { message: 'timeout' } }))
    ).rejects.toThrow('timeout')
  })
})
