import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { randomUUID } from 'node:crypto'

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
  status?: 'ok' | 'fail'
  detail?: string
}

const MAX_ITEMS = 400

function historyPath() {
  return path.join(app.getPath('userData'), 'history.json')
}

export function loadHistory(): HistoryItem[] {
  try {
    const raw = fs.readFileSync(historyPath(), 'utf8')
    const parsed = JSON.parse(raw) as HistoryItem[]
    return Array.isArray(parsed) ? parsed.slice(0, MAX_ITEMS) : []
  } catch {
    return []
  }
}

export function saveHistory(items: HistoryItem[]) {
  fs.mkdirSync(path.dirname(historyPath()), { recursive: true })
  fs.writeFileSync(historyPath(), JSON.stringify(items.slice(0, MAX_ITEMS), null, 2), 'utf8')
}

export function appendHistory(item: Omit<HistoryItem, 'id'> & { id?: string }): HistoryItem[] {
  const nextItem: HistoryItem = { ...item, id: item.id || randomUUID() }
  const list = [nextItem, ...loadHistory()].slice(0, MAX_ITEMS)
  saveHistory(list)
  return list
}

export function clearHistory() {
  saveHistory([])
  return [] as HistoryItem[]
}
