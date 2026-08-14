# Video Metronome Editor

Desktop editor for adding a beat/metronome overlay to a video.

## Run During Development

Use the bundled Codex runtime Node/pnpm paths if Node is not installed globally.

```powershell
$env:Path = 'C:\Users\hsu\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin;C:\Users\hsu\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin;' + $env:Path
pnpm dev
```

## Build And Package

Windows:

```powershell
$env:Path = 'C:\Users\hsu\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin;C:\Users\hsu\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin;' + $env:Path
pnpm package:win
```

The portable app is written to:

```text
release\VideoMetronomeEditor-win-x64\VideoMetronomeEditor.exe
```

Mac, run on macOS:

```bash
pnpm install
pnpm run package:mac
```

The app is written to:

```text
release/VideoMetronomeEditor-mac-arm64/Video Metronome Editor.app
```

Include `EULA.txt`, `THIRD_PARTY_NOTICES.txt`, Electron's `LICENSE`, and
`LICENSES.chromium.html` with any commercial distribution.

## FFmpeg

Export needs FFmpeg and FFprobe. On Windows these are normally `ffmpeg.exe` and
`ffprobe.exe`; on macOS they are normally `ffmpeg` and `ffprobe`.

For commercial/proprietary distribution, do not bundle GPL FFmpeg builds unless you are prepared to comply with GPL redistribution requirements. The current package script does not bundle FFmpeg by default. Users can select their own FFmpeg folder inside the app with the **FFmpeg** button.

Optional FFmpeg bundling is disabled by default. To opt in for a build where you are prepared to meet FFmpeg's redistribution requirements, set `BUNDLE_FFMPEG=1` before packaging and place both files in one of these folders:

```text
vendor\ffmpeg\bin
vendor\ffmpeg
bin
```

When enabled, the package script copies them into `resources\bin` when both files are present.
