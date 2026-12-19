import { useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { router } from 'expo-router'
import { ChevronRight, Lightbulb, Trash2, TrendingUp } from 'lucide-react-native'
import type { AiAdviceCard, AiQueryCard } from '../api/ai'
import type { Category } from '../api/categories'
import { CategorySymbol, DateField, Sheet } from './Bookkeeping'
import { formatMoney } from '../lib/bookkeeping'
import { assistantDateLabel } from '../lib/assistant'
import type { AssistantItem } from '../lib/assistant'
import { useTheme, themedStyles } from '../theme'

type RecordCardProps = {
  items: AssistantItem[]
  categories: Category[]
  done: boolean
  busy: boolean
  error: string
  onChange: (index: number, patch: Partial<AssistantItem>) => void
  onRemove: (index: number) => void
  onSubmit: () => void
}

function itemLabel(item: AssistantItem, category?: Category | null) {
  return item.remark || category?.name || item.categoryName || '未分类'
}

function amountValid(amount: string) {
  return /^\d{1,14}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0
}

export function RecordCard({ items, categories, done, busy, error, onChange, onRemove, onSubmit }: RecordCardProps) {
  const { colors, ui } = useTheme()
  const styles = useStyles()
  const [editing, setEditing] = useState<number | null>(null)
  const item = editing !== null ? items[editing] : undefined
  const available = item ? categories.filter(entry => entry.type === item.type && entry.isActive !== false && !entry.deletedAt) : []
  const complete = items.length > 0 && items.every(entry => Boolean(entry.categoryId) && amountValid(entry.amount))
  return <>
    <View style={styles.card}>
      <View style={[ui.between, { paddingHorizontal: 16, paddingTop: 14 }]}>
        <Text style={styles.eyebrow}>{done ? '已记下' : `识别出 ${items.length} 笔`}</Text>
        {done && <View style={styles.doneBadge}><Text style={styles.doneText}>已保存</Text></View>}
      </View>
      {items.map((entry, index) => {
        const category = categories.find(value => value.id === entry.categoryId)
        return <Pressable key={entry.key} disabled={done} onPress={() => setEditing(index)} accessibilityRole="button" accessibilityLabel={`编辑第 ${index + 1} 笔`} style={({ pressed }) => [styles.row, pressed && !done && ui.pressed]}>
          <CategorySymbol category={category || (entry.categoryName ? { name: entry.categoryName, type: entry.type, icon: null } : null)} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text numberOfLines={1} style={styles.rowTitle}>{itemLabel(entry, category)}</Text>
            <Text style={styles.rowMeta}>{assistantDateLabel(entry.date)} · {entry.type === 'EXPENSE' ? '支出' : '收入'}</Text>
          </View>
          <Text style={styles.rowAmount}>¥{formatMoney(entry.amount)}</Text>
          {!done && <Pressable onPress={() => onRemove(index)} accessibilityRole="button" accessibilityLabel={`删除第 ${index + 1} 笔`} hitSlop={8} style={({ pressed }) => [styles.remove, pressed && ui.pressed]}><Trash2 size={16} color={colors.muted} /></Pressable>}
        </Pressable>
      })}
      {!!error && <Text style={styles.error}>{error}</Text>}
      {!done && <Pressable accessibilityRole="button" disabled={busy || !complete} onPress={onSubmit} style={({ pressed }) => [styles.submit, (!complete || busy) && styles.submitDisabled, pressed && !busy && complete && ui.pressed]}>
        <Text style={styles.submitText}>{busy ? '正在记下…' : items.length > 1 ? `全部记下 ${items.length} 笔` : '记下这一笔'}</Text>
      </Pressable>}
    </View>
    <Sheet visible={editing !== null} title={editing !== null && item ? `第 ${editing + 1} 笔` : '修改'} onClose={() => setEditing(null)}>
      {item && editing !== null && <>
        <View style={styles.field}><Text style={styles.fieldLabel}>金额</Text><TextInput accessibilityLabel="金额" keyboardType="decimal-pad" maxLength={17} value={item.amount} onChangeText={value => onChange(editing, { amount: value.replace(/[^\d.]/g, '') })} placeholder="0.00" placeholderTextColor={colors.muted} style={ui.input} /></View>
        <View style={styles.field}><Text style={styles.fieldLabel}>备注</Text><TextInput accessibilityLabel="备注" maxLength={50} value={item.remark} onChangeText={value => onChange(editing, { remark: value })} placeholder="例如：午饭" placeholderTextColor={colors.muted} style={ui.input} /></View>
        <View style={styles.field}><Text style={styles.fieldLabel}>分类</Text>
          <View style={styles.chips}>{available.map(entry => {
            const selected = entry.id === item.categoryId
            return <Pressable key={entry.id} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => onChange(editing, { categoryId: entry.id, categoryName: entry.name })} style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && ui.pressed]}>
              <CategorySymbol category={entry} />
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{entry.name}</Text>
            </Pressable>
          })}</View>
        </View>
        <DateField value={item.date} onChange={value => onChange(editing, { date: value })} />
        <Pressable accessibilityRole="button" onPress={() => { onRemove(editing); setEditing(null) }} style={({ pressed }) => [styles.deleteRow, pressed && ui.pressed]}>
          <Trash2 size={16} color={colors.expense} />
          <Text style={styles.deleteText}>删除这一笔</Text>
        </Pressable>
      </>}
    </Sheet>
  </>
}

export function QueryCard({ card }: { card: AiQueryCard }) {
  const { colors, ui } = useTheme()
  const styles = useStyles()
  const canDrill = Boolean(card.startDate && card.endDate && (card.type === 'EXPENSE' || card.type === 'INCOME'))
  const categoryName = card.categoryId && card.categoryName ? card.categoryName : ''
  function openDrilldown() {
    if (!canDrill) return
    router.dismissTo({
      pathname: '/stats',
      params: {
        month: card.endDate!.slice(0, 7),
        kind: card.type === 'INCOME' ? '收入' : '支出',
        start: card.startDate!,
        end: card.endDate!,
        amount: card.amount,
        open: String(Date.now()),
        ...(card.categoryId ? { categoryId: card.categoryId, categoryName: card.categoryName || '' } : {}),
      },
    })
  }
  return <View style={styles.card}>
    <View style={{ paddingHorizontal: 16, paddingTop: 14, gap: 4 }}>
      <Text style={styles.eyebrow}>{card.title}</Text>
      <Text style={styles.bigAmount}>¥{formatMoney(card.amount)}</Text>
      <Text style={styles.rowMeta}>{card.rangeLabel}{card.comparePct !== null ? ` · 较上一周期 ${card.comparePct > 0 ? '+' : ''}${card.comparePct}%` : ''}</Text>
    </View>
    <View style={{ padding: 16, gap: 12 }}>
      {card.top.length ? card.top.map(entry => <View key={entry.name} style={{ gap: 5 }}>
        <View style={ui.between}><Text style={styles.rowTitle}>{entry.name}</Text><Text style={styles.rowMeta}>¥{formatMoney(entry.amount)}</Text></View>
        <View style={styles.barTrack}><View style={[styles.barFill, { width: `${Math.min(100, Math.max(2, entry.ratio))}%` }]} /></View>
      </View>) : <Text style={styles.rowMeta}>这段时间没有记录</Text>}
    </View>
    {canDrill && <Pressable accessibilityRole="button" accessibilityLabel={categoryName ? `查看${categoryName}明细` : '去图表查看分类明细'} onPress={openDrilldown} style={({ pressed }) => [styles.drillRow, pressed && ui.pressed]}>
      <Text style={styles.drillText}>{categoryName ? `查看${categoryName}明细` : '去图表查看分类明细'}</Text>
      <ChevronRight size={16} color={colors.brand} />
    </Pressable>}
  </View>
}

export function AdviceCard({ card }: { card: AiAdviceCard }) {
  const { colors } = useTheme()
  const styles = useStyles()
  return <View style={styles.card}>
    <View style={[styles.adviceHead]}><Lightbulb size={16} color={colors.brand} /><Text style={styles.adviceTitle}>{card.title}</Text></View>
    <View style={{ paddingHorizontal: 16, paddingBottom: 6, gap: 10 }}>
      {card.bullets.map((bullet, index) => <View key={index} style={{ gap: 2 }}>
        <Text style={styles.rowTitle}>{bullet.title}</Text>
        <Text style={styles.rowMeta}>{bullet.detail}</Text>
      </View>)}
    </View>
    {!!card.tip && <View style={{ paddingHorizontal: 16, paddingBottom: 14 }}><View style={styles.tip}><TrendingUp size={14} color={colors.brand} /><Text style={styles.tipText}>{card.tip}</Text></View></View>}
  </View>
}

const useStyles = themedStyles(colors => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, overflow: 'hidden' },
  eyebrow: { fontSize: 12, fontWeight: '600', color: colors.muted, letterSpacing: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  rowMeta: { fontSize: 12, color: colors.muted },
  rowAmount: { fontSize: 14, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  remove: { padding: 4 },
  error: { paddingHorizontal: 16, paddingBottom: 8, fontSize: 12, color: colors.expense },
  submit: { margin: 12, marginTop: 8, minHeight: 44, borderRadius: 14, backgroundColor: colors.brandAction, alignItems: 'center', justifyContent: 'center' },
  submitDisabled: { opacity: 0.4 },
  submitText: { color: colors.onBrand, fontSize: 15, fontWeight: '600' },
  doneBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: colors.incomeSoft },
  doneText: { fontSize: 11, fontWeight: '600', color: colors.income },
  field: { gap: 8 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.secondary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  chipSelected: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  chipText: { fontSize: 13, color: colors.secondary },
  chipTextSelected: { color: colors.brand, fontWeight: '600' },
  deleteRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12 },
  deleteText: { fontSize: 14, color: colors.expense },
  bigAmount: { fontSize: 30, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  barTrack: { height: 6, borderRadius: 3, backgroundColor: colors.subtle, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3, backgroundColor: colors.brand },
  drillRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  drillText: { fontSize: 13, fontWeight: '600', color: colors.brand },
  adviceHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 },
  adviceTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  tip: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, backgroundColor: colors.subtle },
  tipText: { flex: 1, fontSize: 12, lineHeight: 18, color: colors.secondary },
}))
