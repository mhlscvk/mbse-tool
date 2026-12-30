# sysml-pilot

A loopback-only Java service that the SysML v2 API (`/api/sysml/v2`, see `docs/sysml-v2-api.md`) uses to turn a project's `.sysml` files into Systems Modeling API elements.

It wraps the **OMG SysML v2 Pilot Implementation**, using conda-forge `jupyter-sysml-kernel` **0.63.1**. The pilot is used unmodified (EPL-2.0) and is not committed to git.

- **Parsing:** `SysMLInteractive` handles parsing and validation. All files are indexed before any file is validated, so imports between files resolve regardless of file order.
- **Shared index:** files are removed from the shared index after each request, and that removal also drops any library entry with the same name. So a file with syntax errors, or one whose top-level name is a library package's (`package Connections`, a copy of a library file), is never indexed; the latter fails with a rename hint. A canary checks 15 library packages after every request and restarts the process if one is gone.
- **JSON:** element JSON comes from the pilot's own `JsonElementProcessingFacade.createApiModelElement`, the serializer that `%publish` and `%export` use. Derived properties are included.
- **Identifiers:** `StableIds` replaces the pilot's random element ids with `UUIDv5(projectUuid, "1|" + natural key)`, which is idScheme 1.

## Endpoints (127.0.0.1:3004)

| | |
| --- | --- |
| `GET /health` | `{status: loading\|ok\|error, pilotVersion, idScheme, heapUsedMb, heapMaxMb, requests}` |
| `POST /parse` | `{namespace: <project uuid>, files: [{name, content}]}` returns `{pilotVersion, idScheme, status, files, issues, warnings, elements, roots}` (streamed) |
| `POST /parse` with `view: true` or `view: {projectId, commitId}` | the engineering view (`ViewExporter`, contract `sozlesme/gorunum/v1`) plus `status`, `files`, `issues`, instead of the elements; no element JSON for the structure and no warm-up, so it is fast. Same ids as the element export. Lists are sorted, the same input gives the same bytes (a part definition's `flows` keep declaration order). Not with `issuesOnly` or `locate`. Behavior is read as text (`FlowReader`): a part definition's `flows` hold each `exhibit state` / `perform action` usage with nodes, edges, triggers, guards and effects, and an action's `actionDefinition` is the definition written in the project that types it; the JSON of an element is made only when a flow needs it, so a model with many flows costs more (a few seconds for a 23-part-definition model). Expression values are not evaluated: a non-literal attribute value is reported under `unmapped`, an expression a flow cannot resolve shows as `…`. A file named `*.library.sysml` (PayandaCore, added by Systemodel) is parsed but never listed |
| `POST /parse` with `references: true` | where every name is declared and referred to (`ReferenceIndex`): `elements` (number `n` in writing order, kind, name, owner, `namedBy`, offsets) and `references` (each written name with its offsets and the number it leads to, or `library`), plus `status`, `files`, `issues`. For the MCP tools `rename_element`, `remove_part` and `add_verification_case`. Not together with `view`, `locate` or `issuesOnly` |

- **Network:** the service binds `127.0.0.1` only and rejects requests that carry `X-Forwarded-For` or `X-Real-IP`.
- **Warm-up:** after the library index the pilot reads a small model of its own (`Warmup.java`) in the two ways a write check does, one step at a time, and stops as soon as a real request arrives; `PILOT_WARMUP=0` turns it off. A fresh JVM's first parses are several times slower than later ones.
- **Token:** it requires `x-internal-token` when a token is configured: either the `INTERNAL_API_TOKEN` env variable or that line in `PILOT_ENV_FILE` (default `../api-server/.env`).
- **Concurrency:** parse requests run one at a time, because the pilot is not thread-safe.

## Build and run

```bash
bash scripts/fetch-pilot.sh   # downloads + sha256-checks the pinned pilot into lib/ (idempotent)
bash scripts/build.sh         # needs a JDK 21; writes prebuilt/sysml-pilot.jar (committed)
bash scripts/start.sh         # what PM2 runs: java -Xmx768m -cp prebuilt/…:lib/… PilotServer
```

Production only needs a Java 21 JRE (`openjdk-21-jre-headless`) and the committed `prebuilt/sysml-pilot.jar`. Rebuild and commit the jar whenever `src/` changes.

## Resources

These figures come from the Faz 0 measurement: PayandaCore, 3 files, run with `-Xmx512m`.

| | |
| --- | --- |
| Library load | 5–8 s on every restart. `/health` reports `loading` meanwhile, and api-server retries. |
| Parse | about 0.5–1.5 s per file |
| Heap | about 135 MB live after loading, plus about 40 MB for the standard library index (built in the background after loading); production measured 342–390 MB used after the index was built. The heap is capped at 768 MB (raised from 512 MB on 2026-12-06). |
| Resident memory (RSS) | about 400 MB peak in Faz 0; about 600 MB in production with the library index. The PM2 process restarts at `max_memory_restart: 1200M`. |

## Upgrading the pilot

Upgrading is separate work:
1. Change `VERSION`/`URL`/`SHA256` in `scripts/fetch-pilot.sh` and `PILOT_VERSION` in `PilotServer.java`.
2. Rebuild the wrapper.
3. Rerun acceptance test 6 (identity stability).

If the new pilot changes keys, raise `StableIds.SCHEME` instead of silently changing ids.
