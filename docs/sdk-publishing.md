# SDK publishing

Tag the current `prod` commit as `sdk-v<version>` and publish the GitHub release. The tagged commit must contain `sdk-release-request.yml`. That workflow requests publication without checking out code or receiving publishing authority.

When the request completes, the default branch (`main`) relays the request to **Publish SDK** on `prod`. Only the protected `prod` run can enter the `npm-publish` environment. Check the publishing run, since a successful relay only confirms dispatch.

For manual publication, dispatch **Publish SDK** on `prod` with the package version.

```bash
gh workflow run sdk-publish.yml --ref prod -f version=1.2.3
```

Replace `1.2.3` with the exact version in `packages/sdk/package.json`. If `prod` advances before the release request can publish, check the tag and release revision again. npm generates its provenance source digest from `GITHUB_SHA`, and the signing certificate binds that same event revision. Checking out an older ancestor would misidentify the package source. See [npm's provenance generator](https://github.com/npm/cli/blob/latest/workspaces/libnpmpublish/lib/provenance.js) and [server-side verification contract](https://github.com/npm/provenance#server-side-provenance-verification-and-proof).

## Required external protections

Restrict the `npm-publish` environment to the `prod` branch, with no tag rules. Require reviewed workflow changes. The npm trusted publisher must require this repository, `sdk-publish.yml` and the `npm-publish` environment. A publisher that accepts workflows without that environment can bypass the branch restriction.

Restrict the Production environment to `prod` for the managed mail backfill. Retain the AWS trust restriction to the intended production deployment identity. A writer can edit a workflow on another branch, so the external controls must enforce deployment access.

The publishing job builds and packs the workspace SDK with Vite+ so the tarball contains registry-compatible dependency ranges. It installs the tarball outside the workspace before publishing the same bytes with npm provenance. Confirm the registry's `latest` dist-tag resolves to the new version and install that version in a clean consumer before restoring any public installation callouts.
