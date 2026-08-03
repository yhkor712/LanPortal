package transfer

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"sync"
	"time"
)

var (
	ErrNotFound    = errors.New("transfer not found")
	ErrExists      = errors.New("transfer already exists")
	ErrExpired     = errors.New("transfer expired")
	ErrBadToken    = errors.New("invalid transfer token")
	ErrNotAccepted = errors.New("transfer not accepted")
)

type Meta struct {
	TransferID   string
	FromDeviceID string
	ToDeviceID   string
	FromUserID   string
	ToUserID     string
	FileName     string
	FileSize     int64
	MimeType     string
	Token        string
}

type Session struct {
	Meta         Meta
	CreatedAt    time.Time
	LastActivity time.Time
	pr           *io.PipeReader
	pw           *io.PipeWriter
	onceClose    sync.Once
	done         chan struct{}
	failReason   string
	mu           sync.Mutex
	accepted     bool
	rejected     bool
	completed    bool
	bytesRelayed int64
	pipeGen      int
}

type Relay struct {
	mu       sync.Mutex
	sessions map[string]*Session
	idleTTL  time.Duration
	onDone   func(transferID string)
	onFail   func(transferID, reason string, recoverable bool)
}

func New(idleTTL time.Duration) *Relay {
	if idleTTL <= 0 {
		idleTTL = 15 * time.Minute
	}
	r := &Relay{
		sessions: make(map[string]*Session),
		idleTTL:  idleTTL,
	}
	go r.reaper()
	return r
}

func (r *Relay) SetCallbacks(onDone func(string), onFail func(string, string, bool)) {
	r.onDone = onDone
	r.onFail = onFail
}

func newToken() string {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (r *Relay) Create(meta Meta) (*Session, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.sessions[meta.TransferID]; ok {
		return nil, ErrExists
	}
	if meta.Token == "" {
		meta.Token = newToken()
	}
	pr, pw := io.Pipe()
	now := time.Now()
	s := &Session{
		Meta:         meta,
		CreatedAt:    now,
		LastActivity: now,
		pr:           pr,
		pw:           pw,
		done:         make(chan struct{}),
		pipeGen:      1,
	}
	r.sessions[meta.TransferID] = s
	return s, nil
}

func (r *Relay) Get(id string) (*Session, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	s, ok := r.sessions[id]
	if !ok {
		return nil, ErrNotFound
	}
	return s, nil
}

func (r *Relay) CheckToken(id, token string) (*Session, error) {
	s, err := r.Get(id)
	if err != nil {
		return nil, err
	}
	if token == "" || token != s.Meta.Token {
		return nil, ErrBadToken
	}
	return s, nil
}

func (r *Relay) Accept(id string) error {
	s, err := r.Get(id)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.rejected {
		return errors.New("already rejected")
	}
	s.accepted = true
	s.LastActivity = time.Now()
	return nil
}

func (r *Relay) Reject(id, reason string) {
	s, err := r.Get(id)
	if err != nil {
		return
	}
	s.mu.Lock()
	s.rejected = true
	s.mu.Unlock()
	r.Fail(id, reason, false)
}

// ResetPipe closes the current pipe and opens a fresh one for resume.
func (r *Relay) ResetPipe(id string) error {
	s, err := r.Get(id)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.completed || s.rejected {
		return ErrExpired
	}
	s.onceClose.Do(func() {
		_ = s.pw.Close()
		_ = s.pr.Close()
	})
	pr, pw := io.Pipe()
	s.pr = pr
	s.pw = pw
	s.onceClose = sync.Once{}
	s.pipeGen++
	s.LastActivity = time.Now()
	s.accepted = true
	return nil
}

func (s *Session) touch() {
	s.mu.Lock()
	s.LastActivity = time.Now()
	s.mu.Unlock()
}

func (s *Session) addBytes(n int64) {
	s.mu.Lock()
	s.bytesRelayed += n
	s.LastActivity = time.Now()
	s.mu.Unlock()
}

func (r *Relay) Writer(id, token string) (io.WriteCloser, *Meta, error) {
	s, err := r.CheckToken(id, token)
	if err != nil {
		return nil, nil, err
	}
	s.mu.Lock()
	accepted := s.accepted
	s.mu.Unlock()
	if !accepted {
		return nil, nil, ErrNotAccepted
	}
	s.touch()
	return &writeCloser{s: s, r: r}, &s.Meta, nil
}

func (r *Relay) Reader(id, token string) (io.ReadCloser, *Meta, error) {
	s, err := r.CheckToken(id, token)
	if err != nil {
		return nil, nil, err
	}
	s.mu.Lock()
	accepted := s.accepted
	s.mu.Unlock()
	if !accepted {
		return nil, nil, ErrNotAccepted
	}
	s.touch()
	return &readCloser{s: s, r: r}, &s.Meta, nil
}

func (r *Relay) Fail(id, reason string, recoverable bool) {
	r.mu.Lock()
	s, ok := r.sessions[id]
	if !ok {
		r.mu.Unlock()
		return
	}
	if !recoverable {
		delete(r.sessions, id)
	}
	r.mu.Unlock()

	s.mu.Lock()
	s.failReason = reason
	if !recoverable {
		s.rejected = true
	}
	s.mu.Unlock()
	s.closePipes()

	if !recoverable {
		select {
		case <-s.done:
		default:
			close(s.done)
		}
	}
	if r.onFail != nil {
		r.onFail(id, reason, recoverable)
	}
}

func (r *Relay) Complete(id string) {
	r.mu.Lock()
	s, ok := r.sessions[id]
	if ok {
		delete(r.sessions, id)
	}
	r.mu.Unlock()
	if !ok {
		return
	}
	s.mu.Lock()
	s.completed = true
	s.mu.Unlock()
	s.closePipes()
	select {
	case <-s.done:
	default:
		close(s.done)
	}
	if r.onDone != nil {
		r.onDone(id)
	}
}

func (r *Relay) Remove(id string) {
	r.mu.Lock()
	s, ok := r.sessions[id]
	if ok {
		delete(r.sessions, id)
	}
	r.mu.Unlock()
	if ok {
		s.closePipes()
	}
}

func (s *Session) closePipes() {
	s.onceClose.Do(func() {
		_ = s.pw.Close()
		_ = s.pr.Close()
	})
}

func (r *Relay) reaper() {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		now := time.Now()
		r.mu.Lock()
		var expired []string
		for id, s := range r.sessions {
			s.mu.Lock()
			idle := now.Sub(s.LastActivity)
			s.mu.Unlock()
			if idle > r.idleTTL {
				expired = append(expired, id)
			}
		}
		r.mu.Unlock()
		for _, id := range expired {
			r.Fail(id, "timeout", false)
		}
	}
}

type writeCloser struct {
	s *Session
	r *Relay
}

func (w *writeCloser) Write(p []byte) (int, error) {
	n, err := w.s.pw.Write(p)
	if n > 0 {
		w.s.addBytes(int64(n))
	}
	return n, err
}

func (w *writeCloser) Close() error {
	return w.s.pw.Close()
}

type readCloser struct {
	s      *Session
	r      *Relay
	closed bool
}

func (rc *readCloser) Read(p []byte) (int, error) {
	n, err := rc.s.pr.Read(p)
	if n > 0 {
		rc.s.addBytes(int64(n))
	}
	return n, err
}

func (rc *readCloser) Close() error {
	if rc.closed {
		return nil
	}
	rc.closed = true
	err := rc.s.pr.Close()
	// Mark complete when reader finishes successfully after full relay.
	// Caller (HTTP handler) decides Complete vs Fail based on copy error.
	return err
}

// MarkComplete is called by HTTP when download finished without error.
func (r *Relay) MarkComplete(id string) {
	r.Complete(id)
}
