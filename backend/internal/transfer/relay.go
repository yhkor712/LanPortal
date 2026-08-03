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
	ErrIncomplete  = errors.New("transfer incomplete")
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
	bytesRead    int64
	resumeOffset int64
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

func (r *Relay) Accept(id string, resumeOffset int64) error {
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
	if resumeOffset > 0 {
		s.resumeOffset = resumeOffset
	}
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
func (r *Relay) ResetPipe(id string, resumeOffset int64) error {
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
	s.bytesRead = 0
	if resumeOffset > 0 {
		s.resumeOffset = resumeOffset
	}
	s.LastActivity = time.Now()
	s.accepted = true
	return nil
}

func (s *Session) touch() {
	s.mu.Lock()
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
	gen := s.pipeGen
	pw := s.pw
	s.mu.Unlock()
	if !accepted {
		return nil, nil, ErrNotAccepted
	}
	s.touch()
	return &writeCloser{s: s, gen: gen, pw: pw}, &s.Meta, nil
}

func (r *Relay) Reader(id, token string) (io.ReadCloser, *Meta, error) {
	s, err := r.CheckToken(id, token)
	if err != nil {
		return nil, nil, err
	}
	s.mu.Lock()
	accepted := s.accepted
	gen := s.pipeGen
	pr := s.pr
	s.mu.Unlock()
	if !accepted {
		return nil, nil, ErrNotAccepted
	}
	s.touch()
	return &readCloser{s: s, gen: gen, pr: pr}, &s.Meta, nil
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

// TryComplete marks done only when enough bytes were read (if FileSize known).
func (r *Relay) TryComplete(id string) error {
	s, err := r.Get(id)
	if err != nil {
		return err
	}
	s.mu.Lock()
	size := s.Meta.FileSize
	read := s.resumeOffset + s.bytesRead
	s.mu.Unlock()
	if size > 0 && read < size {
		r.Fail(id, "incomplete", true)
		return ErrIncomplete
	}
	r.Complete(id)
	return nil
}

func (r *Relay) BytesRead(id string) int64 {
	s, err := r.Get(id)
	if err != nil {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.bytesRead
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

func (r *Relay) FailDeviceTransfers(deviceID string, reason string) {
	r.mu.Lock()
	var ids []string
	for id, s := range r.sessions {
		if s.Meta.FromDeviceID == deviceID || s.Meta.ToDeviceID == deviceID {
			ids = append(ids, id)
		}
	}
	r.mu.Unlock()
	for _, id := range ids {
		r.Fail(id, reason, true)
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
	s   *Session
	gen int
	pw  *io.PipeWriter
}

func (w *writeCloser) Write(p []byte) (int, error) {
	w.s.mu.Lock()
	if w.gen != w.s.pipeGen {
		w.s.mu.Unlock()
		return 0, io.ErrClosedPipe
	}
	pw := w.s.pw
	w.s.mu.Unlock()
	n, err := pw.Write(p)
	if n > 0 {
		w.s.mu.Lock()
		w.s.LastActivity = time.Now()
		w.s.mu.Unlock()
	}
	return n, err
}

func (w *writeCloser) Close() error {
	w.s.mu.Lock()
	defer w.s.mu.Unlock()
	if w.gen != w.s.pipeGen {
		return nil
	}
	return w.s.pw.Close()
}

type readCloser struct {
	s      *Session
	gen    int
	pr     *io.PipeReader
	closed bool
}

func (rc *readCloser) Read(p []byte) (int, error) {
	rc.s.mu.Lock()
	if rc.gen != rc.s.pipeGen {
		rc.s.mu.Unlock()
		return 0, io.ErrClosedPipe
	}
	pr := rc.s.pr
	rc.s.mu.Unlock()
	n, err := pr.Read(p)
	if n > 0 {
		rc.s.mu.Lock()
		rc.s.bytesRead += int64(n)
		rc.s.LastActivity = time.Now()
		rc.s.mu.Unlock()
	}
	return n, err
}

func (rc *readCloser) Close() error {
	if rc.closed {
		return nil
	}
	rc.closed = true
	rc.s.mu.Lock()
	defer rc.s.mu.Unlock()
	if rc.gen != rc.s.pipeGen {
		return nil
	}
	return rc.s.pr.Close()
}

// MarkComplete is called by HTTP when download finished without error.
// Deprecated: prefer TryComplete.
func (r *Relay) MarkComplete(id string) {
	_ = r.TryComplete(id)
}
