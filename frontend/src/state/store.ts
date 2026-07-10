export type Peer = {
  deviceId: string
  displayName: string
  platform: string
  lastSeen: number
}

export type ChatMessage = {
  messageId: string
  fromDeviceId: string
  toDeviceId: string
  text: string
  ts: number
}

export type ReceivedFile = {
  transferId: string
  fileName: string
  localPath: string
}

export type AppConfig = {
  deviceId: string
  displayName: string
  discoverToken: string
  udpPort: number
  manualHost: string
  manualPort: number
  receivePolicy: 'confirm' | 'silent'
  openAtLogin: boolean
  saveDir?: string
  lastSendToDeviceId?: string
  updateBaseUrl?: string
}

export type AppState = {
  deviceId: string
  displayName: string
  peers: Peer[]
  messages: ChatMessage[]
  connection: {
    status: 'connecting' | 'connected' | 'error' | 'disconnected'
    message?: string
    host?: string
  }
  config: Partial<AppConfig>
  receivedFile: ReceivedFile | null
  lastError?: string
}

export const initialState: AppState = {
  deviceId: '',
  displayName: '',
  peers: [],
  messages: [],
  connection: { status: 'disconnected' },
  config: {},
  receivedFile: null,
}
