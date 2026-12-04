import { contextBridge, ipcRenderer } from 'electron'
import type {
  BuildConfig,
  BuildLogLine,
  BuildProgress,
  CloudProgress,
  DesktopApi,
  ImportKeyRequest,
  Lang,
  NewKeyRequest,
  SavedProject
} from '@shared/types'

const api: DesktopApi = {
  detectEnv: () => ipcRenderer.invoke('env:detect'),

  pickIcon: () => ipcRenderer.invoke('dialog:pickIcon'),
  pickKeystore: () => ipcRenderer.invoke('dialog:pickKeystore'),
  pickOutputDir: () => ipcRenderer.invoke('dialog:pickOutputDir'),

  startBuild: (config: BuildConfig) => ipcRenderer.invoke('build:start', config),
  cancelBuild: () => ipcRenderer.invoke('build:cancel'),

  openPath: (target: string) => ipcRenderer.invoke('shell:openPath', target),
  showItemInFolder: (target: string) => ipcRenderer.invoke('shell:showItem', target),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),

  getDefaults: () => ipcRenderer.invoke('config:getDefaults'),
  saveConfig: (config: BuildConfig) => ipcRenderer.invoke('config:save', config),
  loadConfig: () => ipcRenderer.invoke('config:load'),

  onLog: (cb: (line: BuildLogLine) => void) => {
    const handler = (_e: unknown, line: BuildLogLine): void => cb(line)
    ipcRenderer.on('build:log', handler)
    return () => {
      ipcRenderer.removeListener('build:log', handler)
    }
  },

  onProgress: (cb: (p: BuildProgress) => void) => {
    const handler = (_e: unknown, p: BuildProgress): void => cb(p)
    ipcRenderer.on('build:progress', handler)
    return () => {
      ipcRenderer.removeListener('build:progress', handler)
    }
  },

  checkDeps: () => ipcRenderer.invoke('deps:check'),
  installDeps: () => ipcRenderer.invoke('deps:install'),
  onDepsProgress: (cb) => {
    const handler = (_e: unknown, p: Parameters<typeof cb>[0]): void => cb(p)
    ipcRenderer.on('deps:progress', handler)
    return () => {
      ipcRenderer.removeListener('deps:progress', handler)
    }
  },

  listProjects: () => ipcRenderer.invoke('projects:list'),
  saveProject: (project: SavedProject) => ipcRenderer.invoke('projects:save', project),
  deleteProject: (id: string) => ipcRenderer.invoke('projects:delete', id),

  getAppInfo: () => ipcRenderer.invoke('app:info'),

  getLang: () => ipcRenderer.invoke('lang:get'),
  setLang: (lang: Lang) => ipcRenderer.invoke('lang:set', lang),

  listKeys: () => ipcRenderer.invoke('keys:list'),
  createKey: (req: NewKeyRequest) => ipcRenderer.invoke('keys:create', req),
  importKey: (req: ImportKeyRequest) => ipcRenderer.invoke('keys:import', req),
  deleteKey: (id: string) => ipcRenderer.invoke('keys:delete', id),
  revealKeyPassword: (id: string) => ipcRenderer.invoke('keys:reveal', id),

  checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),

  fetchSiteIcon: (url: string) => ipcRenderer.invoke('favicon:fetch', url),

  cloudTokenStatus: () => ipcRenderer.invoke('cloud:tokenStatus'),
  setCloudToken: (token: string) => ipcRenderer.invoke('cloud:setToken', token),
  startCloudBuild: (config: BuildConfig) => ipcRenderer.invoke('cloud:start', config),
  cancelCloudBuild: () => ipcRenderer.invoke('cloud:cancel'),
  onCloudProgress: (cb: (p: CloudProgress) => void) => {
    const handler = (_e: unknown, p: CloudProgress): void => cb(p)
    ipcRenderer.on('cloud:progress', handler)
    return () => {
      ipcRenderer.removeListener('cloud:progress', handler)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
