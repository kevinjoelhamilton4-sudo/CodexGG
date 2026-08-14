export type EasingName = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out'

export type AudioMode = 'copy' | 'aac'
export type BeatVisualMode = 'circle' | 'image'
export type BeatShape = 'circle' | 'square' | 'diamond' | 'star' | 'triangle' | 'heart'
export type SpeedometerCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
export type CountdownFont = 'arial' | 'impact' | 'georgia' | 'trebuchet' | 'garamond' | 'brush' | 'copperplate' | 'mono'
export type CountdownTextStyle = 'regular' | 'bold' | 'italic' | 'bold-italic' | 'outline' | 'shadow' | 'glow'
export type CountdownAnimation = 'none' | 'fade' | 'stomp' | 'rise' | 'spin' | 'neon' | 'elastic'
export type CountdownEndTextAnimation = 'none' | 'rapid-blink' | 'grow-fade' | 'pulse-vanish'

export interface TempoSegment {
  id: string
  start: number
  bpm: number
  patternId?: string
  patternHit?: boolean
}

export interface PatternBlock {
  id: string
  start: number
  pattern: string
  stepSeconds: number
  repeats: number
  bpm: number
}

export interface PatternPreset {
  id: string
  name: string
  pattern: string
  stepSeconds: number
  repeats: number
  bpm: number
}

export interface HeldKeyframe {
  id: string
  start: number
  durationSeconds: number
  lookaheadSeconds: number
  trailColor: string
}

export interface BarSettings {
  yPercent: number
  heightPercent: number
  widthPercent: number
  opacity: number
  color: string
  vertical: boolean
}

export interface ArrowSettings {
  sizePercent: number
  color: string
  yOffsetPercent: number
  inverted: boolean
}

export interface CircleSettings {
  mode: BeatVisualMode
  shape: BeatShape
  radiusPercent: number
  color: string
  opacity: number
  outlineEnabled: boolean
  outlineColor: string
  outlineThicknessPercent: number
  glowColor: string
  glowIntensity: number
  pulseScale: number
  pulseDuration: number
  invertSpawn: boolean
  imagePath?: string
  imageUrl?: string
  imageFitPercent: number
}

export interface TimingSettings {
  lookaheadSeconds: number
  beatOffsetSeconds: number
  easing: EasingName
}

export interface FadeSettings {
  fadeInEnabled: boolean
  fadeInDelaySeconds: number
  fadeInDurationSeconds: number
  fadeOutEnabled: boolean
  fadeOutBeforeEndSeconds: number
  fadeOutDurationSeconds: number
}

export interface CountdownSettings {
  enabled: boolean
  startSeconds: number
  durationSeconds: number
  finalText: string
  finalTextDurationSeconds: number
  finalTextAnimation: CountdownEndTextAnimation
  font: CountdownFont
  textStyle: CountdownTextStyle
  color: string
  sizePercent: number
  yPercent: number
  animation: CountdownAnimation
}

export interface SpeedometerSettings {
  enabled: boolean
  corner: SpeedometerCorner
  upsideDown: boolean
  sizePercent: number
  opacity: number
  followMetronomeFade: boolean
  fadeInEnabled: boolean
  fadeInDelaySeconds: number
  fadeInDurationSeconds: number
  fadeOutEnabled: boolean
  fadeOutBeforeEndSeconds: number
  fadeOutDurationSeconds: number
  ignoreFramesUnderSeconds: number
  needleColor: string
  textEnabled: boolean
  tpsEnabled: boolean
  textColor: string
}

export interface OverlaySettings {
  bar: BarSettings
  arrow: ArrowSettings
  circle: CircleSettings
  timing: TimingSettings
  fade: FadeSettings
  countdown: CountdownSettings
  speedometer: SpeedometerSettings
}

export interface ExportSettings {
  crf: number
  fps: number
  audioMode: AudioMode
  outputPath?: string
}

export interface ProjectState {
  videoPath?: string
  videoUrl?: string
  duration: number
  videoWidth?: number
  videoHeight?: number
  tempoSegments: TempoSegment[]
  patternBlocks: PatternBlock[]
  heldKeyframes: HeldKeyframe[]
  overlaySettings: OverlaySettings
  exportSettings: ExportSettings
}

export interface FfmpegSettings {
  ffmpegPath?: string
  ffprobePath?: string
}

export interface AppPreferences {
  startWithZeroBpm: boolean
}

export interface AppSettings {
  ffmpeg: FfmpegSettings
  preferences: AppPreferences
  patternPresets: PatternPreset[]
}

export interface VideoFileSelection {
  path: string
  url: string
  name: string
}

export interface VideoProbe {
  width: number
  height: number
  duration: number
  fps: number
  hasAudio: boolean
}

export interface ExportRequest {
  project: ProjectState
}

export interface ExportResult {
  canceled: boolean
  outputPath?: string
}

export interface ExportProgress {
  phase: 'idle' | 'probing' | 'rendering' | 'done' | 'error'
  percent: number
  seconds?: number
  message?: string
  outputPath?: string
}

export const defaultOverlaySettings: OverlaySettings = {
  bar: {
    yPercent: 0.76,
    heightPercent: 0.075,
    widthPercent: 1,
    opacity: 0.46,
    color: '#5d5757',
    vertical: false
  },
  arrow: {
    sizePercent: 0.045,
    color: '#020816',
    yOffsetPercent: 0.01,
    inverted: false
  },
  circle: {
    mode: 'circle',
    shape: 'circle',
    radiusPercent: 0.032,
    color: '#12b8ea',
    opacity: 1,
    outlineEnabled: false,
    outlineColor: '#000000',
    outlineThicknessPercent: 0.004,
    glowColor: '#e9fbff',
    glowIntensity: 0.8,
    pulseScale: 1.38,
    pulseDuration: 0.18,
    invertSpawn: false,
    imageFitPercent: 0.9
  },
  timing: {
    lookaheadSeconds: 2,
    beatOffsetSeconds: 0,
    easing: 'linear'
  },
  fade: {
    fadeInEnabled: false,
    fadeInDelaySeconds: 0,
    fadeInDurationSeconds: 1,
    fadeOutEnabled: false,
    fadeOutBeforeEndSeconds: 2,
    fadeOutDurationSeconds: 1
  },
  countdown: {
    enabled: false,
    startSeconds: 0,
    durationSeconds: 4,
    finalText: 'Go',
    finalTextDurationSeconds: 2,
    finalTextAnimation: 'none',
    font: 'impact',
    textStyle: 'shadow',
    color: '#ffffff',
    sizePercent: 0.16,
    yPercent: 0.4,
    animation: 'none'
  },
  speedometer: {
    enabled: false,
    corner: 'top-right',
    upsideDown: false,
    sizePercent: 0.3,
    opacity: 0.92,
    followMetronomeFade: false,
    fadeInEnabled: false,
    fadeInDelaySeconds: 0,
    fadeInDurationSeconds: 1,
    fadeOutEnabled: false,
    fadeOutBeforeEndSeconds: 2,
    fadeOutDurationSeconds: 1,
    ignoreFramesUnderSeconds: 0,
    needleColor: '#ffffff',
    textEnabled: true,
    tpsEnabled: false,
    textColor: '#ffffff'
  }
}

export const defaultExportSettings: ExportSettings = {
  crf: 20,
  fps: 60,
  audioMode: 'copy'
}
