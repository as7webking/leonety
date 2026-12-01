export const CASH_BOOK_RECEIPT_BUCKET = 'cash-book-receipts'
export const CASH_BOOK_RECEIPT_MAX_BYTES = 10 * 1024 * 1024
export const CASH_BOOK_RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const

export type CashBookReceiptMime = typeof CASH_BOOK_RECEIPT_TYPES[number]

export function detectCashBookReceiptMime(bytes: Uint8Array): CashBookReceiptMime | null {
  if (bytes.length >= 5 && new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-') return 'application/pdf'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return 'image/png'
  if (bytes.length >= 12
    && new TextDecoder().decode(bytes.subarray(0, 4)) === 'RIFF'
    && new TextDecoder().decode(bytes.subarray(8, 12)) === 'WEBP') return 'image/webp'
  return null
}

export function sanitizeCashBookReceiptFilename(value: string) {
  const normalized = value.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-')
  return normalized.replace(/^[-.]+|[-.]+$/g, '').slice(0, 120) || 'receipt'
}

export function isCashBookReceiptMigrationError(error: { code?: string } | null | undefined) {
  return error?.code === '42P01' || error?.code === 'PGRST205' || error?.code === 'PGRST202'
}
