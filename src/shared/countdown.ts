import { clamp } from './beatScheduler'
import type { CountdownFont, CountdownSettings } from './types'

export interface CountdownCue {
  text: string
  start: number
  end: number
  index: number
  count: number
  progress: number
  isFinal: boolean
}

export const countdownFontFamily = (font: CountdownFont): string => {
  switch (font) {
    case 'impact':
      return 'Impact'
    case 'georgia':
      return 'Georgia'
    case 'trebuchet':
      return 'Trebuchet MS'
    case 'garamond':
      return 'Garamond'
    case 'brush':
      return 'Brush Script MT'
    case 'copperplate':
      return 'Copperplate'
    case 'mono':
      return 'Courier New'
    case 'arial':
    default:
      return 'Arial'
  }
}

export function countdownCues(settings: CountdownSettings): CountdownCue[] {
  if (!settings.enabled) return []
  const duration = Math.max(0.1, settings.durationSeconds)
  const count = Math.max(1, Math.ceil(duration))
  const step = duration / count
  const startSeconds = Math.max(0, settings.startSeconds)
  const finalText = settings.finalText.trim() || 'Go'

  const numberCues = Array.from({ length: count }, (_, index) => {
    const start = startSeconds + index * step
    return {
      text: String(count - index),
      start,
      end: start + step,
      index,
      count,
      progress: 0,
      isFinal: false
    }
  })

  const finalStart = startSeconds + duration
  return [
    ...numberCues,
    {
      text: finalText,
      start: finalStart,
      end: finalStart + Math.max(0.1, settings.finalTextDurationSeconds ?? 2),
      index: count,
      count: count + 1,
      progress: 0,
      isFinal: true
    }
  ]
}

export function activeCountdownCue(settings: CountdownSettings, currentTime: number): CountdownCue | null {
  for (const cue of countdownCues(settings)) {
    if (currentTime >= cue.start && currentTime < cue.end) {
      return {
        ...cue,
        progress: clamp((currentTime - cue.start) / Math.max(0.01, cue.end - cue.start), 0, 1)
      }
    }
  }
  return null
}
