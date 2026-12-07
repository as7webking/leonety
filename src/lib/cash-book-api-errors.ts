export interface CashBookRpcErrorLike {
  code?: string
  message?: string
}

export function cashBookWriteError(error: CashBookRpcErrorLike): { error: string; status: number } {
  const message = error.message ?? ''
  if (message.toLowerCase().includes('transfer currencies must match')) {
    return { error: 'cash_book_transfer_currency_mismatch', status: 400 }
  }
  if (error.code === '42501' && message.toLowerCase().includes('entitlement selection required')) {
    return { error: 'addon_entitlement_selection_required', status: 409 }
  }
  if (error.code === '42501' && message.toLowerCase().includes('restricted by current entitlement')) {
    return { error: 'addon_restricted_by_entitlement', status: 409 }
  }
  if (error.code === '42501') return { error: 'workspace_access_denied', status: 403 }
  if (error.code === 'P0002') return { error: 'cash_book_register_not_found', status: 404 }
  if (error.code === '22023') return { error: 'cash_book_invalid_entry', status: 400 }
  if (error.code === '23514') {
    if (message.toLowerCase().includes('out-of-range')) {
      return { error: 'cash_book_balance_out_of_range', status: 409 }
    }
    return {
      error: message.toLowerCase().includes('negative') ? 'cash_book_negative_balance' : 'cash_book_invalid_date',
      status: 409,
    }
  }
  if (error.code === '55000') {
    return {
      error: message.toLowerCase().includes('period') ? 'cash_book_period_closed' : 'cash_book_register_inactive',
      status: 409,
    }
  }
  if (error.code === '23505') return { error: 'cash_book_conflict', status: 409 }
  return { error: 'cash_book_write_unavailable', status: 503 }
}
