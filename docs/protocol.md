# LanPortal Protocol

## Ports

| Channel | Default bind | Purpose |
|---------|--------------|---------|
| UDP | `0.0.0.0:29765` | LAN discovery |
| HTTP / WebSocket | `0.0.0.0:8787` | Signaling + file relay |

Server binds all interfaces by default (`LANPORTAL_BIND_HOST=0.0.0.0`). UDP hello replies with the server's LAN IPv4 (prefers `192.168.x.x` / `10.x.x.x`).

Discover token default: `lanportal` (`LANPORTAL_TOKEN`).
Room PIN default: same as discover token (`LANPORTAL_ROOM_PIN`).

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

## WebSocket `/ws`

Connect: `ws://{host}:{wsPort}/ws`

All messages are JSON objects with a `type` field.

### register (client → server)

```json
{
  "type": "register",
  "deviceId": "uuid",
  "deviceName": "Alice-PC",
  "displayName": "Alice",
  "userName": "Alice",
  "userPin": "1234",
  "roomPin": "lanportal",
  "platform": "win32"
}
```

- `roomPin` must match server `LANPORTAL_ROOM_PIN` or connection is closed with `register_fail`.
- `userName` + `userPin` bind the device to a **User**. Same credentials on another machine attach as another device under the same user.

### register_ok / register_fail

```json
{
  "type": "register_ok",
  "deviceId": "uuid",
  "userId": "hex",
  "displayName": "Alice",
  "deviceName": "Alice-PC",
  "serverTime": 1710000000000
}
```

```json
{ "type": "register_fail", "reason": "bad_room_pin|bad_user_pin|auth_failed" }
```

### presence (server → clients)

```json
{
  "type": "presence",
  "peers": [
    {
      "deviceId": "uuid",
      "deviceName": "Alice-PC",
      "displayName": "Alice",
      "userId": "hex",
      "platform": "win32",
      "lastSeen": 1710000000000
    }
  ],
  "users": [
    {
      "userId": "hex",
      "displayName": "Alice",
      "devices": [
        { "deviceId": "uuid", "deviceName": "Alice-PC", "platform": "win32", "lastSeen": 1710000000000 }
      ]
    }
  ],
  "groups": [
    { "groupId": "hex", "name": "设计组", "memberUserIds": ["hex1", "hex2"] }
  ]
}
```

### heartbeat

Interval: 15s. Server drops clients silent for >45s (`LANPORTAL_HEARTBEAT_TTL`).

### chat

Unchanged device-to-device chat via `toDeviceId`.

### Groups

```json
{ "type": "group_create", "groupName": "设计组" }
{ "type": "group_join", "groupId": "hex" }
{ "type": "group_leave", "groupId": "hex" }
```

Server replies `group_ok` / `group_fail` and refreshes presence.

### transfer_offer (client → server → target)

```json
{
  "type": "transfer_offer",
  "transferId": "uuid",
  "fromDeviceId": "uuid",
  "toDeviceId": "uuid",
  "toUserId": "",
  "fileName": "notes.txt",
  "fileSize": 1024,
  "mimeType": "text/plain"
}
```

Target may be `toDeviceId` or `toUserId` (any online device of that user).

Server creates an in-memory pipe, mints `transferToken`, and:

1. Sends `transfer_ready` to sender (includes token)
2. Forwards `transfer_offer` to receiver (includes token + `fromUserId`)

### transfer_accept / transfer_reject / transfer_resume

```json
{
  "type": "transfer_accept",
  "transferId": "uuid",
  "fromDeviceId": "uuid",
  "toDeviceId": "uuid",
  "offset": 0
}
```

`offset` is bytes already saved by the receiver (resume). Server notifies sender with token + offset.

```json
{ "type": "transfer_resume", "transferId": "uuid", "offset": 1048576 }
```

Receiver requests resume after a recoverable failure. Server resets the pipe and notifies both sides (`transfer_resume` to sender, `transfer_resuming` to receiver).

### transfer_progress / transfer_done / transfer_fail

```json
{
  "type": "transfer_progress",
  "transferId": "uuid",
  "bytesSent": 1024,
  "bytesTotal": 4096
}
```

```json
{ "type": "transfer_done", "transferId": "uuid" }
```

```json
{
  "type": "transfer_fail",
  "transferId": "uuid",
  "reason": "timeout|cancelled|pipe_error|offline|expired|user_rejected",
  "recoverable": true
}
```

## HTTP File Relay

Same host/port as WebSocket.

### Upload (sender)

`POST /transfer/{transferId}`

- Body: raw file bytes from the requested offset
- Headers: `Content-Type: application/octet-stream`, `Content-Length`, **`X-Transfer-Token`** (required), optional `X-Transfer-Offset`

### Download (receiver)

`GET /transfer/{transferId}`

- Headers: **`X-Transfer-Token`** (required)
- Response: raw file bytes streamed from the pipe
- Headers: `Content-Type: application/octet-stream`, `X-File-Name`, `X-File-Size` when known

### Lifecycle

1. Sender `transfer_offer` → server allocates pipe + token.
2. Receiver accepts (auto if same user / silent policy).
3. Sender POSTs (from offset); receiver GETs concurrently and appends to a local `.partial` file.
4. On recoverable pipe/network error: receiver keeps partial, sends `transfer_resume`; both sides continue from offset.
5. When download finishes cleanly, server emits `transfer_done`.
6. Idle transfers (no byte activity) expire after `LANPORTAL_TRANSFER_IDLE_TTL` (default **900s**). Activity renews the timer. There is **no** fixed size limit.

Server does not persist file contents; only identity/group metadata is stored under `LANPORTAL_DATA_DIR`.
