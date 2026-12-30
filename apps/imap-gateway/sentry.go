package main

import (
	"log"
	"os"
	"strconv"
	"time"

	"github.com/getsentry/sentry-go"
)

var gatewayReporter *sentry.Client

func startReporting() {
	dsn, err := linkedSecret("SentryDsn")
	if err != nil {
		log.Print("Invalid Sentry binding")
		return
	}
	if dsn == "" {
		return
	}
	gatewayReporter, err = sentry.NewClient(sentry.ClientOptions{
		Dsn:          dsn,
		Environment:  os.Getenv("SENTRY_ENVIRONMENT"),
		ServerName:   "imap-gateway",
		Integrations: func([]sentry.Integration) []sentry.Integration { return nil },
	})
	if err != nil {
		log.Print("Could not initialize IMAP error reporting")
	}
}

func finishReporting() {
	if gatewayReporter == nil {
		return
	}
	defer gatewayReporter.Flush(2 * time.Second)
	if cause := recover(); cause != nil {
		reportFailure("gateway", "panic", 0)
		panic(cause)
	}
}

// Protocol errors can contain credentials and message bodies. Only send fixed labels and code locations.
func reportFailure(operation, failure string, status int) {
	if gatewayReporter == nil {
		return
	}
	event := sentry.NewEvent()
	event.Level = sentry.LevelError
	event.Tags = map[string]string{"runtime": "imap-gateway", "operation": operation, "failure": failure}
	if status != 0 {
		event.Tags["statusCode"] = strconv.Itoa(status)
	}
	event.Exception = []sentry.Exception{{
		Type:       "IMAPGatewayError",
		Value:      operation + ": " + failure,
		Stacktrace: sentry.NewStacktrace(),
	}}
	gatewayReporter.CaptureEvent(event, nil, nil)
}
