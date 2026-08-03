package identity

import (
	"path/filepath"
	"testing"
)

func TestLoginOrRegisterBindsDevices(t *testing.T) {
	dir := t.TempDir()
	store, err := New(dir, "room")
	if err != nil {
		t.Fatal(err)
	}
	if !store.CheckRoomPin("room") || store.CheckRoomPin("nope") {
		t.Fatal("room pin check failed")
	}
	u1, d1, err := store.LoginOrRegister("Alice", "1234", "dev-a", "PC", "win32")
	if err != nil {
		t.Fatal(err)
	}
	u2, d2, err := store.LoginOrRegister("Alice", "1234", "dev-b", "Laptop", "darwin")
	if err != nil {
		t.Fatal(err)
	}
	if u1.ID != u2.ID {
		t.Fatalf("expected same user, got %s vs %s", u1.ID, u2.ID)
	}
	if d1.UserID != d2.UserID {
		t.Fatal("devices should share user")
	}
	_, _, err = store.LoginOrRegister("Alice", "wrong", "dev-c", "X", "linux")
	if err != ErrUserExists {
		t.Fatalf("want bad pin, got %v", err)
	}

	store2, err := New(dir, "room")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := store2.UserByID(u1.ID); !ok {
		t.Fatal("user not persisted")
	}
	if _, err := store2.CreateGroup("g1", u1.ID); err != nil {
		t.Fatal(err)
	}
	g, err := store2.CreateGroup("设计", u1.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store2.JoinGroup(g.ID, u1.ID); err != nil {
		t.Fatal(err)
	}
	_ = filepath.Join(dir, "identity.json")
}
