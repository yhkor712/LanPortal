package hub

import (
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type PeerInfo struct {
	DeviceID    string `json:"deviceId"`
	DeviceName  string `json:"deviceName"`
	DisplayName string `json:"displayName"`
	UserID      string `json:"userId"`
	Platform    string `json:"platform"`
	LastSeen    int64  `json:"lastSeen"`
}

type DeviceInfo struct {
	DeviceID   string `json:"deviceId"`
	DeviceName string `json:"deviceName"`
	Platform   string `json:"platform"`
	LastSeen   int64  `json:"lastSeen"`
}

type UserPresence struct {
	UserID      string       `json:"userId"`
	DisplayName string       `json:"displayName"`
	Devices     []DeviceInfo `json:"devices"`
}

type GroupInfo struct {
	GroupID       string   `json:"groupId"`
	Name          string   `json:"name"`
	MemberUserIDs []string `json:"memberUserIds"`
}

type Client struct {
	DeviceID    string
	DeviceName  string
	DisplayName string
	UserID      string
	Platform    string
	LastSeen    time.Time
	conn        *websocket.Conn
	send        chan []byte
	hub         *Hub
	mu          sync.Mutex
	sendOnce    sync.Once
}

func NewClient(h *Hub, conn *websocket.Conn) *Client {
	return &Client{
		conn:     conn,
		send:     make(chan []byte, 64),
		hub:      h,
		LastSeen: time.Now(),
	}
}

func (c *Client) Info() PeerInfo {
	c.mu.Lock()
	defer c.mu.Unlock()
	return PeerInfo{
		DeviceID:    c.DeviceID,
		DeviceName:  c.DeviceName,
		DisplayName: c.DisplayName,
		UserID:      c.UserID,
		Platform:    c.Platform,
		LastSeen:    c.LastSeen.UnixMilli(),
	}
}

func (c *Client) closeSend() {
	c.sendOnce.Do(func() {
		close(c.send)
	})
}

func (c *Client) SendJSON(v any) (err error) {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	defer func() {
		if recover() != nil {
			err = errors.New("send closed")
		}
	}()
	select {
	case c.send <- b:
		return nil
	default:
		return ErrSendBufferFull
	}
}

func (c *Client) Touch() {
	c.mu.Lock()
	c.LastSeen = time.Now()
	c.mu.Unlock()
}

func (c *Client) CloseConn() {
	c.closeSend()
	_ = c.conn.Close()
}

func (c *Client) WritePump() {
	defer func() {
		c.hub.Unregister(c)
		_ = c.conn.Close()
	}()
	for msg := range c.send {
		c.mu.Lock()
		err := c.conn.WriteMessage(websocket.TextMessage, msg)
		c.mu.Unlock()
		if err != nil {
			return
		}
	}
}

func (c *Client) ReadPump(handler func(*Client, []byte)) {
	defer func() {
		c.hub.Unregister(c)
		_ = c.conn.Close()
	}()
	_ = c.conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	c.conn.SetPongHandler(func(string) error {
		_ = c.conn.SetReadDeadline(time.Now().Add(60 * time.Second))
		c.Touch()
		return nil
	})
	for {
		_, data, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		_ = c.conn.SetReadDeadline(time.Now().Add(60 * time.Second))
		c.Touch()
		handler(c, data)
	}
}
