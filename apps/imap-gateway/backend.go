package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"sync"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
)

const (
	maxMIMEBytes     = 10 << 20
	maxJSONBytes     = 1 << 20
	maxAppendBytes   = maxMIMEBytes
	snapshotPageSize = 2048
	maxHeaderBatch   = 16
	maxHeaderJSON    = maxHeaderBatch * (4*((maxHeaderSize+2)/3) + 128)
	maxMutationUIDs  = 100
	backendTimeout   = 12 * time.Second
	logoutTimeout    = 2 * time.Second
)

type backend struct {
	url, token string
	client     *http.Client
	requests   chan struct{}
	logouts    chan struct{}
	mimeWork   chan struct{}
	uploads    chan struct{}

	logMu            sync.Mutex
	tokenMismatchLog tokenBucket
}

type request struct {
	Operation    string          `json:"operation"`
	SessionToken string          `json:"sessionToken,omitempty"`
	Username     string          `json:"username,omitempty"`
	Password     string          `json:"password,omitempty"`
	Folder       string          `json:"folder,omitempty"`
	Destination  string          `json:"destination,omitempty"`
	UID          imap.UID        `json:"uid,omitempty"`
	UIDs         []imap.UID      `json:"uids,omitempty"`
	Mode         string          `json:"mode,omitempty"`
	Flags        *[]imap.Flag    `json:"flags,omitempty"`
	Subscribed   *bool           `json:"subscribed,omitempty"`
	Cursor       *snapshotCursor `json:"cursor,omitempty"`
	// The most the client receives of a message, before anything is measured.
	DeliveredBytes *int64 `json:"deliveredBytes,omitempty"`
	// Counts parts of a message that was already read. No content comes back.
	MeasuredBytes int `json:"measuredBytes,omitempty"`
}

type snapshotCursor struct {
	AfterUID imap.UID `json:"afterUid"`
	Revision string   `json:"revision"`
}

type snapshotPage struct {
	snapshot
	Messages     []message `json:"messages"`
	NextAfterUID imap.UID  `json:"nextAfterUid"`
}

type headerMetadata struct {
	UID    imap.UID `json:"uid"`
	Header []byte   `json:"header"`
	Size   *int64   `json:"size"`
}

type folder struct {
	Name       string           `json:"name"`
	SpecialUse imap.MailboxAttr `json:"specialUse"`
	Subscribed bool             `json:"subscribed"`
}

type message struct {
	UID          imap.UID    `json:"uid"`
	InternalDate time.Time   `json:"internalDate"`
	Size         *int64      `json:"size"`
	Flags        []imap.Flag `json:"flags"`
}

type snapshot struct {
	UIDValidity    uint32       `json:"uidValidity"`
	UIDNext        imap.UID     `json:"uidNext"`
	ReadOnly       bool         `json:"readOnly"`
	PermanentFlags *[]imap.Flag `json:"permanentFlags"`
	Revision       string       `json:"revision"`
	index          *messageIndex
}

func (b *backend) call(ctx context.Context, input request, output any) error {
	body, err := json.Marshal(input)
	if err != nil {
		reportFailure(input.Operation, "encode-request", 0)
		return unavailable
	}
	return b.post(ctx, input.Operation, body, http.Header{"Content-Type": {"application/json"}}, output)
}

func (b *backend) append(ctx context.Context, token, folder string, raw []byte, options *imap.AppendOptions) (imap.AppendData, error) {
	flags, err := json.Marshal(canonicalFlags(options.Flags))
	if err != nil {
		reportFailure("append", "encode-flags", 0)
		return imap.AppendData{}, unavailable
	}
	headers := make(http.Header)
	headers.Set("Content-Type", "message/rfc822")
	headers.Set("X-Quieter-IMAP-Session", token)
	headers.Set("X-Quieter-IMAP-Folder", folder)
	headers.Set("X-Quieter-IMAP-Flags", string(flags))
	if !options.Time.IsZero() {
		headers.Set("X-Quieter-IMAP-Internal-Date", options.Time.Format(time.RFC3339))
	}
	var data imap.AppendData
	err = b.post(ctx, "append", raw, headers, &data)
	return data, err
}

func (b *backend) post(ctx context.Context, operation string, body []byte, headers http.Header, output any) error {
	timeout := backendTimeout
	slots := b.requests
	switch operation {
	case "append", "expunge":
		timeout = 45 * time.Second
	case "logout":
		timeout = logoutTimeout
		slots = b.logouts
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			reportFailure(operation, "queue-timeout", 0)
		}
		return unavailable
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.url, bytes.NewReader(body))
	if err != nil {
		reportFailure(operation, "create-request", 0)
		return unavailable
	}
	req.Header = headers
	req.Header.Set("Authorization", "Bearer "+b.token)
	raw, wantsMIME := output.(*[]byte)
	if wantsMIME {
		req.Header.Set("Accept", "message/rfc822")
	} else {
		req.Header.Set("Accept", "application/json")
	}
	res, err := b.client.Do(req)
	if err != nil {
		if ctx.Err() == nil || errors.Is(ctx.Err(), context.DeadlineExceeded) {
			if errors.Is(err, context.DeadlineExceeded) {
				reportFailure(operation, "backend-timeout", 0)
			} else {
				reportFailure(operation, "backend-connection", 0)
			}
			log.Printf("mail service request failed (operation=%s)", operation)
		}
		return unavailable
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusBadGateway {
		b.logMu.Lock()
		shouldLog := b.tokenMismatchLog.take(time.Now(), 1, time.Minute)
		b.logMu.Unlock()
		if shouldLog {
			reportFailure(operation, "gateway-authentication", res.StatusCode)
			log.Print("mail service gateway authentication failed (HTTP 502)")
		}
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 4096))
		return backendError(operation, res.StatusCode)
	}
	if output == nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 4096))
		return nil
	}

	if wantsMIME {
		mediaType, _, mediaErr := mime.ParseMediaType(res.Header.Get("Content-Type"))
		if mediaErr != nil || mediaType != "message/rfc822" {
			reportFailure(operation, "content-type", res.StatusCode)
			return unavailable
		}
		maxBytes := int64(maxMIMEBytes)
		if res.ContentLength > maxBytes {
			return tooBig
		}
		*raw, err = io.ReadAll(io.LimitReader(res.Body, maxBytes+1))
		if err != nil {
			if ctx.Err() != context.Canceled {
				reportFailure(operation, "read-mime", res.StatusCode)
			}
			return unavailable
		}
		if int64(len(*raw)) > maxBytes {
			return tooBig
		}
		return nil
	}

	maxBytes := int64(maxJSONBytes)
	if operation == "headers" {
		maxBytes = maxHeaderJSON
	}
	if res.ContentLength > maxBytes {
		return tooBig
	}
	limited := &io.LimitedReader{R: res.Body, N: maxBytes + 1}
	dec := json.NewDecoder(limited)
	if err := dec.Decode(output); err != nil {
		if ctx.Err() != context.Canceled {
			reportFailure(operation, "decode-response", res.StatusCode)
		}
		return unavailable
	}
	var extra json.RawMessage
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) || limited.N == 0 {
		if ctx.Err() != context.Canceled {
			reportFailure(operation, "invalid-response", res.StatusCode)
		}
		return unavailable
	}
	return nil
}

var (
	unavailable = no("UNAVAILABLE", "Mail is temporarily unavailable")
	tooBig      = no("TOOBIG", "Message exceeds the gateway size limit")
	workLimit   = no("LIMIT", "Command exceeds the work limit. Request a smaller message range.")
	readOnly    = no("NOPERM", "Folder is selected read-only")
	revoked     = errors.New("mail access ended")
)

func no(code imap.ResponseCode, text string) *imap.Error {
	return &imap.Error{Type: imap.StatusResponseTypeNo, Code: code, Text: text}
}

func bad(text string) *imap.Error {
	return &imap.Error{Type: imap.StatusResponseTypeBad, Text: text}
}

func backendError(operation string, status int) error {
	switch status {
	case http.StatusBadGateway:
		return unavailable
	case http.StatusUnauthorized:
		if operation == "login" {
			return imapserver.ErrAuthFailed
		}
		return revoked
	case http.StatusForbidden:
		if operation == "login" {
			return imapserver.ErrAuthFailed
		}
		if operation == "revision" {
			return revoked
		}
		return no("NOPERM", "This operation is not permitted")
	case http.StatusNotFound:
		if operation == "login" {
			return imapserver.ErrAuthFailed
		}
		return no("NONEXISTENT", "Requested folder or message is unavailable")
	case http.StatusConflict:
		return no("CANNOT", "The mailbox changed. Refresh the folder.")
	case http.StatusRequestEntityTooLarge:
		return tooBig
	case http.StatusTooManyRequests:
		if operation == "mime" || operation == "headers" {
			return no("LIMIT", "Download limit reached. Try again later, or tomorrow if this continues.")
		}
		return no("LIMIT", "Too many requests. Try again shortly.")
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		return no("CANNOT", "The requested operation or data is invalid")
	default:
		reportFailure(operation, "unexpected-status", status)
		log.Printf("mail service returned an unexpected status (operation=%s status=%d)", operation, status)
		return unavailable
	}
}
