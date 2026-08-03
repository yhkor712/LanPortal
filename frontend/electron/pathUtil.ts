/** Pure path helpers — safe to unit-test without Electron. */

export function sanitizeSegment(name: string) {
  return name.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+$/, '_') || 'file'
}

/** Split a relative path, drop `.` / `..`, sanitize each segment. */
export function normalizeRelativeParts(relativeName: string): string[] {
  const parts = relativeName
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..')
    .map(sanitizeSegment)
  return parts.length ? parts : ['file']
}

export function formatTransferPercent(bytesSent: number, bytesTotal: number): number {
  if (!bytesTotal || bytesTotal <= 0) return 0
  return Math.min(100, Math.round((bytesSent / bytesTotal) * 100))
}

export function shouldReconnectForConfig(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
): boolean {
  const keys = [
    'manualHost',
    'manualPort',
    'discoverToken',
    'udpPort',
    'roomPin',
    'userName',
    'userPin',
    'displayName',
    'deviceName',
    'deviceId',
  ]
  return keys.some((k) => prev[k] !== next[k])
}
