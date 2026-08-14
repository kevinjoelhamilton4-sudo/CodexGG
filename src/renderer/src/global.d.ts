import type { AppSettings, ExportProgress, ExportRequest, ExportResult, ProjectState, VideoFileSelection } from '../../shared/types'

declare global {
  interface Window {
    metronome: {
      getSettings: () => Promise<AppSettings>
      saveSettings: (settings: AppSettings) => Promise<AppSettings>
      selectFfmpeg: () => Promise<{ ok: boolean; message?: string; settings?: AppSettings } | null>
      openVideo: () => Promise<VideoFileSelection | null>
      pathToFileUrl: (filePath: string) => Promise<string>
      getPathForFile: (file: File) => string
      saveProject: (project: ProjectState) => Promise<string | null>
      openProject: () => Promise<ProjectState | null>
      exportVideo: (request: ExportRequest) => Promise<ExportResult>
      cancelExport: () => Promise<void>
      showItemInFolder: (filePath: string) => Promise<void>
      onExportProgress: (callback: (progress: ExportProgress) => void) => () => void
    }
  }
}

export {}
