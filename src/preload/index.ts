import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppSettings, ExportProgress, ExportRequest, ProjectState } from '../shared/types'

contextBridge.exposeInMainWorld('metronome', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('settings:save', settings),
  selectFfmpeg: () => ipcRenderer.invoke('ffmpeg:select'),
  openVideo: () => ipcRenderer.invoke('video:open'),
  pathToFileUrl: (filePath: string) => ipcRenderer.invoke('path:toFileUrl', filePath),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  saveProject: (project: ProjectState) => ipcRenderer.invoke('project:save', project),
  openProject: () => ipcRenderer.invoke('project:open'),
  exportVideo: (request: ExportRequest) => ipcRenderer.invoke('export:start', request),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  showItemInFolder: (filePath: string) => ipcRenderer.invoke('shell:showItem', filePath),
  onExportProgress: (callback: (progress: ExportProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ExportProgress) => callback(progress)
    ipcRenderer.on('export:progress', listener)
    return () => ipcRenderer.removeListener('export:progress', listener)
  }
})
