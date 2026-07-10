# LanPortal Protocol (Phase 1)

## Ports

| Channel | Default bind | Purpose |
|---------|--------------|---------|
| UDP | `0.0.0.0:29765` | LAN discovery |
| HTTP / WebSocket | `0.0.0.0:8787` | Signaling + file relay |

Server binds all interfaces by default (`LANPORTAL_BIND_HOST=0.0.0.0`). UDP hello replies with the server's LAN IPv4 (prefers `192.168.x.x` / `10.x.x.x`).

Discover token default: `lanportal`.

## UDP Discovery

Client broadcasts to `255.255.255.255:29765` (and/or subnet broadcast):

```json
{ "type": "discover", "token": "lanportal" }
```

Server unicasts reply to the sender:

```json
{
  "type": "hello",
  "host": "192.168.1.10",
  "wsPort": 8787,
  "httpPort": 8787,
  "token": "lanportal"
}
```

`host` is the server LAN IP the client should connect to. Clients may also set a manual host as fallback.

## WebSocket `/ws`

Connect: `ws://{host}:{wsPort}/ws`

All messages are JSON objects with a `type` field.

### register (client → server)

```json
{
  "type": "register",
  "deviceId": "uuid",
  "displayName": "Alice-PC",
  "platform": "win32"
}
```

### register_ok (server → client)

```json
{
  "type": "register_ok",
  "deviceId": "uuid",
  "serverTime": 1710000000000
}
```

### presence (server → clients)

Full online roster after register and on join/leave:

```json
{
  "type": "presence",
  "peers": [
    {
      "deviceId": "uuid",
      "displayName": "Alice-PC",
      "platform": "win32",
      "lastSeen": 1710000000000
    }
  ]
}
```

### heartbeat (client → server)

```json
{ "type": "heartbeat", "deviceId": "uuid" }
```

### heartbeat_ack (server → client)

```json
{ "type": "heartbeat_ack", "serverTime": 1710000000000 }
```

Heartbeat interval: 15s. Server drops clients silent for >45s.

### chat (client → server → target)

```json
{
  "type": "chat",
  "messageId": "uuid",
  "fromDeviceId": "uuid",
  "toDeviceId": "uuid",
  "text": "hello",
  "ts": 1710000000000
}
```

Server forwards to `toDeviceId` if online; otherwise replies to sender:

```json
{
  "type": "chat_fail",
  "messageId": "uuid",
  "reason": "offline"
}
```

### transfer_offer (client → server → target)

```json
{
  "type": "transfer_offer",
  "transferId": "uuid",
  "fromDeviceId": "uuid",
  "toDeviceId": "uuid",
  "fileName": "notes.txt",
  "fileSize": 1024,
  "mimeType": "text/plain"
}
```

Server creates an in-memory pipe for `transferId`. If target offline:

```json
{
  "type": "transfer_fail",
  "transferId": "uuid",
  "reason": "offline"
}
```

Otherwise forwards offer to target.

### transfer_accept / transfer_reject (target → server → sender)

```json
{
  "type": "transfer_accept",
  "transferId": "uuid",
  "fromDeviceId": "uuid",
  "toDeviceId": "uuid"
}
```

```json
{
  "type": "transfer_reject",
  "transferId": "uuid",
  "fromDeviceId": "uuid",
  "toDeviceId": "uuid",
  "reason": "user_rejected"
}
```

### transfer_done / transfer_fail

```json
{
  "type": "transfer_done",
  "transferId": "uuid"
}
```

```json
{
  "type": "transfer_fail",
  "transferId": "uuid",
  "reason": "timeout|cancelled|pipe_error|offline"
}
```

## HTTP File Relay

Same host/port as WebSocket.

### Upload (sender)

`POST /transfer/{transferId}`

- Body: raw file bytes
- Headers: `Content-Type: application/octet-stream`, optional `Content-Length`
- Server writes into the in-memory pipe for that transfer

### Download (receiver)

`GET /transfer/{transferId}`

- Response: raw file bytes streamed from the pipe
- Headers: `Content-Type: application/octet-stream`, `X-File-Name`, `X-File-Size` when known

### Lifecycle

1. Sender sends `transfer_offer` over WS (server allocates pipe).
2. Receiver accepts (or auto-accepts per policy).
3. Sender `POST`s file; receiver `GET`s concurrently (or after accept).
4. When both sides finish, server emits `transfer_done` to both.
5. Unused transfers expire after 120 seconds.

Phase 1 does not persist files to disk on the server.
