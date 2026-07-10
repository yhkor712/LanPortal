package transfer

import (
	"errors"
	"io"
	"sync"
	"time"
)

var (
	ErrNotFound = errors.New("transfer not found")
	ErrExists   = errors.New("transfer already exists")
	ErrExpired  = errors.New("transfer expired")
)

type Meta struct {
	TransferID   string
	FromDeviceID string
	ToDeviceID   string
	FileName     string
	FileSize     int64
	MimeType     string
}

type Session struct {
	Meta       Meta
	CreatedAt  time.Time
	pr         *io.PipeReader
	pw         *io.PipeWriter
	onceClose  sync.Once
	done       chan struct{}
	failReason string
	mu         sync.Mutex
	accepted   bool
	rejected   bool
}

type Relay struct {
	mu       sync.Mutex
	sessions map[string]*Session
	ttl      time.Duration
	onDone   func(transferID string)
	onFail   func(transferID, reason string)
}

func New(ttl time.Duration) *Relay {
	r := &Relay{
		sessions: make(map[string]*Session),
		ttl:      ttl,
	}
	go r.reaper()
	return r
}

func (r *Relay) SetCallbacks(onDone func(string), onFail func(string, string)) {
	r.onDone = onDone
	r.onFail = onFail
}

func (r *Relay) Create(meta Meta) (*Session, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.sessions[meta.TransferID]; ok {
		return nil, ErrExists
	}
	pr, pw := io.Pipe()
	s := &Session{
		Meta:      meta,
		CreatedAt: time.Now(),
		pr:        pr,
		pw:        pw,
		done:      make(chan struct{}),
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
	r.Fail(id, reason)
}

func (r *Relay) Writer(id string) (io.WriteCloser, *Meta, error) {
	s, err := r.Get(id)
	if err != nil {
		return nil, nil, err
	}
	return &writeCloser{s: s, r: r}, &s.Meta, nil
}

func (r *Relay) Reader(id string) (io.ReadCloser, *Meta, error) {
	s, err := r.Get(id)
	if err != nil {
		return nil, nil, err
	}
	return &readCloser{s: s, r: r}, &s.Meta, nil
}

func (r *Relay) Fail(id, reason string) {
	r.mu.Lock()
	s, ok := r.sessions[id]
	if !ok {
		r.mu.Unlock()
		return
	}
	delete(r.sessions, id)
	r.mu.Unlock()

	s.mu.Lock()
	s.failReason = reason
	s.mu.Unlock()
	s.closePipes()
	select {
	case <-s.done:
	default:
		close(s.done)
	}
	if r.onFail != nil {
		r.onFail(id, reason)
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
			if now.Sub(s.CreatedAt) > r.ttl {
				expired = append(expired, id)
			}
		}
		r.mu.Unlock()
		for _, id := range expired {
			r.Fail(id, "timeout")
		}
	}
}

type writeCloser struct {
	s *Session
	r *Relay
}

func (w *writeCloser) Write(p []byte) (int, error) {
	return w.s.pw.Write(p)
}

func (w *writeCloser) Close() error {
	err := w.s.pw.Close()
	// upload finished; keep session until reader closes
	return err
}

type readCloser struct {
	s      *Session
	r      *Relay
	closed bool
}

func (rc *readCloser) Read(p []byte) (int, error) {
	return rc.s.pr.Read(p)
}

func (rc *readCloser) Close() error {
	if rc.closed {
		return nil
	}
	rc.closed = true
	err := rc.s.pr.Close()
	rc.r.Complete(rc.s.Meta.TransferID)
	return err
}
