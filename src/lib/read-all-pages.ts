export interface ReadPageResult<T> {
  data: T[] | null
  error: { code?: string; message?: string } | null
}

export async function readAllPages<T>(
  readPage: (from: number, to: number) => PromiseLike<ReadPageResult<T>>,
  pageSize = 500,
): Promise<ReadPageResult<T>> {
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error('read_page_size_invalid')

  const rows: T[] = []
  for (let from = 0; ; from += pageSize) {
    const page = await readPage(from, from + pageSize - 1)
    if (page.error) return { data: null, error: page.error }
    const pageRows = page.data ?? []
    rows.push(...pageRows)
    if (pageRows.length < pageSize) return { data: rows, error: null }
  }
}
