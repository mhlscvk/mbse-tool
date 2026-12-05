# Systemodel SysML v2 API (read-only)

Systemodel publishes each project's model through the OMG **Systems Modeling API and Services 1.0** REST interface. The API is read-only: models are still written as text (web editor, MCP, AI chat), and every save produces an immutable commit.

Base URL: `https://systemodel.com/api/sysml/v2`

Authentication: `Authorization: Bearer <token>`, using either a session JWT or an MCP token (`mcp_…`, created in Settings).

## Endpoints

| Endpoint | Notes |
| --- | --- |
| `GET /projects` | Projects you own, plus projects of startups you belong to. Other users' projects are never listed. |
| `GET /projects/{projectId}` | Includes `defaultBranch`. `projectId` is the project's API UUID; the internal Systemodel id is accepted too. |
| `GET /projects/{projectId}/branches` | One branch, `main`. Its `head` is the newest commit. |
| `GET /projects/{projectId}/branches/{branchId}` | |
| `GET /projects/{projectId}/commits` | Newest first. |
| `GET /projects/{projectId}/commits/{commitId}` | Includes `x-systemodel-parse` (see below). |
| `GET /projects/{projectId}/commits/{commitId}/elements` | Paged. |
| `GET /projects/{projectId}/commits/{commitId}/elements/{elementId}` | |
| `GET /projects/{projectId}/commits/{commitId}/roots` | Top-level packages of every file. |
| `GET /projects/{projectId}/commits/{commitId}/elements/{relatedElementId}/relationships?direction=in\|out\|both` | `out`: the element is a source; `in`: the element is a target. |

- **Single-project read access:** follows the same rule as MCP `read_file`: owner, startup members, admins, and everyone for system projects. A project you cannot read returns `404`.
- **Paging:** `page[size]` (default 100, max 1000), `page[after]`, `page[before]`. The `Link` header carries `rel="next"` / `rel="prev"`.
- **Errors:** errors use the standard shape `{"@type": "Error", "description": "…"}`.
- **Other methods:** any method other than GET returns `405`.

## MCP access

The Systemodel MCP server has a `sysml_api_get` tool that answers the same GET paths with the same access rules, for clients that cannot call the REST API directly.
- `path`: e.g. `/projects/{projectId}/commits`. A query string, `/api/sysml/v2/...` or a full URL is accepted too.
- `query` (optional): e.g. `{"page[size]": "10", "direction": "out"}`.
- Lists default to 25 items per call. The result is `{status, body, links: {next, prev}}`; pass `links.next` as the next `path`.
- Responses over 1 MB are refused with status `413`; use a smaller `page[size]`.

## Commits

- **When a commit is made:** saving any file of a project freezes **all** of the project's files into one commit.
  - Each MCP or AI chat write (`update_file`, `apply_edit`, `create_file`) makes its own commit at once. The tool response includes its `commitId`.
  - Web editor saves within 2 seconds of each other are combined into one commit.
  - A save that leaves every file unchanged creates no commit. Writes return the current head instead.
- **Parsing:** elements are produced in the background by the OMG SysML v2 Pilot Implementation (`jupyter-sysml-kernel` 0.63.1, unmodified). While a commit is being parsed, `x-systemodel-parse.status` is `pending`. The element endpoints wait up to 20 s for a pending commit before answering `503`.
- **Pilot unavailable:** if the pilot cannot be reached for about 5 minutes (30 retries, 10 s apart), the commit becomes `failed`. `x-systemodel-parse.issues` then holds one error with source `Systemodel`: `SysML pilot unavailable after 30 retries`. Once the pilot reports healthy again, such commits go back to `pending` and are parsed. Commits that failed for any other reason stay `failed`.
- **Immutability:** commits are never changed or deleted. Only the parse fields change: from `pending` to a final state, and from `failed` (pilot unavailable) back to `pending`. Deleting a project deletes its commits.

```json
"x-systemodel-parse": {
  "status": "ok | partial | failed | pending",
  "issues":   [ { "file", "severity": "error | warning | info", "line", "column", "message",
                  "source": "SysML Pilot | Systemodel" } ],
  "errors":   2,  /* count of issues with severity "error" */
  "warnings": [ /* identity warnings, e.g. duplicate keys */ ],
  "files":    [ { "name", "status": "ok | failed" } ],
  "idScheme": 1, "pilotVersion": "0.63.1", "elementCount": 946,
  "parsedAt": "…", "source": "web | mcp | ai_chat | api"
}
```

- **Status values:**
  - `ok`: every file parsed without errors. Warnings do not change the status.
  - `partial`: some files have errors.
  - `failed`: no file could be used.
- **Failed files:** elements of files with errors are left out of the commit.
- **Issues:** each issue appears once, in `issues`, with `severity` and `source`. `errors` is the number of error issues (until 2026-12-06 it was a second list repeating them).
- **File-level comments:** a comment outside every package (e.g. a `/* … */` header above `package X`) annotates the file, not a model element, and is not exported. `roots` lists the top-level packages only.
- **Schema note:** the OMG `Commit` schema sets `additionalProperties: false`, so `x-systemodel-parse` is a deliberate extension. Clients generated from the schema, such as the OMG Python client, ignore it.

## Element identifiers (`@id`), idScheme 1

The pilot gives model elements random ids on every parse. Systemodel replaces them with deterministic ones, so **the same element keeps the same `@id` across commits**:

`@id = UUIDv5(projectUuid, "1|" + key)`

| Element | Key |
| --- | --- |
| Named element | metaclass + qualified name, e.g. `PartDefinition` + `SensorPodModel::SensorPod` |
| `MetadataUsage` (`@PayandaItem …`) | owner + the metadata definition |
| `satisfy … by …` | owner + satisfied requirement + satisfying feature (feature chains spelled out) |
| `allocate`, connections, bindings, successions | owner + metaclass + related features |
| Feature chain (`pod.psu`) | owner + the chained features |
| Redefining feature (`partNumber = …` in a metadata body) | owner + the redefined features |
| Value expression of a feature | owner + `value` |
| Membership | key of its member |
| Other relationships (typing, specialization, import, …) | owner + metaclass + source/target references |
| Anything else unnamed | owner + metaclass + position among unnamed siblings of the same metaclass (last resort) |

Standard library elements keep the pilot's own name-based ids. Those ids are the same in every tool that uses the OMG libraries.

**What changes an `@id`:**
- renaming the element or one of its owners;
- moving it to another package;
- changing its metaclass, e.g. `part def` → `item def`;
- for position-keyed elements only, inserting an unnamed sibling of the same metaclass before it.

Edits elsewhere, comments, formatting and changes in other files do not change ids.

**Collisions:** if two elements of one commit produce the same key, the later one gets a position suffix. A warning is then written to `x-systemodel-parse.warnings`, so a commit never contains duplicate ids.

**Versioning:** the rule version (`idScheme`) is stored on the project and on every commit. If the rule changes, old commits keep their ids and the new scheme number marks where the rule changed.

**Advice for integrators:** keep your own business keys primary, such as requirement short names and part numbers, and store `@id` as the SysML reference.
