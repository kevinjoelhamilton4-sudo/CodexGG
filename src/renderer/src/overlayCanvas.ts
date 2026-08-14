import { clamp, easeValue, generateBeats, overlayFadeOpacity, speedometerFadeOpacity, speedometerTempoAt } from '../../shared/beatScheduler'
import { activeCountdownCue, countdownFontFamily } from '../../shared/countdown'
import { activePatternBlockAt, patternBlockAverageBpm } from '../../shared/patterns'
import type { BeatShape, HeldKeyframe, OverlaySettings, PatternBlock, TempoSegment } from '../../shared/types'
import speedometerFaceUrl from './assets/speedometer-face.png'
import speedometerFaceUpsideDownUrl from './assets/speedometer-face-upside-down.png'

const imageCache = new Map<string, HTMLImageElement>()
type ShapeDirection = 'up' | 'down' | 'left' | 'right'
const speedometerSmoothSeconds = 0.09
let speedometerNeedleState: { bpm: number; lastWallTime: number; lastMediaTime: number } | null = null

export function drawOverlayCanvas(
  canvas: HTMLCanvasElement,
  currentTime: number,
  duration: number,
  tempoSegments: TempoSegment[],
  patternBlocks: PatternBlock[],
  heldKeyframes: HeldKeyframe[],
  settings: OverlaySettings
): void {
  const rect = canvas.getBoundingClientRect()
  const scale = window.devicePixelRatio || 1
  const width = Math.max(1, Math.floor(rect.width * scale))
  const height = Math.max(1, Math.floor(rect.height * scale))

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.clearRect(0, 0, width, height)
  const fadeOpacity = overlayFadeOpacity(currentTime, duration, settings.fade)

  const metrics = overlayMetrics(width, height, settings)
  if (fadeOpacity > 0) {
    drawBar(ctx, metrics, settings, fadeOpacity)
    drawHeldKeyframes(ctx, currentTime, duration, heldKeyframes, metrics, settings, fadeOpacity)
    drawBeats(ctx, currentTime, duration, tempoSegments, metrics, settings, fadeOpacity)
    drawArrow(ctx, metrics, settings, fadeOpacity)
  }
  drawSpeedometer(ctx, width, height, currentTime, duration, tempoSegments, patternBlocks, heldKeyframes, settings)
  drawCountdown(ctx, currentTime, metrics, settings, 1)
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
  const imageHeight = barThickness * settings.circle.imageFitPercent
  const spawnOffset = Math.max(circleRadius * 2, imageHeight)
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
    imageHeight,
    startX,
    startY
  }
}

function drawBar(
  ctx: CanvasRenderingContext2D,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  fadeOpacity: number
): void {
  ctx.save()
  ctx.globalAlpha = settings.bar.opacity * fadeOpacity
  ctx.fillStyle = settings.bar.color
  ctx.fillRect(metrics.barX, metrics.barY, metrics.barWidth, metrics.barHeight)
  ctx.restore()
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  fadeOpacity: number
): void {
  const size = metrics.arrowSize
  const half = size * 0.72
  ctx.save()
  ctx.globalAlpha = fadeOpacity
  ctx.fillStyle = settings.arrow.color
  ctx.beginPath()
  if (metrics.vertical && settings.arrow.inverted) {
    ctx.moveTo(metrics.arrowTipX, metrics.centerY)
    ctx.lineTo(metrics.arrowTipX - size, metrics.centerY - half)
    ctx.lineTo(metrics.arrowTipX - size, metrics.centerY + half)
  } else if (metrics.vertical) {
    ctx.moveTo(metrics.arrowTipX, metrics.centerY)
    ctx.lineTo(metrics.arrowTipX + size, metrics.centerY - half)
    ctx.lineTo(metrics.arrowTipX + size, metrics.centerY + half)
  } else if (settings.arrow.inverted) {
    ctx.moveTo(metrics.centerX, metrics.arrowTipY)
    ctx.lineTo(metrics.centerX - half, metrics.arrowTipY - size)
    ctx.lineTo(metrics.centerX + half, metrics.arrowTipY - size)
  } else {
    ctx.moveTo(metrics.centerX, metrics.arrowTipY)
    ctx.lineTo(metrics.centerX - half, metrics.arrowTipY + size)
    ctx.lineTo(metrics.centerX + half, metrics.arrowTipY + size)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawBeats(
  ctx: CanvasRenderingContext2D,
  currentTime: number,
  duration: number,
  tempoSegments: TempoSegment[],
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  fadeOpacity: number
): void {
  const lookahead = Math.max(0.05, settings.timing.lookaheadSeconds)
  const pulseDuration = Math.max(0.04, settings.circle.pulseDuration)
  const beats = generateBeats(tempoSegments, duration, settings.timing)
  const beatImage = settings.circle.mode === 'image' && settings.circle.imageUrl ? getBeatImage(settings.circle.imageUrl) : null

  for (const beat of beats) {
    const appearTime = beat.hitTime - lookahead
    const pulseEnd = beat.hitTime + pulseDuration
    if (currentTime < appearTime || currentTime > pulseEnd) continue

    if (currentTime <= beat.hitTime) {
      const progress = clamp((currentTime - appearTime) / lookahead, 0, 1)
      const eased = easeValue(settings.timing.easing, progress)
      const x = lerp(metrics.startX, metrics.centerX, eased)
      const y = metrics.vertical ? lerp(metrics.startY, metrics.centerY, eased) : metrics.centerY
      const drawX = metrics.vertical ? metrics.centerX : x
      if (beatImage?.complete && beatImage.naturalWidth > 0) {
        drawBeatImage(ctx, beatImage, drawX, y, metrics.imageHeight, settings.circle.opacity * fadeOpacity)
      } else if (settings.circle.mode === 'circle') {
        drawShape(ctx, drawX, y, metrics.circleRadius, settings.circle.color, settings.circle.opacity * fadeOpacity, settings, metrics)
      }
      continue
    }

    const pulse = clamp((currentTime - beat.hitTime) / pulseDuration, 0, 1)
    const expandPoint = 0.38
    const scale =
      pulse < expandPoint
        ? lerp(1, settings.circle.pulseScale, easeValue('ease-out', pulse / expandPoint))
        : lerp(settings.circle.pulseScale, 0.15, easeValue('ease-in', (pulse - expandPoint) / (1 - expandPoint)))
    const opacity = settings.circle.opacity * (1 - easeValue('ease-in', pulse))
    const glowOpacity = clamp(settings.circle.glowIntensity * (1 - pulse), 0, 1)
    if (beatImage?.complete && beatImage.naturalWidth > 0) {
      drawBeatImage(ctx, beatImage, metrics.centerX, metrics.centerY, metrics.imageHeight * scale, opacity * fadeOpacity)
    } else if (settings.circle.mode === 'circle') {
      drawShape(ctx, metrics.centerX, metrics.centerY, metrics.circleRadius * scale * 1.85, settings.circle.glowColor, glowOpacity * fadeOpacity, settings)
      drawShape(ctx, metrics.centerX, metrics.centerY, metrics.circleRadius * scale, settings.circle.color, opacity * fadeOpacity, settings, metrics)
    }
  }
}

function drawHeldKeyframes(
  ctx: CanvasRenderingContext2D,
  currentTime: number,
  duration: number,
  heldKeyframes: HeldKeyframe[],
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  fadeOpacity: number
): void {
  const beatImage = settings.circle.mode === 'image' && settings.circle.imageUrl ? getBeatImage(settings.circle.imageUrl) : null
  for (const held of heldKeyframes) {
    const holdDuration = Math.max(0.1, held.durationSeconds)
    const lookahead = Math.max(0.1, held.lookaheadSeconds || held.durationSeconds)
    const hit = clamp(held.start, 0, duration)
    const travelStart = Math.max(0, hit - lookahead)
    const travelDuration = Math.max(0.001, hit - travelStart)
    const fizzleDuration = Math.max(0.1, holdDuration)
    const fizzleEnd = Math.min(duration, hit + fizzleDuration)
    const heldFraction = clamp(holdDuration / lookahead, 0.02, 1)
    if (currentTime < travelStart || currentTime > fizzleEnd) continue

    if (currentTime <= hit) {
      const progress = hit <= travelStart ? 1 : clamp((currentTime - travelStart) / travelDuration, 0, 1)
      const eased = easeValue(settings.timing.easing, progress)
      const point = heldPoint(metrics, eased)
      const trailColor = settings.circle.mode === 'image' ? held.trailColor : settings.circle.color
      drawHeldTrailRect(ctx, metrics, settings, trailColor, Math.max(0, eased - heldFraction), eased, fadeOpacity, 0)
      if (beatImage?.complete && beatImage.naturalWidth > 0) {
        drawBeatImage(ctx, beatImage, point.x, point.y, metrics.imageHeight, settings.circle.opacity * fadeOpacity)
      } else {
        drawShape(ctx, point.x, point.y, metrics.circleRadius, settings.circle.color, settings.circle.opacity * fadeOpacity, settings, metrics)
      }
      continue
    }

    const fizzle = clamp((currentTime - hit) / fizzleDuration, 0, 1)
    const trailColor = settings.circle.mode === 'image' ? held.trailColor : settings.circle.color
    drawHeldTrailRect(ctx, metrics, settings, trailColor, lerp(Math.max(0, 1 - heldFraction), 1, fizzle), 1, fadeOpacity, fizzle)
    drawHeldHitPulse(ctx, currentTime - hit, beatImage, metrics, settings, fadeOpacity)
  }
}

function heldPoint(metrics: ReturnType<typeof overlayMetrics>, progress: number): { x: number; y: number } {
  const x = metrics.vertical ? metrics.centerX : lerp(metrics.startX, metrics.centerX, progress)
  const y = metrics.vertical ? lerp(metrics.startY, metrics.centerY, progress) : metrics.centerY
  return { x, y }
}

function drawHeldTrailRect(
  ctx: CanvasRenderingContext2D,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  color: string,
  startProgress: number,
  endProgress: number,
  fadeOpacity: number,
  dissolve: number
): void {
  const start = heldPoint(metrics, clamp(startProgress, 0, 1))
  const end = heldPoint(metrics, clamp(endProgress, 0, 1))
  const safeDissolve = clamp(dissolve, 0, 1)
  const thickness = Math.max(3, metrics.circleRadius * 1.08)
  const opacity = settings.circle.opacity * fadeOpacity * lerp(0.72, 0.42, safeDissolve)
  if (opacity <= 0) return

  ctx.save()
  ctx.globalAlpha = opacity
  ctx.fillStyle = color
  if (metrics.vertical) {
    const y1 = Math.min(start.y, end.y)
    const y2 = Math.max(start.y, end.y)
    ctx.fillRect(metrics.centerX - thickness / 2, y1, thickness, Math.max(1, y2 - y1))
  } else {
    const x1 = Math.min(start.x, end.x)
    const x2 = Math.max(start.x, end.x)
    ctx.fillRect(x1, metrics.centerY - thickness / 2, Math.max(1, x2 - x1), thickness)
  }
  ctx.restore()

  if (dissolve > 0) drawHeldSizzle(ctx, metrics, settings, color, safeDissolve, fadeOpacity)
}

function drawHeldSizzle(
  ctx: CanvasRenderingContext2D,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  color: string,
  progress: number,
  fadeOpacity: number
): void {
  const particles = 34
  const grinderPulse = 0.55 + Math.sin(progress * Math.PI * 18) * 0.25
  ctx.save()
  ctx.globalAlpha = clamp(settings.circle.opacity * fadeOpacity * (1 - progress) * 0.7, 0, 1)
  ctx.fillStyle = color
  if (metrics.vertical) {
    ctx.fillRect(metrics.centerX - metrics.circleRadius * 0.92, metrics.centerY - metrics.circleRadius * 0.22, metrics.circleRadius * 1.84, metrics.circleRadius * 0.44)
  } else {
    ctx.fillRect(metrics.centerX - metrics.circleRadius * 0.22, metrics.centerY - metrics.circleRadius * 0.92, metrics.circleRadius * 0.44, metrics.circleRadius * 1.84)
  }
  ctx.restore()

  for (let i = 0; i < particles; i += 1) {
    const angle = (i / particles) * Math.PI * 2 + Math.sin(i * 1.9 + progress * 24) * 0.45
    const burst = metrics.circleRadius * (0.24 + grinderPulse + ((i * 17) % 11) / 18) * (1 - progress * 0.55)
    const feedPull = metrics.vertical ? { x: 0, y: -metrics.circleRadius * progress * 0.8 } : { x: -metrics.circleRadius * progress * 0.8, y: 0 }
    const x = metrics.centerX + Math.cos(angle) * burst + feedPull.x
    const y = metrics.centerY + Math.sin(angle) * burst + feedPull.y
    const size = Math.max(1, metrics.circleRadius * (0.16 + ((i * 7) % 6) / 22) * (1 - progress * 0.78))
    const opacity = settings.circle.opacity * fadeOpacity * (1 - progress) * (0.42 + ((i * 11) % 9) / 12)
    ctx.save()
    ctx.globalAlpha = clamp(opacity, 0, 1)
    ctx.fillStyle = i % 4 === 0 ? '#fff4a8' : color
    ctx.translate(x, y)
    ctx.rotate(angle + progress * Math.PI * 6)
    ctx.fillRect(-size / 2, -size / 2, size * (i % 3 === 0 ? 1.8 : 1), size)
    ctx.restore()
  }
}

function drawHeldHitPulse(
  ctx: CanvasRenderingContext2D,
  elapsed: number,
  beatImage: HTMLImageElement | null,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  fadeOpacity: number
): void {
  const pulseDuration = Math.max(0.04, settings.circle.pulseDuration)
  if (elapsed < 0 || elapsed > pulseDuration) return
  const pulse = clamp(elapsed / pulseDuration, 0, 1)
  const expandPoint = 0.38
  const scale =
    pulse < expandPoint
      ? lerp(1, settings.circle.pulseScale, easeValue('ease-out', pulse / expandPoint))
      : lerp(settings.circle.pulseScale, 0.15, easeValue('ease-in', (pulse - expandPoint) / (1 - expandPoint)))
  const opacity = settings.circle.opacity * (1 - easeValue('ease-in', pulse)) * fadeOpacity
  const glowOpacity = clamp(settings.circle.glowIntensity * (1 - pulse) * fadeOpacity, 0, 1)
  if (beatImage?.complete && beatImage.naturalWidth > 0) {
    drawBeatImage(ctx, beatImage, metrics.centerX, metrics.centerY, metrics.imageHeight * scale, opacity)
  } else {
    drawShape(ctx, metrics.centerX, metrics.centerY, metrics.circleRadius * scale * 1.85, settings.circle.glowColor, glowOpacity, settings)
    drawShape(ctx, metrics.centerX, metrics.centerY, metrics.circleRadius * scale, settings.circle.color, opacity, settings, metrics)
  }
}

function drawSpeedometer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number,
  duration: number,
  tempoSegments: TempoSegment[],
  patternBlocks: PatternBlock[],
  heldKeyframes: HeldKeyframe[],
  settings: OverlaySettings
): void {
  const speedometer = settings.speedometer
  if (!speedometer.enabled) return

  const frame = speedometerFrame(width, height, settings)
  const image = getBeatImage(speedometer.upsideDown ? speedometerFaceUpsideDownUrl : speedometerFaceUrl)
  const fadeOpacity = speedometerFadeOpacity(currentTime, duration, speedometer, settings.fade)
  const opacity = clamp(speedometer.opacity * fadeOpacity, 0, 1)
  if (opacity <= 0) return
  const activePattern = activePatternBlockAt(patternBlocks, duration, currentTime)
  const heldActive = heldKeyframes.some((held) => currentTime >= held.start && currentTime <= heldSpeedometerEnd(held, duration))
  const targetBpm = activePattern
    ? patternBlockAverageBpm(activePattern)
    : clamp(speedometerTempoAt(tempoSegments, duration, currentTime, speedometer.ignoreFramesUnderSeconds).bpm, 0, 640)
  const bpm = speedometerSmoothedBpm(targetBpm, currentTime, heldActive)
  const progress = bpm / 640
  const angle = speedometerNeedleAngle(progress, speedometer.upsideDown)
  const pivot = speedometerPivot(frame, speedometer.upsideDown)
  const needleLength = frame.width * 0.31
  const tipX = pivot.x + Math.cos(angle) * needleLength
  const tipY = pivot.y + Math.sin(angle) * needleLength
  const baseWidth = Math.max(5, frame.width * 0.028)
  const leftAngle = angle + Math.PI / 2
  const rightAngle = angle - Math.PI / 2

  ctx.save()
  ctx.globalAlpha = opacity
  if (image.complete && image.naturalWidth > 0) {
    ctx.drawImage(image, frame.x, frame.y, frame.width, frame.height)
  }

  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
  ctx.shadowBlur = Math.max(4, frame.width * 0.025)
  ctx.fillStyle = speedometer.needleColor
  ctx.beginPath()
  ctx.moveTo(tipX, tipY)
  ctx.lineTo(pivot.x + Math.cos(leftAngle) * baseWidth, pivot.y + Math.sin(leftAngle) * baseWidth)
  ctx.lineTo(pivot.x + Math.cos(angle + Math.PI) * frame.width * 0.055, pivot.y + Math.sin(angle + Math.PI) * frame.width * 0.055)
  ctx.lineTo(pivot.x + Math.cos(rightAngle) * baseWidth, pivot.y + Math.sin(rightAngle) * baseWidth)
  ctx.closePath()
  ctx.fill()

  ctx.shadowBlur = 0
  ctx.fillStyle = '#1a1d22'
  ctx.beginPath()
  ctx.arc(pivot.x, pivot.y, Math.max(5, frame.width * 0.036), 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = speedometer.needleColor
  ctx.beginPath()
  ctx.arc(pivot.x, pivot.y, Math.max(3, frame.width * 0.018), 0, Math.PI * 2)
  ctx.fill()

  if (speedometer.textEnabled) {
    const fontSize = Math.max(11, frame.width * 0.105)
    ctx.font = `800 ${fontSize}px Arial, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = Math.max(3, fontSize * 0.12)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)'
    ctx.fillStyle = speedometer.textColor
    const textY = speedometer.upsideDown ? frame.y + frame.height * 0.32 : frame.y + frame.height * 0.75
    const labels = speedometerTextLines(bpm, Boolean(activePattern), heldActive, speedometer.tpsEnabled)
    drawSpeedometerText(ctx, labels, frame.x + frame.width / 2, textY, fontSize)
  }

  ctx.restore()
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

function heldSpeedometerStart(held: HeldKeyframe): number {
  return Math.max(0, held.start)
}

function heldSpeedometerEnd(held: HeldKeyframe, duration: number): number {
  const end = held.start + Math.max(0.1, held.durationSeconds)
  return duration > 0 ? Math.min(duration, end) : end
}

function speedometerSmoothedBpm(targetBpm: number, currentTime: number, frozen: boolean): number {
  const wallTime = performance.now()
  if (
    !speedometerNeedleState ||
    Math.abs(currentTime - speedometerNeedleState.lastMediaTime) > 0.5 ||
    !Number.isFinite(speedometerNeedleState.bpm)
  ) {
    speedometerNeedleState = { bpm: targetBpm, lastWallTime: wallTime, lastMediaTime: currentTime }
    return targetBpm
  }

  if (frozen) {
    speedometerNeedleState = { ...speedometerNeedleState, lastWallTime: wallTime, lastMediaTime: currentTime }
    return speedometerNeedleState.bpm
  }

  const elapsed = clamp((wallTime - speedometerNeedleState.lastWallTime) / 1000, 0, 0.12)
  const blend = 1 - Math.exp(-elapsed / speedometerSmoothSeconds)
  const nextBpm = lerp(speedometerNeedleState.bpm, targetBpm, blend)
  speedometerNeedleState = {
    bpm: Math.abs(nextBpm - targetBpm) < 0.05 ? targetBpm : nextBpm,
    lastWallTime: wallTime,
    lastMediaTime: currentTime
  }
  return speedometerNeedleState.bpm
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

function drawSpeedometerText(ctx: CanvasRenderingContext2D, lines: string[], x: number, y: number, fontSize: number): void {
  const lineHeight = fontSize * 0.9
  const firstY = y - ((lines.length - 1) * lineHeight) / 2
  for (let index = 0; index < lines.length; index += 1) {
    const lineY = firstY + index * lineHeight
    ctx.strokeText(lines[index], x, lineY)
    ctx.fillText(lines[index], x, lineY)
  }
}

function getBeatImage(url: string): HTMLImageElement {
  const cached = imageCache.get(url)
  if (cached) return cached

  const image = new Image()
  image.decoding = 'async'
  image.src = url
  imageCache.set(url, image)
  return image
}

function drawBeatImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  centerX: number,
  centerY: number,
  height: number,
  opacity: number
): void {
  const safeHeight = Math.max(1, height)
  const ratio = image.naturalWidth / Math.max(image.naturalHeight, 1)
  const width = safeHeight * ratio
  ctx.save()
  ctx.globalAlpha = clamp(opacity, 0, 1)
  ctx.drawImage(image, centerX - width / 2, centerY - safeHeight / 2, width, safeHeight)
  ctx.restore()
}

function drawShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  opacity: number,
  settings?: OverlaySettings,
  metrics?: ReturnType<typeof overlayMetrics>
): void {
  ctx.save()
  ctx.globalAlpha = clamp(opacity, 0, 1)
  ctx.fillStyle = color
  ctx.beginPath()
  addShapePath(ctx, settings?.circle.shape || 'circle', x, y, Math.max(0.5, radius), shapeDirection(settings))
  ctx.fill()
  if (settings?.circle.outlineEnabled && metrics && metrics.circleOutlineThickness > 0) {
    ctx.lineWidth = Math.max(1, metrics.circleOutlineThickness)
    ctx.strokeStyle = settings.circle.outlineColor
    ctx.stroke()
  }
  ctx.restore()
}

function addShapePath(ctx: CanvasRenderingContext2D, shape: BeatShape, x: number, y: number, radius: number, direction: ShapeDirection): void {
  if (shape === 'circle') {
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    return
  }

  if (shape === 'square') {
    ctx.rect(x - radius, y - radius, radius * 2, radius * 2)
    return
  }

  if (shape === 'diamond') {
    ctx.moveTo(x, y - radius)
    ctx.lineTo(x + radius, y)
    ctx.lineTo(x, y + radius)
    ctx.lineTo(x - radius, y)
    ctx.closePath()
    return
  }

  if (shape === 'triangle') {
    if (direction === 'left' || direction === 'right') {
      const sign = direction === 'left' ? -1 : 1
      ctx.moveTo(x + sign * radius, y)
      ctx.lineTo(x - sign * radius * 0.72, y - radius * 0.92)
      ctx.lineTo(x - sign * radius * 0.72, y + radius * 0.92)
    } else {
      const sign = direction === 'up' ? -1 : 1
      ctx.moveTo(x, y + sign * radius)
      ctx.lineTo(x - radius * 0.92, y - sign * radius * 0.72)
      ctx.lineTo(x + radius * 0.92, y - sign * radius * 0.72)
    }
    ctx.closePath()
    return
  }

  if (shape === 'star') {
    const points = 5
    const inner = radius * 0.46
    for (let i = 0; i < points * 2; i += 1) {
      const angle = -Math.PI / 2 + (i * Math.PI) / points
      const r = i % 2 === 0 ? radius : inner
      const px = x + Math.cos(angle) * r
      const py = y + Math.sin(angle) * r
      if (i === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    return
  }

  const scale = radius / 32
  ctx.moveTo(x, y + 22 * scale)
  ctx.bezierCurveTo(x - 42 * scale, y - 6 * scale, x - 28 * scale, y - 34 * scale, x, y - 14 * scale)
  ctx.bezierCurveTo(x + 28 * scale, y - 34 * scale, x + 42 * scale, y - 6 * scale, x, y + 22 * scale)
  ctx.closePath()
}

function shapeDirection(settings?: OverlaySettings): ShapeDirection {
  if (settings?.bar.vertical) return settings.arrow.inverted ? 'left' : 'right'
  return settings?.arrow.inverted ? 'up' : 'down'
}

function drawCountdown(
  ctx: CanvasRenderingContext2D,
  currentTime: number,
  metrics: ReturnType<typeof overlayMetrics>,
  settings: OverlaySettings,
  fadeOpacity: number
): void {
  const countdown = settings.countdown
  const cue = activeCountdownCue(countdown, currentTime)
  if (!cue) return

  const progress = cue.progress
  let alpha = 1
  let scale = 1
  let yOffset = 0
  let rotation = 0
  let blur = 0
  const cueAnimation = cue.isFinal ? countdown.finalTextAnimation : countdown.animation

  switch (cueAnimation) {
    case 'fade':
      alpha = Math.min(1, progress / 0.18, (1 - progress) / 0.18)
      break
    case 'stomp':
      scale = lerp(1.42, 1, easeValue('ease-out', Math.min(progress / 0.34, 1)))
      break
    case 'rise':
      yOffset = lerp(metrics.height * 0.075, 0, easeValue('ease-out', Math.min(progress / 0.45, 1)))
      alpha = Math.min(1, progress / 0.22)
      break
    case 'spin':
      rotation = lerp(-18, 0, easeValue('ease-out', Math.min(progress / 0.45, 1))) * (Math.PI / 180)
      break
    case 'neon':
      blur = 14 + Math.sin(progress * Math.PI * 4) * 7
      alpha = 0.86 + Math.sin(progress * Math.PI * 5) * 0.14
      break
    case 'elastic':
      scale = 1 + Math.sin(progress * Math.PI * 5) * (1 - progress) * 0.28
      break
    case 'rapid-blink':
      alpha = progress > 0.82 ? 0 : Math.floor(progress * 28) % 2 === 0 ? 1 : 0.16
      break
    case 'grow-fade':
      scale = lerp(1, 2.2, easeValue('ease-out', progress))
      alpha = 1 - easeValue('ease-in', progress)
      break
    case 'pulse-vanish':
      scale = 1 + Math.sin(progress * Math.PI * 8) * 0.16 * (1 - progress)
      alpha = progress > 0.78 ? 1 - easeValue('ease-in', (progress - 0.78) / 0.22) : 1
      break
    case 'none':
    default:
      break
  }

  const fontSize = Math.max(18, metrics.height * countdown.sizePercent)
  const fontFamily = countdownFontFamily(countdown.font)
  const bold = countdown.textStyle === 'bold' || countdown.textStyle === 'bold-italic'
  const italic = countdown.textStyle === 'italic' || countdown.textStyle === 'bold-italic'
  const x = metrics.centerX
  const y = metrics.height * countdown.yPercent + yOffset
  const shadow = countdown.textStyle === 'shadow' || countdown.textStyle === 'glow' || cueAnimation === 'neon'

  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rotation)
  ctx.scale(scale, scale)
  ctx.globalAlpha = clamp(alpha * fadeOpacity, 0, 1)
  ctx.font = `${italic ? 'italic ' : ''}${bold ? '800 ' : '700 '}${fontSize}px "${fontFamily}", Arial, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'

  if (shadow) {
    ctx.shadowColor = countdown.color
    ctx.shadowBlur = countdown.textStyle === 'glow' || cueAnimation === 'neon' ? Math.max(12, blur) : 6
    ctx.shadowOffsetY = countdown.textStyle === 'shadow' ? Math.max(2, fontSize * 0.05) : 0
  }

  if (countdown.textStyle === 'outline' || countdown.textStyle === 'glow') {
    ctx.lineWidth = Math.max(3, fontSize * 0.065)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)'
    ctx.strokeText(cue.text, 0, 0)
  }

  ctx.fillStyle = countdown.color
  ctx.fillText(cue.text, 0, 0)
  ctx.restore()
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}
