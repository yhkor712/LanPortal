package api

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"lanportal/backend/internal/hub"
	"lanportal/backend/internal/transfer"

	"github.com/gorilla/websocket"
)

type Server struct {
	Hub   *hub.Hub
	Relay *transfer.Relay
}

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/ws", s.handleWS)
	mux.HandleFunc("/transfer/", s.handleTransfer)
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
	})
	return withCORS(mux)
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("ws upgrade: %v", err)
		return
	}
	c := hub.NewClient(s.Hub, conn)
	go c.WritePump()
	c.ReadPump(s.onMessage)
}

type envelope struct {
	Type         string `json:"type"`
	DeviceID     string `json:"deviceId"`
	DisplayName  string `json:"displayName"`
	Platform     string `json:"platform"`
	MessageID    string `json:"messageId"`
	FromDeviceID string `json:"fromDeviceId"`
	ToDeviceID   string `json:"toDeviceId"`
	Text         string `json:"text"`
	TS           int64  `json:"ts"`
	TransferID   string `json:"transferId"`
	FileName     string `json:"fileName"`
	FileSize     int64  `json:"fileSize"`
	MimeType     string `json:"mimeType"`
	Reason       string `json:"reason"`
}

func (s *Server) onMessage(c *hub.Client, data []byte) {
	var msg envelope
	if err := json.Unmarshal(data, &msg); err != nil {
		return
	}
	switch msg.Type {
	case "register":
		c.DeviceID = msg.DeviceID
		c.DisplayName = msg.DisplayName
		c.Platform = msg.Platform
		c.Touch()
		s.Hub.Register(c)
		_ = c.SendJSON(map[string]any{
			"type":       "register_ok",
			"deviceId":   c.DeviceID,
			"serverTime": time.Now().UnixMilli(),
		})
	case "heartbeat":
		c.Touch()
		_ = c.SendJSON(map[string]any{
			"type":       "heartbeat_ack",
			"serverTime": time.Now().UnixMilli(),
		})
	case "chat":
		s.handleChat(c, msg)
	case "transfer_offer":
		s.handleTransferOffer(c, msg)
	case "transfer_accept":
		s.handleTransferAccept(c, msg)
	case "transfer_reject":
		s.handleTransferReject(c, msg)
	}
}

func (s *Server) handleChat(c *hub.Client, msg envelope) {
	if msg.FromDeviceID == "" {
		msg.FromDeviceID = c.DeviceID
	}
	payload := map[string]any{
		"type":         "chat",
		"messageId":    msg.MessageID,
		"fromDeviceId": msg.FromDeviceID,
		"toDeviceId":   msg.ToDeviceID,
		"text":         msg.Text,
		"ts":           msg.TS,
	}
	if msg.TS == 0 {
		payload["ts"] = time.Now().UnixMilli()
	}
	if !s.Hub.SendTo(msg.ToDeviceID, payload) {
		_ = c.SendJSON(map[string]any{
			"type":      "chat_fail",
			"messageId": msg.MessageID,
			"reason":    "offline",
		})
	}
}

func (s *Server) handleTransferOffer(c *hub.Client, msg envelope) {
	if msg.FromDeviceID == "" {
		msg.FromDeviceID = c.DeviceID
	}
	if _, ok := s.Hub.Get(msg.ToDeviceID); !ok {
		_ = c.SendJSON(map[string]any{
			"type":       "transfer_fail",
			"transferId": msg.TransferID,
			"reason":     "offline",
		})
		return
	}
	meta := transfer.Meta{
		TransferID:   msg.TransferID,
		FromDeviceID: msg.FromDeviceID,
		ToDeviceID:   msg.ToDeviceID,
		FileName:     msg.FileName,
		FileSize:     msg.FileSize,
		MimeType:     msg.MimeType,
	}
	if _, err := s.Relay.Create(meta); err != nil {
		_ = c.SendJSON(map[string]any{
			"type":       "transfer_fail",
			"transferId": msg.TransferID,
			"reason":     "pipe_error",
		})
		return
	}
	payload := map[string]any{
		"type":         "transfer_offer",
		"transferId":   msg.TransferID,
		"fromDeviceId": msg.FromDeviceID,
		"toDeviceId":   msg.ToDeviceID,
		"fileName":     msg.FileName,
		"fileSize":     msg.FileSize,
		"mimeType":     msg.MimeType,
	}
	if !s.Hub.SendTo(msg.ToDeviceID, payload) {
		s.Relay.Fail(msg.TransferID, "offline")
		_ = c.SendJSON(map[string]any{
			"type":       "transfer_fail",
			"transferId": msg.TransferID,
			"reason":     "offline",
		})
	}
}

func (s *Server) handleTransferAccept(c *hub.Client, msg envelope) {
	_ = s.Relay.Accept(msg.TransferID)
	payload := map[string]any{
		"type":         "transfer_accept",
		"transferId":   msg.TransferID,
		"fromDeviceId": msg.FromDeviceID,
		"toDeviceId":   msg.ToDeviceID,
	}
	// notify sender (fromDeviceId on accept is the original sender)
	target := msg.FromDeviceID
	if target == "" || target == c.DeviceID {
		// accept message: fromDeviceId = original sender, toDeviceId = receiver
		target = msg.FromDeviceID
	}
	sess, err := s.Relay.Get(msg.TransferID)
	if err == nil {
		target = sess.Meta.FromDeviceID
	}
	_ = s.Hub.SendTo(target, payload)
}

func (s *Server) handleTransferReject(_ *hub.Client, msg envelope) {
	reason := msg.Reason
	if reason == "" {
		reason = "user_rejected"
	}
	s.Relay.Reject(msg.TransferID, reason)
}

func (s *Server) handleTransfer(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, "/transfer/")
	id = strings.Trim(id, "/")
	if id == "" {
		http.Error(w, "missing transfer id", http.StatusBadRequest)
		return
	}
	switch r.Method {
	case http.MethodPost:
		s.handleUpload(w, r, id)
	case http.MethodGet:
		s.handleDownload(w, r, id)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request, id string) {
	wc, _, err := s.Relay.Writer(id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	defer wc.Close()
	_, err = io.Copy(wc, r.Body)
	if err != nil {
		s.Relay.Fail(id, "pipe_error")
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDownload(w http.ResponseWriter, r *http.Request, id string) {
	rc, meta, err := s.Relay.Reader(id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	defer rc.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	if meta.FileName != "" {
		w.Header().Set("X-File-Name", meta.FileName)
	}
	if meta.FileSize > 0 {
		w.Header().Set("X-File-Size", jsonNumber(meta.FileSize))
	}
	if meta.MimeType != "" {
		w.Header().Set("X-Mime-Type", meta.MimeType)
	}
	_, err = io.Copy(w, rc)
	if err != nil {
		s.Relay.Fail(id, "pipe_error")
		return
	}
}

func jsonNumber(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}

// NotifyTransferDoneFail wires relay callbacks to hub broadcasts.
func (s *Server) WireRelayCallbacks() {
	s.Relay.SetCallbacks(
		func(transferID string) {
			msg := map[string]any{"type": "transfer_done", "transferId": transferID}
			s.Hub.BroadcastJSON(msg)
		},
		func(transferID, reason string) {
			msg := map[string]any{
				"type":       "transfer_fail",
				"transferId": transferID,
				"reason":     reason,
			}
			s.Hub.BroadcastJSON(msg)
		},
	)
}
