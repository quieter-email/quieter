# Use PostgreSQL without TIN

**PlanetScale with TIN remains the default.** Choose the optional PostgreSQL path when creating a new installation. It uses PostgreSQL full-text search with a GIN expression index, pgvector and pg_trgm. You still need the services for your chosen [web](self-hosting-deployment.md), [Gmail](self-hosting-gmail.md) or [managed](self-hosting-managed.md) profile.

This path was exercised on local PostgreSQL 17.12 with pgvector 0.8.7 and pg_trgm 1.6. No managed PostgreSQL provider has been verified for this path. Check extension availability, direct connectivity, TLS, backups and role permissions on a disposable database before relying on a host.

## Try it locally

Use a clean checkout with Vite+ and Docker. Run the following commands from the repository root.

```sh
vp install --frozen-lockfile
vp run self-host:local --database postgres
vp run dev
```

Open [local sign-in](http://localhost:3000/auth). Follow the [local guide](self-hosting.md) for sign-in and shutdown. The installer uses a pinned pgvector image without TIN, records `QUIETER_SEARCH_ENGINE=postgres` in the ignored local environment and runs the migrations. Restart with `vp run self-host:local`. Omitting the flag on **first** setup uses the Lead test image with TIN. The two setups need separate databases and ports if run together.

## Deploy on your infrastructure

1. Follow the [private web guide](self-hosting-deployment.md) in a new fork installation. In its protected `self-host` environment set **`SELF_HOST_DATABASE=postgres`**. Keep the web, Gmail and live settings independent of this choice.
2. Provide an empty, dedicated PostgreSQL database. Use a lowercase DNS hostname reachable from the workflow and Hyperdrive, a direct TLS connection on port 5432, a trusted CA and `sslmode=verify-full`. Supply two separate role names without a branch suffix. Use the same host and database in both URLs. Do not use pooled endpoints.
3. As the database administrator, install `vector` and `pg_trgm` in `public`. **Skip the TIN statement** in the default setup. Apply the same role grants, installation schema and default privileges from the web guide. The migration role must be able to create schemas, functions, triggers, indexes and the existing logical publications. Keep the runtime role separate.
4. Run the protected preview and review the reported host, database, roles and search engine. Deploy only after confirming that the operator owns these resources. Check health, sign-in and mailbox access. Verify the index and extensions with the read-only queries below.

```sql
SELECT extname, extversion FROM pg_extension ORDER BY extname;
SELECT pg_get_indexdef('public.semantic_embedding_text_idx'::regclass);
```

Expect `vector`, `pg_trgm` and a GIN index on `to_tsvector('simple', "searchText")`. A TIN installation should retain its TIN index. Resolve a missing dependency or mismatched index before retrying. Changing a flag cannot convert a database between engines.

## Upgrade and restore

Use the same protected workflow for upgrades. Locally use `vp run db:migrate`. The canonical Drizzle schema describes TIN, so schema push is disabled for PostgreSQL search. Keep the database, its Drizzle ledger, the selected engine and the installation's SST state and encryption keys together when restoring. Restore into an isolated database first and check ownership and grants.

The [baseline generator](../packages/database/scripts/search-database.ts) materializes the committed sequence in a temporary directory. Through checkpoint `20261230212945_bent_diamondback` it verifies a digest over the ordered names and SQL hashes. Only `20261106231912_lonely_marauders` differs. It omits TIN installation and creates the GIN index. The shared runner records the SQL actually executed under the original migration names. All other definitions and the existing migration files stay intact.

Later migrations use the same runner, including its nontransactional index handling. New extension DDL and TIN references require compatibility review before the PostgreSQL path can run. Check any future provider-specific SQL against both databases. Do not edit migration history or replace the digest to fix a failed deployment.

## What changes in search

The indexed text branch uses `websearch_to_tsquery` and `ts_rank_cd` with the simple dictionary. The existing source authorization, revision checks, fallback text search, vector ranking and grouping stay in place. A multiword query can match different messages across engines. This option does not enable AI services or create embeddings by itself.

### Local verification

Both databases installed 215 migrations, applied the last three after a 212-migration checkpoint, and repeated the upgrade after a dump and restore. The parsed public and Drizzle schema dumps matched after restore. Across engines the application schemas differed only in the search index.

The local comparison called `searchSemanticHistory` for `contract renewal` against 1,000 synthetic Gmail rows across two mailboxes. It used the real database and authorization checks with a fixed 1,024-dimensional query embedding. After two warm-ups per database, 15 requests per engine ran alternately at concurrency one. All returned the expected ordered IDs.

| Local image | Median | Range | Matches |
| --- | --: | --: | --- |
| PostgreSQL 17.12 and pgvector 0.8.7 | 90.7 ms | 83.6–123.6 ms | Three results |
| Lead 1.0.6 on PostgreSQL 17.11 and pgvector 0.8.6 | 390.4 ms | 373.4–445.4 ms | Same first three, plus a partial match for `contract` |

Both paths returned a vector-only hit, grouped two messages in the same thread, excluded stale, deleted and trashed hits, and denied access to another user's mailbox. In a separate shared mailbox check, revoking a reader's grant during query embedding prevented the reader from receiving results. The manager retained access.

The PostgreSQL query plan used the GIN index. These are local observations with different server builds and synthetic data. They exclude remote embedding latency and cannot predict managed PlanetScale performance.
