import { clamp, normalizeTempoSegments } from './beatScheduler'
import type { PatternBlock, ProjectState, TempoSegment } from './types'

interface PatternRun {
  bpm: number
  length: number
}

export function parsePatternRuns(pattern: string, bpm: number): PatternRun[] {
  const cleanPattern = pattern.replace(/\s/g, '')
  const onBpm = clamp(Math.round(bpm), 1, 640)

  if (/^(?:(?:beat|rest):\d+)(?:;(?:beat|rest):\d+)*$/i.test(cleanPattern)) {
    return cleanPattern.split(';').map((token) => {
      const [kind, rawLength] = token.split(':')
      return {
        bpm: kind.toLowerCase() === 'beat' ? onBpm : 0,
        length: Math.min(999, Math.max(1, Number.parseInt(rawLength, 10)))
      }
    })
  }

  if (!/^(?:-|\d+)+$/.test(cleanPattern)) return []
  const tokens = cleanPattern.match(/-|\d+/g) || []
  return tokens.map((token) => ({
    bpm: token === '-' ? onBpm : 0,
    length: token === '-' ? 1 : Math.min(999, Math.max(1, Number.parseInt(token, 10)))
  }))
}

export function patternBlockDuration(block: PatternBlock): number {
  const step = Math.min(60, Math.max(0.01, block.stepSeconds))
  const repeats = Math.min(999, Math.max(1, Math.round(block.repeats)))
  const slots = parsePatternRuns(block.pattern, block.bpm).reduce((total, run) => total + run.length, 0)
  return slots * step * repeats
}

export function patternBlockAverageBpm(block: PatternBlock): number {
  const step = Math.min(60, Math.max(0.01, block.stepSeconds))
  const repeats = Math.min(999, Math.max(1, Math.round(block.repeats)))
  const runs = parsePatternRuns(block.pattern, block.bpm)
  const slots = runs.reduce((total, run) => total + run.length, 0)
  const beatCount = runs.filter((run) => run.bpm > 0).length * repeats
  const seconds = slots * step * repeats
  return seconds > 0 ? clamp((beatCount / seconds) * 60, 1, 640) : clamp(block.bpm, 1, 640)
}

export function activePatternBlockAt(blocks: PatternBlock[], duration: number, time: number): PatternBlock | null {
  const safeTime = Math.max(0, Number.isFinite(time) ? time : 0)
  for (const block of blocks) {
    const start = Math.max(0, block.start)
    const rawEnd = start + patternBlockDuration(block)
    const end = duration > 0 ? Math.min(rawEnd, duration) : rawEnd
    if (safeTime >= start - 0.0001 && safeTime < end - 0.0001) return block
  }
  return null
}

export function expandPatternBlock(block: PatternBlock): TempoSegment[] {
  const step = Math.min(60, Math.max(0.01, block.stepSeconds))
  const repeats = Math.min(999, Math.max(1, Math.round(block.repeats)))
  const runs = parsePatternRuns(block.pattern, block.bpm)
  const expandedRuns = Array.from({ length: repeats }, () => runs).flat()
  const segments: TempoSegment[] = []
  let slot = 0
  let markerIndex = 0

  for (const run of expandedRuns) {
    if (run.bpm > 0) {
      segments.push({
        id: `${block.id}-marker-${markerIndex}`,
        patternId: block.id,
        patternHit: true,
        start: Number((Math.max(0, block.start) + slot * step).toFixed(3)),
        bpm: run.bpm
      })
      markerIndex += 1
    } else {
      segments.push({
        id: `${block.id}-marker-${markerIndex}`,
        patternId: block.id,
        start: Number((Math.max(0, block.start) + slot * step).toFixed(3)),
        bpm: 0
      })
      markerIndex += 1
    }
    slot += run.length
  }

  if (expandedRuns.length > 0) {
    segments.push({
      id: `${block.id}-marker-${markerIndex}`,
      patternId: block.id,
      start: Number((Math.max(0, block.start) + slot * step).toFixed(3)),
      bpm: 0
    })
  }

  return segments
}

export function expandProjectTempoSegments(project: Pick<ProjectState, 'tempoSegments' | 'patternBlocks'>): TempoSegment[] {
  return normalizeTempoSegments([
    ...project.tempoSegments,
    ...(project.patternBlocks || []).flatMap((block) => expandPatternBlock(block))
  ])
}
