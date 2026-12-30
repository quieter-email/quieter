package main

import (
	"context"
	"net"
	"net/netip"
	"sync"
	"sync/atomic"
	"time"
)

const (
	maxConnections      = 128
	maxConnectionsPerIP = 16
	maxTrackedIPs       = 16_384
)

type tokenBucket struct {
	updated time.Time
	tokens  float64
}

func (b *tokenBucket) take(now time.Time, burst float64, interval time.Duration) bool {
	if b.updated.IsZero() {
		b.tokens = burst
	} else {
		b.tokens = min(burst, b.tokens+float64(now.Sub(b.updated))/float64(interval))
	}
	b.updated = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

type clientLimits struct {
	active       int
	lastUsed     time.Time
	connections  tokenBucket
	authAttempts tokenBucket
}

type admission struct {
	mu        sync.Mutex
	active    int
	byIP      map[netip.Addr]*clientLimits
	nextSweep time.Time
	draining  bool
	sessions  sync.WaitGroup
}

func (a *admission) startSession() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.draining {
		return false
	}
	a.sessions.Add(1)
	return true
}

func (a *admission) drainSessions() <-chan struct{} {
	a.mu.Lock()
	a.draining = true
	a.mu.Unlock()
	done := make(chan struct{})
	go func() {
		a.sessions.Wait()
		close(done)
	}()
	return done
}

func (a *admission) connect(ip netip.Addr) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	if now.After(a.nextSweep) {
		for ip, limits := range a.byIP {
			if limits.active == 0 && now.Sub(limits.lastUsed) > 5*time.Minute {
				delete(a.byIP, ip)
			}
		}
		a.nextSweep = now.Add(time.Minute)
	}
	if a.active >= maxConnections {
		return false
	}
	limits := a.byIP[ip]
	if limits == nil {
		if len(a.byIP) >= maxTrackedIPs {
			return false
		}
		limits = &clientLimits{}
		a.byIP[ip] = limits
	}
	if limits.active >= maxConnectionsPerIP || !limits.connections.take(now, 32, time.Second) {
		return false
	}
	limits.lastUsed = now
	limits.active++
	a.active++
	return true
}

func (a *admission) authenticate(ip netip.Addr) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	limits := a.byIP[ip]
	now := time.Now()
	limits.lastUsed = now
	return limits.authAttempts.take(now, 16, 5*time.Second)
}

func (a *admission) release(ip netip.Addr) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.byIP[ip].active--
	a.byIP[ip].lastUsed = time.Now()
	a.active--
}

type admittedListener struct {
	net.Listener
	ctx    context.Context
	limits *admission
}

func (l *admittedListener) Accept() (net.Conn, error) {
	for {
		conn, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		ip := conn.RemoteAddr().(*net.TCPAddr).AddrPort().Addr().Unmap()
		if !ip.IsValid() || !l.limits.connect(ip) {
			_ = conn.Close()
			continue
		}
		ctx, cancel := context.WithCancel(l.ctx)
		stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
		return &admittedConn{Conn: conn, ctx: ctx, cancel: cancel, stop: stop, limits: l.limits, ip: ip}, nil
	}
}

type admittedConn struct {
	net.Conn
	ctx    context.Context
	cancel context.CancelFunc
	stop   func() bool
	limits *admission
	ip     netip.Addr
	once   sync.Once
	sent   atomic.Int64
}

func (c *admittedConn) Write(data []byte) (int, error) {
	n, err := c.Conn.Write(data)
	c.sent.Add(int64(n))
	return n, err
}

func (c *admittedConn) Close() error {
	c.once.Do(func() {
		c.stop()
		c.cancel()
		c.limits.release(c.ip)
	})
	return c.Conn.Close()
}
