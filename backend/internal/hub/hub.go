package hub

import (
	"errors"
	"sync"
	"time"
)

var ErrSendBufferFull = errors.New("send buffer full")

type Hub struct {
	mu       sync.RWMutex
	clients  map[string]*Client
	ttl      time.Duration
	onLeave  func(deviceID string)
}

func New(ttlSeconds int) *Hub {
	h := &Hub{
		clients: make(map[string]*Client),
		ttl:     time.Duration(ttlSeconds) * time.Second,
	}
	go h.reaper()
	return h
}

func (h *Hub) SetOnLeave(fn func(deviceID string)) {
	h.onLeave = fn
}

func (h *Hub) Register(c *Client) {
	h.mu.Lock()
	if old, ok := h.clients[c.DeviceID]; ok && old != c {
		close(old.send)
		_ = old.conn.Close()
	}
	h.clients[c.DeviceID] = c
	h.mu.Unlock()
	h.BroadcastPresence()
}

func (h *Hub) Unregister(c *Client) {
	h.mu.Lock()
	cur, ok := h.clients[c.DeviceID]
	if !ok || cur != c {
		h.mu.Unlock()
		return
	}
	delete(h.clients, c.DeviceID)
	close(c.send)
	h.mu.Unlock()
	if h.onLeave != nil {
		h.onLeave(c.DeviceID)
	}
	h.BroadcastPresence()
}

func (h *Hub) Get(deviceID string) (*Client, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	c, ok := h.clients[deviceID]
	return c, ok
}

func (h *Hub) Online() []PeerInfo {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := make([]PeerInfo, 0, len(h.clients))
	for _, c := range h.clients {
		if c.DeviceID == "" {
			continue
		}
		out = append(out, c.Info())
	}
	return out
}

func (h *Hub) BroadcastPresence() {
	msg := map[string]any{
		"type":  "presence",
		"peers": h.Online(),
	}
	h.BroadcastJSON(msg)
}

func (h *Hub) BroadcastJSON(v any) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, c := range h.clients {
		if c.DeviceID == "" {
			continue
		}
		_ = c.SendJSON(v)
	}
}

func (h *Hub) SendTo(deviceID string, v any) bool {
	c, ok := h.Get(deviceID)
	if !ok {
		return false
	}
	return c.SendJSON(v) == nil
}

func (h *Hub) reaper() {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		now := time.Now()
		h.mu.Lock()
		var stale []*Client
		for _, c := range h.clients {
			if c.DeviceID == "" {
				continue
			}
			c.mu.Lock()
			last := c.LastSeen
			c.mu.Unlock()
			if now.Sub(last) > h.ttl {
				stale = append(stale, c)
			}
		}
		h.mu.Unlock()
		for _, c := range stale {
			h.Unregister(c)
			_ = c.conn.Close()
		}
	}
}
