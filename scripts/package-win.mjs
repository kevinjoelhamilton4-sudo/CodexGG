import { cp, mkdir, rm, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronDist = path.join(root, 'node_modules', 'electron', 'dist')
const outDir = path.join(root, 'out')
const releaseDir = path.join(root, 'release', 'VideoMetronomeEditor-win-x64')
const resourcesDir = path.join(releaseDir, 'resources')
const appDir = path.join(resourcesDir, 'app')
const assetsDir = path.join(root, 'assets')
const binDir = path.join(resourcesDir, 'bin')
const shouldBundleFfmpeg = process.env.BUNDLE_FFMPEG === '1'

assertInside(root, releaseDir)

if (!existsSync(path.join(electronDist, 'electron.exe'))) {
  throw new Error('Electron runtime is missing. Run pnpm install first.')
}

if (!existsSync(path.join(outDir, 'main', 'index.js'))) {
  throw new Error('Build output is missing. Run pnpm build first.')
}

await rm(releaseDir, { recursive: true, force: true })
await mkdir(releaseDir, { recursive: true })
await cp(electronDist, releaseDir, { recursive: true })
const exePath = path.join(releaseDir, 'VideoMetronomeEditor.exe')
await rename(path.join(releaseDir, 'electron.exe'), exePath)

await mkdir(appDir, { recursive: true })
await cp(outDir, path.join(appDir, 'out'), { recursive: true })
if (existsSync(assetsDir)) {
  await cp(assetsDir, path.join(appDir, 'assets'), { recursive: true })
}

await writeFile(
  path.join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: 'video-metronome-editor',
      version: '0.1.0',
      license: 'UNLICENSED',
      type: 'module',
      main: 'out/main/index.js'
    },
    null,
    2
  )
)

const noticesPath = path.join(root, 'THIRD_PARTY_NOTICES.txt')
if (existsSync(noticesPath)) {
  await cp(noticesPath, path.join(releaseDir, 'THIRD_PARTY_NOTICES.txt'))
}

const eulaPath = path.join(root, 'EULA.txt')
if (existsSync(eulaPath)) {
  await cp(eulaPath, path.join(releaseDir, 'EULA.txt'))
}

const ffmpegFolder = shouldBundleFfmpeg ? findFfmpegFolder() : undefined
if (ffmpegFolder) {
  await mkdir(binDir, { recursive: true })
  await cp(path.join(ffmpegFolder, 'ffmpeg.exe'), path.join(binDir, 'ffmpeg.exe'))
  await cp(path.join(ffmpegFolder, 'ffprobe.exe'), path.join(binDir, 'ffprobe.exe'))
}

await writeFile(
  path.join(releaseDir, 'README.txt'),
  [
    'Video Metronome Editor',
    '',
    'Run VideoMetronomeEditor.exe to start the app.',
    '',
    ffmpegFolder
      ? 'FFmpeg was bundled into resources\\bin. Confirm its license before distributing this build.'
      : 'FFmpeg was not bundled. In the app, use the FFmpeg button to select a folder containing ffmpeg.exe and ffprobe.exe.',
    '',
    'Optional FFmpeg bundling is disabled by default. To opt in, set BUNDLE_FFMPEG=1 and place ffmpeg.exe and ffprobe.exe in one of these before packaging:',
    '- VideoMetronomeEditor\\vendor\\ffmpeg\\bin',
    '- VideoMetronomeEditor\\vendor\\ffmpeg',
    '- VideoMetronomeEditor\\bin',
    '',
    'Review EULA.txt before distributing or using this build commercially.',
    '',
    'See THIRD_PARTY_NOTICES.txt for dependency notices.'
  ].join('\r\n')
)

console.log(`Packaged ${releaseDir}`)

function findFfmpegFolder() {
  const candidates = [
    path.join(root, 'vendor', 'ffmpeg', 'bin'),
    path.join(root, 'vendor', 'ffmpeg'),
    path.join(root, 'bin')
  ]

  return candidates.find((folder) => {
    return existsSync(path.join(folder, 'ffmpeg.exe')) && existsSync(path.join(folder, 'ffprobe.exe'))
  })
}

function assertInside(parent, child) {
  const relative = path.relative(parent, child)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Refusing to write outside project folder: ${child}`)
  }
}
