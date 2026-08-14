import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') {
  throw new Error('Mac packaging must be run on macOS so Electron.app and macOS signing/notarization tools are available.')
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronApp = path.join(root, 'node_modules', 'electron', 'dist', 'Electron.app')
const outDir = path.join(root, 'out')
const releaseDir = path.join(root, 'release', `VideoMetronomeEditor-mac-${process.arch}`)
const appBundle = path.join(releaseDir, 'Video Metronome Editor.app')
const resourcesDir = path.join(appBundle, 'Contents', 'Resources')
const appDir = path.join(resourcesDir, 'app')
const assetsDir = path.join(root, 'assets')

assertInside(root, releaseDir)

if (!existsSync(electronApp)) {
  throw new Error('Electron.app is missing. Run pnpm install on the Mac first.')
}

if (!existsSync(path.join(outDir, 'main', 'index.js'))) {
  throw new Error('Build output is missing. Run pnpm build first.')
}

await rm(releaseDir, { recursive: true, force: true })
await mkdir(releaseDir, { recursive: true })
dittoCopy(electronApp, appBundle)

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

await rewriteMainInfoPlist(path.join(appBundle, 'Contents', 'Info.plist'))
await rewriteHelperInfoPlists(path.join(appBundle, 'Contents', 'Frameworks'))

const noticesPath = path.join(root, 'THIRD_PARTY_NOTICES.txt')
if (existsSync(noticesPath)) {
  await cp(noticesPath, path.join(releaseDir, 'THIRD_PARTY_NOTICES.txt'))
}

const eulaPath = path.join(root, 'EULA.txt')
if (existsSync(eulaPath)) {
  await cp(eulaPath, path.join(releaseDir, 'EULA.txt'))
}

await writeFile(
  path.join(releaseDir, 'README-MAC.txt'),
  [
    'Video Metronome Editor for macOS',
    '',
    'FFmpeg is not bundled. Install FFmpeg separately, then use the FFmpeg button in the app.',
    '',
    'Common Homebrew path: /opt/homebrew/bin',
    'Common Intel Homebrew path: /usr/local/bin',
    '',
    'Run the app:',
    '1. Open Video Metronome Editor.app.',
    '2. Select FFmpeg if the app asks for it.',
    '3. Export a short video to confirm your setup.',
    '',
    'If macOS asks for confirmation when opening an app downloaded from the internet, follow the macOS security prompt.'
  ].join('\n')
)

adHocSign(appBundle)
verifyAppBundle(appBundle)

console.log(`Packaged ${appBundle}`)

async function rewriteMainInfoPlist(plistPath) {
  const original = await readFile(plistPath, 'utf8')
  let next = original
  next = replacePlistValue(next, 'CFBundleName', 'Video Metronome Editor')
  next = replacePlistValue(next, 'CFBundleDisplayName', 'Video Metronome Editor')
  next = replacePlistValue(next, 'CFBundleIdentifier', 'com.videometronome.editor')
  await writeFile(plistPath, next)
}

async function rewriteHelperInfoPlists(frameworksDir) {
  if (!existsSync(frameworksDir)) return
  const entries = await readdir(frameworksDir, { withFileTypes: true })
  const helpers = entries.filter((entry) => entry.isDirectory() && entry.name.startsWith('Electron Helper') && entry.name.endsWith('.app'))

  for (const helper of helpers) {
    const helperName = helper.name.replace(/\.app$/, '').replace(/^Electron/, 'Video Metronome Editor')
    const suffix = helperName
      .replace(/^Video Metronome Editor Helper/, '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
    const bundleId = suffix ? `com.videometronome.editor.helper.${suffix}` : 'com.videometronome.editor.helper'
    const plistPath = path.join(frameworksDir, helper.name, 'Contents', 'Info.plist')
    if (!existsSync(plistPath)) continue

    const original = await readFile(plistPath, 'utf8')
    let next = original
    next = replacePlistValue(next, 'CFBundleName', helperName)
    next = replacePlistValue(next, 'CFBundleDisplayName', helperName)
    next = replacePlistValue(next, 'CFBundleIdentifier', bundleId)
    await writeFile(plistPath, next)
  }
}

function replacePlistValue(plist, key, value) {
  const pattern = new RegExp(`(<key>${escapeRegex(key)}</key>\\s*<string>)([^<]*)(</string>)`)
  if (pattern.test(plist)) {
    return plist.replace(pattern, `$1${value}$3`)
  }
  return plist.replace('</dict>', `  <key>${key}</key>\n  <string>${value}</string>\n</dict>`)
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function adHocSign(appBundlePath) {
  const result = spawnSync('codesign', ['--force', '--deep', '--sign', '-', appBundlePath], {
    encoding: 'utf8'
  })
  if (result.error) {
    console.warn(`Skipped ad-hoc signing: ${result.error.message}`)
    return
  }
  if (result.status !== 0) {
    console.warn(`Ad-hoc signing failed:\n${result.stderr || result.stdout}`)
    return
  }
  console.log('Applied local ad-hoc signature.')
}

function dittoCopy(source, destination) {
  const result = spawnSync('ditto', [source, destination], {
    encoding: 'utf8'
  })
  if (result.error) {
    throw new Error(`ditto copy failed: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`ditto copy failed:\n${result.stderr || result.stdout}`)
  }
}

function verifyAppBundle(appBundlePath) {
  const requiredPaths = [
    path.join(appBundlePath, 'Contents', 'Info.plist'),
    path.join(appBundlePath, 'Contents', 'MacOS', 'Electron'),
    path.join(appBundlePath, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework')
  ]

  const missing = requiredPaths.filter((requiredPath) => !existsSync(requiredPath))
  if (missing.length > 0) {
    throw new Error(`Packaged app bundle is missing required macOS files:\n${missing.join('\n')}`)
  }
}

function assertInside(parent, child) {
  const relative = path.relative(parent, child)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Refusing to write outside project folder: ${child}`)
  }
}
