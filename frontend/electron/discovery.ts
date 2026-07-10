import dgram from 'node:dgram'
import os from 'node:os'

export type HelloMsg = {
  type: 'hello'
  host: string
  wsPort: number
  httpPort: number
  token: string
}

function broadcastTargets(): string[] {
  const targets = new Set<string>(['255.255.255.255', '127.0.0.1'])
  const ifaces = os.networkInterfaces()
  for (const addrs of Object.values(ifaces)) {
    if (!addrs) continue
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue
      const parts = addr.address.split('.').map(Number)
      if (parts.length !== 4) continue
      const mask = addr.netmask.split('.').map(Number)
      const bcast = parts.map((p, i) => p | (~mask[i] & 255)).join('.')
      targets.add(bcast)
    }
  }
  return [...targets]
}

export function discoverServer(token: string, udpPort: number, timeoutMs = 2500): Promise<HelloMsg | null> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4')
    let settled = false

    const finish = (msg: HelloMsg | null) => {
      if (settled) return
      settled = true
      try {
        socket.close()
      } catch {
        /* ignore */
      }
      resolve(msg)
    }

    const timer = setTimeout(() => finish(null), timeoutMs)

    socket.on('message', (buf) => {
      try {
        const data = JSON.parse(buf.toString('utf8')) as HelloMsg
        if (data.type === 'hello' && data.host) {
          clearTimeout(timer)
          finish(data)
        }
      } catch {
        /* ignore */
      }
    })

    socket.on('error', () => {
      clearTimeout(timer)
      finish(null)
    })

    socket.bind(() => {
      socket.setBroadcast(true)
      const payload = Buffer.from(JSON.stringify({ type: 'discover', token }), 'utf8')
      for (const host of broadcastTargets()) {
        socket.send(payload, udpPort, host)
      }
    })
  })
}
