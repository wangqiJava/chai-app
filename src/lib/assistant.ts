import type { AiChatHistoryItem } from '../api/ai'
import type { TransactionType } from '../api/categories'
import type { AiAdviceCard, AiQueryCard } from '../api/ai'
import { File, Paths } from 'expo-file-system'

export type AssistantItem = {
  key: string
  type: TransactionType
  amount: string
  date: string
  remark: string
  categoryId: string | null
  categoryName: string
}

export type AssistantMessage =
  | { id: number, kind: 'text', role: 'user' | 'ai', text: string }
  | { id: number, kind: 'record', sourceText: string, items: AssistantItem[], done: boolean }
  | { id: number, kind: 'query', card: AiQueryCard }
  | { id: number, kind: 'advice', card: AiAdviceCard }
  | { id: number, kind: 'fallback', text: string }

const STORAGE_VERSION = 1
const MAX_MESSAGES = 30
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const HISTORY_ROUNDS = 6

function chatFile(userKey: string) {
  return new File(Paths.document, `ai-chat-${userKey}.json`)
}

function isMessage(value: unknown): value is AssistantMessage {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  if (typeof item.id !== 'number') return false
  if (item.kind === 'text') return (item.role === 'user' || item.role === 'ai') && typeof item.text === 'string'
  if (item.kind === 'record') return Array.isArray(item.items) && typeof item.done === 'boolean'
  if (item.kind === 'query') return Boolean(item.card) && typeof item.card === 'object'
  if (item.kind === 'advice') return Boolean(item.card) && typeof item.card === 'object'
  if (item.kind === 'fallback') return typeof item.text === 'string'
  return false
}

export function loadAssistantChat(userKey: string): AssistantMessage[] {
  try {
    const file = chatFile(userKey)
    if (!file.exists) return []
    const stored = JSON.parse(file.textSync()) as { version?: number, savedAt?: number, messages?: unknown[] }
    if (stored.version !== STORAGE_VERSION || typeof stored.savedAt !== 'number') return []
    if (Date.now() - stored.savedAt > RETENTION_MS) {
      file.delete()
      return []
    }
    return (stored.messages || []).filter(isMessage).slice(-MAX_MESSAGES)
  }
  catch {
    return []
  }
}

export function saveAssistantChat(userKey: string, messages: AssistantMessage[]) {
  try {
    const file = chatFile(userKey)
    const payload = {
      version: STORAGE_VERSION,
      savedAt: Date.now(),
      messages: messages.slice(-MAX_MESSAGES).map(({ id, ...rest }) => ({ id, ...rest })),
    }
    file.write(JSON.stringify(payload))
  }
  catch {}
}

export function clearAssistantChat(userKey: string) {
  try {
    const file = chatFile(userKey)
    if (file.exists) file.delete()
  }
  catch {}
}

export function deriveHistory(messages: AssistantMessage[]): AiChatHistoryItem[] {
  const history: AiChatHistoryItem[] = []
  for (const message of messages) {
    if (message.kind === 'text' && message.role === 'user') history.push({ role: 'user', content: message.text })
    else if (message.kind === 'text' && message.role === 'ai') history.push({ role: 'assistant', content: message.text })
    else if (message.kind === 'fallback') history.push({ role: 'assistant', content: message.text })
  }
  return history.slice(-HISTORY_ROUNDS * 2)
}

export function assistantDateLabel(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return value
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const yesterdayDate = new Date(now)
  yesterdayDate.setDate(now.getDate() - 1)
  const yesterday = `${yesterdayDate.getFullYear()}-${String(yesterdayDate.getMonth() + 1).padStart(2, '0')}-${String(yesterdayDate.getDate()).padStart(2, '0')}`
  if (value.slice(0, 10) === today) return '今天'
  if (value.slice(0, 10) === yesterday) return '昨天'
  return `${date.getMonth() + 1}月${date.getDate()}日`
}
