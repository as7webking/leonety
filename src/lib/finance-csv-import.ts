// Older workspaces may not have the origin column yet. Retry only a rejected
// schema lookup, never an ambiguous network error or a permission failure.
export async function insertFinanceCsv<T extends Record<string, unknown>, R extends {
  error: { code?: string; message?: string } | null
}>(rows: T[], insert: (values: T[]) => PromiseLike<R>) {
  const result = await insert(rows.map(row => ({ ...row, imported_from_csv: true })))
  if (result.error && ['42703', 'PGRST204'].includes(result.error.code ?? '')
    && result.error.message?.includes('imported_from_csv')) return await insert(rows)
  return result
}
