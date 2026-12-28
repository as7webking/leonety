// Only translate explicit guard_finance_source_record failures, not unrelated foreign keys.
export function isProtectedFinanceError(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23503'
    && 'message' in error && (error.message === 'Linked invoice record' || error.message === 'Linked stock expense')
}
