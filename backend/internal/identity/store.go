package identity

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"
)

var (
	ErrBadPin      = errors.New("invalid user pin")
	ErrUserExists  = errors.New("user pin mismatch")
	ErrNotFound    = errors.New("not found")
	ErrBadRoomPin  = errors.New("invalid room pin")
	ErrNotMember   = errors.New("not a group member")
)

type User struct {
	ID           string `json:"id"`
	DisplayName  string `json:"displayName"`
	PinHash      string `json:"pinHash"`
	CreatedAt    int64  `json:"createdAt"`
}

type DeviceRecord struct {
	ID       string `json:"id"`
	UserID   string `json:"userId"`
	Name     string `json:"name"`
	Platform string `json:"platform"`
	LastSeen int64  `json:"lastSeen"`
}

type Group struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	MemberUserIDs []string `json:"memberUserIds"`
	CreatedBy     string   `json:"createdBy"`
	CreatedAt     int64    `json:"createdAt"`
}

type dataFile struct {
	Users   map[string]*User         `json:"users"`
	Devices map[string]*DeviceRecord `json:"devices"`
	Groups  map[string]*Group        `json:"groups"`
	// name index: lower(displayName) -> userId
	NameIndex map[string]string `json:"nameIndex"`
}

type Store struct {
	mu       sync.RWMutex
	path     string
	roomPin  string
	data     dataFile
}

func New(dataDir, roomPin string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, err
	}
	s := &Store{
		path:    filepath.Join(dataDir, "identity.json"),
		roomPin: roomPin,
		data: dataFile{
			Users:     map[string]*User{},
			Devices:   map[string]*DeviceRecord{},
			Groups:    map[string]*Group{},
			NameIndex: map[string]string{},
		},
	}
	if err := s.load(); err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	return s, nil
}

func (s *Store) CheckRoomPin(pin string) bool {
	return pin == s.roomPin
}

func hashPin(pin string) string {
	sum := sha256.Sum256([]byte("lanportal:" + pin))
	return hex.EncodeToString(sum[:])
}

func (s *Store) load() error {
	b, err := os.ReadFile(s.path)
	if err != nil {
		return err
	}
	var d dataFile
	if err := json.Unmarshal(b, &d); err != nil {
		return err
	}
	if d.Users == nil {
		d.Users = map[string]*User{}
	}
	if d.Devices == nil {
		d.Devices = map[string]*DeviceRecord{}
	}
	if d.Groups == nil {
		d.Groups = map[string]*Group{}
	}
	if d.NameIndex == nil {
		d.NameIndex = map[string]string{}
	}
	s.data = d
	return nil
}

func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func normalizeName(name string) string {
	out := ""
	for _, r := range name {
		if r >= 'A' && r <= 'Z' {
			out += string(r + 32)
		} else {
			out += string(r)
		}
	}
	return out
}

// LoginOrRegister binds a device to a user identified by displayName + pin.
func (s *Store) LoginOrRegister(userName, userPin, deviceID, deviceName, platform string) (*User, *DeviceRecord, error) {
	if userName == "" || userPin == "" || deviceID == "" {
		return nil, nil, ErrBadPin
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	key := normalizeName(userName)
	now := time.Now().UnixMilli()
	pinHash := hashPin(userPin)

	var user *User
	if uid, ok := s.data.NameIndex[key]; ok {
		user = s.data.Users[uid]
		if user == nil {
			return nil, nil, ErrNotFound
		}
		if user.PinHash != pinHash {
			return nil, nil, ErrUserExists
		}
	} else {
		user = &User{
			ID:          newID(),
			DisplayName: userName,
			PinHash:     pinHash,
			CreatedAt:   now,
		}
		s.data.Users[user.ID] = user
		s.data.NameIndex[key] = user.ID
	}

	dev, ok := s.data.Devices[deviceID]
	if !ok {
		dev = &DeviceRecord{
			ID:       deviceID,
			UserID:   user.ID,
			Name:     deviceName,
			Platform: platform,
			LastSeen: now,
		}
		s.data.Devices[deviceID] = dev
	} else {
		if dev.UserID != user.ID {
			// reclaim device to this user (same pin proved ownership of name)
			dev.UserID = user.ID
		}
		if deviceName != "" {
			dev.Name = deviceName
		}
		if platform != "" {
			dev.Platform = platform
		}
		dev.LastSeen = now
	}

	if err := s.saveLocked(); err != nil {
		return nil, nil, err
	}
	return user, dev, nil
}

func (s *Store) TouchDevice(deviceID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if d, ok := s.data.Devices[deviceID]; ok {
		d.LastSeen = time.Now().UnixMilli()
		_ = s.saveLocked()
	}
}

func (s *Store) UserByID(id string) (*User, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	u, ok := s.data.Users[id]
	return u, ok
}

func (s *Store) DeviceByID(id string) (*DeviceRecord, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	d, ok := s.data.Devices[id]
	return d, ok
}

func (s *Store) CreateGroup(name, createdByUserID string) (*Group, error) {
	if name == "" || createdByUserID == "" {
		return nil, ErrNotFound
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	g := &Group{
		ID:            newID(),
		Name:          name,
		MemberUserIDs: []string{createdByUserID},
		CreatedBy:     createdByUserID,
		CreatedAt:     time.Now().UnixMilli(),
	}
	s.data.Groups[g.ID] = g
	if err := s.saveLocked(); err != nil {
		return nil, err
	}
	return g, nil
}

func (s *Store) JoinGroup(groupID, userID string) (*Group, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	g, ok := s.data.Groups[groupID]
	if !ok {
		return nil, ErrNotFound
	}
	for _, id := range g.MemberUserIDs {
		if id == userID {
			return g, nil
		}
	}
	g.MemberUserIDs = append(g.MemberUserIDs, userID)
	if err := s.saveLocked(); err != nil {
		return nil, err
	}
	return g, nil
}

func (s *Store) LeaveGroup(groupID, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	g, ok := s.data.Groups[groupID]
	if !ok {
		return ErrNotFound
	}
	next := make([]string, 0, len(g.MemberUserIDs))
	for _, id := range g.MemberUserIDs {
		if id != userID {
			next = append(next, id)
		}
	}
	g.MemberUserIDs = next
	if len(g.MemberUserIDs) == 0 {
		delete(s.data.Groups, groupID)
	}
	return s.saveLocked()
}

func (s *Store) GroupByID(id string) (*Group, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	g, ok := s.data.Groups[id]
	return g, ok
}

func (s *Store) GroupsForUser(userID string) []*Group {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]*Group, 0)
	for _, g := range s.data.Groups {
		for _, id := range g.MemberUserIDs {
			if id == userID {
				out = append(out, g)
				break
			}
		}
	}
	return out
}

func (s *Store) AllGroups() []*Group {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]*Group, 0, len(s.data.Groups))
	for _, g := range s.data.Groups {
		out = append(out, g)
	}
	return out
}

func newID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
