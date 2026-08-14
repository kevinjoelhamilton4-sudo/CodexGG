import type { EasingName, FadeSettings, SpeedometerSettings, TempoSegment, TimingSettings } from './types'

export interface BeatHit {
  hitTime: number
  segmentId: string
  beatIndex: number
  bpm: number
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function easeValue(name: EasingName, t: number): number {
  const p = clamp(t, 0, 1)
  if (name === 'linear') return p
  if (name === 'ease-in') return p * p
  if (name === 'ease-out') return 1 - (1 - p) * (1 - p)
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2
}

export function normalizeTempoSegments(segments: TempoSegment[]): TempoSegment[] {
  const clean = segments
    .filter((segment) => Number.isFinite(segment.start) && Number.isFinite(segment.bpm) && segment.bpm >= 0)
    .map((segment) => ({
      ...segment,
      start: Math.max(0, segment.start),
      bpm: clamp(segment.bpm, 0, 640)
    }))
    .sort((a, b) => a.start - b.start)

  if (clean.length === 0 || clean[0].start > 0) {
    return [{ id: 'tempo-0', start: 0, bpm: clean[0]?.bpm ?? 120 }, ...clean]
  }

  clean[0] = { ...clean[0], start: 0 }
  return clean
}

export function generateBeats(
  segments: TempoSegment[],
  duration: number,
  timing: TimingSettings
): BeatHit[] {
  const sorted = normalizeTempoSegments(segments)
  const safeDuration = Math.max(0, duration)
  const hits: BeatHit[] = []

  for (let segmentIndex = 0; segmentIndex < sorted.length; segmentIndex += 1) {
    const segment = sorted[segmentIndex]
    const nextSegment = sorted[segmentIndex + 1]
    const segmentStart = clamp(segment.start, 0, safeDuration)
    const segmentEnd = nextSegment ? clamp(nextSegment.start, segmentStart, safeDuration) : safeDuration
    const beatLimit = nextSegment ? segmentEnd - 0.0001 : segmentEnd + 0.0001
    if (segment.bpm <= 0) continue

    if (segment.patternHit) {
      const hitTime = Number((segmentStart + timing.beatOffsetSeconds).toFixed(5))
      if (hitTime >= 0 && hitTime <= safeDuration + timing.lookaheadSeconds) {
        hits.push({
          hitTime,
          segmentId: segment.id,
          beatIndex: 0,
          bpm: segment.bpm
        })
      }
      continue
    }

    const interval = 60 / segment.bpm
    const offset = timing.beatOffsetSeconds
    let hitTime = segmentStart + offset

    while (hitTime < segmentStart - 0.0001) hitTime += interval
    while (hitTime > segmentStart + interval) hitTime -= interval

    let beatIndex = 0
    for (; hitTime <= beatLimit; hitTime += interval) {
      if (hitTime >= 0 && hitTime <= safeDuration + timing.lookaheadSeconds) {
        hits.push({
          hitTime: Number(hitTime.toFixed(5)),
          segmentId: segment.id,
          beatIndex,
          bpm: segment.bpm
        })
      }
      beatIndex += 1
    }
  }

  return hits.sort((a, b) => a.hitTime - b.hitTime)
}

export function activeTempoAt(segments: TempoSegment[], time: number): TempoSegment {
  const sorted = normalizeTempoSegments(segments)
  let active = sorted[0]
  for (const segment of sorted) {
    if (segment.start <= time + 0.0001) active = segment
  }
  return active
}

export function speedometerTempoAt(segments: TempoSegment[], duration: number, time: number, ignoreUnderSeconds: number): TempoSegment {
  const sorted = normalizeTempoSegments(segments)
  const safeDuration = Math.max(0, Number.isFinite(duration) ? duration : 0)
  const safeTime = clamp(Number.isFinite(time) ? time : 0, 0, safeDuration || Math.max(0, time))
  const threshold = Math.max(0, Number.isFinite(ignoreUnderSeconds) ? ignoreUnderSeconds : 0)
  const active = activeTempoAt(sorted, safeTime)
  if (threshold <= 0) return active

  let lastLongTempo: TempoSegment | null = null
  for (let index = 0; index < sorted.length; index += 1) {
    const segment = sorted[index]
    const next = sorted[index + 1]
    const start = clamp(segment.start, 0, safeDuration)
    const end = next ? clamp(next.start, start, safeDuration) : safeDuration
    const length = Math.max(0, end - start)
    if (length >= threshold && start <= safeTime + 0.0001) {
      lastLongTempo = segment
    }
    if (end > safeTime + 0.0001) break
  }

  return lastLongTempo || active
}

export function overlayFadeOpacity(time: number, duration: number, fade: FadeSettings): number {
  let opacity = 1
  const safeTime = Math.max(0, Number.isFinite(time) ? time : 0)
  const safeDuration = Math.max(0, Number.isFinite(duration) ? duration : 0)

  if (fade.fadeInEnabled) {
    const delay = Math.max(0, fade.fadeInDelaySeconds)
    const fadeDuration = Math.max(0, fade.fadeInDurationSeconds)
    opacity = Math.min(opacity, fadeDuration <= 0 ? (safeTime >= delay ? 1 : 0) : clamp((safeTime - delay) / fadeDuration, 0, 1))
  }

  if (fade.fadeOutEnabled && safeDuration > 0) {
    const fadeDuration = Math.max(0, fade.fadeOutDurationSeconds)
    const start = Math.max(0, safeDuration - Math.max(0, fade.fadeOutBeforeEndSeconds))
    opacity = Math.min(opacity, fadeDuration <= 0 ? (safeTime < start ? 1 : 0) : 1 - clamp((safeTime - start) / fadeDuration, 0, 1))
  }

  return clamp(opacity, 0, 1)
}

export function speedometerFadeSettings(speedometer: SpeedometerSettings, metronomeFade: FadeSettings): FadeSettings {
  return speedometer.followMetronomeFade
    ? metronomeFade
    : {
        fadeInEnabled: speedometer.fadeInEnabled,
        fadeInDelaySeconds: speedometer.fadeInDelaySeconds,
        fadeInDurationSeconds: speedometer.fadeInDurationSeconds,
        fadeOutEnabled: speedometer.fadeOutEnabled,
        fadeOutBeforeEndSeconds: speedometer.fadeOutBeforeEndSeconds,
        fadeOutDurationSeconds: speedometer.fadeOutDurationSeconds
      }
}

export function speedometerFadeOpacity(time: number, duration: number, speedometer: SpeedometerSettings, metronomeFade: FadeSettings): number {
  return overlayFadeOpacity(time, duration, speedometerFadeSettings(speedometer, metronomeFade))
}
