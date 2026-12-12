import type { TransactionType } from './categories'
import { request } from '../lib/http'

export type ParsedTransaction = {
  type: TransactionType
  amount: string
  date: string
  remark: string
  categoryId: string | null
  categoryName: string | null
  ledgerId: string
  ledgerName: string
}

export function parseTransactionText(data: { text: string, ledgerId?: string }, signal?: AbortSignal) {
  return request<ParsedTransaction>('/ai/parse-transaction', { method: 'POST', body: data, signal })
}
