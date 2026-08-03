import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ChatMsg, ChatThread } from './chatHelpers'

export type { ChatMsg, ChatThread }

export type PreloadAPI = {
  getConfig: () => Promise<Record<string, unknown>>
  saveConfig: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>
  getDevice: () => Promise<{ deviceId: string; displayName: string }>
  toggleExpand: () => Promise<boolean>
  expand: () => Promise<void>
  collapse: () => Promise<void>
  moveBallBy: (dx: number, dy: number) => Promise<string | null>
  revealBallForDrag: () => Promise<void>
  snapBallToEdge: () => Promise<{ x: number; y: number; docked: string | null } | null>
  setBallOverlay: (active: boolean) => Promise<{ x: number; y: number; docked: string; width: number; height: number } | null>
  setBallMousePassthrough: (passthrough: boolean) => Promise<void>
  resetBallPosition: () => Promise<{ x: number; y: number } | null>
  sendChat: (toDeviceId: string, text: string) => Promise<void>
  listChatThreads: () => Promise<ChatThread[]>
  getChatMessages: (peerUserId: string) => Promise<ChatMsg[]>
  clearChatThread: (peerUserId: string) => Promise<ChatThread[]>
  markChatRead: (peerUserId: string) => Promise<ChatThread[]>
  sendChatToUser: (peerUserId: string, text: string) => Promise<{ ok: boolean; reason?: string; messageId?: string }>
  retryChat: (peerUserId: string, messageId: string) => Promise<{ ok: boolean; reason?: string }>
  sendFiles: (toDeviceId: string, filePaths: string[]) => Promise<{ count: number }>
  sendFilesToUser: (toUserId: string, filePaths: string[]) => Promise<{ ok: boolean }>
  sendFilesToGroup: (groupId: string, filePaths: string[]) => Promise<{ ok: boolean }>
  createGroup: (name: string) => Promise<void>
  joinGroup: (groupId: string) => Promise<void>
  leaveGroup: (groupId: string) => Promise<void>
  expandPaths: (paths: string[]) => Promise<string[]>
  pickSaveDir: () => Promise<string | null>
  reconnect: () => Promise<void>
  offerFiles: (toDeviceId: string, filePaths: string[]) => Promise<void>
  acceptTransfer: (transferId: string) => Promise<void>
  rejectTransfer: (transferId: string) => Promise<void>
  writeClipboard: (text: string) => Promise<void>
  prepareFileDrag: () => boolean
  startDrag: (filePath: string | string[]) => boolean
  showItem: (filePath: string) => Promise<void>
  getVersion: () => Promise<string>
  getHistory: () => Promise<unknown[]>
  clearHistory: () => Promise<unknown[]>
  expandEntries: (paths: string[]) => Promise<{ path: string; relativePath: string }[]>
  checkForUpdates: (baseUrl?: string) => Promise<{
    ok: boolean
    currentVersion: string
    latestVersion?: string
    updateAvailable?: boolean
    notes?: string
    downloadPageUrl?: string
    setupUrl?: string | null
    error?: string
  }>
  downloadUpdate: (setupUrl: string) => Promise<{ ok: boolean; path?: string; error?: string }>
  openExternal: (url: string) => Promise<void>
  onEvent: (cb: (evt: unknown) => void) => () => void
  pathsFromDrop: (files: File[]) => string[]
}

const api: PreloadAPI = {
  getConfig: () => ipcRenderer.invoke('app:get-config'),
  saveConfig: (patch) => ipcRenderer.invoke('app:save-config', patch),
  getDevice: () => ipcRenderer.invoke('app:get-device'),
  toggleExpand: () => ipcRenderer.invoke('ui:toggle-expand'),
  expand: () => ipcRenderer.invoke('ui:expand'),
  collapse: () => ipcRenderer.invoke('ui:collapse'),
  moveBallBy: (dx, dy) => ipcRenderer.invoke('ball:move-by', dx, dy),
  revealBallForDrag: () => ipcRenderer.invoke('ball:reveal-for-drag'),
  snapBallToEdge: () => ipcRenderer.invoke('ball:snap'),
  setBallOverlay: (active) => ipcRenderer.invoke('ball:set-overlay', active),
  setBallMousePassthrough: (passthrough) => ipcRenderer.invoke('ball:set-mouse-passthrough', passthrough),
  resetBallPosition: () => ipcRenderer.invoke('ui:reset-ball-position'),
  sendChat: (toDeviceId, text) => ipcRenderer.invoke('lan:send-chat', toDeviceId, text),
  listChatThreads: () => ipcRenderer.invoke('chat:listThreads'),
  getChatMessages: (peerUserId) => ipcRenderer.invoke('chat:getMessages', peerUserId),
  clearChatThread: (peerUserId) => ipcRenderer.invoke('chat:clearThread', peerUserId),
  markChatRead: (peerUserId) => ipcRenderer.invoke('chat:markRead', peerUserId),
  sendChatToUser: (peerUserId, text) => ipcRenderer.invoke('chat:send', peerUserId, text),
  retryChat: (peerUserId, messageId) => ipcRenderer.invoke('chat:retry', peerUserId, messageId),
  sendFiles: (toDeviceId, filePaths) => ipcRenderer.invoke('transfer:send-files', filePaths, toDeviceId),
  sendFilesToUser: (toUserId, filePaths) => ipcRenderer.invoke('transfer:send-to-user', filePaths, toUserId),
  sendFilesToGroup: (groupId, filePaths) => ipcRenderer.invoke('transfer:send-to-group', filePaths, groupId),
  createGroup: (name) => ipcRenderer.invoke('group:create', name),
  joinGroup: (groupId) => ipcRenderer.invoke('group:join', groupId),
  leaveGroup: (groupId) => ipcRenderer.invoke('group:leave', groupId),
  expandPaths: (paths) => ipcRenderer.invoke('files:expand-paths', paths),
  expandEntries: (paths) => ipcRenderer.invoke('files:expand-entries', paths),
  pickSaveDir: () => ipcRenderer.invoke('dialog:pick-save-dir'),
  reconnect: () => ipcRenderer.invoke('lan:reconnect'),
  offerFiles: (toDeviceId, filePaths) => ipcRenderer.invoke('transfer:send-files', filePaths, toDeviceId),
  acceptTransfer: (transferId) => ipcRenderer.invoke('transfer:accept', transferId),
  rejectTransfer: (transferId) => ipcRenderer.invoke('transfer:reject', transferId),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:write', text),
  prepareFileDrag: () => {
    const result = ipcRenderer.sendSync('drag:prepare') as { ok?: boolean }
    return !!result?.ok
  },
  startDrag: (filePath) => {
    const result = ipcRenderer.sendSync('drag:start', filePath) as { ok: boolean }
    return !!result?.ok
  },
  showItem: (filePath) => ipcRenderer.invoke('shell:show-item', filePath),
  getVersion: () => ipcRenderer.invoke('app:get-version'),
  getHistory: () => ipcRenderer.invoke('history:list'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  checkForUpdates: (baseUrl?: string) => ipcRenderer.invoke('app:check-updates', baseUrl),
  downloadUpdate: (setupUrl) => ipcRenderer.invoke('app:download-update', setupUrl),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  onEvent: (cb) => {
    const listener = (_: Electron.IpcRendererEvent, evt: unknown) => cb(evt)
    ipcRenderer.on('lan:event', listener)
    return () => ipcRenderer.removeListener('lan:event', listener)
  },
  pathsFromDrop: (files) => {
    const paths: string[] = []
    for (const f of files) {
      try {
        const p = webUtils.getPathForFile(f)
        if (p) paths.push(p)
      } catch {
        const legacy = (f as File & { path?: string }).path
        if (legacy) paths.push(legacy)
      }
    }
    return paths
  },
}

contextBridge.exposeInMainWorld('lanportal', api)
