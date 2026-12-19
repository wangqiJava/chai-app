import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Animated, Keyboard, KeyboardAvoidingView, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { ArrowLeft, ArrowUp, Keyboard as KeyboardIcon, Mic, Sparkles, Trash2, X } from 'lucide-react-native'
import { chatWithAi, getAiQuota, transcribeVoice } from '../src/api/ai'
import type { AiChatResult } from '../src/api/ai'
import { getCategories } from '../src/api/categories'
import { getProfile } from '../src/api/auth'
import { createBatch } from '../src/api/transactions'
import { AdviceCard, QueryCard, RecordCard } from '../src/components/AssistantCards'
import { LoginRequired } from '../src/components/Bookkeeping'
import { IconButton } from '../src/components/Screen'
import { useLedger } from '../src/providers/LedgerProvider'
import { useVoiceRecord } from '../src/hooks/useVoiceRecord'
import { clearAssistantChat, deriveHistory, loadAssistantChat, saveAssistantChat } from '../src/lib/assistant'
import type { AssistantItem, AssistantMessage } from '../src/lib/assistant'
import { ApiError } from '../src/lib/http'
import { queryClient } from '../src/lib/query-client'
import { useTheme, themedStyles } from '../src/theme'
type VoiceZone = 'center' | 'cancel' | 'text'
type VoiceOverlayStage = 'idle' | 'recording' | 'transcribing' | 'editing'
type RecordMessage = Extract<AssistantMessage, { kind: 'record' }>

const EXAMPLES = ['早饭 15', '这个月花了多少', '给我点建议']
const INPUT_MAX = 100
const VOICE_MIN_DURATION = 700
const VOICE_ARC_HEIGHT = 106
const VOICE_DRAG_DEADZONE = 20
const VOICE_HOLD_DELAY = 220
const VOICE_TAP_SLOP = 16

export default function AssistantPage() {
  const { colors, ui } = useTheme()
  const styles = useStyles()
  const ledger = useLedger()
  const insets = useSafeAreaInsets()
  const insetsRef = useRef(insets)
  insetsRef.current = insets
  const viewport = useWindowDimensions()
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport

  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [restored, setRestored] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [typing, setTyping] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [busyCardId, setBusyCardId] = useState<number | null>(null)
  const [cardErrors, setCardErrors] = useState<Record<number, string>>({})
  const [notice, setNotice] = useState('')
  const [voiceMode, setVoiceMode] = useState(false)
  const [inputFocused, setInputFocused] = useState(false)
  const [voiceStage, setVoiceStage] = useState<VoiceOverlayStage>('idle')
  const [voicePendingAction, setVoicePendingAction] = useState<VoiceZone>('center')
  const [voiceZone, setVoiceZone] = useState<VoiceZone>('center')
  const [voiceEditText, setVoiceEditText] = useState('')
  const [keyboardHeight, setKeyboardHeight] = useState(0)
  const [rootHeight, setRootHeight] = useState(0)
  const keyboardHeightRef = useRef(0)
  const closedRootHeightRef = useRef(0)

  const seq = useRef(0)
  const pressSeq = useRef(0)
  const transcribeSeq = useRef(0)
  const mountedRef = useRef(true)
  const scrollRef = useRef<ScrollView>(null)
  const inputRef = useRef<TextInput>(null)
  const editInputRef = useRef<TextInput>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const voiceStageRef = useRef<VoiceOverlayStage>('idle')
  const voicePressingRef = useRef(false)
  const voiceZoneRef = useRef<VoiceZone>('center')
  const voiceStartRef = useRef({ x: 0, y: 0 })
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdPendingRef = useRef(false)
  const holdStartRef = useRef({ x: 0, y: 0 })
  const holdLastRef = useRef({ x: 0, y: 0 })
  const orbAnim = useRef(new Animated.Value(0)).current

  const profile = useQuery({ queryKey: ['user-profile', ledger.generation], queryFn: ({ signal }) => getProfile(signal), enabled: ledger.signedIn, retry: false })
  const userKey = profile.data?.id || 'local'
  const ledgerId = ledger.current?.id || ''
  const quota = useQuery({ queryKey: ['ai-quota', ledger.generation], queryFn: ({ signal }) => getAiQuota(signal), enabled: ledger.signedIn && !!ledgerId })
  const categoriesQuery = useQuery({ queryKey: ['categories', ledger.generation, ledgerId], queryFn: ({ signal }) => getCategories(ledgerId, signal), enabled: ledger.signedIn && !!ledgerId })
  const categories = categoriesQuery.data || []

  const quotaText = !quota.data ? 'AI 次数加载中' : quota.data.unlimited ? 'AI 次数不限' : `今日 AI 剩余 ${quota.data.remaining ?? 0} 次`
  const canSend = !busy && !typing && !transcribing && voiceStage === 'idle' && Boolean(input.trim()) && Boolean(ledgerId)

  function flash(text: string) {
    setNotice(text)
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(''), 2600)
  }

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const subShow = Keyboard.addListener(showEvt, event => {
      const nextHeight = event.endCoordinates?.height ?? 0
      keyboardHeightRef.current = nextHeight
      setKeyboardHeight(nextHeight)
    })
    const subHide = Keyboard.addListener(hideEvt, () => {
      keyboardHeightRef.current = 0
      setKeyboardHeight(0)
      if (Platform.OS === 'android' && voiceStageRef.current === 'idle') {
        inputRef.current?.blur()
        setInputFocused(false)
      }
    })
    return () => {
      subShow.remove()
      subHide.remove()
    }
  }, [])

  useEffect(() => {
    if (keyboardHeight <= 0) return
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150)
    return () => clearTimeout(timer)
  }, [keyboardHeight])

  useEffect(() => () => {
    mountedRef.current = false
    if (noticeTimer.current) {
      clearTimeout(noticeTimer.current)
      noticeTimer.current = null
    }
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }
    holdPendingRef.current = false
    pressSeq.current += 1
    transcribeSeq.current += 1
    if (voicePressingRef.current || voiceStageRef.current === 'recording') {
      voicePressingRef.current = false
      void handlersRef.current.discardVoice()
    }
  }, [])

  useEffect(() => {
    if (!ledger.signedIn) {
      setMessages([])
      setRestored(false)
      seq.current = 0
      return
    }
    if (!profile.isFetched) return
    const stored = loadAssistantChat(userKey)
    setMessages(stored)
    seq.current = stored.reduce((max, message) => Math.max(max, message.id), 0)
    setRestored(true)
  }, [ledger.signedIn, profile.isFetched, userKey])

  useEffect(() => {
    if (!restored) return
    saveAssistantChat(userKey, messages)
  }, [messages, restored, userKey])

  const orbVisible = voiceStage === 'recording' || (voiceStage === 'transcribing' && voicePendingAction === 'center')

  useEffect(() => {
    if (!orbVisible) {
      orbAnim.setValue(0)
      return
    }
    const halfDuration = voiceStage === 'transcribing' ? 380 : 700
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(orbAnim, { toValue: 1, duration: halfDuration, useNativeDriver: true }),
      Animated.timing(orbAnim, { toValue: 0, duration: halfDuration, useNativeDriver: true }),
    ]))
    loop.start()
    return () => loop.stop()
  }, [orbVisible, voiceStage, orbAnim])

  function nextId() {
    seq.current += 1
    return seq.current
  }

  function append(message: Omit<AssistantMessage, 'id'>) {
    const entry = { ...message, id: nextId() } as AssistantMessage
    setMessages(current => [...current, entry])
    return entry
  }

  function scrollToBottom() {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60)
  }

  function applyResult(result: AiChatResult, sourceText: string) {
    if (result.quota) queryClient.setQueryData(['ai-quota', ledger.generation], result.quota)
    if (result.intent === 'FALLBACK') {
      append({ kind: 'fallback', text: result.reply || '这句我还没理解，可以试着说「早饭 15」或者「这个月花了多少」。' })
    }
    else {
      append({ kind: 'text', role: 'ai', text: result.reply })
      if (result.intent === 'RECORD' && result.transactions?.length) {
        append({
          kind: 'record',
          sourceText,
          items: result.transactions.map((item, index): AssistantItem => ({
            key: `${Date.now()}-${index}`,
            type: item.type,
            amount: item.amount,
            date: item.date,
            remark: item.remark || '',
            categoryId: item.categoryId,
            categoryName: item.categoryName || '',
          })),
          done: false,
        })
      }
      else if (result.intent === 'QUERY' && result.query) {
        append({ kind: 'query', card: result.query })
      }
      else if (result.intent === 'ADVICE' && result.advice) {
        append({ kind: 'advice', card: result.advice })
      }
    }
    scrollToBottom()
  }

  async function send(raw: string, bypassTranscribing = false) {
    const text = raw.trim()
    if (!text || busy || typing || (!bypassTranscribing && transcribing)) return
    if (!ledger.current) {
      flash('账本还没准备好，稍后再试')
      return
    }
    if (text.length > INPUT_MAX) {
      flash(`最多 ${INPUT_MAX} 字，精简一下`)
      return
    }
    const current = quota.data
    if (current && !current.unlimited && (current.remaining ?? 0) <= 0) {
      flash('今天的 AI 次数用完了，明天再试')
      return
    }
    setInput('')
    setBusy(true)
    setTyping(true)
    const history = deriveHistory(messages)
    append({ kind: 'text', role: 'user', text })
    scrollToBottom()
    try {
      const result = await chatWithAi({ text, ledgerId: ledger.current.id, history })
      setTyping(false)
      applyResult(result, text)
    }
    catch (error) {
      setTyping(false)
      if (error instanceof ApiError && (error.code === 70003 || error.status === 429)) {
        queryClient.setQueryData(['ai-quota', ledger.generation], { unlimited: false, remaining: 0 })
      }
      append({ kind: 'fallback', text: error instanceof ApiError ? error.message : '请求失败，请稍后重试' })
      scrollToBottom()
    }
    finally {
      setBusy(false)
    }
  }

  const handlersRef = useRef({
    beginVoice: (_x: number, _y: number) => {},
    updateVoiceZone: (_x: number, _y: number) => {},
    finishVoice: (_action: VoiceZone, _fromAuto?: boolean) => {},
    focusTextInput: () => {},
    clearHoldTimer: () => {},
    discardVoice: () => Promise.resolve(),
    canStartHold: () => false,
  })

  const voice = useVoiceRecord(() => {
    handlersRef.current.finishVoice(voiceZoneRef.current, true)
  })

  function clearHoldTimer() {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }
    holdPendingRef.current = false
  }

  function resetVoiceOverlay() {
    transcribeSeq.current += 1
    voiceStageRef.current = 'idle'
    setVoiceStage('idle')
    setVoicePendingAction('center')
    setVoiceEditText('')
  }

  function closeVoiceEdit() {
    Keyboard.dismiss()
    resetVoiceOverlay()
  }

  function submitVoiceEdit() {
    if (voiceStageRef.current !== 'editing') return
    const text = voiceEditText.trim()
    if (!text) {
      flash('还没有内容')
      return
    }
    Keyboard.dismiss()
    resetVoiceOverlay()
    void send(text)
  }

  function toggleVoiceMode() {
    if (voiceStageRef.current !== 'idle' || transcribing) return
    clearHoldTimer()
    Keyboard.dismiss()
    setInputFocused(false)
    setVoiceMode(v => !v)
  }

  function focusTextInput() {
    if (voiceStageRef.current !== 'idle' || voiceMode) return
    setInputFocused(true)
    setTimeout(() => {
      if (mountedRef.current) inputRef.current?.focus()
    }, 40)
  }

  async function beginVoice(startX: number, startY: number) {
    if (Platform.OS === 'web' || voicePressingRef.current || voiceStageRef.current !== 'idle' || transcribing) return
    if (busy || typing) {
      flash('等这句回复完再说话')
      return
    }
    if (!ledger.current) {
      flash('账本还没准备好，稍后再试')
      return
    }
    pressSeq.current += 1
    const press = pressSeq.current
    voiceStartRef.current = { x: startX, y: startY }
    voicePressingRef.current = true
    voiceZoneRef.current = 'center'
    setVoiceZone('center')
    voiceStageRef.current = 'recording'
    setVoiceStage('recording')

    const started = await voice.start()
    if (!mountedRef.current || press !== pressSeq.current || !voicePressingRef.current) {
      void voice.discard()
      return
    }
    if (!started.ok) {
      voicePressingRef.current = false
      resetVoiceOverlay()
      if (started.reason === 'denied') Alert.alert('需要麦克风权限', '请在系统设置中允许柴记账使用麦克风，再按住说话。')
      else if (started.reason !== 'unsupported') flash('录音启动失败，再试一次')
    }
  }

  function updateVoiceZone(pageX: number, pageY: number) {
    if (!voicePressingRef.current) return
    const { width, height } = viewportRef.current
    const arcTopY = height - (VOICE_ARC_HEIGHT + insetsRef.current.bottom)
    const { x: sx, y: sy } = voiceStartRef.current
    let zone: VoiceZone
    if (pageY >= arcTopY || (sy - pageY < VOICE_DRAG_DEADZONE && Math.abs(pageX - sx) < VOICE_DRAG_DEADZONE)) {
      zone = 'center'
    }
    else if (pageX < width * 0.5) {
      zone = 'cancel'
    }
    else {
      zone = 'text'
    }
    if (zone !== voiceZoneRef.current) {
      voiceZoneRef.current = zone
      setVoiceZone(zone)
    }
  }

  async function finishVoice(action: VoiceZone, fromAuto = false) {
    if (!voicePressingRef.current) return
    pressSeq.current += 1
    voicePressingRef.current = false
    voiceZoneRef.current = 'center'
    setVoiceZone('center')
    if (action === 'cancel') {
      resetVoiceOverlay()
      await voice.discard()
      return
    }
    setVoicePendingAction(action)
    voiceStageRef.current = 'transcribing'
    setVoiceStage('transcribing')
    transcribeSeq.current += 1
    const seqId = transcribeSeq.current

    const clip = await voice.finish()
    if (!mountedRef.current || seqId !== transcribeSeq.current) return
    if (!clip) {
      resetVoiceOverlay()
      return
    }
    if (fromAuto) flash('最长 60 秒，已结束')
    if (clip.durationMs < VOICE_MIN_DURATION) {
      resetVoiceOverlay()
      flash('说话时间太短')
      void voice.discard()
      return
    }
    setTranscribing(true)
    try {
      const result = await transcribeVoice({ uri: clip.uri, name: `voice-${Date.now()}.m4a`, type: 'audio/m4a' })
      if (!mountedRef.current || seqId !== transcribeSeq.current) return
      const text = (result.text || '').trim().slice(0, INPUT_MAX)
      if (!text) {
        resetVoiceOverlay()
        flash('没有识别到内容，再说一次试试')
        return
      }
      if (action === 'text') {
        setVoiceEditText(text)
        voiceStageRef.current = 'editing'
        setVoiceStage('editing')
        setTimeout(() => {
          if (mountedRef.current && voiceStageRef.current === 'editing' && seqId === transcribeSeq.current) {
            editInputRef.current?.focus()
          }
        }, 100)
        return
      }
      setTranscribing(false)
      resetVoiceOverlay()
      await send(text, true)
    }
    catch (error) {
      if (mountedRef.current && seqId === transcribeSeq.current) {
        resetVoiceOverlay()
        flash(error instanceof ApiError ? error.message : '语音识别失败，请稍后再试')
      }
    }
    finally {
      if (mountedRef.current) setTranscribing(false)
    }
  }

  handlersRef.current.beginVoice = (x, y) => { void beginVoice(x, y) }
  handlersRef.current.updateVoiceZone = updateVoiceZone
  handlersRef.current.finishVoice = (action, fromAuto) => { void finishVoice(action, fromAuto) }
  handlersRef.current.focusTextInput = focusTextInput
  handlersRef.current.clearHoldTimer = clearHoldTimer
  handlersRef.current.discardVoice = voice.discard
  handlersRef.current.canStartHold = () => voiceStageRef.current === 'idle' && !transcribing

  const inputCoverPanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: event => {
      if (!handlersRef.current.canStartHold()) return
      const { pageX, pageY } = event.nativeEvent
      handlersRef.current.clearHoldTimer()
      holdPendingRef.current = true
      holdStartRef.current = { x: pageX, y: pageY }
      holdLastRef.current = { x: pageX, y: pageY }
      holdTimerRef.current = setTimeout(() => {
        if (!holdPendingRef.current) return
        holdPendingRef.current = false
        holdTimerRef.current = null
        handlersRef.current.beginVoice(holdLastRef.current.x, holdLastRef.current.y)
      }, VOICE_HOLD_DELAY)
    },
    onPanResponderMove: event => {
      const { pageX, pageY } = event.nativeEvent
      if (voicePressingRef.current) {
        handlersRef.current.updateVoiceZone(pageX, pageY)
        return
      }
      if (!holdPendingRef.current) return
      holdLastRef.current = { x: pageX, y: pageY }
      if (Math.abs(pageX - holdStartRef.current.x) > VOICE_TAP_SLOP || Math.abs(pageY - holdStartRef.current.y) > VOICE_TAP_SLOP) {
        handlersRef.current.clearHoldTimer()
      }
    },
    onPanResponderRelease: () => {
      if (voicePressingRef.current) {
        handlersRef.current.finishVoice(voiceZoneRef.current)
        return
      }
      if (!holdPendingRef.current) return
      const isTap = Math.abs(holdLastRef.current.x - holdStartRef.current.x) <= VOICE_TAP_SLOP
        && Math.abs(holdLastRef.current.y - holdStartRef.current.y) <= VOICE_TAP_SLOP
      handlersRef.current.clearHoldTimer()
      if (isTap) handlersRef.current.focusTextInput()
    },
    onPanResponderTerminate: () => {
      handlersRef.current.clearHoldTimer()
      if (voicePressingRef.current) handlersRef.current.finishVoice('cancel')
    },
  }), [])

  const holdBarPanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: event => {
      const { pageX, pageY } = event.nativeEvent
      handlersRef.current.beginVoice(pageX, pageY)
    },
    onPanResponderMove: event => {
      const { pageX, pageY } = event.nativeEvent
      handlersRef.current.updateVoiceZone(pageX, pageY)
    },
    onPanResponderRelease: () => {
      handlersRef.current.finishVoice(voiceZoneRef.current)
    },
    onPanResponderTerminate: () => {
      handlersRef.current.finishVoice('cancel')
    },
  }), [])

  function patchItem(messageId: number, index: number, patch: Partial<AssistantItem>) {
    setMessages(current => current.map(message => {
      if (message.id !== messageId || message.kind !== 'record' || message.done) return message
      return { ...message, items: message.items.map((item, offset) => offset === index ? { ...item, ...patch } : item) }
    }))
  }

  function removeItem(messageId: number, index: number) {
    setMessages(current => current.map(message => {
      if (message.id !== messageId || message.kind !== 'record' || message.done) return message
      return { ...message, items: message.items.filter((_, offset) => offset !== index) }
    }))
  }

  async function submitRecord(message: RecordMessage) {
    if (message.done || busyCardId !== null || !ledger.current) return
    if (!message.items.length) {
      flash('没有可记的条目')
      return
    }
    if (message.items.some(item => !item.categoryId || !/^\d{1,14}(\.\d{1,2})?$/.test(item.amount) || Number(item.amount) <= 0)) {
      setCardErrors(current => ({ ...current, [message.id]: '请先补全分类和金额' }))
      return
    }
    setBusyCardId(message.id)
    setCardErrors(current => ({ ...current, [message.id]: '' }))
    try {
      await createBatch({
        ledgerId: ledger.current.id,
        items: message.items.map(item => ({
          categoryId: item.categoryId as string,
          type: item.type,
          amount: item.amount,
          date: item.date,
          remark: item.remark || undefined,
        })),
      })
      setMessages(current => current.map(entry => entry.id === message.id && entry.kind === 'record' ? { ...entry, done: true } : entry))
      void queryClient.invalidateQueries({ predicate: query => ['transactions', 'transaction', 'summary', 'stats', 'budgets'].includes(String(query.queryKey[0])) })
      flash(message.items.length > 1 ? `已记下 ${message.items.length} 笔` : '已记下')
    }
    catch (error) {
      setCardErrors(current => ({ ...current, [message.id]: error instanceof ApiError ? error.message : '保存失败，请稍后再试' }))
    }
    finally {
      setBusyCardId(null)
    }
  }

  function confirmClear() {
    if (!messages.length) return
    const run = () => {
      clearAssistantChat(userKey)
      setMessages([])
      seq.current = 0
      setCardErrors({})
    }
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm('清空本机保存的对话记录？不影响已保存的账。')) run()
      return
    }
    Alert.alert('清空对话', '将删除本机保存的对话记录，不影响已保存的账。', [
      { text: '取消', style: 'cancel' },
      { text: '清空', style: 'destructive', onPress: run },
    ])
  }

  const orbCoreScale = orbAnim.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.06] })
  const orbCoreOpacity = orbAnim.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] })
  const orbMidScale = orbAnim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1.09] })
  const orbHaloScale = orbAnim.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1.14] })
  const orbHaloOpacity = orbAnim.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0.95] })

  const dockHeight = 224 + insets.bottom
  const arcSize = Math.round(viewport.width * 3)
  const arcLeft = Math.round((viewport.width - arcSize) / 2)
  const arcTop = 124
  const wingWidth = Math.round(viewport.width / 2 + 22)
  const wingBottom = Math.round(101 + insets.bottom)
  const osShrank = closedRootHeightRef.current > 0 && rootHeight > 0
    ? Math.max(0, closedRootHeightRef.current - rootHeight)
    : 0
  const remainingKeyboard = Math.max(0, keyboardHeight - osShrank)
  const voiceEditBottom = keyboardHeight > 0
    ? remainingKeyboard + 12
    : Math.max(24, insets.bottom + 12)
  const voiceEditCanSend = Boolean(voiceEditText.trim()) && voiceStage === 'editing'
  const voiceHintText = voiceStage === 'transcribing'
    ? '正在转写…'
    : voiceZone === 'cancel'
      ? '松手 取消'
      : voiceZone === 'text'
        ? '松手 编辑'
        : '松手 发送'

  return (
    <View
      style={styles.root}
      onLayout={event => {
        const height = event.nativeEvent.layout.height
        setRootHeight(height)
        if (keyboardHeightRef.current === 0 && height > 0) closedRootHeightRef.current = height
      }}
    >
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.safe}>
        <View style={styles.header}>
          <IconButton label="返回" icon={ArrowLeft} onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text accessibilityRole="header" style={ui.title}>AI 助手</Text>
            <Text style={styles.headerMeta}>{quotaText}</Text>
          </View>
          <IconButton label="清空对话" icon={Trash2} onPress={confirmClear} disabled={!messages.length || busy} />
        </View>

        {!ledger.signedIn
          ? <View style={{ flex: 1 }}><LoginRequired /></View>
          : <KeyboardAvoidingView style={[styles.avoid, Platform.OS === 'android' && { paddingBottom: remainingKeyboard }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <ScrollView ref={scrollRef} scrollEnabled={voiceStage === 'idle'} keyboardShouldPersistTaps="handled" onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })} contentContainerStyle={styles.list}>
              {!messages.length && <View style={styles.intro}>
                <View style={styles.introIcon}><Sparkles size={22} color={colors.brand} /></View>
                <Text style={styles.introTitle}>说一句，或点下面试试</Text>
                <Text style={styles.introText}>轻点打字，长按输入框或切换语音说话；比如「昨天晚饭45」，也能查账、要建议。</Text>
                <View style={styles.chips}>{EXAMPLES.map(chip => <Pressable key={chip} accessibilityRole="button" onPress={() => void send(chip)} style={({ pressed }) => [styles.chip, pressed && ui.pressed]}><Text style={styles.chipText}>{chip}</Text></Pressable>)}</View>
              </View>}
              {messages.map(message => {
                if (message.kind === 'text') {
                  if (message.role === 'user') return <View key={message.id} style={styles.userRow}><View style={styles.userBubble}><Text style={styles.userText}>{message.text}</Text></View></View>
                  return <View key={message.id} style={styles.aiRow}><View style={styles.aiBadge}><Sparkles size={12} color={colors.brand} /></View><Text style={styles.aiText}>{message.text}</Text></View>
                }
                if (message.kind === 'record') return <View key={message.id} style={styles.cardWrap}><RecordCard items={message.items} categories={categories} done={message.done} busy={busyCardId === message.id} error={cardErrors[message.id] || ''} onChange={(index, patch) => patchItem(message.id, index, patch)} onRemove={index => removeItem(message.id, index)} onSubmit={() => void submitRecord(message)} /></View>
                if (message.kind === 'query') return <View key={message.id} style={styles.cardWrap}><QueryCard card={message.card} /></View>
                if (message.kind === 'advice') return <View key={message.id} style={styles.cardWrap}><AdviceCard card={message.card} /></View>
                return <View key={message.id} style={styles.aiRow}>
                  <View style={styles.aiBadge}><Sparkles size={12} color={colors.brand} /></View>
                  <View style={{ flex: 1, gap: 10 }}>
                    <Text style={styles.aiText}>{message.text}</Text>
                    <View style={styles.chips}>{EXAMPLES.map(chip => <Pressable key={chip} accessibilityRole="button" onPress={() => void send(chip)} style={({ pressed }) => [styles.chip, pressed && ui.pressed]}><Text style={styles.chipText}>{chip}</Text></Pressable>)}</View>
                  </View>
                </View>
              })}
              {typing && <View style={styles.aiRow}><View style={styles.aiBadge}><Sparkles size={12} color={colors.brand} /></View><View style={styles.typing}><ActivityIndicator size="small" color={colors.brand} /><Text style={styles.aiText}>想一想…</Text></View></View>}
              <View style={{ height: 12 }} />
            </ScrollView>

            <View style={styles.composer}>
              {transcribing && voiceStage === 'idle' && <View style={styles.voiceBar}><ActivityIndicator size="small" color={colors.warm} /><Text style={styles.voiceBarText}>正在转写…</Text></View>}
              {!!notice && <Text style={styles.notice}>{notice}</Text>}
              <View style={[styles.composerBox, voiceMode && styles.composerBoxVoice]}>
                {Platform.OS !== 'web' && <Pressable accessibilityRole="button" accessibilityLabel={voiceMode ? '切换键盘输入' : '切换语音输入'} onPress={toggleVoiceMode} style={({ pressed }) => [styles.modeBtn, pressed && ui.pressed]}>
                  {voiceMode ? <KeyboardIcon size={19} color={colors.ink} /> : <Mic size={19} color={colors.ink} />}
                </Pressable>}
                {Platform.OS !== 'web' && voiceMode
                  ? <View {...holdBarPanResponder.panHandlers} accessibilityLabel="按住说话" accessibilityRole="button" style={[styles.voiceHoldBtn, voiceStage === 'recording' && styles.voiceHoldBtnPressing, (busy || typing || transcribing) && styles.voiceHoldBtnDisabled]}>
                    <Text style={styles.voiceHoldText}>{voiceStage === 'recording' ? '松开 结束' : '按住 说话'}</Text>
                  </View>
                  : Platform.OS !== 'web' && !inputFocused
                    ? <View {...inputCoverPanResponder.panHandlers} accessibilityLabel="轻点打字，长按转文字" style={[styles.inputTrigger, !!input.trim() && styles.inputTriggerHasText]}>
                      <Text numberOfLines={1} style={[styles.inputTriggerText, !!input.trim() && styles.inputTriggerTextFilled]}>{input.trim() ? input : '可按住 转文字'}</Text>
                    </View>
                    : <TextInput
                      ref={inputRef}
                      accessibilityLabel="对话输入"
                      autoFocus={Platform.OS !== 'web'}
                      value={input}
                      onChangeText={value => setInput(value.slice(0, INPUT_MAX))}
                      onBlur={() => setInputFocused(false)}
                      placeholder="记一笔，或问点花钱的事…"
                      placeholderTextColor={colors.muted}
                      maxLength={INPUT_MAX}
                      multiline
                      style={styles.chatInput}
                      onSubmitEditing={() => void send(input)}
                    />}
                {!voiceMode && <Pressable accessibilityRole="button" accessibilityLabel="发送" disabled={!canSend} onPress={() => void send(input)} style={({ pressed }) => [styles.sendBtn, !canSend && styles.sendDisabled, pressed && canSend && ui.pressed]}>
                  <ArrowUp size={19} color={colors.onBrand} />
                </Pressable>}
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaText}>{quotaText}</Text>
                <Text style={styles.metaText}>{voiceMode ? '按住说话 · 左滑取消 · 右滑编辑' : (input.length ? `${input.length}/${INPUT_MAX}` : '轻点打字 · 长按转文字')}</Text>
              </View>
            </View>
          </KeyboardAvoidingView>}
      </SafeAreaView>

      {voiceStage !== 'idle' && <View style={styles.voiceOverlay} pointerEvents={voiceStage === 'recording' ? 'none' : 'auto'}>
        {orbVisible
          ? <>
            <View style={[styles.voiceStage, { paddingBottom: 196 + insets.bottom }]}>
              <View style={styles.voiceOrbWrap}>
                <Animated.View style={[styles.voiceOrbHalo, voiceZone === 'cancel' && styles.voiceOrbHaloCancel, { opacity: orbHaloOpacity, transform: [{ scale: orbHaloScale }] }]} />
                <Animated.View style={[styles.voiceOrbMid, voiceZone === 'cancel' && styles.voiceOrbMidCancel, { transform: [{ scale: orbMidScale }] }]} />
                <Animated.View style={[styles.voiceOrbCore, voiceZone === 'cancel' && styles.voiceOrbCoreCancel, { opacity: orbCoreOpacity, transform: [{ scale: orbCoreScale }] }]} />
              </View>
              <Text style={[styles.voiceHint, voiceZone === 'cancel' && styles.voiceHintCancel, voiceZone === 'text' && styles.voiceHintText]}>{voiceHintText}</Text>
            </View>

            {voiceStage === 'recording' && <View style={[styles.voiceDock, { height: dockHeight }]}>
              <View style={[styles.voiceWing, styles.voiceWingLeft, { width: wingWidth, bottom: wingBottom }, voiceZone === 'cancel' && styles.voiceWingLeftActive]}>
                <Text style={[styles.voiceWingText, voiceZone === 'cancel' && styles.voiceWingTextActive]}>取消</Text>
              </View>
              <View style={[styles.voiceWing, styles.voiceWingRight, { width: wingWidth, bottom: wingBottom }, voiceZone === 'text' && styles.voiceWingRightActive]}>
                <Text style={[styles.voiceWingText, voiceZone === 'text' && styles.voiceWingTextActive]}>编辑</Text>
              </View>
              <View style={[styles.voiceArcBase, voiceZone === 'center' && styles.voiceArcBaseActive, { width: arcSize, height: arcSize, borderRadius: arcSize / 2, left: arcLeft, top: arcTop }]} />
            </View>}
          </>
          : <View style={[styles.voiceEditSheet, { bottom: voiceEditBottom }]}>
            <Pressable accessibilityRole="button" accessibilityLabel="取消" onPress={closeVoiceEdit} style={({ pressed }) => [styles.voiceEditClose, pressed && ui.pressed]}>
              <X size={22} color="rgba(255,255,255,0.88)" />
            </Pressable>
            <View style={styles.voiceEditCard}>
              {voiceStage === 'transcribing'
                ? <View style={styles.voiceEditLoading}>
                  <ActivityIndicator size="small" color="#555555" />
                  <Text style={styles.voiceEditLoadingText}>正在转写…</Text>
                </View>
                : <TextInput
                  ref={editInputRef}
                  accessibilityLabel="编辑识别后的文字"
                  value={voiceEditText}
                  onChangeText={value => setVoiceEditText(value.slice(0, INPUT_MAX))}
                  multiline
                  maxLength={INPUT_MAX}
                  textAlignVertical="top"
                  placeholder="编辑识别后的文字…"
                  placeholderTextColor="#8E8E93"
                  style={styles.voiceEditInput}
                />}
            </View>
            <View style={styles.voiceEditFooter}>
              <Text style={styles.voiceEditCount}>{voiceEditText.length}/{INPUT_MAX}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="发送" disabled={!voiceEditCanSend} onPress={submitVoiceEdit} style={({ pressed }) => [styles.voiceEditSend, !voiceEditCanSend && styles.voiceEditSendDisabled, pressed && voiceEditCanSend && ui.pressed]}>
                <Text style={styles.voiceEditSendText}>发送</Text>
              </Pressable>
            </View>
          </View>}
      </View>}
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  safe: { flex: 1, backgroundColor: colors.canvas },
  avoid: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  headerMeta: { fontSize: 12, color: colors.muted },
  list: { paddingHorizontal: 16, paddingTop: 8, gap: 12, flexGrow: 1 },
  intro: { alignItems: 'center', gap: 10, paddingVertical: 36, paddingHorizontal: 12 },
  introIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  introTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  introText: { fontSize: 13, lineHeight: 20, color: colors.muted, textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: colors.subtle },
  chipText: { fontSize: 13, color: colors.brand },
  userRow: { alignItems: 'flex-end' },
  userBubble: { maxWidth: '82%', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 16, borderBottomRightRadius: 4, backgroundColor: colors.brandAction },
  userText: { fontSize: 14, lineHeight: 21, color: colors.onBrand },
  aiRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingRight: 12 },
  aiBadge: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  aiText: { flex: 1, fontSize: 14, lineHeight: 21, color: colors.ink },
  cardWrap: { paddingLeft: 30 },
  typing: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  composer: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.canvas },
  voiceBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, backgroundColor: colors.warmSoft },
  voiceBarText: { fontSize: 12, color: colors.warm },
  notice: { fontSize: 12, color: colors.expense },
  composerBox: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 6, borderWidth: 1.5, borderColor: colors.line, borderRadius: 18, backgroundColor: colors.surface },
  composerBoxVoice: { alignItems: 'center' },
  modeBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
  voiceHoldBtn: { flex: 1, height: 38, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' },
  voiceHoldBtnPressing: { backgroundColor: colors.subtle },
  voiceHoldBtnDisabled: { opacity: 0.45 },
  voiceHoldText: { fontSize: 15, fontWeight: '600', color: colors.ink, letterSpacing: 0.6 },
  inputTrigger: { flex: 1, minHeight: 38, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  inputTriggerHasText: { alignItems: 'flex-start' },
  inputTriggerText: { fontSize: 15, color: colors.muted },
  inputTriggerTextFilled: { color: colors.ink },
  chatInput: { flex: 1, minHeight: 38, maxHeight: 96, paddingHorizontal: 8, paddingVertical: 8, fontSize: 15, color: colors.ink },
  sendBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.brandAction, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.35 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between' },
  metaText: { fontSize: 11, color: colors.muted },
  voiceOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, backgroundColor: 'rgba(14,14,16,0.86)', overflow: 'hidden' },
  voiceStage: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 24 },
  voiceOrbWrap: { width: 116, height: 116, alignItems: 'center', justifyContent: 'center' },
  voiceOrbHalo: { position: 'absolute', width: 108, height: 108, borderRadius: 54, backgroundColor: 'rgba(149,236,105,0.22)' },
  voiceOrbHaloCancel: { backgroundColor: 'rgba(250,81,81,0.24)' },
  voiceOrbMid: { position: 'absolute', width: 84, height: 84, borderRadius: 42, backgroundColor: 'rgba(149,236,105,0.36)' },
  voiceOrbMidCancel: { backgroundColor: 'rgba(250,81,81,0.36)' },
  voiceOrbCore: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#95EC69', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.35)' },
  voiceOrbCoreCancel: { backgroundColor: '#FA5151', borderColor: 'rgba(255,255,255,0.28)' },
  voiceHint: { marginTop: 20, fontSize: 15, fontWeight: '500', color: 'rgba(255,255,255,0.68)', letterSpacing: 0.3 },
  voiceHintCancel: { color: '#FF8A8A' },
  voiceHintText: { color: '#FFFFFF' },
  voiceDock: { position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  voiceArcBase: { position: 'absolute', backgroundColor: '#2C2C2E', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.10)' },
  voiceArcBaseActive: { backgroundColor: '#D4D4D6', borderColor: 'rgba(255,255,255,0.45)' },
  voiceWing: { position: 'absolute', height: 76, backgroundColor: 'rgba(82,82,84,0.88)', alignItems: 'center', justifyContent: 'center' },
  voiceWingLeft: { left: -34, paddingLeft: 42, paddingRight: 18, borderTopRightRadius: 38, borderBottomRightRadius: 38, transform: [{ rotate: '-9.5deg' }] },
  voiceWingRight: { right: -34, paddingLeft: 18, paddingRight: 42, borderTopLeftRadius: 38, borderBottomLeftRadius: 38, transform: [{ rotate: '9.5deg' }] },
  voiceWingLeftActive: { backgroundColor: '#FFFFFF', transform: [{ rotate: '-9.5deg' }, { scale: 1.03 }] },
  voiceWingRightActive: { backgroundColor: '#FFFFFF', transform: [{ rotate: '9.5deg' }, { scale: 1.03 }] },
  voiceWingText: { fontSize: 16, fontWeight: '500', color: 'rgba(255,255,255,0.92)', letterSpacing: 0.3 },
  voiceWingTextActive: { color: '#181818', fontWeight: '600' },
  voiceEditSheet: { position: 'absolute', left: 0, right: 0, paddingHorizontal: 18, paddingBottom: 18 },
  voiceEditClose: { width: 38, height: 38, marginBottom: 10, alignItems: 'center', justifyContent: 'center' },
  voiceEditCard: { width: '100%', minHeight: 112, paddingHorizontal: 18, paddingVertical: 16, borderRadius: 22, backgroundColor: '#E6E6E8' },
  voiceEditLoading: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 80 },
  voiceEditLoadingText: { fontSize: 16, color: '#555555' },
  voiceEditInput: { width: '100%', minHeight: 80, maxHeight: 200, fontSize: 18, lineHeight: 28, color: '#181818', padding: 0 },
  voiceEditFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
  voiceEditCount: { paddingLeft: 6, fontSize: 12, color: 'rgba(255,255,255,0.50)' },
  voiceEditSend: { minWidth: 108, height: 44, paddingHorizontal: 24, borderRadius: 22, backgroundColor: '#07C160', alignItems: 'center', justifyContent: 'center' },
  voiceEditSendDisabled: { opacity: 0.45 },
  voiceEditSendText: { fontSize: 16, fontWeight: '600', color: '#FFFFFF' },
}))
