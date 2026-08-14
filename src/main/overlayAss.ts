import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { generateBeats, easeValue, clamp, normalizeTempoSegments, overlayFadeOpacity, speedometerFadeSettings, speedometerTempoAt } from '../shared/beatScheduler'
import { countdownCues, countdownFontFamily } from '../shared/countdown'
import { activePatternBlockAt, patternBlockAverageBpm, patternBlockDuration } from '../shared/patterns'
import type { BeatShape, HeldKeyframe, OverlaySettings, PatternBlock, TempoSegment } from '../shared/types'

interface AssExportInput {
  width: number
  height: number
  duration: number
  tempoSegments: TempoSegment[]
  patternBlocks: PatternBlock[]
  heldKeyframes: HeldKeyframe[]
  overlaySettings: OverlaySettings
  outputDir: string
  includeBeats?: boolean
}

interface Rgba {
  color: string
  alpha: string
}
type ShapeDirection = 'up' | 'down' | 'left' | 'right'

export function writeAssOverlay(input: AssExportInput): string {
  mkdirSync(input.outputDir, { recursive: true })
  const assPath = path.join(input.outputDir, `metronome-overlay-${Date.now()}.ass`)
  const ass = buildAss(input)
  writeFileSync(assPath, ass, 'utf8')
  return assPath
}

function buildAss(input: AssExportInput): string {
  const { width, height, duration, overlaySettings } = input
  const metrics = overlayMetrics(width, height, overlaySettings)
  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ]

  lines.push(...drawBar(duration, metrics, overlaySettings))
  lines.push(...drawHeldKeyframes(duration, metrics, overlaySettings, input.heldKeyframes))
  lines.push(...drawArrow(duration, metrics, overlaySettings))

  if (input.includeBeats ?? true) {
    const beats = generateBeats(input.tempoSegments, duration, overlaySettings.timing)
    for (const beat of beats) {
      lines.push(...drawBeat(beat.hitTime, duration, metrics, overlaySettings))
    }
  }
  lines.push(...drawCountdown(duration, metrics, overlaySettings))
  lines.push(...drawSpeedometer(duration, width, height, overlaySettings, input.tempoSegments, input.patternBlocks, input.heldKeyframes))

  return `${lines.join('\n')}\n`
}

function overlayMetrics(width: number, height: number, settings: OverlaySettings) {
  const vertical = Boolean(settings.bar.vertical)
  const barThickness = (vertical ? width : height) * settings.bar.heightPercent
  const barWidth = vertical ? barThickness : width
  const barHeight = vertical ? height : barThickness
  const barX = vertical ? clamp(width * settings.bar.yPercent, 0, Math.max(0, width - barWidth)) : 0
  const barY = vertical ? 0 : clamp(height * settings.bar.yPercent, 0, Math.max(0, height - barHeight))
  const centerX = barX + barWidth / 2
  const centerY = barY + barHeight / 2
  const arrowSize = (vertical ? width : height) * settings.arrow.sizePercent
  const arrowOffset = (vertical ? width : height) * settings.arrow.yOffsetPercent
  const arrowTipX = settings.arrow.inverted ? barX - arrowOffset : barX + barWidth + arrowOffset
  const arrowTipY = settings.arrow.inverted ? barY - arrowOffset : barY + barHeight + arrowOffset
  const circleRadius = Math.min(Math.min(width, height) * settings.circle.radiusPercent, barThickness * 0.48)
  const circleOutlineThickness = Math.min(width, height) * settings.circle.outlineThicknessPercent
  const spawnOffset = circleRadius * 2
  const startX = settings.circle.invertSpawn ? -spawnOffset : width + spawnOffset
  const startY = settings.circle.invertSpawn ? -spawnOffset : height + spawnOffset

  return {
    vertical,
    width,
    height,
    barX,
    barY,
    barWidth,
    barHeight,
    centerX,
    centerY,
    arrowSize,
    arrowTipX,
    arrowTipY,
    circleRadius,
    circleOutlineThickness,
    startX,
    startY
  }
}

function drawBar(duration: number, metrics: ReturnType<typeof overlayMetrics>, settings: OverlaySettings): string[] {
  const shape = rectPath(metrics.barWidth, metrics.barHeight)
  return overlayFadeSegments(duration, settings).map((segment) => {
    const rgba = assColor(settings.bar.color, settings.bar.opacity * segment.opacity)
    return dialogue(
      0,
      segment.start,
      segment.end,
      `{\\p1\\an7\\bord0\\shad0\\pos(${fmt(metrics.barX)},${fmt(metrics.barY)})\\c${rgba.color}\\alpha${rgba.alpha}}${shape}`
    )
  })
}

function drawArrow(duration: number, metrics: ReturnType<typeof overlayMetrics>, settings: OverlaySettings): string[] {
  const size = metrics.arrowSize
  const half = size * 0.72
  const shape = metrics.vertical
    ? settings.arrow.inverted
      ? `m 0 0 l ${fmt(-size)} ${fmt(-half)} l ${fmt(-size)} ${fmt(half)}`
      : `m 0 0 l ${fmt(size)} ${fmt(-half)} l ${fmt(size)} ${fmt(half)}`
    : settings.arrow.inverted
      ? `m 0 0 l ${fmt(-half)} ${fmt(-size)} l ${fmt(half)} ${fmt(-size)}`
      : `m 0 0 l ${fmt(-half)} ${fmt(size)} l ${fmt(half)} ${fmt(size)}`
  return overlayFadeSegments(duration, settings).map((segment) => {
    const rgba = assColor(settings.arrow.color, segment.opacity)
    return dialogue(
      2,
      segment.start,
      segment.end,
      `{\\p1\\an7\\bord0\\shad0\\pos(${fmt(metrics.vertical ? metrics.arrowTipX : metrics.centerX)},${fmt(metrics.vertical ? metrics.centerY : metrics.arrowTipY)})\\c${rgba.color}\\alpha${rgba.alpha}}${shape}`
    )
  })
}

function drawHeldKeyframes(
  duration: number,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  heldKeyframes: HeldKeyframe[]
): string[] {
  const lines: string[] = []
  const trailSegments = 42
  const fizzleSegments = 12
  const shape = shapePath(settings.circle.shape || 'circle', metrics.circleRadius, shapeDirection(settings))

  for (const held of heldKeyframes || []) {
    const holdDuration = Math.max(0.1, held.durationSeconds)
    const lookahead = Math.max(0.1, held.lookaheadSeconds || held.durationSeconds)
    const hit = clamp(held.start, 0, duration)
    const start = Math.max(0, hit - lookahead)
    const travelDuration = Math.max(0.001, hit - start)
    const fizzleDuration = Math.max(0.1, holdDuration)
    const heldFraction = clamp(holdDuration / lookahead, 0.02, 1)
    const trailColor = settings.circle.mode === 'image' ? held.trailColor : settings.circle.color
    if (hit < start) continue

    for (let i = 0; i < trailSegments; i += 1) {
      const a = i / trailSegments
      const b = (i + 1) / trailSegments
      const segmentStart = start + a * travelDuration
      const segmentEnd = start + b * travelDuration
      const clippedStart = clamp(segmentStart, start, hit)
      const clippedEnd = clamp(segmentEnd, start, hit)
      if (clippedEnd <= clippedStart) continue
      const progressStart = hit <= start ? 1 : clamp((clippedStart - start) / travelDuration, 0, 1)
      const progressEnd = hit <= start ? 1 : clamp((clippedEnd - start) / travelDuration, 0, 1)
      const progressMid = (progressStart + progressEnd) / 2
      const easedMid = easeValue(settings.timing.easing, progressMid)
      const headStart = heldPoint(metrics, easeValue(settings.timing.easing, progressStart))
      const headEnd = heldPoint(metrics, easeValue(settings.timing.easing, progressEnd))
      const headMid = heldPoint(metrics, easedMid)
      const fadeOpacity = overlayFadeOpacity((clippedStart + clippedEnd) / 2, duration, settings.fade)
      if (fadeOpacity <= 0) continue
      const color = assColor(trailColor, settings.circle.opacity * fadeOpacity * 0.72)
      lines.push(
        dialogue(
          3,
          clippedStart,
          clippedEnd,
          `{\\p1\\an7\\bord0\\shad0\\pos(0,0)\\c${color.color}\\alpha${color.alpha}}${heldTrailRectPath(metrics, heldPoint(metrics, Math.max(0, easedMid - heldFraction)), headMid, 0)}`
        )
      )

      if (settings.circle.mode === 'circle') {
        const core = assColor(settings.circle.color, settings.circle.opacity * fadeOpacity)
        lines.push(
          dialogue(
            5,
            clippedStart,
            clippedEnd,
            `{\\p1\\an7\\shad0\\move(${fmt(headStart.x)},${fmt(headStart.y)},${fmt(headEnd.x)},${fmt(headEnd.y)})${circleOutlineTags(settings, metrics, core)}\\c${core.color}\\alpha${core.alpha}}${shape}`
          )
        )
      }
    }

    const fizzleStart = hit
    const fizzleEnd = clamp(hit + fizzleDuration, 0, duration)
    if (fizzleEnd <= fizzleStart) continue
    for (let i = 0; i < fizzleSegments; i += 1) {
      const segmentStart = fizzleStart + (i / fizzleSegments) * (fizzleEnd - fizzleStart)
      const segmentEnd = fizzleStart + ((i + 1) / fizzleSegments) * (fizzleEnd - fizzleStart)
      const progress = clamp((segmentStart - fizzleStart) / Math.max(0.01, fizzleEnd - fizzleStart), 0, 1)
      const fadeOpacity = overlayFadeOpacity((segmentStart + segmentEnd) / 2, duration, settings.fade)
      if (fadeOpacity <= 0) continue
      const color = assColor(trailColor, settings.circle.opacity * fadeOpacity * lerp(0.72, 0.42, progress))
      lines.push(
        dialogue(
          3,
          segmentStart,
          segmentEnd,
          `{\\p1\\an7\\bord0\\shad0\\pos(0,0)\\c${color.color}\\alpha${color.alpha}}${heldTrailRectPath(metrics, heldPoint(metrics, lerp(Math.max(0, 1 - heldFraction), 1, progress)), heldPoint(metrics, 1), progress)}`
        )
      )
      const grinder = assColor(trailColor, settings.circle.opacity * fadeOpacity * (1 - progress) * 0.72)
      lines.push(
        dialogue(
          4,
          segmentStart,
          segmentEnd,
          `{\\p1\\an7\\bord0\\shad0\\pos(0,0)\\c${grinder.color}\\alpha${grinder.alpha}}${heldGrinderSlotPath(metrics)}`
        )
      )
      for (let j = 0; j < 10; j += 1) {
        const angle = ((j + i * 0.61) / 10) * Math.PI * 2 + Math.sin(j * 1.7 + i) * 0.35
        const burst = metrics.circleRadius * (0.46 + ((j * 17 + i * 5) % 11) / 12) * (1 - progress * 0.5)
        const feed = metrics.circleRadius * progress * 0.65
        const x = metrics.centerX + Math.cos(angle) * burst + (metrics.vertical ? 0 : -feed)
        const y = metrics.centerY + Math.sin(angle) * burst + (metrics.vertical ? -feed : 0)
        const size = Math.max(1, metrics.circleRadius * (0.16 + (j % 4) * 0.055) * (1 - progress * 0.75))
        const particle = assColor(j % 4 === 0 ? '#fff4a8' : trailColor, settings.circle.opacity * fadeOpacity * (1 - progress) * 0.78)
        lines.push(
          dialogue(
            4,
            segmentStart,
            segmentEnd,
            `{\\p1\\an7\\bord0\\shad0\\pos(${fmt(x)},${fmt(y)})\\c${particle.color}\\alpha${particle.alpha}}${heldParticlePath(size, angle)}`
          )
        )
      }
    }

    if (settings.circle.mode === 'circle') {
      lines.push(...drawHeldHitPulse(hit, duration, metrics, settings))
    }
  }

  return lines
}

function heldTrailRectPath(
  metrics: ReturnType<typeof overlayMetrics>,
  startPoint: { x: number; y: number },
  endPoint: { x: number; y: number },
  dissolve: number
): string {
  const thickness = Math.max(3, metrics.circleRadius * 1.08)
  const inset = Math.max(0, dissolve) * thickness * 0.18
  if (metrics.vertical) {
    const x1 = metrics.centerX - thickness / 2 + inset
    const x2 = metrics.centerX + thickness / 2 - inset
    const y1 = Math.min(startPoint.y, endPoint.y)
    const y2 = Math.max(startPoint.y, endPoint.y)
    return polygonPath([
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2]
    ])
  }
  const y1 = metrics.centerY - thickness / 2 + inset
  const y2 = metrics.centerY + thickness / 2 - inset
  const x1 = Math.min(startPoint.x, endPoint.x)
  const x2 = Math.max(startPoint.x, endPoint.x)
  return polygonPath([
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2]
  ])
}

function heldGrinderSlotPath(metrics: ReturnType<typeof overlayMetrics>): string {
  const halfLong = metrics.circleRadius * 0.92
  const halfShort = metrics.circleRadius * 0.22
  if (metrics.vertical) {
    return polygonPath([
      [metrics.centerX - halfLong, metrics.centerY - halfShort],
      [metrics.centerX + halfLong, metrics.centerY - halfShort],
      [metrics.centerX + halfLong, metrics.centerY + halfShort],
      [metrics.centerX - halfLong, metrics.centerY + halfShort]
    ])
  }
  return polygonPath([
    [metrics.centerX - halfShort, metrics.centerY - halfLong],
    [metrics.centerX + halfShort, metrics.centerY - halfLong],
    [metrics.centerX + halfShort, metrics.centerY + halfLong],
    [metrics.centerX - halfShort, metrics.centerY + halfLong]
  ])
}

function heldParticlePath(size: number, angle: number): string {
  const long = size * 0.9
  const short = size * 0.5
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const points: Array<[number, number]> = [
    [-long, -short],
    [long, -short],
    [long, short],
    [-long, short]
  ].map(([x, y]) => [x * cos - y * sin, x * sin + y * cos])
  return polygonPath(points)
}

function drawHeldHitPulse(
  hitTime: number,
  duration: number,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings
): string[] {
  const lines: string[] = []
  const pulseDuration = Math.max(0.04, settings.circle.pulseDuration)
  const pulseSegments = 8
  for (let i = 0; i < pulseSegments; i += 1) {
    const start = hitTime + (i / pulseSegments) * pulseDuration
    const end = hitTime + ((i + 1) / pulseSegments) * pulseDuration
    if (end <= 0 || start >= duration) continue
    const mid = clamp(((start + end) / 2 - hitTime) / pulseDuration, 0, 1)
    const fadeOpacity = overlayFadeOpacity((start + end) / 2, duration, settings.fade)
    if (fadeOpacity <= 0) continue
    const expandPoint = 0.38
    const scale =
      mid < expandPoint
        ? lerp(1, settings.circle.pulseScale, easeValue('ease-out', mid / expandPoint))
        : lerp(settings.circle.pulseScale, 0.15, easeValue('ease-in', (mid - expandPoint) / (1 - expandPoint)))
    const opacity = settings.circle.opacity * (1 - easeValue('ease-in', mid)) * fadeOpacity
    const glowOpacity = clamp(settings.circle.glowIntensity * (1 - mid) * fadeOpacity, 0, 1)
    const glow = assColor(settings.circle.glowColor, glowOpacity)
    const core = assColor(settings.circle.color, opacity)
    const pulseOutline = assColor(settings.circle.outlineColor, opacity)
    const pulseOutlineTags = circleOutlineTags(settings, metrics, pulseOutline)
    lines.push(
      dialogue(
        3,
        clamp(start, 0, duration),
        clamp(end, 0, duration),
        `{\\p1\\an7\\bord0\\shad0\\pos(${fmt(metrics.centerX)},${fmt(metrics.centerY)})\\c${glow.color}\\alpha${glow.alpha}}${shapePath(settings.circle.shape || 'circle', metrics.circleRadius * scale * 1.85, shapeDirection(settings))}`
      )
    )
    lines.push(
      dialogue(
        5,
        clamp(start, 0, duration),
        clamp(end, 0, duration),
        `{\\p1\\an7\\shad0\\pos(${fmt(metrics.centerX)},${fmt(metrics.centerY)})${pulseOutlineTags}\\c${core.color}\\alpha${core.alpha}}${shapePath(settings.circle.shape || 'circle', metrics.circleRadius * scale, shapeDirection(settings))}`
      )
    )
  }
  return lines
}

function heldPoint(metrics: ReturnType<typeof overlayMetrics>, progress: number): { x: number; y: number } {
  return {
    x: metrics.vertical ? metrics.centerX : lerp(metrics.startX, metrics.centerX, progress),
    y: metrics.vertical ? lerp(metrics.startY, metrics.centerY, progress) : metrics.centerY
  }
}

function drawBeat(
  hitTime: number,
  duration: number,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings
): string[] {
  const lines: string[] = []
  const lookahead = Math.max(0.05, settings.timing.lookaheadSeconds)
  const pulseDuration = Math.max(0.04, settings.circle.pulseDuration)
  const appearTime = hitTime - lookahead
  const travelStart = Math.max(0, appearTime)
  const travelEnd = clamp(hitTime, 0, duration)

  if (travelEnd > travelStart) {
    const segmentCount = 10
    for (let i = 0; i < segmentCount; i += 1) {
      const a = i / segmentCount
      const b = (i + 1) / segmentCount
      const start = appearTime + a * lookahead
      const end = appearTime + b * lookahead
      const clippedStart = clamp(start, travelStart, travelEnd)
      const clippedEnd = clamp(end, travelStart, travelEnd)
      if (clippedEnd <= clippedStart) continue

      const startProgress = clamp((clippedStart - appearTime) / lookahead, 0, 1)
      const endProgress = clamp((clippedEnd - appearTime) / lookahead, 0, 1)
      const fadeOpacity = overlayFadeOpacity((clippedStart + clippedEnd) / 2, duration, settings.fade)
      if (fadeOpacity <= 0) continue
      const x1 = lerp(metrics.startX, metrics.centerX, easeValue(settings.timing.easing, startProgress))
      const x2 = lerp(metrics.startX, metrics.centerX, easeValue(settings.timing.easing, endProgress))
      const y1 = metrics.vertical ? lerp(metrics.startY, metrics.centerY, easeValue(settings.timing.easing, startProgress)) : metrics.centerY
      const y2 = metrics.vertical ? lerp(metrics.startY, metrics.centerY, easeValue(settings.timing.easing, endProgress)) : metrics.centerY
      const drawX1 = metrics.vertical ? metrics.centerX : x1
      const drawX2 = metrics.vertical ? metrics.centerX : x2
      const shape = shapePath(settings.circle.shape || 'circle', metrics.circleRadius, shapeDirection(settings))
      const fadedCircle = assColor(settings.circle.color, settings.circle.opacity * fadeOpacity)
      const fadedOutline = assColor(settings.circle.outlineColor, settings.circle.opacity * fadeOpacity)
      const fadedOutlineTags = circleOutlineTags(settings, metrics, fadedOutline)
      lines.push(
        dialogue(
          4,
          clippedStart,
          clippedEnd,
          `{\\p1\\an7\\shad0\\move(${fmt(drawX1)},${fmt(y1)},${fmt(drawX2)},${fmt(y2)})${fadedOutlineTags}\\c${fadedCircle.color}\\alpha${fadedCircle.alpha}}${shape}`
        )
      )
    }
  }

  const pulseEnd = clamp(hitTime + pulseDuration, 0, duration)
  if (pulseEnd > hitTime) {
    const pulseSegments = 8
    for (let i = 0; i < pulseSegments; i += 1) {
      const start = hitTime + (i / pulseSegments) * pulseDuration
      const end = hitTime + ((i + 1) / pulseSegments) * pulseDuration
      if (end <= 0 || start >= duration) continue
      const mid = clamp(((start + end) / 2 - hitTime) / pulseDuration, 0, 1)
      const fadeOpacity = overlayFadeOpacity((start + end) / 2, duration, settings.fade)
      if (fadeOpacity <= 0) continue
      const expandPoint = 0.38
      const scale =
        mid < expandPoint
          ? lerp(1, settings.circle.pulseScale, easeValue('ease-out', mid / expandPoint))
          : lerp(settings.circle.pulseScale, 0.15, easeValue('ease-in', (mid - expandPoint) / (1 - expandPoint)))
      const opacity = settings.circle.opacity * (1 - easeValue('ease-in', mid)) * fadeOpacity
      const glowOpacity = clamp(settings.circle.glowIntensity * (1 - mid) * fadeOpacity, 0, 1)
      const glow = assColor(settings.circle.glowColor, glowOpacity)
      const core = assColor(settings.circle.color, opacity)
      const pulseOutline = assColor(settings.circle.outlineColor, opacity)
      const pulseOutlineTags = circleOutlineTags(settings, metrics, pulseOutline)

      lines.push(
        dialogue(
          3,
          clamp(start, 0, duration),
          clamp(end, 0, duration),
          `{\\p1\\an7\\bord0\\shad0\\pos(${fmt(metrics.centerX)},${fmt(metrics.centerY)})\\c${glow.color}\\alpha${glow.alpha}}${shapePath(settings.circle.shape || 'circle', metrics.circleRadius * scale * 1.85, shapeDirection(settings))}`
        )
      )
      lines.push(
        dialogue(
          5,
          clamp(start, 0, duration),
          clamp(end, 0, duration),
          `{\\p1\\an7\\shad0\\pos(${fmt(metrics.centerX)},${fmt(metrics.centerY)})${pulseOutlineTags}\\c${core.color}\\alpha${core.alpha}}${shapePath(settings.circle.shape || 'circle', metrics.circleRadius * scale, shapeDirection(settings))}`
        )
      )
    }
  }

  return lines
}

function circleOutlineTags(
  settings: OverlaySettings,
  metrics: ReturnType<typeof overlayMetrics>,
  outline: Rgba
): string {
  if (!settings.circle.outlineEnabled || metrics.circleOutlineThickness <= 0) return '\\bord0'
  return `\\bord${fmt(metrics.circleOutlineThickness)}\\3c${outline.color}\\3a${outline.alpha}`
}

function drawCountdown(duration: number, metrics: ReturnType<typeof overlayMetrics>, settings: OverlaySettings): string[] {
  const countdown = settings.countdown
  if (!countdown.enabled) return []
  const lines: string[] = []
  const color = assColor(countdown.color, 1)
  const fontSize = Math.max(18, metrics.height * countdown.sizePercent)
  const x = metrics.centerX
  const y = metrics.height * countdown.yPercent
  const font = countdownFontFamily(countdown.font)
  const styleTags = countdownStyleTags(settings)

  for (const cue of countdownCues(countdown)) {
    const start = clamp(cue.start, 0, duration)
    const end = clamp(cue.end, 0, duration)
    if (end <= start) continue
    lines.push(
      dialogue(
        8,
        start,
        end,
        `{\\an5\\fn${font}\\fs${fmt(fontSize)}\\c${color.color}\\alpha${color.alpha}${styleTags}${countdownAnimationTags(cue.isFinal ? countdown.finalTextAnimation : countdown.animation, start, end, x, y, fontSize)}}${escapeAssText(cue.text)}`
      )
    )
  }

  return lines
}

function countdownStyleTags(settings: OverlaySettings): string {
  const countdown = settings.countdown
  const bold = countdown.textStyle === 'bold' || countdown.textStyle === 'bold-italic'
  const italic = countdown.textStyle === 'italic' || countdown.textStyle === 'bold-italic'
  const tags = [`\\b${bold ? 1 : 0}`, `\\i${italic ? 1 : 0}`]

  if (countdown.textStyle === 'outline') {
    tags.push('\\bord4', '\\shad0', '\\3c&H000000&', '\\3a&H50&')
  } else if (countdown.textStyle === 'shadow') {
    tags.push('\\bord0', '\\shad4', '\\4c&H000000&', '\\4a&H50&')
  } else if (countdown.textStyle === 'glow') {
    tags.push('\\bord5', '\\shad0', '\\blur5', '\\3c&HFFFFFF&', '\\3a&H66&')
  } else {
    tags.push('\\bord0', '\\shad0')
  }

  return tags.join('')
}

function countdownAnimationTags(
  animation: OverlaySettings['countdown']['animation'] | OverlaySettings['countdown']['finalTextAnimation'],
  start: number,
  end: number,
  x: number,
  y: number,
  fontSize: number
): string {
  const durationMs = Math.max(1, Math.round((end - start) * 1000))
  const inMs = Math.min(180, Math.round(durationMs * 0.28))
  const outMs = Math.min(180, Math.round(durationMs * 0.28))

  switch (animation) {
    case 'fade':
      return `\\pos(${fmt(x)},${fmt(y)})\\fad(${inMs},${outMs})`
    case 'stomp':
      return `\\pos(${fmt(x)},${fmt(y)})\\fscx142\\fscy142\\t(0,${Math.min(320, durationMs)},\\fscx100\\fscy100)`
    case 'rise':
      return `\\move(${fmt(x)},${fmt(y + fontSize * 0.55)},${fmt(x)},${fmt(y)},0,${Math.min(420, durationMs)})\\fad(${inMs},0)`
    case 'spin':
      return `\\pos(${fmt(x)},${fmt(y)})\\frz-18\\t(0,${Math.min(420, durationMs)},\\frz0)`
    case 'neon':
      return `\\pos(${fmt(x)},${fmt(y)})\\blur8\\t(0,${Math.round(durationMs / 2)},\\blur2)\\t(${Math.round(durationMs / 2)},${durationMs},\\blur8)`
    case 'elastic':
      return `\\pos(${fmt(x)},${fmt(y)})\\fscx118\\fscy82\\t(0,${Math.round(durationMs * 0.35)},\\fscx92\\fscy112)\\t(${Math.round(durationMs * 0.35)},${Math.round(durationMs * 0.7)},\\fscx106\\fscy96)\\t(${Math.round(durationMs * 0.7)},${durationMs},\\fscx100\\fscy100)`
    case 'rapid-blink': {
      const blinkCount = 10
      const blinkMs = Math.max(24, Math.floor(durationMs * 0.82 / blinkCount))
      const tags = [`\\pos(${fmt(x)},${fmt(y)})`]
      for (let i = 0; i < blinkCount; i += 1) {
        const from = i * blinkMs
        const to = Math.min(durationMs, from + Math.max(16, Math.floor(blinkMs * 0.65)))
        tags.push(`\\t(${from},${to},\\alpha${i % 2 === 0 ? '&HCC&' : '&H00&'})`)
      }
      tags.push(`\\t(${Math.round(durationMs * 0.82)},${durationMs},\\alpha&HFF&)`)
      return tags.join('')
    }
    case 'grow-fade':
      return `\\pos(${fmt(x)},${fmt(y)})\\fscx100\\fscy100\\alpha&H00&\\t(0,${durationMs},\\fscx220\\fscy220\\alpha&HFF&)`
    case 'pulse-vanish':
      return `\\pos(${fmt(x)},${fmt(y)})\\fscx100\\fscy100\\alpha&H00&\\t(0,${Math.round(durationMs * 0.2)},\\fscx118\\fscy118)\\t(${Math.round(durationMs * 0.2)},${Math.round(durationMs * 0.42)},\\fscx94\\fscy94)\\t(${Math.round(durationMs * 0.42)},${Math.round(durationMs * 0.64)},\\fscx112\\fscy112)\\t(${Math.round(durationMs * 0.78)},${durationMs},\\fscx82\\fscy82\\alpha&HFF&)`
    case 'none':
    default:
      return `\\pos(${fmt(x)},${fmt(y)})`
  }
}

function drawSpeedometer(
  duration: number,
  width: number,
  height: number,
  settings: OverlaySettings,
  tempoSegments: TempoSegment[],
  patternBlocks: PatternBlock[],
  heldKeyframes: HeldKeyframe[]
): string[] {
  const speedometer = settings.speedometer
  if (!speedometer.enabled) return []

  const lines: string[] = []
  const frame = speedometerFrame(width, height, settings)
  const pivot = speedometerPivot(frame, speedometer.upsideDown)
  const intervals = speedometerIntervals(tempoSegments, patternBlocks, heldKeyframes, duration, speedometer.ignoreFramesUnderSeconds)
  const fadeSegments = overlayFadeSegments(duration, settings)
  const fontSize = Math.max(12, frame.width * 0.105)
  const textY = speedometer.upsideDown ? frame.y + frame.height * 0.32 : frame.y + frame.height * 0.75

  for (let index = 0; index < intervals.length; index += 1) {
    const interval = intervals[index]
    const previous = intervals[index - 1]
    const transitionEnd =
      previous && previous.bpm !== interval.bpm && !interval.hold ? Math.min(interval.end, interval.start + 0.24) : interval.start

    if (transitionEnd > interval.start && previous) {
      const slices = Math.max(2, Math.ceil((transitionEnd - interval.start) / 0.035))
      for (let slice = 0; slice < slices; slice += 1) {
        const sliceStart = lerp(interval.start, transitionEnd, slice / slices)
        const sliceEnd = lerp(interval.start, transitionEnd, (slice + 1) / slices)
        const progress = easeValue('ease-out', (slice + 1) / slices)
        pushSpeedometerInterval(
          lines,
          sliceStart,
          sliceEnd,
          lerp(previous.bpm, interval.bpm, progress),
          interval.approximate,
          interval.hold,
          frame,
          pivot,
          textY,
          fontSize,
          settings,
          fadeSegments
        )
      }
    }

    pushSpeedometerInterval(lines, transitionEnd, interval.end, interval.bpm, interval.approximate, interval.hold, frame, pivot, textY, fontSize, settings, fadeSegments)
  }

  return lines
}

function speedometerIntervals(
  tempoSegments: TempoSegment[],
  patternBlocks: PatternBlock[],
  heldKeyframes: HeldKeyframe[],
  duration: number,
  ignoreUnderSeconds: number
): Array<{ start: number; end: number; bpm: number; approximate: boolean; hold: boolean }> {
  const sorted = normalizeTempoSegments(tempoSegments)
  const safeDuration = Math.max(0, duration)
  const boundaries = new Set<number>([0, safeDuration])
  for (const segment of sorted) boundaries.add(clamp(segment.start, 0, safeDuration))
  for (const block of patternBlocks) {
    boundaries.add(clamp(block.start, 0, safeDuration))
    boundaries.add(clamp(block.start + patternBlockDuration(block), 0, safeDuration))
  }
  for (const held of heldKeyframes) {
    boundaries.add(clamp(heldSpeedometerStart(held), 0, safeDuration))
    boundaries.add(clamp(heldSpeedometerEnd(held, safeDuration), 0, safeDuration))
  }

  const times = [...boundaries].sort((a, b) => a - b)
  const intervals: Array<{ start: number; end: number; bpm: number; approximate: boolean; hold: boolean }> = []
  let lastNonHoldBpm = clamp(speedometerTempoAt(sorted, safeDuration, 0, ignoreUnderSeconds).bpm, 0, 640)
  for (let index = 0; index < times.length - 1; index += 1) {
    const start = times[index]
    const end = times[index + 1]
    if (end <= start) continue
    const sampleTime = start + 0.0001
    const activePattern = activePatternBlockAt(patternBlocks, safeDuration, sampleTime)
    const hold = heldKeyframes.some((held) => sampleTime >= held.start && sampleTime <= heldSpeedometerEnd(held, safeDuration))
    const calculatedBpm = activePattern
      ? patternBlockAverageBpm(activePattern)
      : clamp(speedometerTempoAt(sorted, safeDuration, sampleTime, ignoreUnderSeconds).bpm, 0, 640)
    const bpm = hold ? lastNonHoldBpm : calculatedBpm
    if (!hold) lastNonHoldBpm = bpm
    const previous = intervals[intervals.length - 1]
    if (previous && previous.bpm === bpm && previous.approximate === Boolean(activePattern) && previous.hold === hold && Math.abs(previous.end - start) < 0.001) {
      previous.end = end
    } else {
      intervals.push({ start, end, bpm, approximate: Boolean(activePattern), hold })
    }
  }
  return intervals
}

function pushSpeedometerInterval(
  lines: string[],
  start: number,
  end: number,
  bpm: number,
  approximate: boolean,
  hold: boolean,
  frame: { x: number; y: number; width: number; height: number },
  pivot: { x: number; y: number },
  textY: number,
  fontSize: number,
  settings: OverlaySettings,
  fadeSegments: Array<{ start: number; end: number; opacity: number }>
): void {
  if (end <= start) return
  const speedometer = settings.speedometer
  const progress = clamp(bpm, 0, 640) / 640
  const angle = speedometerNeedleAngle(progress, speedometer.upsideDown)
  const needleLength = frame.width * 0.31
  const tipX = pivot.x + Math.cos(angle) * needleLength
  const tipY = pivot.y + Math.sin(angle) * needleLength
  const baseWidth = Math.max(5, frame.width * 0.028)
  const leftAngle = angle + Math.PI / 2
  const rightAngle = angle - Math.PI / 2
  const tailX = pivot.x + Math.cos(angle + Math.PI) * frame.width * 0.055
  const tailY = pivot.y + Math.sin(angle + Math.PI) * frame.width * 0.055
  const needlePath = [
    `m ${fmt(tipX)} ${fmt(tipY)}`,
    `l ${fmt(pivot.x + Math.cos(leftAngle) * baseWidth)} ${fmt(pivot.y + Math.sin(leftAngle) * baseWidth)}`,
    `l ${fmt(tailX)} ${fmt(tailY)}`,
    `l ${fmt(pivot.x + Math.cos(rightAngle) * baseWidth)} ${fmt(pivot.y + Math.sin(rightAngle) * baseWidth)}`
  ].join(' ')

  for (const fade of fadeSegments) {
    const fadedStart = Math.max(start, fade.start)
    const fadedEnd = Math.min(end, fade.end)
    if (fadedEnd <= fadedStart) continue
    const needle = assColor(speedometer.needleColor, speedometer.opacity * fade.opacity)
    const text = assColor(speedometer.textColor, speedometer.opacity * fade.opacity)
    lines.push(dialogue(6, fadedStart, fadedEnd, `{\\p1\\an7\\bord0\\shad0\\pos(0,0)\\c${needle.color}\\alpha${needle.alpha}}${needlePath}`))
    lines.push(
      dialogue(
        7,
        fadedStart,
        fadedEnd,
        `{\\p1\\an7\\bord0\\shad0\\pos(${fmt(pivot.x)},${fmt(pivot.y)})\\c&H221D1A&\\alpha${needle.alpha}}${circlePath(Math.max(5, frame.width * 0.036))}`
      )
    )
    lines.push(
      dialogue(
        7,
        fadedStart,
        fadedEnd,
        `{\\p1\\an7\\bord0\\shad0\\pos(${fmt(pivot.x)},${fmt(pivot.y)})\\c${needle.color}\\alpha${needle.alpha}}${circlePath(Math.max(3, frame.width * 0.018))}`
      )
    )

    if (speedometer.textEnabled) {
      const textLines = speedometerTextLines(bpm, approximate, hold, speedometer.tpsEnabled)
      const lineHeight = fontSize * 0.9
      const firstY = textY - ((textLines.length - 1) * lineHeight) / 2
      textLines.forEach((line, index) => {
        lines.push(
          dialogue(
            7,
            fadedStart,
            fadedEnd,
            `{\\an5\\fs${fmt(fontSize)}\\b1\\bord${fmt(Math.max(2, fontSize * 0.12))}\\3c&H000000&\\c${text.color}\\alpha${text.alpha}\\pos(${fmt(frame.x + frame.width / 2)},${fmt(firstY + index * lineHeight)})}${line}`
          )
        )
      })
    }
  }
}

function speedometerTextLines(bpm: number, approximate: boolean, hold: boolean, tpsEnabled: boolean): string[] {
  if (hold) return ['HOLD!']
  if (tpsEnabled && approximate) return ['follow', 'patten']
  if (tpsEnabled) return [`${formatTps(bpm)} TPS`]
  return [`${approximate ? '~' : ''}${Math.round(bpm)} BPM`]
}

function formatTps(bpm: number): string {
  const rounded = Math.round((bpm / 60) * 2) / 2
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

function heldSpeedometerStart(held: HeldKeyframe): number {
  return Math.max(0, held.start)
}

function heldSpeedometerEnd(held: HeldKeyframe, duration: number): number {
  const end = held.start + Math.max(0.1, held.durationSeconds)
  return duration > 0 ? Math.min(duration, end) : end
}

function speedometerFrame(width: number, height: number, settings: OverlaySettings): { x: number; y: number; width: number; height: number } {
  const gaugeWidth = Math.max(90, Math.min(width, height) * settings.speedometer.sizePercent)
  const gaugeHeight = gaugeWidth * (1024 / 1536)
  const margin = Math.max(5, Math.min(width, height) * 0.013)
  const right = settings.speedometer.corner.endsWith('right')
  const bottom = settings.speedometer.corner.startsWith('bottom')
  return {
    x: right ? width - margin - gaugeWidth : margin,
    y: bottom ? height - margin - gaugeHeight : margin,
    width: gaugeWidth,
    height: gaugeHeight
  }
}

function speedometerPivot(frame: { x: number; y: number; width: number; height: number }, upsideDown: boolean): { x: number; y: number } {
  return {
    x: frame.x + frame.width * 0.5,
    y: frame.y + frame.height * (upsideDown ? 0.22 : 0.79)
  }
}

function speedometerNeedleAngle(progress: number, upsideDown: boolean): number {
  const start = upsideDown ? 155 : 205
  const end = upsideDown ? 25 : 335
  return lerp(start, end, clamp(progress, 0, 1)) * (Math.PI / 180)
}

function dialogue(layer: number, start: number, end: number, text: string): string {
  return `Dialogue: ${layer},${assTime(start)},${assTime(Math.max(start + 0.01, end))},Default,,0,0,0,,${text}`
}

function rectPath(width: number, height: number): string {
  return `m 0 0 l ${fmt(width)} 0 l ${fmt(width)} ${fmt(height)} l 0 ${fmt(height)}`
}

function shapePath(shape: BeatShape, radius: number, direction: ShapeDirection): string {
  if (shape === 'square') return squarePath(radius)
  if (shape === 'diamond') return polygonPath([
    [0, -radius],
    [radius, 0],
    [0, radius],
    [-radius, 0]
  ])
  if (shape === 'triangle') {
    if (direction === 'left' || direction === 'right') {
      const sign = direction === 'left' ? -1 : 1
      return polygonPath([
        [sign * radius, 0],
        [-sign * radius * 0.72, -radius * 0.92],
        [-sign * radius * 0.72, radius * 0.92]
      ])
    }
    const sign = direction === 'up' ? -1 : 1
    return polygonPath([
      [0, sign * radius],
      [-radius * 0.92, -sign * radius * 0.72],
      [radius * 0.92, -sign * radius * 0.72]
    ])
  }
  if (shape === 'star') return starPath(radius)
  if (shape === 'heart') return heartPath(radius)
  return circlePath(radius)
}

function shapeDirection(settings: OverlaySettings): ShapeDirection {
  if (settings.bar.vertical) return settings.arrow.inverted ? 'left' : 'right'
  return settings.arrow.inverted ? 'up' : 'down'
}

function squarePath(radius: number): string {
  const r = Math.max(1, radius)
  return polygonPath([
    [-r, -r],
    [r, -r],
    [r, r],
    [-r, r]
  ])
}

function polygonPath(points: Array<[number, number]>): string {
  const [first, ...rest] = points
  return [`m ${fmt(first[0])} ${fmt(first[1])}`, ...rest.map(([x, y]) => `l ${fmt(x)} ${fmt(y)}`)].join(' ')
}

function starPath(radius: number): string {
  const points: Array<[number, number]> = []
  const r = Math.max(1, radius)
  const inner = r * 0.46
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5
    const size = i % 2 === 0 ? r : inner
    points.push([Math.cos(angle) * size, Math.sin(angle) * size])
  }
  return polygonPath(points)
}

function heartPath(radius: number): string {
  const scale = Math.max(1, radius) / 32
  return [
    `m 0 ${fmt(22 * scale)}`,
    `b ${fmt(-42 * scale)} ${fmt(-6 * scale)} ${fmt(-28 * scale)} ${fmt(-34 * scale)} 0 ${fmt(-14 * scale)}`,
    `b ${fmt(28 * scale)} ${fmt(-34 * scale)} ${fmt(42 * scale)} ${fmt(-6 * scale)} 0 ${fmt(22 * scale)}`
  ].join(' ')
}

function circlePath(radius: number): string {
  const r = Math.max(1, radius)
  const k = r * 0.5522847498
  return [
    `m 0 ${fmt(-r)}`,
    `b ${fmt(k)} ${fmt(-r)} ${fmt(r)} ${fmt(-k)} ${fmt(r)} 0`,
    `b ${fmt(r)} ${fmt(k)} ${fmt(k)} ${fmt(r)} 0 ${fmt(r)}`,
    `b ${fmt(-k)} ${fmt(r)} ${fmt(-r)} ${fmt(k)} ${fmt(-r)} 0`,
    `b ${fmt(-r)} ${fmt(-k)} ${fmt(-k)} ${fmt(-r)} 0 ${fmt(-r)}`
  ].join(' ')
}

function assColor(hex: string, opacity: number): Rgba {
  const normalized = hex.replace('#', '')
  const r = Number.parseInt(normalized.slice(0, 2), 16)
  const g = Number.parseInt(normalized.slice(2, 4), 16)
  const b = Number.parseInt(normalized.slice(4, 6), 16)
  const alpha = Math.round((1 - clamp(opacity, 0, 1)) * 255)
  return {
    color: `&H${byteHex(b)}${byteHex(g)}${byteHex(r)}&`,
    alpha: `&H${byteHex(alpha)}&`
  }
}

function overlayFadeSegments(duration: number, settings: OverlaySettings): Array<{ start: number; end: number; opacity: number }> {
  const safeDuration = Math.max(0, duration)
  const fade = speedometerFadeSettings(settings.speedometer, settings.fade)
  const boundaries = new Set<number>([0, safeDuration])
  const segmentCount = 12

  if (fade.fadeInEnabled) {
    const start = clamp(fade.fadeInDelaySeconds, 0, safeDuration)
    const fadeDuration = Math.max(0, fade.fadeInDurationSeconds)
    const end = clamp(start + fadeDuration, 0, safeDuration)
    boundaries.add(start)
    boundaries.add(end)
    if (end > start) {
      for (let i = 1; i < segmentCount; i += 1) {
        boundaries.add(start + ((end - start) * i) / segmentCount)
      }
    }
  }

  if (fade.fadeOutEnabled) {
    const start = clamp(safeDuration - Math.max(0, fade.fadeOutBeforeEndSeconds), 0, safeDuration)
    const fadeDuration = Math.max(0, fade.fadeOutDurationSeconds)
    const end = clamp(start + fadeDuration, 0, safeDuration)
    boundaries.add(start)
    boundaries.add(end)
    if (end > start) {
      for (let i = 1; i < segmentCount; i += 1) {
        boundaries.add(start + ((end - start) * i) / segmentCount)
      }
    }
  }

  const times = [...boundaries].sort((a, b) => a - b)
  const segments: Array<{ start: number; end: number; opacity: number }> = []
  for (let i = 0; i < times.length - 1; i += 1) {
    const start = times[i]
    const end = times[i + 1]
    if (end <= start) continue
    const opacity = overlayFadeOpacity((start + end) / 2, safeDuration, fade)
    if (opacity > 0) segments.push({ start, end, opacity })
  }

  return segments.length > 0 ? segments : [{ start: 0, end: safeDuration, opacity: 1 }]
}

function assTime(seconds: number): string {
  const safe = Math.max(0, seconds)
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const wholeSeconds = Math.floor(safe % 60)
  const centiseconds = Math.floor((safe - Math.floor(safe)) * 100)
  return `${hours}:${pad(minutes)}:${pad(wholeSeconds)}.${pad(centiseconds)}`
}

function byteHex(value: number): string {
  return clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0').toUpperCase()
}

function pad(value: number): string {
  return Math.floor(value).toString().padStart(2, '0')
}

function escapeAssText(text: string): string {
  return text.replace(/[{}]/g, '').replace(/\r?\n/g, ' ')
}

function fmt(value: number): string {
  return Number(value.toFixed(2)).toString()
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}
