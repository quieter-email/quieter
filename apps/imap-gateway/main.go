package main

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
)

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := run(ctx); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) error {
	startReporting()
	defer finishReporting()
	addr := os.Getenv("IMAP_LISTEN_ADDR")
	if addr == "" {
		addr = ":993"
	}
	backendURL := os.Getenv("IMAP_BACKEND_URL")
	u, err := url.Parse(backendURL)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Fragment != "" ||
		(u.Scheme != "https" && !(u.Scheme == "http" && isLoopback(u.Hostname()))) {
		reportFailure("startup", "backend-url", 0)
		return errors.New("IMAP_BACKEND_URL must use HTTPS or loopback HTTP")
	}
	token, err := gatewayToken()
	if err != nil {
		reportFailure("startup", "gateway-token", 0)
		return err
	}
	cert, err := loadCertificate()
	if err != nil {
		reportFailure("startup", "certificate", 0)
		return err
	}

	transport := &http.Transport{
		DialContext:            (&net.Dialer{Timeout: 4 * time.Second}).DialContext,
		ForceAttemptHTTP2:      true,
		MaxIdleConns:           32,
		MaxIdleConnsPerHost:    32,
		MaxConnsPerHost:        32,
		IdleConnTimeout:        90 * time.Second,
		TLSHandshakeTimeout:    5 * time.Second,
		MaxResponseHeaderBytes: 32 << 10,
	}
	defer transport.CloseIdleConnections()
	mail := &backend{
		url: backendURL, token: token,
		client: &http.Client{
			Transport: transport,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		requests: make(chan struct{}, 30), logouts: make(chan struct{}, 2), mimeWork: make(chan struct{}, 3),
		uploads: make(chan struct{}, 3),
	}
	listenConfig := net.ListenConfig{KeepAliveConfig: net.KeepAliveConfig{
		Enable: true, Idle: time.Minute, Interval: 15 * time.Second, Count: 4,
	}}
	listener, err := listenConfig.Listen(ctx, "tcp", addr)
	if err != nil {
		if ctx.Err() == nil {
			reportFailure("startup", "listen", 0)
		}
		return err
	}
	defer listener.Close()
	stop := context.AfterFunc(ctx, func() { _ = listener.Close() })
	defer stop()
	clientCtx, closeClients := context.WithCancel(context.WithoutCancel(ctx))
	defer closeClients()

	limits := &admission{byIP: make(map[netip.Addr]*clientLimits)}
	server := imapserver.New(&imapserver.Options{
		Caps: imap.CapSet{
			imap.CapIMAP4rev1:    {},
			imap.CapUIDPlus:      {},
			imap.CapMove:         {},
			imap.CapSpecialUse:   {},
			imap.CapListExtended: {},
			imap.CapNamespace:    {},
		},
		Logger: protocolLogger{},
		NewSession: func(conn *imapserver.Conn) (imapserver.Session, *imapserver.GreetingData, error) {
			secured := conn.NetConn().(*tls.Conn)
			peer := secured.NetConn().(*admittedConn)
			handshake, done := context.WithTimeout(peer.ctx, 10*time.Second)
			defer done()
			if err := secured.HandshakeContext(handshake); err != nil {
				return nil, nil, err
			}
			if !limits.startSession() {
				return nil, nil, &imap.Error{Type: imap.StatusResponseTypeBye, Text: "Server is shutting down"}
			}
			return &session{ctx: peer.ctx, conn: conn, mail: mail, limits: limits, peer: peer}, nil, nil
		},
	})
	tlsListener := tls.NewListener(&admittedListener{Listener: listener, ctx: clientCtx, limits: limits}, &tls.Config{
		MinVersion:   tls.VersionTLS12,
		Certificates: []tls.Certificate{cert},
	})
	log.Printf("IMAP TLS listening on %s", listener.Addr())
	err = server.Serve(tlsListener)
	if err != nil && ctx.Err() == nil {
		reportFailure("listener", "serve", 0)
	}
	drained := limits.drainSessions()
	if ctx.Err() != nil {
		select {
		case <-drained:
			return err
		case <-time.After(5 * time.Second):
		}
	}
	closeClients()
	select {
	case <-drained:
	case <-time.After(logoutTimeout + time.Second):
	}
	return err
}

func gatewayToken() (string, error) {
	linked, err := linkedSecret("ImapGatewayToken")
	if err != nil {
		return "", err
	}
	token := os.Getenv("IMAP_GATEWAY_TOKEN")
	if linked != "" {
		if token != "" || os.Getenv("IMAP_GATEWAY_TOKEN_FILE") != "" {
			return "", errors.New("set just one IMAP gateway token source")
		}
		token = linked
	}
	if path := os.Getenv("IMAP_GATEWAY_TOKEN_FILE"); path != "" {
		if token != "" {
			return "", errors.New("set just one IMAP gateway token source")
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return "", errors.New("could not read IMAP_GATEWAY_TOKEN_FILE")
		}
		token = strings.TrimSpace(string(data))
	}
	if token == "" || strings.ContainsAny(token, " \t\r\n") {
		return "", errors.New("IMAP gateway token is missing or invalid")
	}
	return token, nil
}

func linkedPEM(name string) (string, error) {
	value, err := linkedSecret(name)
	if err != nil || value == "" || strings.Contains(value, "-----BEGIN ") {
		return value, err
	}
	decoded, err := base64.StdEncoding.DecodeString(value)
	if err != nil {
		return "", errors.New(name + " must contain PEM or base64-encoded PEM")
	}
	return string(decoded), nil
}

func loadCertificate() (tls.Certificate, error) {
	certPath, keyPath := os.Getenv("IMAP_TLS_CERT_FILE"), os.Getenv("IMAP_TLS_KEY_FILE")
	certPEM, keyPEM := os.Getenv("IMAP_TLS_CERT_PEM"), os.Getenv("IMAP_TLS_KEY_PEM")
	linkedCert, err := linkedPEM("ImapTlsCertificate")
	if err != nil {
		return tls.Certificate{}, err
	}
	linkedKey, err := linkedPEM("ImapTlsPrivateKey")
	if err != nil {
		return tls.Certificate{}, err
	}
	if linkedCert != "" || linkedKey != "" {
		if certPath != "" || keyPath != "" || certPEM != "" || keyPEM != "" {
			return tls.Certificate{}, errors.New("set just one IMAP TLS certificate and key source")
		}
		certPEM, keyPEM = linkedCert, linkedKey
	}
	var cert tls.Certificate
	switch {
	case certPath != "" && keyPath != "" && certPEM == "" && keyPEM == "":
		cert, err = tls.LoadX509KeyPair(certPath, keyPath)
	case certPEM != "" && keyPEM != "" && certPath == "" && keyPath == "":
		cert, err = tls.X509KeyPair([]byte(certPEM), []byte(keyPEM))
	default:
		return cert, errors.New("provide one complete IMAP TLS certificate and key pair")
	}
	if err != nil {
		return cert, errors.New("could not load IMAP TLS certificate and private key")
	}
	return cert, nil
}

func linkedSecret(name string) (string, error) {
	key := "SST_RESOURCE_" + name
	raw, exists := os.LookupEnv(key)
	if !exists {
		return "", nil
	}
	var resource struct{ Value string }
	if err := json.Unmarshal([]byte(raw), &resource); err != nil || resource.Value == "" {
		return "", errors.New(key + " is missing a valid secret value")
	}
	return resource.Value, nil
}

func isLoopback(host string) bool {
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

type protocolLogger struct{}

func (protocolLogger) Printf(format string, _ ...any) {
	// The protocol library's arguments can include client input.
	switch {
	case strings.HasPrefix(format, "panic"):
		reportFailure("protocol", "panic", 0)
		log.Print("IMAP protocol handler panicked")
	case strings.HasPrefix(format, "accept error"):
		reportFailure("listener", "accept", 0)
		log.Print("IMAP listener temporarily failed to accept connections")
	}
}
