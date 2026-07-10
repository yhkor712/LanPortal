package config

import (
	"os"
	"strconv"
)

type Config struct {
	BindHost      string
	HTTPPort      int
	UDPPort       int
	DiscoverToken string
	HeartbeatTTL  int // seconds before drop
}

func Load() Config {
	return Config{
		BindHost:      envStr("LANPORTAL_BIND_HOST", "0.0.0.0"),
		HTTPPort:      envInt("LANPORTAL_HTTP_PORT", 8787),
		UDPPort:       envInt("LANPORTAL_UDP_PORT", 29765),
		DiscoverToken: envStr("LANPORTAL_TOKEN", "lanportal"),
		HeartbeatTTL:  envInt("LANPORTAL_HEARTBEAT_TTL", 45),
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
