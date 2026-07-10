package main

import (
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"lanportal/backend/internal/api"
	"lanportal/backend/internal/config"
	"lanportal/backend/internal/discovery"
	"lanportal/backend/internal/hub"
	"lanportal/backend/internal/transfer"
)

func main() {
	cfg := config.Load()
	h := hub.New(cfg.HeartbeatTTL)
	relay := transfer.New(120 * time.Second)
	apiServer := &api.Server{Hub: h, Relay: relay}
	apiServer.WireRelayCallbacks()

	udp := &discovery.Server{
		UDPPort:       cfg.UDPPort,
		HTTPPort:      cfg.HTTPPort,
		DiscoverToken: cfg.DiscoverToken,
	}
	if err := udp.Start(); err != nil {
		log.Fatalf("discovery: %v", err)
	}
	defer udp.Close()

	addr := fmt.Sprintf("%s:%d", cfg.BindHost, cfg.HTTPPort)
	srv := &http.Server{
		Addr:              addr,
		Handler:           apiServer.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("LanPortal server listening on %s (UDP 0.0.0.0:%d, token=%s)", addr, cfg.UDPPort, cfg.DiscoverToken)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http: %v", err)
		}
	}()

	ch := make(chan os.Signal, 1)
	signal.Notify(ch, os.Interrupt, syscall.SIGTERM)
	<-ch
	log.Println("shutting down...")
	_ = srv.Close()
}
