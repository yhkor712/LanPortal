package config

import (
	"os"
	"strconv"
	"time"
)

type Config struct {
	BindHost         string
	HTTPPort         int
	UDPPort          int
	DiscoverToken    string
	RoomPin          string
	HeartbeatTTL     int // seconds before drop
	TransferIdleTTL  time.Duration
	DataDir          string
}

func Load() Config {
	token := envStr("LANPORTAL_TOKEN", "lanportal")
	return Config{
		BindHost:        envStr("LANPORTAL_BIND_HOST", "0.0.0.0"),
		HTTPPort:        envInt("LANPORTAL_HTTP_PORT", 8787),
		UDPPort:         envInt("LANPORTAL_UDP_PORT", 29765),
		DiscoverToken:   token,
		RoomPin:         envStr("LANPORTAL_ROOM_PIN", token),
		HeartbeatTTL:    envInt("LANPORTAL_HEARTBEAT_TTL", 45),
		TransferIdleTTL: time.Duration(envInt("LANPORTAL_TRANSFER_IDLE_TTL", 900)) * time.Second,
		DataDir:         envStr("LANPORTAL_DATA_DIR", "./data"),
	}
}

func envStr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	return n
}
