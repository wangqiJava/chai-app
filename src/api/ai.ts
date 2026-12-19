import type { TransactionType } from './categories'
import { request, upload } from '../lib/http'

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

export type AiQuota = { unlimited: boolean, remaining: number | null }

export type AiChatIntent = 'RECORD' | 'QUERY' | 'ADVICE' | 'FALLBACK'

export type AiQueryTopItem = { name: string, amount: string, ratio: number }

export type AiQueryCard = {
  title: string
  rangeLabel: string
  amount: string
  comparePct: number | null
  top: AiQueryTopItem[]
  type?: 'EXPENSE' | 'INCOME'
  categoryId?: string
  categoryName?: string
  startDate?: string
  endDate?: string
}

export type AiAdviceBullet = { title: string, detail: string }

export type AiAdviceCard = { title: string, bullets: AiAdviceBullet[], tip: string }

export type AiChatHistoryItem = { role: 'user' | 'assistant', content: string }

export type AiChatResult = {
  intent: AiChatIntent
  reply: string
  transactions?: ParsedTransaction[]
  query?: AiQueryCard
  advice?: AiAdviceCard
  quota: AiQuota
}

export function getAiQuota(signal?: AbortSignal) {
  return request<AiQuota>('/ai/quota', { signal })
}

export function chatWithAi(data: { text: string, ledgerId: string, history?: AiChatHistoryItem[] }, signal?: AbortSignal) {
  return request<AiChatResult>('/ai/chat', { method: 'POST', body: data, signal })
}

export function transcribeVoice(file: { uri: string, name: string, type: string }, signal?: AbortSignal) {
  return upload<{ text: string, duration: number }>('/ai/transcribe', file, signal)
}
