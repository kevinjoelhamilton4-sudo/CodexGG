import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSX, MouseEvent as ReactMouseEvent, PointerEvent } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileJson,
  FolderOpen,
  HelpCircle,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  SkipBack,
  Trash2,
  Upload
} from 'lucide-react'
import { activeTempoAt, normalizeTempoSegments } from '../../shared/beatScheduler'
import { expandProjectTempoSegments, parsePatternRuns, patternBlockAverageBpm, patternBlockDuration } from '../../shared/patterns'
import {
  defaultExportSettings,
  defaultOverlaySettings,
  type AppSettings,
  type BeatShape,
  type BeatVisualMode,
  type CountdownAnimation,
  type CountdownEndTextAnimation,
  type CountdownFont,
  type CountdownTextStyle,
  type EasingName,
  type ExportProgress,
  type HeldKeyframe,
  type OverlaySettings,
  type PatternBlock,
  type PatternPreset,
  type ProjectState,
  type SpeedometerCorner,
  type TempoSegment
} from '../../shared/types'
import { drawOverlayCanvas } from './overlayCanvas'
import appIconUrl from './assets/app-icon.png'

const makeId = () => `id-${Math.random().toString(36).slice(2, 10)}`
const BAR_HEIGHT_MAX = 0.45
const barPositionMax = (heightPercent: number) => Math.max(0, 1 - Math.min(BAR_HEIGHT_MAX, Math.max(0, heightPercent)))
type PatternDraftStep = {
  id: string
  steps: number
}
type TempoEditorKind = 'manual' | 'pattern' | 'held'
type TempoEditorDisplay = 'all' | 'single'

const DEFAULT_PATTERN_ROWS: PatternDraftStep[] = [
  { id: 'pattern-row-1', steps: 2 },
  { id: 'pattern-row-2', steps: 4 },
  { id: 'pattern-row-3', steps: 2 }
]
const TEMPO_EDITOR_OPTIONS: Array<{ id: TempoEditorKind; title: string }> = [
  { id: 'manual', title: 'Normal keyframes' },
  { id: 'pattern', title: 'Patterns' },
  { id: 'held', title: 'Held keyframes' }
]
const INSPECTOR_SECTIONS = [
  { id: 'tempo', title: 'Tempo' },
  { id: 'timing', title: 'Timing' },
  { id: 'timer', title: 'Timer' },
  { id: 'speedometer', title: 'Speedometer' },
  { id: 'bar', title: 'Bar' },
  { id: 'fades', title: 'Fades' },
  { id: 'beatVisual', title: 'Beat Visual' },
  { id: 'arrow', title: 'Arrow' },
  { id: 'export', title: 'Export' }
]

const patternFromRows = (rows: PatternDraftStep[]): string =>
  rows
    .map((row) => ({ steps: Math.min(999, Math.max(1, Math.round(row.steps))) }))
    .filter((row) => row.steps > 0)
    .map((row) => `beat:${row.steps}`)
    .join(';')

const rowsFromRuns = (runs: Array<{ kind: 'beat' | 'rest'; steps: number }>): PatternDraftStep[] => {
  const rows: PatternDraftStep[] = []
  for (const run of runs) {
    const steps = Math.min(999, Math.max(1, Math.round(run.steps)))
    if (run.kind === 'beat') {
      rows.push({ id: makeId(), steps })
    } else if (rows.length > 0) {
      const last = rows[rows.length - 1]
      last.steps = Math.min(999, last.steps + steps)
    }
  }
  return rows.length > 0 ? rows : DEFAULT_PATTERN_ROWS.map((row) => ({ ...row, id: makeId() }))
}

const rowsFromPattern = (pattern: string): PatternDraftStep[] => {
  const cleanPattern = pattern.replace(/\s/g, '')

  if (/^(?:(?:beat|rest):\d+)(?:;(?:beat|rest):\d+)*$/i.test(cleanPattern)) {
    return rowsFromRuns(cleanPattern.split(';').map((token) => {
      const [kind, rawSteps] = token.split(':')
      return {
        kind: kind.toLowerCase() === 'beat' ? 'beat' : 'rest',
        steps: Math.min(999, Math.max(1, Number.parseInt(rawSteps || '1', 10) || 1))
      }
    }))
  }

  const tokens = cleanPattern.match(/-|\d+/g) || []
  return rowsFromRuns(tokens.map((token) => ({
    kind: token === '-' ? 'beat' : 'rest',
    steps: token === '-' ? 1 : Math.min(999, Math.max(1, Number.parseInt(token, 10) || 1))
  })))
}

const formatPatternLabel = (pattern: string): string =>
  rowsFromPattern(pattern)
    .map((row) => `Beat (${row.steps} step${row.steps === 1 ? '' : 's'})`)
    .join(', ')

const defaultPatternPresetName = (presets: PatternPreset[]): string => {
  const taken = new Set(presets.map((preset) => preset.name.trim().toLowerCase()))
  let index = 1
  while (taken.has(`pattern ${index}`)) index += 1
  return `Pattern ${index}`
}

const defaultAppSettings = (): AppSettings => ({
  ffmpeg: {},
  preferences: {
    startWithZeroBpm: false
  },
  patternPresets: []
})

const cloneOverlayDefaults = (): OverlaySettings => ({
  bar: { ...defaultOverlaySettings.bar },
  arrow: { ...defaultOverlaySettings.arrow },
  circle: { ...defaultOverlaySettings.circle },
  timing: { ...defaultOverlaySettings.timing },
  fade: { ...defaultOverlaySettings.fade },
  countdown: { ...defaultOverlaySettings.countdown },
  speedometer: { ...defaultOverlaySettings.speedometer }
})

const defaultProject = (): ProjectState => ({
  duration: 0,
  tempoSegments: [{ id: 'tempo-0', start: 0, bpm: 120 }],
  patternBlocks: [],
  heldKeyframes: [],
  overlaySettings: cloneOverlayDefaults(),
  exportSettings: { ...defaultExportSettings }
})

const withProjectDefaults = (project: Partial<ProjectState>): ProjectState => {
  const defaults = defaultProject()
  const overlay = project.overlaySettings

  return {
    ...defaults,
    ...project,
    duration: Number.isFinite(project.duration) ? Number(project.duration) : 0,
    tempoSegments: normalizeTempoSegments(project.tempoSegments || defaults.tempoSegments),
    patternBlocks: project.patternBlocks || defaults.patternBlocks,
    heldKeyframes: (project.heldKeyframes || defaults.heldKeyframes).map((held) => ({
      ...held,
      durationSeconds: Math.max(0.1, held.durationSeconds || 1.5),
      lookaheadSeconds: Math.max(0.1, held.lookaheadSeconds || held.durationSeconds || 1.5)
    })),
    overlaySettings: {
      bar: { ...defaults.overlaySettings.bar, ...overlay?.bar },
      arrow: { ...defaults.overlaySettings.arrow, ...overlay?.arrow },
      circle: { ...defaults.overlaySettings.circle, ...overlay?.circle },
      timing: { ...defaults.overlaySettings.timing, ...overlay?.timing },
      fade: { ...defaults.overlaySettings.fade, ...overlay?.fade },
      countdown: { ...defaults.overlaySettings.countdown, ...overlay?.countdown },
      speedometer: { ...defaults.overlaySettings.speedometer, ...overlay?.speedometer }
    },
    exportSettings: { ...defaults.exportSettings, ...project.exportSettings }
  }
}

const withZeroBpmStart = (project: Partial<ProjectState>): ProjectState => {
  const safeProject = withProjectDefaults(project)
  const [first, ...rest] = normalizeTempoSegments(safeProject.tempoSegments)
  const zeroStart: TempoSegment = { ...(first || { id: 'tempo-0' }), start: 0, bpm: 0 }
  return {
    ...safeProject,
    tempoSegments: normalizeTempoSegments([zeroStart, ...rest.filter((segment) => segment.start > 0.001)])
  }
}

const withProjectPreferences = (project: Partial<ProjectState>, settings: AppSettings): ProjectState => {
  return settings.preferences.startWithZeroBpm ? withZeroBpmStart(project) : withProjectDefaults(project)
}

function App(): JSX.Element {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const markerTrackRef = useRef<HTMLDivElement | null>(null)
  const draggingTempoRef = useRef<{ id: string; moved: boolean } | null>(null)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const [project, setProject] = useState<ProjectState>(() => defaultProject())
  const [settings, setSettings] = useState<AppSettings>(() => defaultAppSettings())
  const [isPlaying, setIsPlaying] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [naturalRatio, setNaturalRatio] = useState(16 / 9)
  const [bpmDraft, setBpmDraft] = useState(120)
  const [patternRows, setPatternRows] = useState<PatternDraftStep[]>(() => DEFAULT_PATTERN_ROWS.map((row) => ({ ...row })))
  const [patternStep, setPatternStep] = useState(0.5)
  const [patternRepeats, setPatternRepeats] = useState(2)
  const [patternBpm, setPatternBpm] = useState(120)
  const [patternReplaceExisting, setPatternReplaceExisting] = useState(false)
  const [editingPatternId, setEditingPatternId] = useState<string | null>(null)
  const [presetNameDialogOpen, setPresetNameDialogOpen] = useState(false)
  const [presetNameDraft, setPresetNameDraft] = useState('')
  const [selectedPresetId, setSelectedPresetId] = useState('')
  const [tempoEditorDisplay, setTempoEditorDisplay] = useState<TempoEditorDisplay>('all')
  const [tempoEditorKind, setTempoEditorKind] = useState<TempoEditorKind>('manual')
  const [heldLength, setHeldLength] = useState(1.5)
  const [heldLookahead, setHeldLookahead] = useState(2)
  const [heldTrailColor, setHeldTrailColor] = useState('#24d36b')
  const [editingHeldId, setEditingHeldId] = useState<string | null>(null)
  const [countdownTextDialogOpen, setCountdownTextDialogOpen] = useState(false)
  const [countdownTextDraft, setCountdownTextDraft] = useState(defaultOverlaySettings.countdown.finalText)
  const [status, setStatus] = useState('Ready')
  const [exportProgress, setExportProgress] = useState<ExportProgress>({ phase: 'idle', percent: 0 })
  const [ffmpegPromptDismissed, setFfmpegPromptDismissed] = useState(false)
  const [draggingTempoId, setDraggingTempoId] = useState<string | null>(null)
  const [selectedTempoIds, setSelectedTempoIds] = useState<Set<string>>(() => new Set())
  const [lastSelectedTempoId, setLastSelectedTempoId] = useState<string | null>(null)
  const [keyframeMenu, setKeyframeMenu] = useState<{ x: number; y: number; segmentId: string } | null>(null)
  const [pastePreview, setPastePreview] = useState<{ anchorTime: number; items: { offset: number; bpm: number }[] } | null>(null)
  const [tempoListCollapsed, setTempoListCollapsed] = useState(false)
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set())
  const [pausePromptOpen, setPausePromptOpen] = useState(false)

  const duration = project.duration || videoRef.current?.duration || 0
  const hasVideo = Boolean(project.videoUrl)
  const effectiveTempoSegments = useMemo(() => expandProjectTempoSegments(project), [project])
  const activeTempo = useMemo(() => activeTempoAt(effectiveTempoSegments, currentTime), [effectiveTempoSegments, currentTime])
  const manualSegments = useMemo(() => normalizeTempoSegments(project.tempoSegments), [project.tempoSegments])
  const patternTimelineSegments = useMemo(
    () =>
      project.patternBlocks.flatMap((block) => {
        const start = Math.max(0, block.start)
        const rawEnd = Number((start + patternBlockDuration(block)).toFixed(3))
        const end = duration > 0 ? Math.min(rawEnd, duration) : rawEnd
        return [
          { id: `${block.id}-timeline-start`, patternId: block.id, start, bpm: block.bpm },
          { id: `${block.id}-timeline-end`, patternId: block.id, start: end, bpm: 0 }
        ] satisfies TempoSegment[]
      }),
    [duration, project.patternBlocks]
  )
  const patternTimelineRanges = useMemo(
    () =>
      project.patternBlocks.map((block) => {
        const start = Math.max(0, block.start)
        const rawEnd = Number((start + patternBlockDuration(block)).toFixed(3))
        return {
          id: block.id,
          start,
          end: duration > 0 ? Math.min(rawEnd, duration) : rawEnd
        }
      }),
    [duration, project.patternBlocks]
  )
  const heldTimelineRanges = useMemo(
    () =>
      project.heldKeyframes.map((held) => {
        const hit = Math.max(0, held.start)
        const start = Math.max(0, Number((hit - Math.max(0.1, held.lookaheadSeconds || held.durationSeconds)).toFixed(3)))
        return {
          id: held.id,
          hit,
          start,
          end: duration > 0 ? Math.min(hit, duration) : hit
        }
      }),
    [duration, project.heldKeyframes]
  )
  const timelineSegments = useMemo(
    () => normalizeTempoSegments([...project.tempoSegments, ...patternTimelineSegments]),
    [patternTimelineSegments, project.tempoSegments]
  )

  useEffect(() => {
    window.metronome
      .getSettings()
      .then((savedSettings) => {
        setSettings(savedSettings)
        if (savedSettings.preferences.startWithZeroBpm) {
          setProject((previous) => withZeroBpmStart(previous))
        }
      })
      .catch(() => setStatus('Could not load settings'))
    return window.metronome.onExportProgress((progress) => {
      setExportProgress(progress)
      if (progress.message) setStatus(progress.message)
      if (progress.outputPath) setStatus(`Exported ${progress.outputPath}`)
    })
  }, [])

  useEffect(() => {
    setBpmDraft(Math.round(activeTempo.bpm))
  }, [activeTempo.id, activeTempo.bpm])

  useEffect(() => {
    const validIds = new Set(timelineSegments.map((segment) => segment.id))
    setSelectedTempoIds((previous) => {
      const next = new Set([...previous].filter((id) => validIds.has(id)))
      return next.size === previous.size ? previous : next
    })
    setLastSelectedTempoId((previous) => (previous && validIds.has(previous) ? previous : null))
  }, [timelineSegments])

  useEffect(() => {
    let frame = 0
    const draw = () => {
      const video = videoRef.current
      const canvas = canvasRef.current
      if (video && canvas) {
        setCurrentTime(video.currentTime)
        drawOverlayCanvas(canvas, video.currentTime, duration, effectiveTempoSegments, project.patternBlocks, project.heldKeyframes, project.overlaySettings)
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [duration, effectiveTempoSegments, project.heldKeyframes, project.overlaySettings, project.patternBlocks])

  useEffect(() => {
    if (!pastePreview) return

    const updateAnchor = (event: globalThis.MouseEvent): void => {
      setPastePreview((preview) => (preview ? { ...preview, anchorTime: timeFromClientX(event.clientX) } : preview))
    }

    const placePreview = (event: globalThis.MouseEvent): void => {
      event.preventDefault()
      setPastePreview((preview) => {
        if (!preview) return preview
        pasteCopiedKeyframes(preview.anchorTime, preview.items)
        return null
      })
    }

    window.addEventListener('mousemove', updateAnchor)
    window.addEventListener('click', placePreview, true)
    return () => {
      window.removeEventListener('mousemove', updateAnchor)
      window.removeEventListener('click', placePreview, true)
    }
  }, [pastePreview])

  const setOverlay = useCallback((updater: (settings: OverlaySettings) => OverlaySettings) => {
    setProject((previous) => {
      const safeProject = withProjectDefaults(previous)
      try {
        return { ...safeProject, overlaySettings: updater(safeProject.overlaySettings) }
      } catch {
        window.queueMicrotask(() => setStatus('Setting change failed'))
        return safeProject
      }
    })
  }, [])

  const setCountdown = useCallback((patch: Partial<OverlaySettings['countdown']>) => {
    setOverlay((settings) => ({ ...settings, countdown: { ...settings.countdown, ...patch } }))
  }, [setOverlay])

  const setSpeedometer = useCallback((patch: Partial<OverlaySettings['speedometer']>) => {
    setOverlay((settings) => ({ ...settings, speedometer: { ...settings.speedometer, ...patch } }))
  }, [setOverlay])

  const requirePaused = (): boolean => {
    if (!isPlaying) return true
    setPausePromptOpen(true)
    return false
  }

  const openVideo = async (): Promise<void> => {
    const selection = await window.metronome.openVideo()
    if (!selection) return
    loadVideo(selection.path, selection.url)
  }

  const loadVideo = (videoPath: string, videoUrl: string): void => {
    setProject((previous) => ({ ...previous, videoPath, videoUrl }))
    setStatus(videoPath)
    setCurrentTime(0)
  }

  const onDrop = async (event: React.DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault()
    setDragActive(false)
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    const path = window.metronome.getPathForFile(file)
    const url = URL.createObjectURL(file)
    loadVideo(path, url)
  }

  const togglePlay = async (): Promise<void> => {
    const video = videoRef.current
    if (!video || !project.videoUrl) return
    if (video.paused) {
      await video.play()
      setIsPlaying(true)
    } else {
      video.pause()
      setIsPlaying(false)
    }
  }

  const seekTo = (time: number): void => {
    const video = videoRef.current
    if (!video) {
      setCurrentTime(0)
      return
    }
    video.currentTime = Math.max(0, Math.min(duration, time))
    setCurrentTime(video.currentTime)
  }

  const setTempoAtPlayhead = (): void => {
    if (!requirePaused()) return
    const start = Number(currentTime.toFixed(3))
    const segment: TempoSegment = { id: makeId(), start, bpm: bpmDraft }
    setProject((previous) => {
      const withoutNearby = previous.tempoSegments.filter((existing) => Math.abs(existing.start - start) > 0.05)
      return withProjectDefaults({ ...previous, tempoSegments: normalizeTempoSegments([...withoutNearby, segment]) })
    })
  }

  const updateSegment = (id: string, patch: Partial<TempoSegment>): void => {
    if (!requirePaused()) return
    setProject((previous) => ({
      ...withProjectDefaults(previous),
      tempoSegments: normalizeTempoSegments(
        previous.tempoSegments.map((segment) => (segment.id === id ? { ...segment, ...patch } : segment))
      )
    }))
  }

  const timeFromMarkerPointer = (event: PointerEvent): number => {
    return timeFromClientX(event.clientX)
  }

  const timeFromClientX = (clientX: number): number => {
    const track = markerTrackRef.current
    if (!track || duration <= 0) return 0
    const rect = track.getBoundingClientRect()
    const percent = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(rect.width, 1)))
    return Number((percent * duration).toFixed(3))
  }

  const beginTempoDrag = (event: PointerEvent<HTMLButtonElement>, segment: TempoSegment, index: number): void => {
    if (index === 0 || segment.patternId || !hasVideo || duration <= 0 || !requirePaused()) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingTempoRef.current = { id: segment.id, moved: false }
    setDraggingTempoId(segment.id)
  }

  const continueTempoDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    const dragging = draggingTempoRef.current
    if (!dragging) return
    const start = Math.max(0.01, timeFromMarkerPointer(event))
    dragging.moved = true
    updateSegment(dragging.id, { start })
  }

  const endTempoDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    if (draggingTempoRef.current) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setDraggingTempoId(null)
  }

  const handleMarkerClick = (event: ReactMouseEvent<HTMLButtonElement>, segment: TempoSegment): void => {
    event.stopPropagation()
    setKeyframeMenu(null)
    const dragging = draggingTempoRef.current
    draggingTempoRef.current = null
    if (dragging?.moved) return
    updateMarkerSelection(event, segment)
    seekTo(segment.start)
  }

  const updateMarkerSelection = (event: ReactMouseEvent<HTMLButtonElement>, segment: TempoSegment): void => {
    const rangeIds = (anchorId: string | null): string[] => {
      const clickedIndex = timelineSegments.findIndex((item) => item.id === segment.id)
      const anchorIndex = anchorId ? timelineSegments.findIndex((item) => item.id === anchorId) : -1
      if (clickedIndex < 0 || anchorIndex < 0) return [segment.id]
      const start = Math.min(clickedIndex, anchorIndex)
      const end = Math.max(clickedIndex, anchorIndex)
      return timelineSegments.slice(start, end + 1).map((item) => item.id)
    }

    setSelectedTempoIds((previous) => {
      if (event.shiftKey) {
        const shouldSelect = !previous.has(segment.id)
        const next = new Set(previous)
        for (const id of rangeIds(lastSelectedTempoId)) {
          if (shouldSelect) next.add(id)
          else next.delete(id)
        }
        return next
      }

      if (event.ctrlKey || event.metaKey) {
        const next = new Set(previous)
        if (next.has(segment.id)) next.delete(segment.id)
        else next.add(segment.id)
        return next
      }

      return new Set([segment.id])
    })
    setLastSelectedTempoId(segment.id)
  }

  const clearKeyframeSelection = (): void => {
    if (pastePreview) return
    setSelectedTempoIds(new Set())
    setLastSelectedTempoId(null)
    setKeyframeMenu(null)
  }

  const selectedSegmentsForAction = (fallbackId?: string): TempoSegment[] => {
    const activeIds = selectedTempoIds.size > 0 ? selectedTempoIds : new Set(fallbackId ? [fallbackId] : [])
    return timelineSegments.filter((segment) => activeIds.has(segment.id)).sort((a, b) => a.start - b.start)
  }

  const openKeyframeMenu = (event: ReactMouseEvent<HTMLButtonElement>, segment: TempoSegment): void => {
    event.preventDefault()
    event.stopPropagation()
    setPastePreview(null)
    if (!selectedTempoIds.has(segment.id)) {
      setSelectedTempoIds(new Set([segment.id]))
      setLastSelectedTempoId(segment.id)
    }
    setKeyframeMenu({ x: event.clientX, y: event.clientY, segmentId: segment.id })
  }

  const copySelectedKeyframes = (): void => {
    const segments = selectedSegmentsForAction(keyframeMenu?.segmentId)
    if (segments.length === 0 || duration <= 0) {
      setStatus('No keyframes selected')
      return
    }
    const firstStart = segments[0].start
    setPastePreview({
      anchorTime: currentTime,
      items: segments.map((segment) => ({
        offset: Number((segment.start - firstStart).toFixed(3)),
        bpm: segment.bpm
      }))
    })
    setKeyframeMenu(null)
    setStatus('Move the mouse on the timeline, then click to paste')
  }

  const pasteCopiedKeyframes = (anchorTime: number, items: { offset: number; bpm: number }[]): void => {
    if (!requirePaused()) return
    if (items.length === 0) return
    const nextSegments = items.map((item) => ({
      id: makeId(),
      start: Number(Math.min(Math.max(0, anchorTime + item.offset), Math.max(duration, 0)).toFixed(3)),
      bpm: item.bpm
    }))
    setProject((previous) => {
      const safeProject = withProjectDefaults(previous)
      const withoutNearby = safeProject.tempoSegments.filter(
        (segment) => !nextSegments.some((next) => Math.abs(next.start - segment.start) <= 0.015)
      )
      return withProjectDefaults({ ...safeProject, tempoSegments: normalizeTempoSegments([...withoutNearby, ...nextSegments]) })
    })
    setSelectedTempoIds(new Set(nextSegments.map((segment) => segment.id)))
    setLastSelectedTempoId(nextSegments.at(-1)?.id || null)
    setStatus(`Pasted ${nextSegments.length} keyframe${nextSegments.length === 1 ? '' : 's'}`)
  }

  const deleteSelectedKeyframes = (): void => {
    if (!requirePaused()) return
    const segments = selectedSegmentsForAction(keyframeMenu?.segmentId)
    if (segments.length === 0) {
      setStatus('No keyframes selected')
      return
    }
    const manualIds = new Set(segments.filter((segment) => !segment.patternId && segment.start > 0).map((segment) => segment.id))
    const patternIds = new Set(segments.map((segment) => segment.patternId).filter((id): id is string => Boolean(id)))
    setProject((previous) => {
      const safeProject = withProjectDefaults(previous)
      return withProjectDefaults({
        ...safeProject,
        tempoSegments: safeProject.tempoSegments.filter((segment) => !manualIds.has(segment.id)),
        patternBlocks: safeProject.patternBlocks.filter((block) => !patternIds.has(block.id))
      })
    })
    setSelectedTempoIds(new Set())
    setLastSelectedTempoId(null)
    setKeyframeMenu(null)
    setStatus(`Deleted ${manualIds.size + patternIds.size} selected item${manualIds.size + patternIds.size === 1 ? '' : 's'}`)
  }

  const removeSegment = (id: string): void => {
    if (!requirePaused()) return
    setProject((previous) => ({
      ...withProjectDefaults(previous),
      tempoSegments: normalizeTempoSegments(previous.tempoSegments.filter((segment) => segment.id !== id))
    }))
  }

  const undoTempo = (): void => {
    if (!requirePaused()) return
    setProject((previous) => {
      const sorted = normalizeTempoSegments(previous.tempoSegments)
      if (sorted.length <= 1) return previous
      return withProjectDefaults({ ...previous, tempoSegments: sorted.slice(0, -1) })
    })
  }

  const saveProject = async (): Promise<void> => {
    const filePath = await window.metronome.saveProject(project)
    if (filePath) setStatus(`Saved ${filePath}`)
  }

  const openProject = async (): Promise<void> => {
    try {
      const next = await window.metronome.openProject()
      if (!next) return
      setProject(withProjectPreferences(next, settings))
      setCurrentTime(0)
      setStatus('Project loaded')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not open project')
    }
  }

  const selectFfmpeg = async (): Promise<void> => {
    const result = await window.metronome.selectFfmpeg()
    if (!result) return
    if (!result.ok) {
      setStatus(result.message || 'FFmpeg was not configured')
      return
    }
    if (result.settings) setSettings(result.settings)
    setStatus('FFmpeg configured')
  }

  const updateStartWithZeroBpm = async (startWithZeroBpm: boolean): Promise<void> => {
    const nextSettings: AppSettings = {
      ...settings,
      preferences: {
        ...settings.preferences,
        startWithZeroBpm
      }
    }
    setSettings(nextSettings)
    if (startWithZeroBpm) {
      setProject((previous) => withZeroBpmStart(previous))
    }
    try {
      const savedSettings = await window.metronome.saveSettings(nextSettings)
      setSettings(savedSettings)
      setStatus(startWithZeroBpm ? 'Start at 0 BPM enabled' : 'Start at 0 BPM disabled')
    } catch {
      setStatus('Could not save setting')
    }
  }

  const openCountdownTextDialog = (): void => {
    setCountdownTextDraft(project.overlaySettings.countdown.finalText)
    setCountdownTextDialogOpen(true)
  }

  const saveCountdownFinalText = (): void => {
    setCountdown({ finalText: countdownTextDraft.trim() || defaultOverlaySettings.countdown.finalText })
    setCountdownTextDialogOpen(false)
  }

  const addPatternKeyframes = (): void => {
    if (!requirePaused()) return
    const pattern = patternFromRows(patternRows)
    const patternRuns = parsePatternRuns(pattern, patternBpm)
    if (patternRuns.length === 0) {
      setStatus('Add at least one beat row')
      return
    }

    let step = Math.min(60, Math.max(0.01, patternStep))
    let repeats = Math.min(999, Math.max(1, Math.round(patternRepeats)))
    const onBpm = Math.min(640, Math.max(1, Math.round(patternBpm)))
    const patternStart = editingPatternId
      ? project.patternBlocks.find((existing) => existing.id === editingPatternId)?.start ?? Number(currentTime.toFixed(3))
      : Number(currentTime.toFixed(3))
    const slots = patternRuns.reduce((total, run) => total + run.length, 0)
    let clampedToTimeline = false

    if (duration > 0 && slots > 0) {
      const remaining = Number(Math.max(0, duration - patternStart).toFixed(3))
      if (remaining <= 0) {
        setStatus('Pattern cannot start after the video ends')
        return
      }

      const fullDuration = slots * step * repeats
      if (fullDuration > remaining) {
        const maxStep = remaining / (slots * repeats)
        if (maxStep >= 0.01) {
          step = Number(maxStep.toFixed(3))
        } else {
          repeats = Math.max(1, Math.floor(remaining / (slots * 0.01)))
          step = repeats > 0 ? Number(Math.min(step, remaining / (slots * repeats)).toFixed(3)) : step
        }
        clampedToTimeline = true
      }
    }

    const block: PatternBlock = {
      id: editingPatternId || makeId(),
      start: patternStart,
      pattern,
      stepSeconds: step,
      repeats,
      bpm: onBpm
    }
    const end = Number((block.start + patternBlockDuration(block)).toFixed(3))

    setProject((previous) => {
      const safeProject = withProjectDefaults(previous)
      return withProjectDefaults({
        ...safeProject,
        tempoSegments: patternReplaceExisting
          ? safeProject.tempoSegments.filter((segment) => segment.start < block.start - 0.05 || segment.start > end + 0.05)
          : safeProject.tempoSegments,
        patternBlocks: [
          ...(patternReplaceExisting
            ? safeProject.patternBlocks.filter((existing) => {
                const existingEnd = existing.start + patternBlockDuration(existing)
                return existing.id !== block.id && (existingEnd < block.start - 0.05 || existing.start > end + 0.05)
              })
            : safeProject.patternBlocks.filter((existing) => existing.id !== block.id)),
          block
        ]
      })
    })
    if (clampedToTimeline) {
      setPatternStep(step)
      setPatternRepeats(repeats)
    }
    setEditingPatternId(null)
    setStatus(clampedToTimeline ? 'Pattern shortened to fit the video' : editingPatternId ? 'Updated pattern block' : 'Added pattern block')
  }

  const editPatternBlock = (block: PatternBlock): void => {
    setEditingPatternId(block.id)
    setPatternRows(rowsFromPattern(block.pattern))
    setPatternStep(block.stepSeconds)
    setPatternRepeats(block.repeats)
    setPatternBpm(block.bpm)
    setStatus('Editing pattern block')
  }

  const cancelPatternEdit = (): void => {
    setEditingPatternId(null)
    setPatternRows(DEFAULT_PATTERN_ROWS.map((row) => ({ ...row, id: makeId() })))
    setStatus('Pattern edit canceled')
  }

  const openPresetNameDialog = (): void => {
    setPresetNameDraft(defaultPatternPresetName(settings.patternPresets))
    setPresetNameDialogOpen(true)
  }

  const savePatternPreset = async (): Promise<void> => {
    const name = presetNameDraft.trim()
    const pattern = patternFromRows(patternRows)
    if (!name) {
      setStatus('Preset needs a name')
      return
    }
    if (parsePatternRuns(pattern, patternBpm).length === 0) {
      setStatus('Add at least one beat row')
      return
    }

    const preset: PatternPreset = {
      id: makeId(),
      name,
      pattern,
      stepSeconds: Math.min(60, Math.max(0.01, patternStep)),
      repeats: Math.min(999, Math.max(1, Math.round(patternRepeats))),
      bpm: Math.min(640, Math.max(1, Math.round(patternBpm)))
    }
    const nextSettings: AppSettings = {
      ...settings,
      patternPresets: [...settings.patternPresets.filter((existing) => existing.name.toLowerCase() !== name.toLowerCase()), preset]
    }
    setSettings(nextSettings)
    setSelectedPresetId(preset.id)
    setPresetNameDialogOpen(false)
    try {
      const savedSettings = await window.metronome.saveSettings(nextSettings)
      setSettings(savedSettings)
      setStatus('Preset saved')
    } catch {
      setStatus('Could not save preset')
    }
  }

  const insertSelectedPreset = (): void => {
    const preset = settings.patternPresets.find((item) => item.id === selectedPresetId) || settings.patternPresets[0]
    if (!preset) {
      setStatus('No pattern presets saved')
      return
    }
    setPatternRows(rowsFromPattern(preset.pattern))
    setPatternStep(preset.stepSeconds)
    setPatternRepeats(preset.repeats)
    setPatternBpm(preset.bpm)
    setEditingPatternId(null)
    setStatus(`Inserted preset ${preset.name}`)
  }

  const deleteSelectedPreset = async (): Promise<void> => {
    const preset = settings.patternPresets.find((item) => item.id === selectedPresetId) || settings.patternPresets[0]
    if (!preset) {
      setStatus('No pattern presets saved')
      return
    }
    const nextPresets = settings.patternPresets.filter((item) => item.id !== preset.id)
    const nextSettings: AppSettings = {
      ...settings,
      patternPresets: nextPresets
    }
    const nextSelectedId = nextPresets[0]?.id || ''
    setSettings(nextSettings)
    setSelectedPresetId(nextSelectedId)
    try {
      const savedSettings = await window.metronome.saveSettings(nextSettings)
      setSettings(savedSettings)
      setSelectedPresetId(savedSettings.patternPresets[0]?.id || '')
      setStatus(`Deleted preset ${preset.name}`)
    } catch {
      setSettings(settings)
      setSelectedPresetId(preset.id)
      setStatus('Could not delete preset')
    }
  }

  const updatePatternRow = (id: string, patch: Partial<Omit<PatternDraftStep, 'id'>>): void => {
    setPatternRows((rows) =>
      rows.map((row) =>
        row.id === id
          ? {
              ...row,
              ...patch,
              steps: Math.min(999, Math.max(1, Math.round(patch.steps ?? row.steps)))
            }
          : row
      )
    )
  }

  const addPatternRow = (): void => {
    setPatternRows((rows) => [...rows, { id: makeId(), steps: 1 }])
  }

  const removePatternRow = (id: string): void => {
    setPatternRows((rows) => (rows.length > 1 ? rows.filter((row) => row.id !== id) : rows))
  }

  const removePatternBlock = (patternId: string): void => {
    if (!requirePaused()) return
    setProject((previous) => {
      const safeProject = withProjectDefaults(previous)
      return withProjectDefaults({ ...safeProject, patternBlocks: safeProject.patternBlocks.filter((block) => block.id !== patternId) })
    })
    if (editingPatternId === patternId) setEditingPatternId(null)
    setSelectedTempoIds((previous) => new Set([...previous].filter((id) => !id.startsWith(`${patternId}-`))))
  }

  const saveHeldKeyframe = (): void => {
    if (!hasVideo || duration <= 0) {
      setStatus('Open a video before adding a held keyframe')
      return
    }
    const hit = Number(currentTime.toFixed(3))
    if (hit < 0 || hit > duration) {
      setStatus('Held keyframe hit must be inside the video')
      return
    }
    if (hit <= 0) {
      setStatus('Held keyframe needs time before the hit')
      return
    }
    const safeLength = Number(Math.min(Math.max(0.1, heldLength), Math.max(0.1, duration - hit)).toFixed(3))
    if (safeLength !== heldLength) setHeldLength(safeLength)
    const safeLookahead = Number(Math.min(Math.max(0.1, heldLookahead), hit).toFixed(3))
    if (safeLookahead !== heldLookahead) setHeldLookahead(safeLookahead)
    const held: HeldKeyframe = {
      id: editingHeldId || makeId(),
      start: hit,
      durationSeconds: safeLength,
      lookaheadSeconds: safeLookahead,
      trailColor: project.overlaySettings.circle.mode === 'image' ? heldTrailColor : project.overlaySettings.circle.color
    }
    setProject((previous) => {
      const safeProject = withProjectDefaults(previous)
      const otherHeld = safeProject.heldKeyframes.filter((existing) => existing.id !== held.id)
      return withProjectDefaults({ ...safeProject, heldKeyframes: [...otherHeld, held].sort((a, b) => a.start - b.start) })
    })
    setEditingHeldId(null)
    setStatus(
      safeLength !== heldLength
        ? 'Held travel shortened to fit after the hit'
        : safeLookahead !== heldLookahead
          ? 'Held lookahead shortened to fit before the hit'
          : editingHeldId
            ? 'Updated held keyframe'
            : 'Added held keyframe'
    )
  }

  const editHeldKeyframe = (held: HeldKeyframe): void => {
    setEditingHeldId(held.id)
    setHeldLength(held.durationSeconds)
    setHeldLookahead(held.lookaheadSeconds || held.durationSeconds)
    setHeldTrailColor(held.trailColor)
    seekTo(held.start)
    setStatus('Editing held keyframe')
  }

  const cancelHeldEdit = (): void => {
    setEditingHeldId(null)
    setStatus('Held edit canceled')
  }

  const removeHeldKeyframe = (id: string): void => {
    setProject((previous) => {
      const safeProject = withProjectDefaults(previous)
      return withProjectDefaults({ ...safeProject, heldKeyframes: safeProject.heldKeyframes.filter((held) => held.id !== id) })
    })
    if (editingHeldId === id) setEditingHeldId(null)
  }

  const setBeatImage = async (file: File): Promise<void> => {
    const imagePath = window.metronome.getPathForFile(file)
    const imageUrl = URL.createObjectURL(file)
    setOverlay((settings) => ({
      ...settings,
      circle: {
        ...settings.circle,
        mode: 'image',
        imagePath,
        imageUrl
      }
    }))
    setStatus(`Using image ${file.name}`)
  }

  const onBeatImageDrop = async (event: React.DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault()
    const file = event.dataTransfer.files?.[0]
    if (!file || !file.type.startsWith('image/')) {
      setStatus('Drop a PNG, WebP, or other image file')
      return
    }
    await setBeatImage(file)
  }

  const exportVideo = async (): Promise<void> => {
    try {
      if (!ffmpegReady) {
        setFfmpegPromptDismissed(false)
        throw new Error('Select FFmpeg before exporting.')
      }
      if (project.overlaySettings.circle.mode === 'image' && !project.overlaySettings.circle.imagePath) {
        throw new Error('Drop an image file before exporting in image mode.')
      }
      setExportProgress({ phase: 'probing', percent: 0, message: 'Starting export' })
      const result = await window.metronome.exportVideo({ project })
      if (result.canceled) {
        setExportProgress({ phase: 'idle', percent: 0 })
        setStatus('Export canceled')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setExportProgress({ phase: 'error', percent: 0, message })
      setStatus(message)
    }
  }

  const ffmpegReady = Boolean(settings.ffmpeg.ffmpegPath && settings.ffmpeg.ffprobePath)
  const ffmpegPromptOpen = !ffmpegReady && !ffmpegPromptDismissed
  const exportModalOpen = exportProgress.phase !== 'idle'
  const exportActive = exportProgress.phase === 'probing' || exportProgress.phase === 'rendering'
  const exportPercent = Math.round(exportProgress.percent)

  const cancelExport = async (): Promise<void> => {
    await window.metronome.cancelExport()
    setExportProgress({ phase: 'idle', percent: 0 })
    setStatus('Export canceled')
  }

  const isSectionCollapsed = (sectionId: string): boolean => collapsedSections.has(sectionId)

  const toggleSection = (sectionId: string): void => {
    setCollapsedSections((previous) => {
      const next = new Set(previous)
      if (next.has(sectionId)) next.delete(sectionId)
      else next.add(sectionId)
      return next
    })
  }

  const sectionClass = (sectionId: string): string => (isSectionCollapsed(sectionId) ? 'collapsedSetting' : '')

  const sectionHeader = (sectionId: string, title: string): JSX.Element => (
    <button className="sectionHeader" onClick={() => toggleSection(sectionId)} title={isSectionCollapsed(sectionId) ? `Show ${title}` : `Hide ${title}`}>
      <h2>{title}</h2>
      {isSectionCollapsed(sectionId) ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
    </button>
  )

  const showTempoEditor = (kind: TempoEditorKind): boolean => tempoEditorDisplay === 'all' || tempoEditorKind === kind

  const jumpToInspectorSection = (sectionId: string): void => {
    if (!sectionId) return
    setCollapsedSections((previous) => {
      if (!previous.has(sectionId)) return previous
      const next = new Set(previous)
      next.delete(sectionId)
      return next
    })
    window.setTimeout(() => {
      document.getElementById(`section-${sectionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 0)
  }

  return (
    <main className="appShell" onClick={clearKeyframeSelection}>
      <section className="workspace">
        <header className="topbar">
          <div className="brand">
            <img className="brandMark" src={appIconUrl} alt="" aria-hidden="true" />
            <div>
              <h1>Video Metronome Editor</h1>
              <p>{project.videoPath ? project.videoPath : 'No video loaded'}</p>
            </div>
          </div>
          <div className="topActions">
            <button onClick={openProject} title="Open project">
              <FileJson size={18} /> Open
            </button>
            <button onClick={saveProject} title="Save project">
              <Save size={18} /> Save
            </button>
            <button onClick={exportVideo} className="primaryButton" disabled={!project.videoPath || exportActive}>
              <Download size={18} /> Export
            </button>
          </div>
        </header>

        <div
          className={`stage ${dragActive ? 'dragActive' : ''}`}
          onDragEnter={(event) => {
            event.preventDefault()
            setDragActive(true)
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={() => setDragActive(false)}
          onDrop={onDrop}
        >
          <div className={`videoFrame ${hasVideo ? '' : 'emptyFrame'}`} style={{ aspectRatio: naturalRatio }}>
            {project.videoUrl ? (
              <>
                <video
                  ref={videoRef}
                  src={project.videoUrl}
                  onLoadedMetadata={(event) => {
                    const video = event.currentTarget
                    setProject((previous) => ({
                      ...previous,
                      duration: Number.isFinite(video.duration) ? video.duration : 0,
                      videoWidth: video.videoWidth || previous.videoWidth,
                      videoHeight: video.videoHeight || previous.videoHeight
                    }))
                    if (video.videoWidth && video.videoHeight) setNaturalRatio(video.videoWidth / video.videoHeight)
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                />
                <canvas ref={canvasRef} />
              </>
            ) : (
              <div className="dropState">
                <Upload size={44} />
                <strong>Drop video</strong>
                <button onClick={openVideo}>
                  <FolderOpen size={18} /> Browse
                </button>
              </div>
            )}
          </div>
        </div>

        <section className="transport">
          <div className="transportButtons">
            <button onClick={() => seekTo(0)} title="Go to start" disabled={!hasVideo}>
              <SkipBack size={20} />
            </button>
            <button onClick={() => seekTo(Math.max(0, currentTime - 5))} title="Rewind five seconds" disabled={!hasVideo}>
              <RotateCcw size={20} />
            </button>
            <button className="playButton" onClick={togglePlay} title={isPlaying ? 'Pause' : 'Play'} disabled={!hasVideo}>
              {isPlaying ? <Pause size={22} /> : <Play size={22} />}
            </button>
          </div>
          <div className="timelineWrap">
            <div className="timeReadout">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(duration)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(duration, 0.01)}
              step={0.01}
              value={Math.min(currentTime, duration || 0)}
              onChange={(event) => seekTo(Number(event.currentTarget.value))}
              disabled={!hasVideo}
            />
            <div className="markerTrack" ref={markerTrackRef}>
              {patternTimelineRanges.map((range) => (
                <span
                  className="patternRange"
                  key={range.id}
                  style={{
                    left: `${duration ? (range.start / duration) * 100 : 0}%`,
                    width: `${duration ? (Math.max(0, range.end - range.start) / duration) * 100 : 0}%`
                  }}
                />
              ))}
              {heldTimelineRanges.map((range) => (
                <span
                  className="heldRange"
                  key={range.id}
                  style={{
                    left: `${duration ? (range.start / duration) * 100 : 0}%`,
                    width: `${duration ? (Math.max(0, range.end - range.start) / duration) * 100 : 0}%`
                  }}
                />
              ))}
              {project.heldKeyframes.map((held) => (
                <span
                  className="heldMarker"
                  key={held.id}
                  style={{ left: `${duration ? (held.start / duration) * 100 : 0}%` }}
                  title={`Held hit at ${formatTime(held.start)} with ${formatNumber(held.durationSeconds)}s travel and ${formatNumber(held.lookaheadSeconds || held.durationSeconds)}s lookahead`}
                />
              ))}
              {timelineSegments.map((segment, index) => (
                <button
                  key={segment.id}
                  className={[
                    draggingTempoId === segment.id ? 'draggingMarker' : '',
                    selectedTempoIds.has(segment.id) ? 'selectedMarker' : '',
                    segment.patternId ? 'patternMarker' : ''
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  title={`${segment.patternId ? 'Pattern ' : ''}${formatBpm(segment.bpm)} at ${formatTime(segment.start)}`}
                  style={{ left: `${duration ? (segment.start / duration) * 100 : 0}%` }}
                  onPointerDown={(event) => beginTempoDrag(event, segment, index)}
                  onPointerMove={continueTempoDrag}
                  onPointerUp={endTempoDrag}
                  onPointerCancel={endTempoDrag}
                  onClick={(event) => handleMarkerClick(event, segment)}
                  onContextMenu={(event) => openKeyframeMenu(event, segment)}
                  disabled={!hasVideo}
                />
              ))}
              {pastePreview?.items.map((item, index) => {
                const start = Math.min(Math.max(0, pastePreview.anchorTime + item.offset), Math.max(duration, 0))
                return (
                  <span
                    className="pastePreviewMarker"
                    key={`${item.offset}-${index}`}
                    style={{ left: `${duration ? (start / duration) * 100 : 0}%` }}
                    title={`${formatBpm(item.bpm)} at ${formatTime(start)}`}
                  />
                )
              })}
            </div>
          </div>
        </section>

        <footer className="statusbar">
          <span>{status}</span>
          <span>{exportProgress.phase === 'rendering' ? `${Math.round(exportProgress.percent)}%` : ffmpegReady ? 'Ready' : 'FFmpeg missing'}</span>
        </footer>
      </section>

      <aside className="inspector">
        <div className="inspectorJump">
          <label>
            <span>Jump to</span>
            <select value="" onChange={(event) => jumpToInspectorSection(event.currentTarget.value)}>
              <option value="" disabled>
                Select setting
              </option>
              {INSPECTOR_SECTIONS.map((section) => (
                <option value={section.id} key={section.id}>
                  {section.title}
                </option>
              ))}
            </select>
          </label>
        </div>
        <section id="section-tempo" className={sectionClass('tempo')}>
          {sectionHeader('tempo', 'Tempo')}
          <div className="tempoEditorControls">
            <label className="checkLine compactCheckLine">
              <span>Show all</span>
              <input
                type="checkbox"
                checked={tempoEditorDisplay === 'all'}
                onChange={(event) => setTempoEditorDisplay(event.currentTarget.checked ? 'all' : 'single')}
              />
            </label>
            {tempoEditorDisplay === 'single' ? (
              <label className="selectLine">
                <span>Editor</span>
                <select value={tempoEditorKind} onChange={(event) => setTempoEditorKind(event.currentTarget.value as TempoEditorKind)}>
                  {TEMPO_EDITOR_OPTIONS.map((option) => (
                    <option value={option.id} key={option.id}>
                      {option.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          {showTempoEditor('manual') ? (
            <div className="tempoEditorPanel">
              <div className="tempoEditorTitle">
                <strong>Normal keyframes</strong>
                <span>{manualSegments.length}</span>
              </div>
              <label className="checkLine settingLine">
                <span>
                  Start with 0 BPM
                  <span className="helpWrap">
                    <button className="helpButton" type="button" aria-label="About start with 0 BPM">
                      <HelpCircle size={15} />
                    </button>
                    <span className="tooltipBubble" role="tooltip">
                      When enabled, the app keeps a 0 BPM keyframe at 0:00 when it starts and when projects are loaded.
                    </span>
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={settings.preferences.startWithZeroBpm}
                  onChange={(event) => void updateStartWithZeroBpm(event.currentTarget.checked)}
                />
              </label>
              <Control label="BPM" value={bpmDraft} min={0} max={640} step={1} onChange={setBpmDraft} />
              <div className="buttonRow">
                <button onClick={setTempoAtPlayhead}>
                  <Plus size={17} /> Set
                </button>
                <button onClick={undoTempo}>
                  <RotateCcw size={17} /> Undo
                </button>
              </div>
              <div className="tempoListHeader">
                <button onClick={() => setTempoListCollapsed((collapsed) => !collapsed)} title={tempoListCollapsed ? 'Show keyframes' : 'Hide keyframes'}>
                  {tempoListCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  Keyframes
                </button>
                <span>{manualSegments.length}</span>
              </div>
              {!tempoListCollapsed ? (
                <div className="tempoList">
                  {manualSegments.map((segment, index) => (
                    <div className="tempoItem" key={segment.id}>
                      <input
                        type="number"
                        min={0}
                        step={0.01}
                        value={Number(segment.start.toFixed(2))}
                        disabled={index === 0}
                        onChange={(event) => updateSegment(segment.id, { start: Number(event.currentTarget.value) })}
                      />
                      <input
                        type="number"
                        min={0}
                        max={640}
                        value={Math.round(segment.bpm)}
                        onChange={(event) => updateSegment(segment.id, { bpm: Number(event.currentTarget.value) })}
                      />
                      <button disabled={index === 0} onClick={() => removeSegment(segment.id)} title="Delete tempo">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {showTempoEditor('pattern') ? (
            <div className="patternBuilder">
            <div className="tempoEditorTitle">
              <strong>Patterns</strong>
              <span>{project.patternBlocks.length}</span>
            </div>
            <div className="patternRows">
              {patternRows.map((row, index) => (
                <div className="patternRow" key={row.id}>
                  <strong>Beat</strong>
                  <label>
                    <span>Next after</span>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      step={1}
                      value={row.steps}
                      onChange={(event) => updatePatternRow(row.id, { steps: Number(event.currentTarget.value) })}
                    />
                  </label>
                  <button disabled={patternRows.length <= 1} onClick={() => removePatternRow(row.id)} title={`Remove pattern row ${index + 1}`}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            <div className="buttonRow compactButtonRow">
              <button onClick={addPatternRow}>
                <Plus size={15} /> Beat
              </button>
            </div>
            <div className="patternGrid">
              <label>
                <span>Step</span>
                <input
                  type="number"
                  min={0.01}
                  step={0.01}
                  value={patternStep}
                  onChange={(event) => setPatternStep(Number(event.currentTarget.value))}
                />
              </label>
              <label>
                <span>Repeats</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={patternRepeats}
                  onChange={(event) => setPatternRepeats(Number(event.currentTarget.value))}
                />
              </label>
              <label>
                <span>On BPM</span>
                <input
                  type="number"
                  min={1}
                  max={640}
                  step={1}
                  value={patternBpm}
                  onChange={(event) => setPatternBpm(Number(event.currentTarget.value))}
                />
              </label>
            </div>
            <label className="checkLine compactCheckLine">
              <span>Replace overlap</span>
              <input
                type="checkbox"
                checked={patternReplaceExisting}
                onChange={(event) => setPatternReplaceExisting(event.currentTarget.checked)}
              />
            </label>
            {settings.patternPresets.length > 0 ? (
              <div className="presetInsertRow">
                <select value={selectedPresetId || settings.patternPresets[0]?.id || ''} onChange={(event) => setSelectedPresetId(event.currentTarget.value)}>
                  {settings.patternPresets.map((preset) => (
                    <option value={preset.id} key={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>
                <button onClick={insertSelectedPreset}>Insert preset</button>
                <button onClick={() => void deleteSelectedPreset()} title="Delete preset">
                  <Trash2 size={16} />
                </button>
              </div>
            ) : null}
            <div className="buttonRow compactButtonRow">
              <button onClick={addPatternKeyframes}>
                <Plus size={17} /> {editingPatternId ? 'Update pattern' : 'Add pattern'}
              </button>
              {editingPatternId ? <button onClick={openPresetNameDialog}>Add preset</button> : null}
              {editingPatternId ? <button onClick={cancelPatternEdit}>Cancel edit</button> : null}
            </div>
          </div>
          ) : null}
          {showTempoEditor('pattern') && project.patternBlocks.length > 0 ? (
            <div className="patternBlockList">
              {project.patternBlocks.map((block) => (
                <div className={`patternBlockItem ${editingPatternId === block.id ? 'editingPatternBlock' : ''}`} key={block.id}>
                  <button className="patternBlockEditButton" onClick={() => editPatternBlock(block)} title="Edit pattern">
                    <strong>{formatPatternLabel(block.pattern)}</strong>
                    <span>
                      {formatTime(block.start)} · {formatNumber(block.stepSeconds)}s · x{block.repeats} · {formatApproxBpm(patternBlockAverageBpm(block))}
                    </span>
                  </button>
                  <button
                    onClick={(event) => {
                      event.stopPropagation()
                      removePatternBlock(block.id)
                    }}
                    title="Delete pattern"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {showTempoEditor('held') ? (
            <div className="heldBuilder">
            <div className="tempoEditorTitle">
              <strong>Held keyframes</strong>
              <span>{project.heldKeyframes.length}</span>
            </div>
            <NumberLine
              label="Held travel"
              value={heldLength}
              step={0.05}
              suffix="s"
              onChange={(value) => setHeldLength(Math.max(0.1, value))}
            />
            <NumberLine
              label="Held lookahead"
              value={heldLookahead}
              step={0.05}
              suffix="s"
              onChange={(value) => setHeldLookahead(Math.max(0.1, value))}
            />
            {project.overlaySettings.circle.mode === 'image' ? (
              <ColorLine label="Image trail" value={heldTrailColor} onChange={setHeldTrailColor} />
            ) : null}
            <div className="buttonRow compactButtonRow">
              <button onClick={saveHeldKeyframe}>
                <Plus size={17} /> {editingHeldId ? 'Update held' : 'Add held'}
              </button>
              {editingHeldId ? <button onClick={cancelHeldEdit}>Cancel held edit</button> : null}
            </div>
          </div>
          ) : null}
          {showTempoEditor('held') && project.heldKeyframes.length > 0 ? (
            <div className="heldKeyframeList">
              {project.heldKeyframes.map((held) => (
                <div
                  className={[
                    'heldKeyframeItem',
                    project.overlaySettings.circle.mode === 'image' ? 'imageHeldKeyframeItem' : '',
                    editingHeldId === held.id ? 'editingHeldKeyframe' : ''
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  key={held.id}
                >
                  <button className="heldKeyframeEditButton" onClick={() => editHeldKeyframe(held)} title="Edit held keyframe">
                    <strong>Hit {formatTime(held.start)}</strong>
                    <span>
                      {formatNumber(held.durationSeconds)}s travel, {formatNumber(held.lookaheadSeconds || held.durationSeconds)}s lookahead
                    </span>
                  </button>
                  {project.overlaySettings.circle.mode === 'image' ? <code>{held.trailColor}</code> : null}
                  <button onClick={() => removeHeldKeyframe(held.id)} title="Delete held keyframe">
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <section id="section-timing" className={sectionClass('timing')}>
          {sectionHeader('timing', 'Timing')}
          <Control
            label="Lookahead"
            value={project.overlaySettings.timing.lookaheadSeconds}
            min={0.25}
            max={6}
            step={0.05}
            suffix="s"
            onChange={(value) => {
              setOverlay((settings) => ({ ...settings, timing: { ...settings.timing, lookaheadSeconds: value } }))
            }}
          />
          <Control
            label="Beat offset"
            value={project.overlaySettings.timing.beatOffsetSeconds}
            min={-1}
            max={1}
            step={0.01}
            suffix="s"
            onChange={(value) => {
              setOverlay((settings) => ({ ...settings, timing: { ...settings.timing, beatOffsetSeconds: value } }))
            }}
          />
          <label className="selectLine">
            <span>Easing</span>
            <select
              value={project.overlaySettings.timing.easing}
              onChange={(event) => {
                const easing = event.currentTarget.value as EasingName
                if (!requirePaused()) return
                setOverlay((settings) => ({
                  ...settings,
                  timing: { ...settings.timing, easing }
                }))
              }}
            >
              <option value="linear">Linear</option>
              <option value="ease-in">Ease in</option>
              <option value="ease-out">Ease out</option>
              <option value="ease-in-out">Ease in/out</option>
            </select>
          </label>
        </section>

        <section id="section-timer" className={sectionClass('timer')}>
          {sectionHeader('timer', 'Timer')}
          <label className="checkLine">
            <span>Show timer</span>
            <input
              type="checkbox"
              checked={project.overlaySettings.countdown.enabled}
              onChange={(event) => setCountdown({ enabled: event.currentTarget.checked })}
            />
          </label>
          <div className={`countdownSettingsPanel ${project.overlaySettings.countdown.enabled ? 'open' : ''}`}>
            {project.overlaySettings.countdown.enabled ? (
              <>
                <Control
                  label="Start"
                  value={project.overlaySettings.countdown.startSeconds}
                  min={0}
                  max={Math.max(60, duration)}
                  step={0.05}
                  suffix="s"
                  onChange={(value) => setCountdown({ startSeconds: value })}
                />
                <Control
                  label="Length"
                  value={project.overlaySettings.countdown.durationSeconds}
                  min={0.5}
                  max={20}
                  step={0.1}
                  suffix="s"
                  onChange={(value) => setCountdown({ durationSeconds: value })}
                />
                <Control
                  label="Size"
                  value={project.overlaySettings.countdown.sizePercent}
                  min={0.05}
                  max={0.32}
                  step={0.005}
                  onChange={(value) => setCountdown({ sizePercent: value })}
                />
                <Control
                  label="Position"
                  value={project.overlaySettings.countdown.yPercent}
                  min={0.12}
                  max={0.8}
                  step={0.005}
                  onChange={(value) => setCountdown({ yPercent: value })}
                />
                <button onClick={openCountdownTextDialog}>Final text: {project.overlaySettings.countdown.finalText}</button>
                <Control
                  label="Final text length"
                  value={project.overlaySettings.countdown.finalTextDurationSeconds}
                  min={0.1}
                  max={20}
                  step={0.1}
                  suffix="s"
                  onChange={(value) => setCountdown({ finalTextDurationSeconds: value })}
                />
                <label className="selectLine">
                  <span>Font</span>
                  <select
                    value={project.overlaySettings.countdown.font}
                    onChange={(event) => setCountdown({ font: event.currentTarget.value as CountdownFont })}
                  >
                    <option value="arial">Arial</option>
                    <option value="impact">Impact</option>
                    <option value="georgia">Georgia</option>
                    <option value="trebuchet">Trebuchet</option>
                    <option value="garamond">Garamond</option>
                    <option value="brush">Brush Script</option>
                    <option value="copperplate">Copperplate</option>
                    <option value="mono">Mono</option>
                  </select>
                </label>
                <label className="selectLine">
                  <span>Style</span>
                  <select
                    value={project.overlaySettings.countdown.textStyle}
                    onChange={(event) => setCountdown({ textStyle: event.currentTarget.value as CountdownTextStyle })}
                  >
                    <option value="regular">Regular</option>
                    <option value="bold">Bold</option>
                    <option value="italic">Italic</option>
                    <option value="bold-italic">Bold italic</option>
                    <option value="outline">Outline</option>
                    <option value="shadow">Shadow</option>
                    <option value="glow">Glow</option>
                  </select>
                </label>
                <ColorLine
                  label="Color"
                  value={project.overlaySettings.countdown.color}
                  onChange={(value) => setCountdown({ color: value })}
                />
                <label className="selectLine">
                  <span>Animation</span>
                  <select
                    value={project.overlaySettings.countdown.animation}
                    onChange={(event) => setCountdown({ animation: event.currentTarget.value as CountdownAnimation })}
                  >
                    <option value="none">None</option>
                    <option value="fade">Fade</option>
                    <option value="stomp">Stomp</option>
                    <option value="rise">Rise</option>
                    <option value="spin">Spin</option>
                    <option value="neon">Neon</option>
                    <option value="elastic">Elastic</option>
                  </select>
                </label>
                <label className="selectLine">
                  <span>Final animation</span>
                  <select
                    value={project.overlaySettings.countdown.finalTextAnimation}
                    onChange={(event) => setCountdown({ finalTextAnimation: event.currentTarget.value as CountdownEndTextAnimation })}
                  >
                    <option value="none">None</option>
                    <option value="rapid-blink">Rapid blink then vanish</option>
                    <option value="grow-fade">Grow and fade away</option>
                    <option value="pulse-vanish">Pulse then vanish</option>
                  </select>
                </label>
              </>
            ) : null}
          </div>
        </section>

        <section id="section-speedometer" className={sectionClass('speedometer')}>
          {sectionHeader('speedometer', 'Speedometer')}
          <label className="checkLine settingLine">
            <span>Show speedometer</span>
            <input
              type="checkbox"
              checked={project.overlaySettings.speedometer.enabled}
              onChange={(event) => setSpeedometer({ enabled: event.currentTarget.checked })}
            />
          </label>
          {project.overlaySettings.speedometer.enabled ? (
            <>
              <label className="selectLine">
                <span>Corner</span>
                <select
                  value={project.overlaySettings.speedometer.corner}
                  onChange={(event) => setSpeedometer({ corner: event.currentTarget.value as SpeedometerCorner })}
                >
                  <option value="top-left">Top left</option>
                  <option value="top-right">Top right</option>
                  <option value="bottom-left">Bottom left</option>
                  <option value="bottom-right">Bottom right</option>
                </select>
              </label>
              <label className="checkLine compactCheckLine">
                <span>Upside down</span>
                <input
                  type="checkbox"
                  checked={project.overlaySettings.speedometer.upsideDown}
                  onChange={(event) => setSpeedometer({ upsideDown: event.currentTarget.checked })}
                />
              </label>
              <Control
                label="Size"
                value={project.overlaySettings.speedometer.sizePercent}
                min={0.14}
                max={0.62}
                step={0.01}
                onChange={(value) => setSpeedometer({ sizePercent: value })}
              />
              <Control
                label="Opacity"
                value={project.overlaySettings.speedometer.opacity}
                min={0.1}
                max={1}
                step={0.01}
                onChange={(value) => setSpeedometer({ opacity: value })}
              />
              <label className="checkLine compactCheckLine">
                <span>Follow metronome fade</span>
                <input
                  type="checkbox"
                  checked={project.overlaySettings.speedometer.followMetronomeFade}
                  onChange={(event) => setSpeedometer({ followMetronomeFade: event.currentTarget.checked })}
                />
              </label>
              {!project.overlaySettings.speedometer.followMetronomeFade ? (
                <>
                  <label className="checkLine compactCheckLine">
                    <span>Fade in</span>
                    <input
                      type="checkbox"
                      checked={project.overlaySettings.speedometer.fadeInEnabled}
                      onChange={(event) => setSpeedometer({ fadeInEnabled: event.currentTarget.checked })}
                    />
                  </label>
                  {project.overlaySettings.speedometer.fadeInEnabled ? (
                    <>
                      <NumberLine
                        label="Fade in delay"
                        value={project.overlaySettings.speedometer.fadeInDelaySeconds}
                        step={0.01}
                        suffix="s"
                        onChange={(value) => setSpeedometer({ fadeInDelaySeconds: Math.max(0, value) })}
                      />
                      <NumberLine
                        label="Fade in time"
                        value={project.overlaySettings.speedometer.fadeInDurationSeconds}
                        step={0.01}
                        suffix="s"
                        onChange={(value) => setSpeedometer({ fadeInDurationSeconds: Math.max(0, value) })}
                      />
                    </>
                  ) : null}
                  <label className="checkLine compactCheckLine">
                    <span>Fade out</span>
                    <input
                      type="checkbox"
                      checked={project.overlaySettings.speedometer.fadeOutEnabled}
                      onChange={(event) => setSpeedometer({ fadeOutEnabled: event.currentTarget.checked })}
                    />
                  </label>
                  {project.overlaySettings.speedometer.fadeOutEnabled ? (
                    <>
                      <NumberLine
                        label="Fade out before end"
                        value={project.overlaySettings.speedometer.fadeOutBeforeEndSeconds}
                        step={0.01}
                        suffix="s"
                        onChange={(value) => setSpeedometer({ fadeOutBeforeEndSeconds: Math.max(0, value) })}
                      />
                      <NumberLine
                        label="Fade out time"
                        value={project.overlaySettings.speedometer.fadeOutDurationSeconds}
                        step={0.01}
                        suffix="s"
                        onChange={(value) => setSpeedometer({ fadeOutDurationSeconds: Math.max(0, value) })}
                      />
                    </>
                  ) : null}
                </>
              ) : null}
              <NumberLine
                label="Ignore frames under"
                value={project.overlaySettings.speedometer.ignoreFramesUnderSeconds}
                step={0.01}
                suffix="s"
                onChange={(value) => setSpeedometer({ ignoreFramesUnderSeconds: Math.max(0, value) })}
              />
              <ColorLine label="Needle" value={project.overlaySettings.speedometer.needleColor} onChange={(value) => setSpeedometer({ needleColor: value })} />
              <label className="checkLine compactCheckLine">
                <span>Show BPM text</span>
                <input
                  type="checkbox"
                  checked={project.overlaySettings.speedometer.textEnabled}
                  onChange={(event) => setSpeedometer({ textEnabled: event.currentTarget.checked })}
                />
              </label>
              {project.overlaySettings.speedometer.textEnabled ? (
                <label className="checkLine compactCheckLine">
                  <span>TPS</span>
                  <input
                    type="checkbox"
                    checked={project.overlaySettings.speedometer.tpsEnabled}
                    onChange={(event) => setSpeedometer({ tpsEnabled: event.currentTarget.checked })}
                  />
                </label>
              ) : null}
              {project.overlaySettings.speedometer.textEnabled ? (
                <ColorLine label="Text" value={project.overlaySettings.speedometer.textColor} onChange={(value) => setSpeedometer({ textColor: value })} />
              ) : null}
            </>
          ) : null}
        </section>

        <section id="section-bar" className={sectionClass('bar')}>
          {sectionHeader('bar', 'Bar')}
          <label className="checkLine">
            <span>Vertical</span>
            <input
              type="checkbox"
              checked={project.overlaySettings.bar.vertical}
              onChange={(event) => {
                const vertical = event.currentTarget.checked
                setOverlay((settings) => ({
                  ...settings,
                  bar: {
                    ...settings.bar,
                    vertical,
                    yPercent: Math.min(settings.bar.yPercent, barPositionMax(settings.bar.heightPercent))
                  }
                }))
              }}
            />
          </label>
          <ColorLine
            label="Color"
            value={project.overlaySettings.bar.color}
            onChange={(value) => setOverlay((settings) => ({ ...settings, bar: { ...settings.bar, color: value } }))}
          />
          <Control
            label={project.overlaySettings.bar.vertical ? 'Left/right position' : 'Up/down position'}
            value={Math.min(project.overlaySettings.bar.yPercent, barPositionMax(project.overlaySettings.bar.heightPercent))}
            min={0}
            max={barPositionMax(project.overlaySettings.bar.heightPercent)}
            step={0.005}
            onChange={(value) => setOverlay((settings) => ({ ...settings, bar: { ...settings.bar, yPercent: value } }))}
          />
          <Control
            label="Bar thickness"
            value={project.overlaySettings.bar.heightPercent}
            min={0.02}
            max={BAR_HEIGHT_MAX}
            step={0.005}
            onChange={(value) =>
              setOverlay((settings) => ({
                ...settings,
                bar: {
                  ...settings.bar,
                  heightPercent: value,
                  yPercent: Math.min(settings.bar.yPercent, barPositionMax(value))
                }
              }))
            }
          />
          <Control
            label="Opacity"
            value={project.overlaySettings.bar.opacity}
            min={0}
            max={1}
            step={0.01}
            onChange={(value) => setOverlay((settings) => ({ ...settings, bar: { ...settings.bar, opacity: value } }))}
          />
        </section>

        <section id="section-fades" className={sectionClass('fades')}>
          {sectionHeader('fades', 'Fades')}
          <label className="checkLine">
            <span>Fade in</span>
            <input
              type="checkbox"
              checked={project.overlaySettings.fade.fadeInEnabled}
              onChange={(event) => {
                const fadeInEnabled = event.currentTarget.checked
                setOverlay((settings) => ({
                  ...settings,
                  fade: { ...settings.fade, fadeInEnabled }
                }))
              }}
            />
          </label>
          <div className={`fadeSettingsPanel ${project.overlaySettings.fade.fadeInEnabled ? 'open' : ''}`}>
            {project.overlaySettings.fade.fadeInEnabled ? (
              <>
                <NumberLine
                  label="Wait before fade"
                  value={project.overlaySettings.fade.fadeInDelaySeconds}
                  step={0.05}
                  suffix="s"
                  onChange={(value) =>
                    setOverlay((settings) => ({
                      ...settings,
                      fade: { ...settings.fade, fadeInDelaySeconds: value }
                    }))
                  }
                />
                <NumberLine
                  label="Fade in time"
                  value={project.overlaySettings.fade.fadeInDurationSeconds}
                  step={0.05}
                  suffix="s"
                  onChange={(value) =>
                    setOverlay((settings) => ({
                      ...settings,
                      fade: { ...settings.fade, fadeInDurationSeconds: value }
                    }))
                  }
                />
              </>
            ) : null}
          </div>

          <label className="checkLine">
            <span>Fade out</span>
            <input
              type="checkbox"
              checked={project.overlaySettings.fade.fadeOutEnabled}
              onChange={(event) => {
                const fadeOutEnabled = event.currentTarget.checked
                setOverlay((settings) => ({
                  ...settings,
                  fade: { ...settings.fade, fadeOutEnabled }
                }))
              }}
            />
          </label>
          <div className={`fadeSettingsPanel ${project.overlaySettings.fade.fadeOutEnabled ? 'open' : ''}`}>
            {project.overlaySettings.fade.fadeOutEnabled ? (
              <>
                <NumberLine
                  label="Start before end"
                  value={project.overlaySettings.fade.fadeOutBeforeEndSeconds}
                  step={0.05}
                  suffix="s"
                  onChange={(value) =>
                    setOverlay((settings) => ({
                      ...settings,
                      fade: { ...settings.fade, fadeOutBeforeEndSeconds: value }
                    }))
                  }
                />
                <NumberLine
                  label="Fade out time"
                  value={project.overlaySettings.fade.fadeOutDurationSeconds}
                  step={0.05}
                  suffix="s"
                  onChange={(value) =>
                    setOverlay((settings) => ({
                      ...settings,
                      fade: { ...settings.fade, fadeOutDurationSeconds: value }
                    }))
                  }
                />
              </>
            ) : null}
          </div>
        </section>

        <section id="section-beatVisual" className={sectionClass('beatVisual')}>
          {sectionHeader('beatVisual', 'Beat Visual')}
          <label className="selectLine">
            <span>Type</span>
            <select
              value={project.overlaySettings.circle.mode}
              onChange={(event) => {
                const mode = event.currentTarget.value as BeatVisualMode
                setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, mode } }))
              }}
            >
              <option value="circle">Shape</option>
              <option value="image">Image</option>
            </select>
          </label>
          <label className="checkLine">
            <span>Invert shape spawn</span>
            <input
              type="checkbox"
              checked={project.overlaySettings.circle.invertSpawn}
              onChange={(event) => {
                const invertSpawn = event.currentTarget.checked
                setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, invertSpawn } }))
              }}
            />
          </label>
          {project.overlaySettings.circle.mode === 'image' ? (
            <>
              <div
                className="imageDropZone"
                onClick={() => imageInputRef.current?.click()}
                onDragOver={(event) => event.preventDefault()}
                onDrop={onBeatImageDrop}
              >
                <strong>{project.overlaySettings.circle.imagePath ? 'Image loaded' : 'Drop beat image'}</strong>
                <span>Recommended: transparent PNG or WebP, about 512x512 px. Use a transparent background.</span>
                {project.overlaySettings.circle.imagePath ? <code>{project.overlaySettings.circle.imagePath}</code> : null}
              </div>
              <input
                ref={imageInputRef}
                className="hiddenFileInput"
                type="file"
                accept="image/png,image/webp,image/jpeg,image/gif,image/*"
                onChange={async (event) => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ''
                  if (file) await setBeatImage(file)
                }}
              />
              <Control
                label="Image size"
                value={project.overlaySettings.circle.imageFitPercent}
                min={0.2}
                max={1.25}
                step={0.01}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, imageFitPercent: value } }))
                }
              />
              <Control
                label="Opacity"
                value={project.overlaySettings.circle.opacity}
                min={0}
                max={1}
                step={0.01}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, opacity: value } }))
                }
              />
              <Control
                label="Pulse scale"
                value={project.overlaySettings.circle.pulseScale}
                min={1}
                max={2.5}
                step={0.01}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, pulseScale: value } }))
                }
              />
              <Control
                label="Pulse time"
                value={project.overlaySettings.circle.pulseDuration}
                min={0.04}
                max={0.7}
                step={0.01}
                suffix="s"
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, pulseDuration: value } }))
                }
              />
            </>
          ) : (
            <>
              <label className="selectLine">
                <span>Shape</span>
                <select
                  value={project.overlaySettings.circle.shape}
                  onChange={(event) => {
                    const shape = event.currentTarget.value as BeatShape
                    setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, shape } }))
                  }}
                >
                  <option value="circle">Circle</option>
                  <option value="square">Square</option>
                  <option value="diamond">Diamond</option>
                  <option value="star">Star</option>
                  <option value="triangle">Triangle</option>
                  <option value="heart">Heart</option>
                </select>
              </label>
              <ColorLine
                label="Color"
                value={project.overlaySettings.circle.color}
                onChange={(value) => setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, color: value } }))}
              />
              <ColorLine
                label="Glow"
                value={project.overlaySettings.circle.glowColor}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, glowColor: value } }))
                }
              />
              <Control
                label="Shape size"
                value={project.overlaySettings.circle.radiusPercent}
                min={0.008}
                max={0.08}
                step={0.001}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, radiusPercent: value } }))
                }
              />
              <Control
                label="Opacity"
                value={project.overlaySettings.circle.opacity}
                min={0}
                max={1}
                step={0.01}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, opacity: value } }))
                }
              />
              <label className="checkLine">
                <span>Outline</span>
                <input
                  type="checkbox"
                  checked={project.overlaySettings.circle.outlineEnabled}
                  onChange={(event) => {
                    const outlineEnabled = event.currentTarget.checked
                    setOverlay((settings) => ({
                      ...settings,
                      circle: { ...settings.circle, outlineEnabled }
                    }))
                  }}
                />
              </label>
              <ColorLine
                label="Outline color"
                value={project.overlaySettings.circle.outlineColor}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, outlineColor: value } }))
                }
              />
              <Control
                label="Outline size"
                value={project.overlaySettings.circle.outlineThicknessPercent}
                min={0}
                max={0.025}
                step={0.001}
                onChange={(value) =>
                  setOverlay((settings) => ({
                    ...settings,
                    circle: { ...settings.circle, outlineThicknessPercent: value }
                  }))
                }
              />
              <Control
                label="Glow power"
                value={project.overlaySettings.circle.glowIntensity}
                min={0}
                max={1}
                step={0.01}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, glowIntensity: value } }))
                }
              />
              <Control
                label="Pulse scale"
                value={project.overlaySettings.circle.pulseScale}
                min={1}
                max={2.5}
                step={0.01}
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, pulseScale: value } }))
                }
              />
              <Control
                label="Pulse time"
                value={project.overlaySettings.circle.pulseDuration}
                min={0.04}
                max={0.7}
                step={0.01}
                suffix="s"
                onChange={(value) =>
                  setOverlay((settings) => ({ ...settings, circle: { ...settings.circle, pulseDuration: value } }))
                }
              />
            </>
          )}
          {false ? (
            <div className="heldKeyframeList">
              {project.heldKeyframes.map((held) => (
                <div className="heldKeyframeItem" key={held.id}>
                  <span>
                    {formatTime(held.start)} · {formatNumber(held.durationSeconds)}s
                  </span>
                  <code>{held.trailColor}</code>
                  <button onClick={() => removeHeldKeyframe(held.id)} title="Delete held keyframe">
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <section id="section-arrow" className={sectionClass('arrow')}>
          {sectionHeader('arrow', 'Arrow')}
          <label className="checkLine">
            <span>Invert arrow</span>
            <input
              type="checkbox"
              checked={project.overlaySettings.arrow.inverted}
              onChange={(event) => {
                const inverted = event.currentTarget.checked
                setOverlay((settings) => ({
                  ...settings,
                  arrow: { ...settings.arrow, inverted }
                }))
              }}
            />
          </label>
          <ColorLine
            label="Color"
            value={project.overlaySettings.arrow.color}
            onChange={(value) => setOverlay((settings) => ({ ...settings, arrow: { ...settings.arrow, color: value } }))}
          />
          <Control
            label="Size"
            value={project.overlaySettings.arrow.sizePercent}
            min={0.01}
            max={0.1}
            step={0.001}
            onChange={(value) =>
              setOverlay((settings) => ({ ...settings, arrow: { ...settings.arrow, sizePercent: value } }))
            }
          />
          <Control
            label="Offset"
            value={project.overlaySettings.arrow.yOffsetPercent}
            min={-0.04}
            max={0.08}
            step={0.001}
            onChange={(value) =>
              setOverlay((settings) => ({ ...settings, arrow: { ...settings.arrow, yOffsetPercent: value } }))
            }
          />
        </section>

        <section id="section-export" className={sectionClass('export')}>
          {sectionHeader('export', 'Export')}
          {!ffmpegReady ? (
            <div className="noticeBlock">
              <strong>FFmpeg required</strong>
              <span>Select a folder containing FFmpeg and FFprobe before export.</span>
              <button onClick={selectFfmpeg}>
                <FolderOpen size={17} /> Select FFmpeg
              </button>
            </div>
          ) : null}
          <Control
            label="Quality"
            value={crfToQuality(project.exportSettings.crf)}
            min={14}
            max={32}
            step={1}
            onChange={(value) =>
              setProject((previous) => ({ ...previous, exportSettings: { ...previous.exportSettings, crf: qualityToCrf(value) } }))
            }
          />
          <Control
            label="FPS"
            value={project.exportSettings.fps}
            min={24}
            max={120}
            step={1}
            onChange={(value) =>
              setProject((previous) => ({ ...previous, exportSettings: { ...previous.exportSettings, fps: value } }))
            }
          />
          <label className="selectLine">
            <span>Audio</span>
            <select
              value={project.exportSettings.audioMode}
              onChange={(event) => {
                const audioMode = event.currentTarget.value as 'copy' | 'aac'
                setProject((previous) => ({
                  ...previous,
                  exportSettings: { ...previous.exportSettings, audioMode }
                }))
              }}
            >
              <option value="copy">Copy</option>
              <option value="aac">AAC</option>
            </select>
          </label>
          <progress value={exportProgress.percent} max={100} />
          {exportProgress.outputPath ? (
            <button onClick={() => window.metronome.showItemInFolder(exportProgress.outputPath!)}>
              <FolderOpen size={17} /> Show
            </button>
          ) : null}
        </section>
      </aside>

      {keyframeMenu ? (
        <div
          className="keyframeContextMenu"
          style={{ left: keyframeMenu.x, top: keyframeMenu.y }}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button onClick={copySelectedKeyframes}>Copy</button>
          <button onClick={deleteSelectedKeyframes}>Delete</button>
        </div>
      ) : null}

      {presetNameDialogOpen ? (
        <div className="modalScrim" role="presentation">
          <section className="exportDialog" role="dialog" aria-modal="true" aria-labelledby="preset-name-title">
            <div className="exportDialogHeader">
              <h2 id="preset-name-title">Name this pre-set</h2>
              <span>Pattern</span>
            </div>
            <input
              className="dialogInput"
              value={presetNameDraft}
              maxLength={40}
              autoFocus
              onChange={(event) => setPresetNameDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void savePatternPreset()
                if (event.key === 'Escape') setPresetNameDialogOpen(false)
              }}
            />
            <div className="dialogActions">
              <button onClick={() => setPresetNameDialogOpen(false)}>Cancel</button>
              <button className="primaryButton" onClick={() => void savePatternPreset()}>
                Save
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {exportModalOpen ? (
        <div className="modalScrim" role="presentation">
          <section className="exportDialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
            <div className="exportDialogHeader">
              <h2 id="export-title">{exportActive ? 'Exporting video' : exportProgress.phase === 'done' ? 'Export complete' : 'Export problem'}</h2>
              <span>{exportProgress.phase}</span>
            </div>
            <progress value={exportProgress.percent} max={100} />
            <div className="exportProgressLine">
              <strong>{exportActive ? `${exportPercent}%` : exportProgress.phase === 'done' ? '100%' : 'Stopped'}</strong>
              <span>{exportProgress.message || 'Preparing export'}</span>
            </div>
            {exportProgress.seconds !== undefined ? <p>Rendered {formatTime(exportProgress.seconds)}</p> : null}
            {exportProgress.outputPath ? <p className="outputPath">{exportProgress.outputPath}</p> : null}
            <div className="dialogActions">
              {exportActive ? (
                <button onClick={cancelExport}>Cancel</button>
              ) : (
                <button onClick={() => setExportProgress({ phase: 'idle', percent: 0 })}>Close</button>
              )}
              {exportProgress.outputPath ? (
                <button className="primaryButton" onClick={() => window.metronome.showItemInFolder(exportProgress.outputPath!)}>
                  <FolderOpen size={17} /> Show
                </button>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}

      {ffmpegPromptOpen ? (
        <div className="modalScrim" role="presentation">
          <section className="exportDialog" role="dialog" aria-modal="true" aria-labelledby="ffmpeg-title">
            <div className="exportDialogHeader">
              <h2 id="ffmpeg-title">FFmpeg missing</h2>
              <span>Setup needed</span>
            </div>
            <p>Export needs FFmpeg and FFprobe. This commercial-safe build does not bundle FFmpeg; select your own FFmpeg folder before exporting.</p>
            <div className="dialogActions">
              <button onClick={() => setFfmpegPromptDismissed(true)}>Later</button>
              <button className="primaryButton" onClick={selectFfmpeg}>
                <FolderOpen size={17} /> Select FFmpeg
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {countdownTextDialogOpen ? (
        <div className="modalScrim" role="presentation">
          <section className="exportDialog" role="dialog" aria-modal="true" aria-labelledby="countdown-text-title">
            <div className="exportDialogHeader">
              <h2 id="countdown-text-title">Final timer text</h2>
              <span>After 1</span>
            </div>
            <input
              className="dialogInput"
              value={countdownTextDraft}
              maxLength={18}
              autoFocus
              onChange={(event) => setCountdownTextDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') saveCountdownFinalText()
                if (event.key === 'Escape') setCountdownTextDialogOpen(false)
              }}
            />
            <div className="dialogActions">
              <button onClick={() => setCountdownTextDialogOpen(false)}>Cancel</button>
              <button className="primaryButton" onClick={saveCountdownFinalText}>
                Save
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {pausePromptOpen ? (
        <div className="modalScrim" role="presentation">
          <section className="exportDialog" role="dialog" aria-modal="true" aria-labelledby="pause-title">
            <div className="exportDialogHeader">
              <h2 id="pause-title">Pause first</h2>
              <span>Timeline setting</span>
            </div>
            <p>Pause the video before changing tempo keyframes or timing settings. Visual settings can still be changed while the video plays.</p>
            <div className="dialogActions">
              <button className="primaryButton" onClick={() => setPausePromptOpen(false)}>
                OK
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  )
}

function Control(props: {
  label: string
  value: number
  min: number
  max: number
  step: number
  suffix?: string
  onChange: (value: number) => void
}): JSX.Element {
  return (
    <label className="control">
      <span>
        {props.label}
        <b>
          {formatNumber(props.value)}
          {props.suffix || ''}
        </b>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.currentTarget.value))}
      />
    </label>
  )
}

function NumberLine(props: { label: string; value: number; step: number; suffix?: string; onChange: (value: number) => void }): JSX.Element {
  return (
    <label className="numberLine">
      <span>{props.label}</span>
      <div>
        <input
          type="number"
          min={0}
          step={props.step}
          value={Number.isFinite(props.value) ? props.value : 0}
          onChange={(event) => {
            const next = Number(event.currentTarget.value)
            props.onChange(Number.isFinite(next) ? Math.max(0, next) : 0)
          }}
        />
        {props.suffix ? <b>{props.suffix}</b> : null}
      </div>
    </label>
  )
}

function ColorLine(props: { label: string; value: string; onChange: (value: string) => void }): JSX.Element {
  return (
    <label className="colorLine">
      <span>{props.label}</span>
      <input type="color" value={props.value} onChange={(event) => props.onChange(event.currentTarget.value)} />
      <code>{props.value}</code>
    </label>
  )
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const minutes = Math.floor(safe / 60)
  const whole = Math.floor(safe % 60)
  const fraction = Math.floor((safe - Math.floor(safe)) * 10)
  return `${minutes}:${whole.toString().padStart(2, '0')}.${fraction}`
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

function formatBpm(value: number): string {
  return value <= 0 ? 'No beats' : `${Math.round(value)} BPM`
}

function formatApproxBpm(value: number): string {
  return `~${Math.round(value)} BPM`
}

function crfToQuality(crf: number): number {
  return 46 - crf
}

function qualityToCrf(quality: number): number {
  return 46 - quality
}

export default App
