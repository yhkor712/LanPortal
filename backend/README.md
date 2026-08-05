# LanPortal Backend

Go 单二进制服务端：UDP 发现、WebSocket 在线表、用户/设备/群组、内存直传文件中继。

## 要求

- Go 1.22+

## 运行

```bash
cd backend
go run ./cmd/server
```

或编译：

```bash
go build -o lanportal-server.exe ./cmd/server
./lanportal-server.exe
```

## 环境变量

| 变量 | 默认 | 说明 |
|------|------|------|
| `LANPORTAL_BIND_HOST` | `0.0.0.0` | HTTP / WebSocket 监听地址 |
| `LANPORTAL_HTTP_PORT` | `8787` | HTTP / WebSocket 端口 |
| `LANPORTAL_UDP_PORT` | `29765` | UDP 发现端口 |
| `LANPORTAL_TOKEN` | `lanportal` | UDP 发现暗号 |
| `LANPORTAL_ROOM_PIN` | 同 TOKEN | WS 进场房间口令 |
| `LANPORTAL_HEARTBEAT_TTL` | `45` | 心跳超时（秒） |
| `LANPORTAL_TRANSFER_IDLE_TTL` | `900` | 传输空闲超时（秒，有流量续期） |
| `LANPORTAL_DATA_DIR` | `./data` | 用户/群组元数据目录 |

默认监听 `0.0.0.0:8787`，UDP `0.0.0.0:29765`。

`GET http://127.0.0.1:8787/health`

协议详见 [../docs/protocol.md](../docs/protocol.md)。
