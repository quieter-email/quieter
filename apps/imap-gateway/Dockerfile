FROM golang:1.27.5-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go go-imap.sh go-imap.patch ./
RUN CGO_ENABLED=0 ./go-imap.sh build -mod=readonly -trimpath -ldflags="-s -w" -o /imap-gateway .

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /imap-gateway /imap-gateway
USER 65532:65532
EXPOSE 993/tcp
ENTRYPOINT ["/imap-gateway"]
