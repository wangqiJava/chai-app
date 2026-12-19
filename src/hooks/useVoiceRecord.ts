import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio'
import { File } from 'expo-file-system'

export type VoiceClip = { uri: string, durationMs: number }

const AUTO_STOP_MS = 59000

export function useVoiceRecord(onAutoStop?: () => void) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY)
  const [active, setActive] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const startedAt = useRef(0)
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const autoRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoStop = useRef(onAutoStop)
  autoStop.current = onAutoStop

  const clearTimers = useCallback(() => {
    if (tickRef.current) { clearInterval(tickRef.current); tickRef.current = null }
    if (autoRef.current) { clearTimeout(autoRef.current); autoRef.current = null }
  }, [])

  useEffect(() => () => { clearTimers() }, [clearTimers])

  const start = useCallback(async () => {
    if (Platform.OS === 'web') return { ok: false as const, reason: 'unsupported' as const }
    try {
      const permission = await requestRecordingPermissionsAsync()
      if (!permission.granted) return { ok: false as const, reason: 'denied' as const }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      await recorder.prepareToRecordAsync()
      recorder.record()
      startedAt.current = Date.now()
      setActive(true)
      setSeconds(0)
      tickRef.current = setInterval(() => {
        setSeconds(Math.min(59, Math.floor((Date.now() - startedAt.current) / 1000)))
      }, 250)
      autoRef.current = setTimeout(() => autoStop.current?.(), AUTO_STOP_MS)
      return { ok: true as const }
    }
    catch {
      return { ok: false as const, reason: 'error' as const }
    }
  }, [recorder])

  const finish = useCallback(async (): Promise<VoiceClip | null> => {
    clearTimers()
    setActive(false)
    const durationMs = startedAt.current ? Date.now() - startedAt.current : 0
    startedAt.current = 0
    try { await recorder.stop() }
    catch { return null }
    setAudioModeAsync({ allowsRecording: false }).catch(() => {})
    const uri = recorder.uri
    if (!uri) return null
    return { uri, durationMs }
  }, [clearTimers, recorder])

  const discard = useCallback(async () => {
    clearTimers()
    setActive(false)
    startedAt.current = 0
    try { await recorder.stop() }
    catch {}
    setAudioModeAsync({ allowsRecording: false }).catch(() => {})
    const uri = recorder.uri
    if (uri) {
      try { new File(uri).delete() }
      catch {}
    }
  }, [clearTimers, recorder])

  return { active, seconds, start, finish, discard }
}
