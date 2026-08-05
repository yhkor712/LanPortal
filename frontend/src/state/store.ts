export type DeviceInfo = {
  deviceId: string
  deviceName: string
  platform: string
  lastSeen: number
}

export type UserPresence = {
  userId: string
  displayName: string
  devices: DeviceInfo[]
}

export type GroupInfo = {
  groupId: string
  name: string
  memberUserIds: string[]
}

export type Peer = {
  deviceId: string
  displayName: string
  deviceName?: string
  userId?: string
  platform: string
  lastSeen: number
}

export type ChatMessage = {
  messageId: string
  peerUserId: string
  fromUserId: string
  fromDeviceId: string
  toDeviceId?: string
  text: string
  ts: number
  direction: 'in' | 'out'
  status?: 'sent' | 'failed' | 'pending'
}

export type ChatThread = {
  peerUserId: string
  peerName: string
  updatedAt: number
  lastText: string
  unread: number
}

export type ReceivedFile = {
  transferId: string
  fileName: string
  localPath: string
}

export type HistoryItem = {
  id: string
  kind: 'chat' | 'transfer'
  ts: number
  peerId?: string
  peerName?: string
  text?: string
  direction?: 'in' | 'out'
  fileName?: string
  localPath?: string
  count?: number
  status?: 'ok' | 'fail' | 'interrupted'
  detail?: string
}

export type TransferProgress = {
  transferId: string
  phase: string
  fileName?: string
  bytesSent?: number
  bytesTotal?: number
  reason?: string
  recoverable?: boolean
}

export type AppConfig = {
  deviceId: string
  displayName: string
  userName?: string
  userPin?: string
  userId?: string
  deviceName?: string
  roomPin?: string
  discoverToken: string
  udpPort: number
  manualHost: string
  manualPort: number
  receivePolicy: 'confirm' | 'silent'
  openAtLogin: boolean
  saveDir?: string
  lastSendToDeviceId?: string
  updateBaseUrl?: string
  autoCheckUpdate?: boolean
  silentUpdate?: boolean
  uiPillSize?: 's' | 'm' | 'l'
  uiOpacity?: number
  uiAccent?: 'teal' | 'blue' | 'mono'
}

export type AppState = {
  deviceId: string
  displayName: string
  userId: string
  peers: Peer[]
  users: UserPresence[]
  groups: GroupInfo[]
  messages: ChatMessage[]
  chatThreads: ChatThread[]
  activePeerUserId: string
  connection: {
    status: 'connecting' | 'connected' | 'error' | 'disconnected'
    message?: string
    host?: string
  }
  config: Partial<AppConfig>
  receivedFiles: ReceivedFile[]
  history: HistoryItem[]
  transfers: TransferProgress[]
  lastError?: string
}

export const initialState: AppState = {
  deviceId: '',
  displayName: '',
  userId: '',
  peers: [],
  users: [],
  groups: [],
  messages: [],
  chatThreads: [],
  activePeerUserId: '',
  connection: { status: 'disconnected' },
  config: {},
  receivedFiles: [],
  history: [],
  transfers: [],
}
