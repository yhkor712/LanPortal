package hub

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestSendJSONAfterUnregisterNoPanic(t *testing.T) {
	h := New(60)
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		up := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
		conn, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		c := NewClient(h, conn)
		c.DeviceID = "d1"
		go c.WritePump()
		h.Register(c)
		time.Sleep(20 * time.Millisecond)
		h.Unregister(c)
		_ = conn.Close()
	}))
	defer s.Close()

	wsURL := "ws" + s.URL[len("http"):]
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = h.SendTo("d1", map[string]any{"type": "ping"})
		}()
	}
	wg.Wait()
}

func TestUnregisterClosesSendEvenIfNeverRegistered(t *testing.T) {
	h := New(60)
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		up := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
		conn, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		c := NewClient(h, conn)
		done := make(chan struct{})
		go func() {
			c.WritePump()
			close(done)
		}()
		// Never Register — CloseConn must still unblock WritePump.
		c.CloseConn()
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			t.Error("WritePump did not exit after CloseConn without Register")
		}
	}))
	defer s.Close()

	wsURL := "ws" + s.URL[len("http"):]
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()
	time.Sleep(100 * time.Millisecond)
}
