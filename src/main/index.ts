import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeAssOverlay } from './overlayAss'
import { clamp, easeValue, generateBeats, overlayFadeOpacity, speedometerFadeSettings } from '../shared/beatScheduler'
import { expandProjectTempoSegments } from '../shared/patterns'
import type {
  AppSettings,
  ExportProgress,
  ExportRequest,
  ExportResult,
  ProjectState,
  VideoFileSelection,
  VideoProbe
} from '../shared/types'

let mainWindow: BrowserWindow | null = null
let currentExport: ChildProcessWithoutNullStreams | null = null
let exportCanceled = false

app.setName('Video Metronome Editor')

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 760,
    minHeight: 620,
    title: 'Video Metronome Editor',
    backgroundColor: '#101216',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        },
        {
          label: 'Edit',
          submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }]
        }
      ])
    )
  } else {
    Menu.setApplicationMenu(null)
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  createWindow()
  registerIpc()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

function registerIpc(): void {
  ipcMain.handle('settings:get', () => readSettings())

  ipcMain.handle('settings:save', (_event, nextSettings: AppSettings) => {
    const settings = mergeSettings(readSettings(), nextSettings)
    writeSettings(settings)
    return settings
  })

  ipcMain.handle('ffmpeg:select', async () => {
    const toolNames = ffmpegToolNames()
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: `Select ${toolNames.ffmpeg} or its folder`,
      properties: ['openFile', 'openDirectory'],
      filters: process.platform === 'win32' ? [{ name: 'FFmpeg', extensions: ['exe'] }] : undefined
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const resolved = resolveFfmpeg(result.filePaths[0])
    if (!resolved.ffmpegPath || !resolved.ffprobePath) {
      return { ok: false, message: `Select a folder containing runnable ${toolNames.ffmpeg} and ${toolNames.ffprobe}, or select ${toolNames.ffmpeg}.` }
    }
    const settings = readSettings()
    settings.ffmpeg = resolved
    writeSettings(settings)
    return { ok: true, settings }
  })

  ipcMain.handle('video:open', async (): Promise<VideoFileSelection | null> => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open video',
      properties: ['openFile'],
      filters: [{ name: 'Video files', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return videoSelection(result.filePaths[0])
  })

  ipcMain.handle('path:toFileUrl', (_event, filePath: string) => pathToFileURL(filePath).toString())

  ipcMain.handle('project:save', async (_event, project: ProjectState): Promise<string | null> => {
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Save project',
      defaultPath: 'metronome-project.vmp.json',
      filters: [{ name: 'Video Metronome Project', extensions: ['vmp.json'] }]
    })
    if (result.canceled || !result.filePath) return null
    const serializable = {
      ...project,
      videoUrl: undefined,
      overlaySettings: {
        ...project.overlaySettings,
        circle: { ...project.overlaySettings.circle, imageUrl: undefined }
      }
    }
    writeFileSync(result.filePath, JSON.stringify(serializable, null, 2), 'utf8')
    return result.filePath
  })

  ipcMain.handle('project:open', async (): Promise<ProjectState | null> => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open project',
      properties: ['openFile'],
      filters: [{ name: 'Video Metronome Project', extensions: ['vmp.json', 'json'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    let project: ProjectState
    try {
      project = JSON.parse(readFileSync(result.filePaths[0], 'utf8')) as ProjectState
    } catch {
      throw new Error('Could not open project. The selected file is not valid project JSON.')
    }
    if (project.videoPath && existsSync(project.videoPath)) {
      project.videoUrl = pathToFileURL(project.videoPath).toString()
    }
    if (project.overlaySettings?.circle?.imagePath && existsSync(project.overlaySettings.circle.imagePath)) {
      project.overlaySettings.circle.imageUrl = pathToFileURL(project.overlaySettings.circle.imagePath).toString()
    }
    return project
  })

  ipcMain.handle('export:start', async (_event, request: ExportRequest): Promise<ExportResult> => {
    return exportVideo(request.project)
  })

  ipcMain.handle('export:cancel', () => {
    if (currentExport) {
      exportCanceled = true
      currentExport.kill('SIGTERM')
    }
  })

  ipcMain.handle('shell:showItem', (_event, filePath: string) => shell.showItemInFolder(filePath))
}

function videoSelection(filePath: string): VideoFileSelection {
  return {
    path: filePath,
    url: pathToFileURL(filePath).toString(),
    name: path.basename(filePath)
  }
}

function readSettings(): AppSettings {
  const filePath = settingsPath()
  if (!existsSync(filePath)) return defaultSettings()
  try {
    const settings = mergeSettings(defaultSettings(), JSON.parse(readFileSync(filePath, 'utf8')) as Partial<AppSettings>)
    if (!hasValidFfmpeg(settings.ffmpeg)) {
      settings.ffmpeg = findBundledFfmpeg()
    }
    return settings
  } catch {
    return defaultSettings()
  }
}

function defaultSettings(): AppSettings {
  return {
    ffmpeg: findBundledFfmpeg(),
    preferences: {
      startWithZeroBpm: false
    },
    patternPresets: []
  }
}

function mergeSettings(base: AppSettings, patch: Partial<AppSettings>): AppSettings {
  return {
    ffmpeg: {
      ...base.ffmpeg,
      ...patch.ffmpeg
    },
    preferences: {
      ...base.preferences,
      ...patch.preferences
    },
    patternPresets: Array.isArray(patch.patternPresets) ? patch.patternPresets : base.patternPresets
  }
}

function writeSettings(settings: AppSettings): void {
  mkdirSync(path.dirname(settingsPath()), { recursive: true })
  writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8')
}

function settingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

function resolveFfmpeg(targetPath: string): AppSettings['ffmpeg'] {
  const stats = existsSync(targetPath) ? statSync(targetPath) : null
  const folder = stats?.isDirectory() ? targetPath : path.dirname(targetPath)
  const toolNames = ffmpegToolNames()
  const folders = [folder, path.join(folder, 'bin')]
  const match = folders
    .map((candidate) => ({
      ffmpegPath: path.join(candidate, toolNames.ffmpeg),
      ffprobePath: path.join(candidate, toolNames.ffprobe)
    }))
    .find((candidate) => hasExecutableTool(candidate.ffmpegPath) && hasExecutableTool(candidate.ffprobePath))
  return {
    ffmpegPath: match?.ffmpegPath,
    ffprobePath: match?.ffprobePath
  }
}

function hasValidFfmpeg(ffmpeg: AppSettings['ffmpeg'] | undefined): boolean {
  return Boolean(ffmpeg?.ffmpegPath && ffmpeg.ffprobePath && hasExecutableTool(ffmpeg.ffmpegPath) && hasExecutableTool(ffmpeg.ffprobePath))
}

function findBundledFfmpeg(): AppSettings['ffmpeg'] {
  const toolNames = ffmpegToolNames()
  const folders = [
    path.join(process.resourcesPath || '', 'bin'),
    path.join(app.getAppPath(), 'bin'),
    path.join(app.getAppPath(), '..', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ]

  for (const folder of folders) {
    const ffmpegPath = path.join(folder, toolNames.ffmpeg)
    const ffprobePath = path.join(folder, toolNames.ffprobe)
    if (hasExecutableTool(ffmpegPath) && hasExecutableTool(ffprobePath)) {
      return { ffmpegPath, ffprobePath }
    }
  }

  return {}
}

function ffmpegToolNames(): { ffmpeg: string; ffprobe: string } {
  return process.platform === 'win32'
    ? { ffmpeg: 'ffmpeg.exe', ffprobe: 'ffprobe.exe' }
    : { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
}

function hasExecutableTool(filePath: string): boolean {
  if (!existsSync(filePath)) return false
  if (process.platform === 'win32') return true
  try {
    accessSync(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

async function exportVideo(project: ProjectState): Promise<ExportResult> {
  if (currentExport) {
    throw new Error('An export is already running.')
  }

  exportCanceled = false

  if (!project.videoPath || !existsSync(project.videoPath)) {
    throw new Error('Open a video before exporting.')
  }

  const settings = readSettings()
  if (!hasValidFfmpeg(settings.ffmpeg)) {
    throw new Error('Set the FFmpeg path before exporting.')
  }
  const ffmpegPath = settings.ffmpeg.ffmpegPath
  const ffprobePath = settings.ffmpeg.ffprobePath
  if (!ffmpegPath || !ffprobePath) {
    throw new Error('Set the FFmpeg path before exporting.')
  }

  if (project.overlaySettings.circle.mode === 'image' && !project.overlaySettings.circle.imagePath) {
    throw new Error('Drop an image file before exporting in image mode.')
  }

  const saveResult = await dialog.showSaveDialog(mainWindow!, {
    title: 'Export video',
    defaultPath: project.exportSettings.outputPath || defaultExportName(project.videoPath),
    filters: [{ name: 'MP4 Video', extensions: ['mp4'] }]
  })
  if (saveResult.canceled || !saveResult.filePath) return { canceled: true }

  sendProgress({ phase: 'probing', percent: 0, message: 'Reading video info' })
  let probe: VideoProbe
  try {
    probe = await probeVideo(ffprobePath, project.videoPath)
  } catch (error) {
    if (exportCanceled) return { canceled: true }
    const fallbackProbe = projectProbeFallback(project)
    if (!fallbackProbe) throw error
    probe = fallbackProbe
    sendProgress({ phase: 'probing', percent: 2, message: 'Using preview video info' })
  }
  sendProgress({ phase: 'probing', percent: 4, message: 'Preparing overlay' })
  const tempDir = path.join(app.getPath('temp'), 'video-metronome-editor')
  const assPath = writeAssOverlay({
    width: probe.width,
    height: probe.height,
    duration: probe.duration || project.duration,
    tempoSegments: expandProjectTempoSegments(project),
    patternBlocks: project.patternBlocks || [],
    heldKeyframes: project.heldKeyframes || [],
    overlaySettings: project.overlaySettings,
    outputDir: tempDir,
    includeBeats: project.overlaySettings.circle.mode !== 'image'
  })

  const commonExportOptions = {
    ffmpegPath,
    inputPath: project.videoPath,
    outputPath: saveResult.filePath,
    duration: probe.duration || project.duration,
    crf: project.exportSettings.crf,
    fps: project.exportSettings.fps,
    audioMode: project.exportSettings.audioMode
  }
  const speedometerPath = project.overlaySettings.speedometer.enabled ? speedometerFacePath(project.overlaySettings.speedometer.upsideDown) : undefined

  if (project.overlaySettings.circle.mode === 'image' && project.overlaySettings.circle.imagePath) {
    sendProgress({ phase: 'rendering', percent: 0, message: 'Starting FFmpeg export' })
    await runFfmpegWithImageOverlay({
      ...commonExportOptions,
      assPath,
      imagePath: project.overlaySettings.circle.imagePath,
      speedometerPath,
      width: probe.width,
      height: probe.height,
      project
    })
  } else if (speedometerPath) {
    sendProgress({ phase: 'rendering', percent: 0, message: 'Starting FFmpeg export' })
    await runFfmpegWithSpeedometerOverlay({
      ...commonExportOptions,
      assPath,
      speedometerPath,
      width: probe.width,
      height: probe.height,
      project
    })
  } else {
    sendProgress({ phase: 'rendering', percent: 0, message: 'Starting FFmpeg export' })
    await runFfmpeg({
      ...commonExportOptions,
      assPath
    })
  }

  if (exportCanceled) return { canceled: true }

  sendProgress({ phase: 'done', percent: 100, outputPath: saveResult.filePath, message: 'Export complete' })
  return { canceled: false, outputPath: saveResult.filePath }
}

function defaultExportName(videoPath: string): string {
  const parsed = path.parse(videoPath)
  return path.join(parsed.dir, `${parsed.name}-metronome.mp4`)
}

function speedometerFacePath(upsideDown: boolean): string {
  const fileName = upsideDown ? 'speedometer-face-upside-down.png' : 'speedometer-face.png'
  const packagedPath = path.join(app.getAppPath(), 'assets', fileName)
  if (existsSync(packagedPath)) return packagedPath
  const devPath = path.join(process.cwd(), 'assets', fileName)
  if (existsSync(devPath)) return devPath
  throw new Error(`Speedometer asset is missing: ${fileName}`)
}

function projectProbeFallback(project: ProjectState): VideoProbe | null {
  const width = Number(project.videoWidth)
  const height = Number(project.videoHeight)
  const duration = Number(project.duration)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || !Number.isFinite(duration) || duration <= 0) {
    return null
  }
  return {
    width,
    height,
    duration,
    fps: 60,
    hasAudio: true
  }
}

function probeVideo(ffprobePath: string, videoPath: string): Promise<VideoProbe> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      '-show_format',
      videoPath
    ])
    currentExport = child
    let stdout = ''
    let stderr = ''
    let settled = false
    const timeout = setTimeout(() => {
      if (settled) return
      settled = true
      if (currentExport === child) currentExport = null
      child.kill('SIGTERM')
      reject(new Error('Video probing timed out. Try moving the video to a local folder, shortening the file path, or re-encoding the video.'))
    }, 8000)
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (currentExport === child) currentExport = null
      callback()
    }
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.on('error', (error) => {
      finish(() => reject(new Error(`Could not start ffprobe: ${error.message}`)))
    })
    child.on('close', (code) => {
      finish(() => {
        if (exportCanceled) {
          reject(new Error('Export canceled.'))
          return
        }
        if (code !== 0) {
          reject(new Error(stderr || 'ffprobe failed.'))
          return
        }
        let data: any
        try {
          data = JSON.parse(stdout)
        } catch {
          reject(new Error('ffprobe returned unreadable video info.'))
          return
        }
        const videoStream = data.streams.find((stream: any) => stream.codec_type === 'video')
        const audioStream = data.streams.find((stream: any) => stream.codec_type === 'audio')
        if (!videoStream) {
          reject(new Error('No video stream found.'))
          return
        }
        const width = Number(videoStream.width)
        const height = Number(videoStream.height)
        const duration = Number(data.format?.duration || videoStream.duration || 0)
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
          reject(new Error('ffprobe returned incomplete video dimensions.'))
          return
        }
        resolve({
          width,
          height,
          duration,
          fps: parseRate(videoStream.avg_frame_rate || videoStream.r_frame_rate) || 60,
          hasAudio: Boolean(audioStream)
        })
      })
    })
  })
}

function runFfmpeg(options: {
  ffmpegPath: string
  inputPath: string
  assPath: string
  outputPath: string
  duration: number
  crf: number
  fps: number
  audioMode: 'copy' | 'aac'
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-i',
      options.inputPath,
      '-vf',
      `ass=filename='${escapeFilterPath(options.assPath)}'`,
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      String(options.crf),
      '-r',
      String(options.fps),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-progress',
      'pipe:1',
      '-nostats'
    ]

    if (options.audioMode === 'copy') {
      args.push('-c:a', 'copy')
    } else {
      args.push('-c:a', 'aac', '-b:a', '192k')
    }

    args.push(options.outputPath)

    currentExport = spawn(options.ffmpegPath, args)
    let stderr = ''
    currentExport.stdout.on('data', (chunk) => {
      const text = chunk.toString()
      for (const line of text.split(/\r?\n/)) {
        const [key, value] = line.split('=')
        if (key === 'out_time_ms' || key === 'out_time_us') {
          const seconds = Number(value) / 1_000_000
          sendProgress({
            phase: 'rendering',
            percent: clamp((seconds / Math.max(options.duration, 0.01)) * 100, 0, 99),
            seconds,
            message: 'Rendering overlay'
          })
        }
      }
    })
    currentExport.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    currentExport.on('error', (error) => {
      currentExport = null
      sendProgress({ phase: 'error', percent: 0, message: `Could not start FFmpeg: ${error.message}` })
      reject(new Error(`Could not start FFmpeg: ${error.message}`))
    })
    currentExport.on('close', (code) => {
      currentExport = null
      if (exportCanceled) {
        resolve()
        return
      }
      if (code === 0) {
        resolve()
        return
      }
      sendProgress({ phase: 'error', percent: 0, message: stderr || 'FFmpeg export failed.' })
      reject(new Error(stderr || 'FFmpeg export failed.'))
    })
  })
}

function runFfmpegWithImageOverlay(options: {
  ffmpegPath: string
  inputPath: string
  assPath: string
  imagePath: string
  speedometerPath?: string
  outputPath: string
  duration: number
  crf: number
  fps: number
  audioMode: 'copy' | 'aac'
  width: number
  height: number
  project: ProjectState
}): Promise<void> {
  const filter = buildImageOverlayFilter({
    ...options,
    speedometerInputIndex: options.speedometerPath ? 2 : undefined
  })
  const filterPath = writeFilterScript(filter)
  const imageInputs = [
    '-loop',
    '1',
    '-i',
    options.imagePath,
    ...(options.speedometerPath ? ['-loop', '1', '-i', options.speedometerPath] : [])
  ]
  return runFfmpegProcess({
    ffmpegPath: options.ffmpegPath,
    args: [
      '-y',
      '-i',
      options.inputPath,
      ...imageInputs,
      '-filter_complex_script',
      filterPath,
      '-map',
      '[vout]',
      '-map',
      '0:a?',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      String(options.crf),
      '-r',
      String(options.fps),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-shortest',
      '-progress',
      'pipe:1',
      '-nostats',
      ...audioArgs(options.audioMode),
      options.outputPath
    ],
    duration: options.duration
  })
}

function runFfmpegWithSpeedometerOverlay(options: {
  ffmpegPath: string
  inputPath: string
  assPath: string
  speedometerPath: string
  outputPath: string
  duration: number
  crf: number
  fps: number
  audioMode: 'copy' | 'aac'
  width: number
  height: number
  project: ProjectState
}): Promise<void> {
  const filter = `${buildAssBaseFilter({
    assPath: options.assPath,
    width: options.width,
    height: options.height,
    duration: options.duration,
    project: options.project,
    speedometerInputIndex: 1
  }).join(';')};[base]format=yuv420p[vout]`
  const filterPath = writeFilterScript(filter)

  return runFfmpegProcess({
    ffmpegPath: options.ffmpegPath,
    args: [
      '-y',
      '-i',
      options.inputPath,
      '-loop',
      '1',
      '-i',
      options.speedometerPath,
      '-filter_complex_script',
      filterPath,
      '-map',
      '[vout]',
      '-map',
      '0:a?',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      String(options.crf),
      '-r',
      String(options.fps),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-shortest',
      '-progress',
      'pipe:1',
      '-nostats',
      ...audioArgs(options.audioMode),
      options.outputPath
    ],
    duration: options.duration
  })
}

interface ImageOverlayStep {
  start: number
  end: number
  x1: number
  x2?: number
  y1: number
  y2?: number
  height: number
  opacity: number
}

interface ImageOverlayLane {
  height: number
  opacity: number
  steps: ImageOverlayStep[]
}

const MAX_IMAGE_OVERLAY_STEPS_PER_LANE = 40

function buildImageOverlayFilter(options: {
  assPath: string
  width: number
  height: number
  duration: number
  project: ProjectState
  speedometerInputIndex?: number
}): string {
  const { project } = options
  const overlay = project.overlaySettings
  const vertical = Boolean(overlay.bar.vertical)
  const barThickness = (vertical ? options.width : options.height) * overlay.bar.heightPercent
  const barWidth = vertical ? barThickness : options.width
  const barHeight = vertical ? options.height : barThickness
  const barX = vertical ? clamp(options.width * overlay.bar.yPercent, 0, Math.max(0, options.width - barWidth)) : 0
  const barY = vertical ? 0 : clamp(options.height * overlay.bar.yPercent, 0, Math.max(0, options.height - barHeight))
  const imageHeight = Math.max(1, Math.round(barThickness * overlay.circle.imageFitPercent))
  const centerX = barX + barWidth / 2
  const centerY = barY + barHeight / 2
  const spawnOffset = imageHeight
  const startX = overlay.circle.invertSpawn ? -spawnOffset : options.width + spawnOffset
  const startY = overlay.circle.invertSpawn ? -spawnOffset : options.height + spawnOffset
  const lookahead = Math.max(0.05, overlay.timing.lookaheadSeconds)
  const pulseDuration = Math.max(0.04, overlay.circle.pulseDuration)
  const beats = generateBeats(expandProjectTempoSegments(project), options.duration, overlay.timing).filter((beat) => {
    return beat.hitTime + pulseDuration >= 0 && beat.hitTime - lookahead <= options.duration
  })
  const heldKeyframes = project.heldKeyframes || []

  const base = buildAssBaseFilter(options).join(';')
  if (beats.length === 0 && heldKeyframes.length === 0) return `${base};[base]format=yuv420p[vout]`

  const steps: ImageOverlayStep[] = []

  for (const beat of beats) {
    const appearTime = beat.hitTime - lookahead
    const travelStart = Math.max(0, appearTime)
    const travelEnd = clamp(beat.hitTime, 0, options.duration)

    if (travelEnd > travelStart) {
      const startProgress = clamp((travelStart - appearTime) / lookahead, 0, 1)
      const endProgress = clamp((travelEnd - appearTime) / lookahead, 0, 1)
      const fadeOpacity = overlayFadeOpacity((travelStart + travelEnd) / 2, options.duration, overlay.fade)
      const x1 = lerp(startX, centerX, easeValue(overlay.timing.easing, startProgress))
      const x2 = lerp(startX, centerX, easeValue(overlay.timing.easing, endProgress))
      const y1 = vertical ? lerp(startY, centerY, easeValue(overlay.timing.easing, startProgress)) : centerY
      const y2 = vertical ? lerp(startY, centerY, easeValue(overlay.timing.easing, endProgress)) : centerY
      if (fadeOpacity > 0) {
        steps.push({
          start: travelStart,
          end: travelEnd,
          x1: vertical ? centerX : x1,
          x2: vertical ? centerX : x2,
          y1,
          y2,
          height: imageHeight,
          opacity: overlay.circle.opacity * fadeOpacity
        })
      }
    }

    const pulseStart = clamp(beat.hitTime, 0, options.duration)
    const pulseEnd = clamp(beat.hitTime + pulseDuration, 0, options.duration)
    if (pulseEnd > pulseStart) {
      const fadeOpacity = overlayFadeOpacity((pulseStart + pulseEnd) / 2, options.duration, overlay.fade)
      const scale = Math.max(1, overlay.circle.pulseScale)
      const opacity = overlay.circle.opacity * 0.72 * fadeOpacity
      const height = Math.max(1, Math.round(imageHeight * scale))
      steps.push({
        start: pulseStart,
        end: pulseEnd,
        x1: centerX,
        y1: centerY,
        height,
        opacity
      })
    }
  }

  for (const held of heldKeyframes) {
    const holdDuration = Math.max(0.1, held.durationSeconds)
    const lookahead = Math.max(0.1, held.lookaheadSeconds || held.durationSeconds)
    const hit = clamp(held.start, 0, options.duration)
    const start = Math.max(0, hit - lookahead)
    const travelDuration = Math.max(0.001, hit - start)
    if (hit <= start) continue

    const fadeOpacity = overlayFadeOpacity((start + hit) / 2, options.duration, overlay.fade)
    if (fadeOpacity > 0) {
      steps.push({
        start,
        end: hit,
        x1: vertical ? centerX : startX,
        x2: vertical ? centerX : centerX,
        y1: vertical ? startY : centerY,
        y2: vertical ? centerY : centerY,
        height: imageHeight,
        opacity: overlay.circle.opacity * fadeOpacity
      })
    }

    const pulseStart = clamp(hit, 0, options.duration)
    const pulseEnd = clamp(hit + pulseDuration, 0, options.duration)
    if (pulseEnd > pulseStart) {
      const pulseFadeOpacity = overlayFadeOpacity((pulseStart + pulseEnd) / 2, options.duration, overlay.fade)
      const heldPulseScale = Math.max(1, overlay.circle.pulseScale)
      steps.push({
        start: pulseStart,
        end: pulseEnd,
        x1: centerX,
        y1: centerY,
        height: Math.max(1, Math.round(imageHeight * heldPulseScale)),
        opacity: overlay.circle.opacity * 0.72 * pulseFadeOpacity
      })
    }
  }

  if (steps.length === 0) return `${base};[base]format=yuv420p[vout]`

  const lanes = imageOverlayLanes(steps)
    .flatMap((lane) => imageOverlayLaneChunks(lane, MAX_IMAGE_OVERLAY_STEPS_PER_LANE))
  const filters = [base]
  if (lanes.length === 1) {
    filters.push(`[1:v]format=rgba[img_lane_0]`)
  } else {
    const splitLabels = lanes.map((_, index) => `[img_lane_${index}]`).join('')
    filters.push(`[1:v]format=rgba,split=${lanes.length}${splitLabels}`)
  }
  let inputLabel = 'base'

  lanes.forEach((lane, index) => {
    const imageLabel = `scaled_img_${index}`
    const outputLabel = `v_img_${index}`
    const xExpr = imageOverlayPositionExpr(lane.steps, 'x')
    const yExpr = imageOverlayPositionExpr(lane.steps, 'y')
    const enableExpr = lane.steps.map((step) => `between(t\\,${fmt(step.start)}\\,${fmt(step.end)})`).join('+')

    filters.push(`[img_lane_${index}]scale=-1:${Math.round(lane.height)},colorchannelmixer=aa=${fmt(lane.opacity)}[${imageLabel}]`)
    filters.push(
      `[${inputLabel}][${imageLabel}]overlay=x='${xExpr}':y='${yExpr}':enable='${enableExpr}'[${outputLabel}]`
    )
    inputLabel = outputLabel
  })

  filters.push(`[${inputLabel}]format=yuv420p[vout]`)

  return filters.join(';')
}

function imageOverlayLanes(steps: Array<{
  start: number
  end: number
  height: number
  opacity: number
  x1: number
  x2?: number
  y1: number
  y2?: number
}>): Array<{
  height: number
  opacity: number
  steps: Array<{
    start: number
    end: number
    height: number
    opacity: number
    x1: number
    x2?: number
    y1: number
    y2?: number
  }>
}> {
  const groups = new Map<string, ImageOverlayLane[]>()
  const sorted = [...steps]
    .filter((step) => step.end > step.start && step.opacity > 0)
    .sort((a, b) => a.start - b.start || a.end - b.end)

  for (const step of sorted) {
    const opacity = clamp(Math.round(step.opacity * 100) / 100, 0, 1)
    const key = `${Math.round(step.height)}:${opacity.toFixed(2)}`
    const group = groups.get(key) || []
    let lane = group.find((candidate) => candidate.steps[candidate.steps.length - 1]?.end <= step.start + 0.0001)
    if (!lane) {
      lane = { height: Math.round(step.height), opacity, steps: [] }
      group.push(lane)
      groups.set(key, group)
    }
    lane.steps.push({ ...step, height: Math.round(step.height), opacity })
  }

  return [...groups.values()].flat()
}

function imageOverlayLaneChunks(lane: ImageOverlayLane, maxSteps: number): ImageOverlayLane[] {
  if (lane.steps.length <= maxSteps) return [lane]

  const chunks: ImageOverlayLane[] = []
  for (let index = 0; index < lane.steps.length; index += maxSteps) {
    chunks.push({
      height: lane.height,
      opacity: lane.opacity,
      steps: lane.steps.slice(index, index + maxSteps)
    })
  }
  return chunks
}

function imageOverlayPositionExpr(
  steps: Array<{ start: number; end: number; x1: number; x2?: number; y1: number; y2?: number }>,
  axis: 'x' | 'y'
): string {
  const fallback = axis === 'x' ? '-overlay_w' : '-overlay_h'
  return steps
    .slice()
    .reverse()
    .reduce((next, step) => {
      const from = axis === 'x' ? step.x1 : step.y1
      const to = axis === 'x' ? step.x2 : step.y2
      const base =
        to === undefined
          ? `${fmt(from)}-${axis === 'x' ? 'overlay_w' : 'overlay_h'}/2`
          : `${fmt(from)}+(${fmt(to)}-${fmt(from)})*((t-${fmt(step.start)})/${fmt(Math.max(0.001, step.end - step.start))})-${
              axis === 'x' ? 'overlay_w' : 'overlay_h'
            }/2`
      return `if(between(t\\,${fmt(step.start)}\\,${fmt(step.end)})\\,${base}\\,${next})`
    }, fallback)
}

function buildAssBaseFilter(options: {
  assPath: string
  width: number
  height: number
  duration: number
  project: ProjectState
  speedometerInputIndex?: number
}): string[] {
  const speedometer = options.project.overlaySettings.speedometer
  if (!speedometer.enabled || options.speedometerInputIndex === undefined) {
    return [`[0:v]ass=filename='${escapeFilterPath(options.assPath)}'[base]`]
  }

  const frame = speedometerFrame(options.width, options.height, options.project)
  const fadeSegments = overlayFadeSegments(options.duration, options.project)
  if (fadeSegments.length === 0) {
    return [`[0:v]ass=filename='${escapeFilterPath(options.assPath)}'[base]`]
  }

  const filters: string[] = []
  if (fadeSegments.length === 1) {
    filters.push(
      `[${options.speedometerInputIndex}:v]format=rgba,scale=${Math.round(frame.width)}:-1,colorchannelmixer=aa=${fmt(speedometer.opacity * fadeSegments[0].opacity)}[speedometer_face_0]`
    )
    filters.push(
      `[0:v][speedometer_face_0]overlay=x=${fmt(frame.x)}:y=${fmt(frame.y)}:enable='between(t\\,${fmt(fadeSegments[0].start)}\\,${fmt(fadeSegments[0].end)})'[speedometer_base_0]`
    )
    filters.push(`[speedometer_base_0]ass=filename='${escapeFilterPath(options.assPath)}'[base]`)
    return filters
  }

  const labels = fadeSegments.map((_, index) => `[speedometer_src_${index}]`).join('')
  filters.push(`[${options.speedometerInputIndex}:v]format=rgba,scale=${Math.round(frame.width)}:-1,split=${fadeSegments.length}${labels}`)
  let inputLabel = '0:v'
  fadeSegments.forEach((segment, index) => {
    const faceLabel = `speedometer_face_${index}`
    const outputLabel = `speedometer_base_${index}`
    filters.push(`[speedometer_src_${index}]colorchannelmixer=aa=${fmt(speedometer.opacity * segment.opacity)}[${faceLabel}]`)
    filters.push(
      `[${inputLabel}][${faceLabel}]overlay=x=${fmt(frame.x)}:y=${fmt(frame.y)}:enable='between(t\\,${fmt(segment.start)}\\,${fmt(segment.end)})'[${outputLabel}]`
    )
    inputLabel = outputLabel
  })
  filters.push(`[${inputLabel}]ass=filename='${escapeFilterPath(options.assPath)}'[base]`)
  return filters
}

function overlayFadeSegments(duration: number, project: ProjectState): Array<{ start: number; end: number; opacity: number }> {
  const safeDuration = Math.max(0, duration)
  const fade = speedometerFadeSettings(project.overlaySettings.speedometer, project.overlaySettings.fade)
  const boundaries = new Set<number>([0, safeDuration])
  const segmentCount = 12

  if (fade.fadeInEnabled) {
    const start = clamp(fade.fadeInDelaySeconds, 0, safeDuration)
    const fadeDuration = Math.max(0, fade.fadeInDurationSeconds)
    const end = clamp(start + fadeDuration, 0, safeDuration)
    boundaries.add(start)
    boundaries.add(end)
    if (end > start) {
      for (let index = 1; index < segmentCount; index += 1) {
        boundaries.add(start + ((end - start) * index) / segmentCount)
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
      for (let index = 1; index < segmentCount; index += 1) {
        boundaries.add(start + ((end - start) * index) / segmentCount)
      }
    }
  }

  const times = [...boundaries].sort((a, b) => a - b)
  const segments: Array<{ start: number; end: number; opacity: number }> = []
  for (let index = 0; index < times.length - 1; index += 1) {
    const start = times[index]
    const end = times[index + 1]
    if (end <= start) continue
    const opacity = overlayFadeOpacity((start + end) / 2, safeDuration, fade)
    if (opacity > 0) segments.push({ start, end, opacity })
  }

  return segments.length > 0 ? segments : [{ start: 0, end: safeDuration, opacity: 1 }]
}

function speedometerFrame(width: number, height: number, project: ProjectState): { x: number; y: number; width: number; height: number } {
  const speedometer = project.overlaySettings.speedometer
  const gaugeWidth = Math.max(90, Math.min(width, height) * speedometer.sizePercent)
  const gaugeHeight = gaugeWidth * (1024 / 1536)
  const margin = Math.max(5, Math.min(width, height) * 0.013)
  const right = speedometer.corner.endsWith('right')
  const bottom = speedometer.corner.startsWith('bottom')
  return {
    x: right ? width - margin - gaugeWidth : margin,
    y: bottom ? height - margin - gaugeHeight : margin,
    width: gaugeWidth,
    height: gaugeHeight
  }
}

function writeFilterScript(filter: string): string {
  const tempDir = path.join(app.getPath('temp'), 'video-metronome-editor')
  mkdirSync(tempDir, { recursive: true })
  const filePath = path.join(tempDir, `filter-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.fffilter`)
  writeFileSync(filePath, filter, 'utf8')
  return filePath
}

function runFfmpegProcess(options: {
  ffmpegPath: string
  args: string[]
  duration: number
}): Promise<void> {
  return new Promise((resolve, reject) => {
    currentExport = spawn(options.ffmpegPath, options.args)
    let stderr = ''
    currentExport.stdout.on('data', (chunk) => {
      const text = chunk.toString()
      for (const line of text.split(/\r?\n/)) {
        const [key, value] = line.split('=')
        if (key === 'out_time_ms' || key === 'out_time_us') {
          const seconds = Number(value) / 1_000_000
          sendProgress({
            phase: 'rendering',
            percent: clamp((seconds / Math.max(options.duration, 0.01)) * 100, 0, 99),
            seconds,
            message: 'Rendering overlay'
          })
        }
      }
    })
    currentExport.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    currentExport.on('error', (error) => {
      currentExport = null
      sendProgress({ phase: 'error', percent: 0, message: `Could not start FFmpeg: ${error.message}` })
      reject(new Error(`Could not start FFmpeg: ${error.message}`))
    })
    currentExport.on('close', (code) => {
      currentExport = null
      if (exportCanceled) {
        resolve()
        return
      }
      if (code === 0) {
        resolve()
        return
      }
      sendProgress({ phase: 'error', percent: 0, message: stderr || 'FFmpeg export failed.' })
      reject(new Error(stderr || 'FFmpeg export failed.'))
    })
  })
}

function audioArgs(audioMode: 'copy' | 'aac'): string[] {
  return audioMode === 'copy' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
}

function sendProgress(progress: ExportProgress): void {
  mainWindow?.webContents.send('export:progress', progress)
}

function parseRate(rate: string): number {
  const [numerator, denominator] = rate.split('/').map(Number)
  if (!numerator || !denominator) return Number(rate) || 0
  return numerator / denominator
}

function fmt(value: number): string {
  return Number(value.toFixed(4)).toString()
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}
