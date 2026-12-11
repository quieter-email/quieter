#!/bin/sh
set -eu

# Apply the wire fixes to a private copy of the verified dependency.
module=github.com/emersion/go-imap/v2
go mod download "$module"
source_dir=$(go list -m -f '{{.Dir}}' "$module")
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
cp go.mod go.sum "$temp/"
cp -R "$source_dir" "$temp/imap"
chmod -R u+w "$temp/imap"

git -C "$temp/imap" apply --no-index --unidiff-zero < go-imap.patch
go mod edit -modfile="$temp/go.mod" -replace="$module=$temp/imap"
command=$1
shift
go "$command" -modfile="$temp/go.mod" "$@"
