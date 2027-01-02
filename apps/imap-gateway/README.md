# Managed-mail IMAP gateway

The gateway terminates implicit TLS and translates IMAP commands to the managed-mail service. The service owns credentials, permissions, folder state, and message content. The gateway needs its own TLS identity and a bearer token for the service.

## Run locally

Build inside this directory with Go 1.24 or newer and Git. Use the wrapper for build, vet, and test so all three use the same temporary go-imap patch as the container. The patch lets the gateway validate the end of an `APPEND` command before saving a draft and confirm session revocation before acknowledging `LOGOUT`. It also streams search result ranges, preserves the zero bound in `SEARCH SMALLER 0`, and emits `NIL` for missing MIME sections. A plain `go build` lacks the required server hooks. The wrapper leaves the Go module cache untouched. Point the gateway at the full development URL for the managed-mail endpoint and use a development gateway token.

```sh
./go-imap.sh build -o /tmp/quieter-imap-gateway .

IMAP_LISTEN_ADDR=127.0.0.1:11993 \
IMAP_BACKEND_URL=http://127.0.0.1:3000/api/internal/imap \
IMAP_GATEWAY_TOKEN_FILE=/path/to/gateway-token \
IMAP_TLS_CERT_FILE=/path/to/localhost.pem \
IMAP_TLS_KEY_FILE=/path/to/localhost-key.pem \
/tmp/quieter-imap-gateway
```

Use the port of the running development application and a certificate valid for `localhost`. A client can connect with a Quieter email app password after trusting the development certificate or the CA that signed it. For a terminal session, run `openssl s_client -connect 127.0.0.1:11993 -servername localhost -verify_hostname localhost -verify_return_error -CAfile /path/to/localhost-ca.pem -crlf`. Enter tagged IMAP commands such as `a1 CAPABILITY` and `a2 LOGOUT`.

The gateway also accepts `IMAP_GATEWAY_TOKEN`, or `IMAP_TLS_CERT_PEM` and `IMAP_TLS_KEY_PEM` together, for local launches. Supply one source for each secret.

## Large folders

The gateway keeps a compact index for each selected folder. The first 32,768 entries use up to 512 KiB of memory. Additional pages use temporary storage at 32 KiB per 2,048 entries. A refresh can briefly keep both the current index and its replacement. Only numeric UIDs, dates, sizes, and flags go into the file. The gateway unlinks it immediately and releases it on replacement, deselection, or disconnect.

Provide writable local disk at `/tmp` or set `TMPDIR` to a directory that supports unlinking open files. The container includes a writable `/tmp` for UID 65532. If temporary storage is unavailable, commands that need it return `NO [UNAVAILABLE]`. A change to the mailbox during pagination can also require a retry. `STATUS` reads aggregate counts without opening an index.

## Container

Build with `docker build -t quieter-imap-gateway .`. Set `IMAP_BACKEND_URL` to the full HTTPS service URL and set `IMAP_LISTEN_ADDR` to the target listener address. The default is `:993`. The image runs as UID 65532. If the runtime restricts low ports, map the public port 993 to a higher container port.

For the self-hosted managed profile, set `SELF_HOST_IMAP_DOMAIN` in the protected `self-host` environment. Save the full PEM chain, leaf first, and the matching unencrypted PEM key as separate GitHub environment secrets `SELF_HOST_IMAP_CERT_BASE64` and `SELF_HOST_IMAP_KEY_BASE64`. Encode each file with standard base64 on a single line. The gateway accepts plain PEM and base64-encoded PEM in linked SST secrets. File mounts and local PEM variables still take plain PEM.

Renew before the certificate has seven days left. Replace both secrets, run the fork's self-host preview and deploy, then check the new certificate on port 993 and sign in with a mailbox app password. If the replacement fails, restore the previous matching pair while it is still valid for at least seven days and repeat the same release. Keep the gateway token and credential secret unchanged during renewal.

Configure the TCP listener to preserve the client IP and pass TLS through to the gateway. The gateway uses the socket peer for per-IP connection and login limits. Use a TCP health check. Mount PEM files or link the SST resources `ImapGatewayToken`, `ImapTlsCertificate`, and `ImapTlsPrivateKey`. The Go bootstrap reads the corresponding `SST_RESOURCE_*` JSON bindings at startup. When mounting PEM files, update the files and replace the running tasks to load a new certificate or key. When using SST-linked secrets, SST embeds the `SST_RESOURCE_*` values into the ECS task definition, so replacing tasks alone reloads the old values. For the official deployment, run `sst deploy` through `.github/workflows/sst-deploy.yml` after updating `ImapTlsCertificate`, `ImapTlsPrivateKey`, or `ImapGatewayToken` so SST registers a new task definition revision and rolls the tasks.

The listener accepts TLS 1.2 and newer. It caps concurrent connections at 128 per replica and 16 per source IP. The service also caps concurrent message transfers. `APPEND` accepts messages up to 10 MiB. Large content `FETCH` and `SEARCH` commands may return a limit response. Clients can request smaller sequence or UID ranges. An IDLE connection rechecks authorization and the mailbox revision roughly every 10 seconds. The listener enables TCP keepalive to preserve quiet sessions through transport idle timers.
