package transfer

import (
	"bytes"
	"io"
	"sync"
	"testing"
	"time"
)

func TestCreateAcceptRelay(t *testing.T) {
	r := New(time.Minute)
	meta := Meta{TransferID: "t1", FromDeviceID: "a", ToDeviceID: "b", FileSize: 5, FileName: "f.bin"}
	s, err := r.Create(meta)
	if err != nil {
		t.Fatal(err)
	}
	token := s.Meta.Token
	if token == "" {
		t.Fatal("expected token")
	}
	if _, _, err := r.Writer("t1", token); err != ErrNotAccepted {
		t.Fatalf("want not accepted, got %v", err)
	}
	if err := r.Accept("t1", 0); err != nil {
		t.Fatal(err)
	}
	wc, _, err := r.Writer("t1", token)
	if err != nil {
		t.Fatal(err)
	}
	rc, _, err := r.Reader("t1", token)
	if err != nil {
		t.Fatal(err)
	}

	var got []byte
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		buf, err := io.ReadAll(rc)
		if err != nil {
			t.Errorf("read: %v", err)
			return
		}
		got = buf
		_ = rc.Close()
	}()
	if _, err := io.Copy(wc, bytes.NewReader([]byte("hello"))); err != nil {
		t.Fatal(err)
	}
	_ = wc.Close()
	wg.Wait()
	if string(got) != "hello" {
		t.Fatalf("got %q", got)
	}
	if err := r.TryComplete("t1"); err != nil {
		t.Fatal(err)
	}
}

func TestBadToken(t *testing.T) {
	r := New(time.Minute)
	s, _ := r.Create(Meta{TransferID: "t2", FileSize: 1})
	_ = r.Accept("t2", 0)
	if _, _, err := r.Writer("t2", "nope"); err != ErrBadToken {
		t.Fatalf("got %v", err)
	}
	if _, _, err := r.Reader("t2", s.Meta.Token+"x"); err != ErrBadToken {
		t.Fatalf("got %v", err)
	}
}

func TestIncompleteRejectsComplete(t *testing.T) {
	r := New(time.Minute)
	s, _ := r.Create(Meta{TransferID: "t3", FileSize: 100})
	_ = r.Accept("t3", 0)
	wc, _, _ := r.Writer("t3", s.Meta.Token)
	rc, _, _ := r.Reader("t3", s.Meta.Token)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _ = io.Copy(io.Discard, rc)
		_ = rc.Close()
	}()
	_, _ = wc.Write([]byte("short"))
	_ = wc.Close()
	wg.Wait()
	if err := r.TryComplete("t3"); err != ErrIncomplete {
		t.Fatalf("want incomplete, got %v", err)
	}
}

func TestStaleCloserDoesNotKillResumedPipe(t *testing.T) {
	r := New(time.Minute)
	s, _ := r.Create(Meta{TransferID: "t4", FileSize: 4})
	_ = r.Accept("t4", 0)
	token := s.Meta.Token
	wc1, _, err := r.Writer("t4", token)
	if err != nil {
		t.Fatal(err)
	}
	rc1, _, err := r.Reader("t4", token)
	if err != nil {
		t.Fatal(err)
	}

	r.Fail("t4", "pipe_error", true)
	if err := r.ResetPipe("t4", 2); err != nil {
		t.Fatal(err)
	}
	// Stale closers from the old generation must be no-ops.
	_ = wc1.Close()
	_ = rc1.Close()

	wc2, _, err := r.Writer("t4", token)
	if err != nil {
		t.Fatal(err)
	}
	rc2, _, err := r.Reader("t4", token)
	if err != nil {
		t.Fatal(err)
	}
	var got []byte
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		buf, err := io.ReadAll(rc2)
		if err != nil {
			t.Errorf("read: %v", err)
		}
		got = buf
		_ = rc2.Close()
	}()
	if _, err := wc2.Write([]byte("cd")); err != nil {
		t.Fatal(err)
	}
	_ = wc2.Close()
	wg.Wait()
	if string(got) != "cd" {
		t.Fatalf("got %q", got)
	}
	if err := r.TryComplete("t4"); err != nil {
		t.Fatal(err)
	}
}

func TestResumeOffsetComplete(t *testing.T) {
	r := New(time.Minute)
	s, _ := r.Create(Meta{TransferID: "t5", FileSize: 4})
	_ = r.Accept("t5", 2)
	token := s.Meta.Token
	_ = r.ResetPipe("t5", 2)
	wc, _, _ := r.Writer("t5", token)
	rc, _, _ := r.Reader("t5", token)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _ = io.Copy(io.Discard, rc)
		_ = rc.Close()
	}()
	_, _ = wc.Write([]byte("cd"))
	_ = wc.Close()
	wg.Wait()
	if err := r.TryComplete("t5"); err != nil {
		t.Fatal(err)
	}
}
