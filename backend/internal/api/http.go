package api

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"lanportal/backend/internal/hub"
	"lanportal/backend/internal/identity"
	"lanportal/backend/internal/transfer"

	"github.com/gorilla/websocket"
)

type Server struct {
	Hub      *hub.Hub
	Relay    *transfer.Relay
	Identity *identity.Store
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
		if r.Method == "OPTIONS" {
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
	DeviceName   string `json:"deviceName"`
	DisplayName  string `json:"displayName"`
	UserName     string `json:"userName"`
	UserPin      string `json:"userPin"`
	RoomPin      string `json:"roomPin"`
	Platform     string `json:"platform"`
	MessageID    string `json:"messageId"`
	FromDeviceID string `json:"fromDeviceId"`
	ToDeviceID   string `json:"toDeviceId"`
	ToUserID     string `json:"toUserId"`
	ToGroupID    string `json:"toGroupId"`
	Text         string `json:"text"`
	TS           int64  `json:"ts"`
	TransferID   string `json:"transferId"`
	FileName     string `json:"fileName"`
	FileSize     int64  `json:"fileSize"`
	MimeType     string `json:"mimeType"`
	Reason       string `json:"reason"`
	Offset       int64  `json:"offset"`
	GroupID      string `json:"groupId"`
	GroupName    string `json:"groupName"`
	BytesSent    int64  `json:"bytesSent"`
	BytesTotal   int64  `json:"bytesTotal"`
}

func (s *Server) onMessage(c *hub.Client, data []byte) {
	var msg envelope
	if err := json.Unmarshal(data, &msg); err != nil {
		return
	}
	if msg.Type != "register" && c.DeviceID == "" {
		_ = c.SendJSON(map[string]any{"type": "error", "reason": "not_registered"})
		return
	}
	switch msg.Type {
	case "register":
		s.handleRegister(c, msg)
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
	case "transfer_resume":
		s.handleTransferResume(c, msg)
	case "transfer_progress":
		s.handleTransferProgress(c, msg)
	case "group_create":
		s.handleGroupCreate(c, msg)
	case "group_join":
		s.handleGroupJoin(c, msg)
	case "group_leave":
		s.handleGroupLeave(c, msg)
	}
}

func (s *Server) handleRegister(c *hub.Client, msg envelope) {
	if !s.Identity.CheckRoomPin(msg.RoomPin) {
		_ = c.SendJSON(map[string]any{
			"type":   "register_fail",
			"reason": "bad_room_pin",
		})
		c.CloseConn()
		return
	}
	userName := msg.UserName
	if userName == "" {
		userName = msg.DisplayName
	}
	deviceName := msg.DeviceName
	if deviceName == "" {
		deviceName = msg.DisplayName
	}
	user, _, err := s.Identity.LoginOrRegister(userName, msg.UserPin, msg.DeviceID, deviceName, msg.Platform)
	if err != nil {
		reason := "auth_failed"
		if err == identity.ErrUserExists {
			reason = "bad_user_pin"
		}
		_ = c.SendJSON(map[string]any{
			"type":   "register_fail",
			"reason": reason,
		})
		c.CloseConn()
		return
	}
	c.DeviceID = msg.DeviceID
	c.DeviceName = deviceName
	c.DisplayName = user.DisplayName
	c.UserID = user.ID
	c.Platform = msg.Platform
	c.Touch()
	s.Hub.Register(c)
	_ = c.SendJSON(map[string]any{
		"type":       "register_ok",
		"deviceId":   c.DeviceID,
		"userId":     c.UserID,
		"displayName": c.DisplayName,
		"deviceName": c.DeviceName,
		"serverTime": time.Now().UnixMilli(),
	})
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
		"fromUserId":   c.UserID,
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

func (s *Server) resolveTarget(c *hub.Client, msg envelope) (string, bool) {
	if msg.ToDeviceID != "" {
		if _, ok := s.Hub.Get(msg.ToDeviceID); ok {
			return msg.ToDeviceID, true
		}
		return "", false
	}
	if msg.ToUserID != "" {
		if dest, ok := s.Hub.PreferredDeviceForUser(msg.ToUserID); ok {
			return dest.DeviceID, true
		}
	}
	return "", false
}

func (s *Server) handleTransferOffer(c *hub.Client, msg envelope) {
	if msg.FromDeviceID == "" {
		msg.FromDeviceID = c.DeviceID
	}
	toDeviceID, ok := s.resolveTarget(c, msg)
	if !ok {
		_ = c.SendJSON(map[string]any{
			"type":         "transfer_fail",
			"transferId":   msg.TransferID,
			"reason":       "offline",
			"recoverable":  false,
		})
		return
	}

	toUserID := ""
	if dest, ok := s.Hub.Get(toDeviceID); ok {
		toUserID = dest.UserID
	}
	meta := transfer.Meta{
		TransferID:   msg.TransferID,
		FromDeviceID: msg.FromDeviceID,
		ToDeviceID:   toDeviceID,
		FromUserID:   c.UserID,
		ToUserID:     toUserID,
		FileName:     msg.FileName,
		FileSize:     msg.FileSize,
		MimeType:     msg.MimeType,
	}
	sess, err := s.Relay.Create(meta)
	if err != nil {
		_ = c.SendJSON(map[string]any{
			"type":        "transfer_fail",
			"transferId":  msg.TransferID,
			"reason":      "pipe_error",
			"recoverable": false,
		})
		return
	}
	_ = c.SendJSON(map[string]any{
		"type":          "transfer_ready",
		"transferId":    msg.TransferID,
		"transferToken": sess.Meta.Token,
		"toDeviceId":    toDeviceID,
		"fileName":      msg.FileName,
		"fileSize":      msg.FileSize,
	})
	payload := map[string]any{
		"type":          "transfer_offer",
		"transferId":    msg.TransferID,
		"transferToken": sess.Meta.Token,
		"fromDeviceId":  msg.FromDeviceID,
		"fromUserId":    c.UserID,
		"toDeviceId":    toDeviceID,
		"toUserId":      toUserID,
		"fileName":      msg.FileName,
		"fileSize":      msg.FileSize,
		"mimeType":      msg.MimeType,
	}
	if !s.Hub.SendTo(toDeviceID, payload) {
		s.Relay.Fail(msg.TransferID, "offline", false)
		_ = c.SendJSON(map[string]any{
			"type":        "transfer_fail",
			"transferId":  msg.TransferID,
			"reason":      "offline",
			"recoverable": false,
		})
	}
}

func (s *Server) handleTransferAccept(c *hub.Client, msg envelope) {
	sess, err := s.Relay.Get(msg.TransferID)
	if err != nil {
		return
	}
	if sess.Meta.ToDeviceID != c.DeviceID {
		_ = c.SendJSON(map[string]any{
			"type":        "transfer_fail",
			"transferId":  msg.TransferID,
			"reason":      "forbidden",
			"recoverable": false,
		})
		return
	}
	if err := s.Relay.Accept(msg.TransferID, msg.Offset); err != nil {
		return
	}
	payload := map[string]any{
		"type":          "transfer_accept",
		"transferId":    msg.TransferID,
		"transferToken": sess.Meta.Token,
		"fromDeviceId":  sess.Meta.FromDeviceID,
		"toDeviceId":    c.DeviceID,
		"offset":        msg.Offset,
	}
	_ = s.Hub.SendTo(sess.Meta.FromDeviceID, payload)
}

func (s *Server) handleTransferReject(c *hub.Client, msg envelope) {
	sess, err := s.Relay.Get(msg.TransferID)
	if err != nil {
		return
	}
	if sess.Meta.ToDeviceID != c.DeviceID {
		return
	}
	reason := msg.Reason
	if reason == "" {
		reason = "user_rejected"
	}
	s.Relay.Reject(msg.TransferID, reason)
}

func (s *Server) handleTransferResume(c *hub.Client, msg envelope) {
	sess, err := s.Relay.Get(msg.TransferID)
	if err != nil {
		_ = c.SendJSON(map[string]any{
			"type":        "transfer_fail",
			"transferId":  msg.TransferID,
			"reason":      "expired",
			"recoverable": false,
		})
		return
	}
	if sess.Meta.ToDeviceID != c.DeviceID && sess.Meta.FromDeviceID != c.DeviceID {
		return
	}
	if err := s.Relay.ResetPipe(msg.TransferID, msg.Offset); err != nil {
		_ = c.SendJSON(map[string]any{
			"type":        "transfer_fail",
			"transferId":  msg.TransferID,
			"reason":      "pipe_error",
			"recoverable": false,
		})
		return
	}
	payload := map[string]any{
		"type":          "transfer_resume",
		"transferId":    msg.TransferID,
		"transferToken": sess.Meta.Token,
		"offset":        msg.Offset,
		"fromDeviceId":  sess.Meta.FromDeviceID,
		"toDeviceId":    sess.Meta.ToDeviceID,
	}
	_ = s.Hub.SendTo(sess.Meta.FromDeviceID, payload)
	_ = c.SendJSON(map[string]any{
		"type":          "transfer_resuming",
		"transferId":    msg.TransferID,
		"transferToken": sess.Meta.Token,
		"offset":        msg.Offset,
	})
}

func (s *Server) handleTransferProgress(c *hub.Client, msg envelope) {
	sess, err := s.Relay.Get(msg.TransferID)
	if err != nil {
		return
	}
	payload := map[string]any{
		"type":       "transfer_progress",
		"transferId": msg.TransferID,
		"bytesSent":  msg.BytesSent,
		"bytesTotal": msg.BytesTotal,
		"fromDeviceId": c.DeviceID,
	}
	other := sess.Meta.ToDeviceID
	if c.DeviceID == sess.Meta.ToDeviceID {
		other = sess.Meta.FromDeviceID
	}
	_ = s.Hub.SendTo(other, payload)
}

func (s *Server) handleGroupCreate(c *hub.Client, msg envelope) {
	g, err := s.Identity.CreateGroup(msg.GroupName, c.UserID)
	if err != nil {
		_ = c.SendJSON(map[string]any{"type": "group_fail", "reason": err.Error()})
		return
	}
	_ = c.SendJSON(map[string]any{
		"type":    "group_ok",
		"action":  "create",
		"groupId": g.ID,
		"name":    g.Name,
		"memberUserIds": g.MemberUserIDs,
	})
	s.Hub.BroadcastPresence()
}

func (s *Server) handleGroupJoin(c *hub.Client, msg envelope) {
	g, err := s.Identity.JoinGroup(msg.GroupID, c.UserID)
	if err != nil {
		_ = c.SendJSON(map[string]any{"type": "group_fail", "reason": err.Error()})
		return
	}
	_ = c.SendJSON(map[string]any{
		"type":          "group_ok",
		"action":        "join",
		"groupId":       g.ID,
		"name":          g.Name,
		"memberUserIds": g.MemberUserIDs,
	})
	s.Hub.BroadcastPresence()
}

func (s *Server) handleGroupLeave(c *hub.Client, msg envelope) {
	if err := s.Identity.LeaveGroup(msg.GroupID, c.UserID); err != nil {
		_ = c.SendJSON(map[string]any{"type": "group_fail", "reason": err.Error()})
		return
	}
	_ = c.SendJSON(map[string]any{
		"type":    "group_ok",
		"action":  "leave",
		"groupId": msg.GroupID,
	})
	s.Hub.BroadcastPresence()
}

func (s *Server) handleTransfer(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, "/transfer/")
	id = strings.Trim(id, "/")
	if id == "" {
		http.Error(w, "missing transfer id", http.StatusBadRequest)
		return
	}
	token := r.Header.Get("X-Transfer-Token")
	if token == "" {
		token = r.URL.Query().Get("token")
	}
	switch r.Method {
	case http.MethodPost:
		s.handleUpload(w, r, id, token)
	case http.MethodGet:
		s.handleDownload(w, r, id, token)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request, id, token string) {
	wc, _, err := s.Relay.Writer(id, token)
	if err != nil {
		status := http.StatusNotFound
		if err == transfer.ErrBadToken {
			status = http.StatusForbidden
		} else if err == transfer.ErrNotAccepted {
			status = http.StatusConflict
		}
		http.Error(w, err.Error(), status)
		return
	}
	defer wc.Close()

	// Optional offset: skip is handled client-side (client sends from offset).
	_, err = io.Copy(wc, r.Body)
	if err != nil {
		s.Relay.Fail(id, "pipe_error", true)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDownload(w http.ResponseWriter, r *http.Request, id, token string) {
	rc, meta, err := s.Relay.Reader(id, token)
	if err != nil {
		status := http.StatusNotFound
		if err == transfer.ErrBadToken {
			status = http.StatusForbidden
		} else if err == transfer.ErrNotAccepted {
			status = http.StatusConflict
		}
		http.Error(w, err.Error(), status)
		return
	}
	defer rc.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	if meta.FileName != "" {
		w.Header().Set("X-File-Name", meta.FileName)
	}
	if meta.FileSize > 0 {
		w.Header().Set("X-File-Size", strconv.FormatInt(meta.FileSize, 10))
	}
	if meta.MimeType != "" {
		w.Header().Set("X-Mime-Type", meta.MimeType)
	}
	_, err = io.Copy(w, rc)
	if err != nil {
		s.Relay.Fail(id, "pipe_error", true)
		return
	}
	if err := s.Relay.TryComplete(id); err != nil {
		return
	}
}

// WireRelayCallbacks wires relay callbacks to hub broadcasts.
func (s *Server) WireRelayCallbacks() {
	s.Relay.SetCallbacks(
		func(transferID string) {
			msg := map[string]any{"type": "transfer_done", "transferId": transferID}
			s.Hub.BroadcastJSON(msg)
		},
		func(transferID, reason string, recoverable bool) {
			msg := map[string]any{
				"type":        "transfer_fail",
				"transferId":  transferID,
				"reason":      reason,
				"recoverable": recoverable,
			}
			s.Hub.BroadcastJSON(msg)
		},
	)
}

func (s *Server) GroupsPresence() []hub.GroupInfo {
	groups := s.Identity.AllGroups()
	out := make([]hub.GroupInfo, 0, len(groups))
	for _, g := range groups {
		out = append(out, hub.GroupInfo{
			GroupID:       g.ID,
			Name:          g.Name,
			MemberUserIDs: append([]string{}, g.MemberUserIDs...),
		})
	}
	return out
}
