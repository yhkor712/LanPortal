package discovery

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
)

type DiscoverMsg struct {
	Type  string `json:"type"`
	Token string `json:"token"`
}

type HelloMsg struct {
	Type     string `json:"type"`
	Host     string `json:"host"`
	WSPort   int    `json:"wsPort"`
	HTTPPort int    `json:"httpPort"`
	Token    string `json:"token"`
}

type Server struct {
	UDPPort       int
	HTTPPort      int
	DiscoverToken string
	conn          *net.UDPConn
}

func (s *Server) Start() error {
	addr := &net.UDPAddr{Port: s.UDPPort, IP: net.IPv4zero}
	conn, err := net.ListenUDP("udp4", addr)
	if err != nil {
		return fmt.Errorf("udp listen: %w", err)
	}
	s.conn = conn
	log.Printf("UDP discovery listening on 0.0.0.0:%d", s.UDPPort)
	go s.loop()
	return nil
}

func (s *Server) Close() error {
	if s.conn != nil {
		return s.conn.Close()
	}
	return nil
}

func (s *Server) loop() {
	buf := make([]byte, 2048)
	for {
		n, remote, err := s.conn.ReadFromUDP(buf)
		if err != nil {
			return
		}
		var msg DiscoverMsg
		if err := json.Unmarshal(buf[:n], &msg); err != nil {
			continue
		}
		if msg.Type != "discover" {
			continue
		}
		if msg.Token != "" && msg.Token != s.DiscoverToken {
			continue
		}
		host := localIPv4()
		if host == "" {
			host = "127.0.0.1"
		}
		reply := HelloMsg{
			Type:     "hello",
			Host:     host,
			WSPort:   s.HTTPPort,
			HTTPPort: s.HTTPPort,
			Token:    s.DiscoverToken,
		}
		b, err := json.Marshal(reply)
		if err != nil {
			continue
		}
		_, _ = s.conn.WriteToUDP(b, remote)
	}
}

func localIPv4() string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return ""
	}
	var fallback string
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			var ip net.IP
			switch v := a.(type) {
			case *net.IPNet:
				ip = v.IP
			case *net.IPAddr:
				ip = v.IP
			}
			if ip == nil || ip.IsLoopback() {
				continue
			}
			ip = ip.To4()
			if ip == nil {
				continue
			}
			s := ip.String()
			if isPrivateLAN(ip) {
				return s
			}
			if fallback == "" {
				fallback = s
			}
		}
	}
	return fallback
}

func isPrivateLAN(ip net.IP) bool {
	if ip4 := ip.To4(); ip4 != nil {
		switch {
		case ip4[0] == 10:
			return true
		case ip4[0] == 172 && ip4[1] >= 16 && ip4[1] <= 31:
			return true
		case ip4[0] == 192 && ip4[1] == 168:
			return true
		}
	}
	return false
}
