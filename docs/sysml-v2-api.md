# Systemodel SysML v2 API (read-only)

Systemodel publishes each project's model through the OMG **Systems Modeling API and Services 1.0** REST interface. The API is read-only: models are still written as text (web editor, MCP, AI chat), and every save produces an immutable commit.

Base URL: `https://systemodel.com/api/sysml/v2`

Authentication: `Authorization: Bearer <token>`, using either a session JWT or an MCP token (`mcp_…`, created in Settings). For a service that only reads the model, create the token with `"scope": "sysml-api:read"` (`POST /api/mcp-tokens`): it works here and nowhere else, so it cannot use MCP or change files.

## Endpoints

| Endpoint | Notes |
| --- | --- |
| `GET /projects` | Projects you own, plus projects of startups you belong to. Other users' projects are never listed. |
| `GET /projects/{projectId}` | Includes `defaultBranch`, and `x-systemodel-plan-draft` on a project opened from a plan draft (see [below](#projects-opened-from-a-plan-draft)). `projectId` is the project's API UUID; the internal Systemodel id is accepted too. |
| `GET /projects/{projectId}/branches` | One branch, `main`. Its `head` is the newest commit. |
| `GET /projects/{projectId}/branches/{branchId}` | |
| `GET /projects/{projectId}/commits` | Newest first. |
| `GET /projects/{projectId}/commits/{commitId}` | Includes `x-systemodel-parse` (see below). |
| `GET /projects/{projectId}/commits/{commitId}/elements` | Paged. |
| `GET /projects/{projectId}/commits/{commitId}/elements/{elementId}` | Also answers standard library ids the model references (see [Standard library elements](#standard-library-elements)). |
| `GET /projects/{projectId}/commits/{commitId}/roots` | Top-level packages of every file. |
| `GET /projects/{projectId}/commits/{commitId}/elements/{relatedElementId}/relationships?direction=in\|out\|both` | `out`: the element is a source; `in`: the element is a target. |

- **Single-project read access:** follows the same rule as MCP `read_file`: owner, startup members, admins, and everyone for system projects. A project you cannot read returns `404`.
- **Paging:** `page[size]` (default 100, max 1000), `page[after]`, `page[before]`. The `Link` header carries `rel="next"` / `rel="prev"`.
- **Errors:** errors use the standard shape `{"@type": "Error", "description": "…"}`.
- **Other methods:** any method other than GET returns `405`.

## Address of a project

Another tool that knows a project by its `@id` can link the user to it:

`https://systemodel.com/projects/by-api-id/<projectId>`

- **Permanent:** the `@id` never changes, so the address stays valid when the project or its files are renamed.
- **What opens:** the project's main file in the editor. That is its only file; with several files, the only one named like the project (case, accents, spaces and punctuation are ignored: `Kapı Zili` matches `KapiZili.sysml`). A `PayandaCore.sysml` in the project does not count. Otherwise there is no main file, and the projects page opens with the project selected.
- **Access:** the user signs in if needed and comes back to the address. The usual project permissions apply. An unknown id, a malformed one and a project the user cannot read all give the same message.
- **Behind it:** `GET /api/projects/by-api-id/<projectId>` with a user session answers `{"data": {"projectId": "…", "fileId": "…"}}`, with Systemodel's own ids and `fileId: null` when there is no main file, or `404`. It is part of the web app, not of this API.

## Projects opened from a plan draft

A platform that plans a project before it exists can send the user here to open it, and find the new project afterwards.

1. The platform gives the user a link: `https://systemodel.com/projects/new?name=<name>&plan_draft=<id>` (both URL-encoded).
   - `plan_draft` (required): an id of the platform's own, 1–64 characters of `A-Z a-z 0-9 _ -`. It should be hard to guess. Another shape is refused.
   - `name` (optional): the suggested project name, plain text; the user can change it (1–200 characters).
2. The user signs in if needed and sees a form. Opening the link creates nothing. The form's button creates a personal project, linked to Payanda and carrying the id.
3. The project then has one more field in `GET /projects` and `GET /projects/{projectId}`:

```json
"x-systemodel-plan-draft": "pd_2026-7f3a"
```

- **Presence:** the field is a string, never `null`, and is absent on every other project. It never changes and goes with the project. Everyone who can read the project sees it.
- **Not verified:** Systemodel does not know the draft and asks nobody about it. Anyone can open a project with any id, so the platform must check that the draft belongs to the project's owner before it matches the two.
- **One project per user and draft:** the same user following the link again gets the project that exists, as it is: its name stays and a removed Payanda link is not set again. After that project is deleted, the link creates a new one. The same id used by two users gives two projects; neither user is told about the other.
- **Event:** linking writes `proje.erisim-degisti` to the event stream (`/events/v1`), in the transaction that creates the project. The project has no files or commits yet.
- **Schema note:** like `x-systemodel-parse` on commits, the field is a deliberate extension of the OMG `Project` schema.

## MCP access

The Systemodel MCP server has a `sysml_api_get` tool that answers the same GET paths with the same access rules, for clients that cannot call the REST API directly.
- `path`: e.g. `/projects/{projectId}/commits`. A query string, `/api/sysml/v2/...` or a full URL is accepted too.
- `query` (optional): e.g. `{"page[size]": "10", "direction": "out"}`.
- Lists default to 25 items per call. The result is `{status, body, links: {next, prev}}`; pass `links.next` as the next `path`.
- Responses over 1 MB are refused with status `413`; use a smaller `page[size]`.

## Commits

- **When a commit is made:** saving any file of a project freezes **all** of the project's files into one commit.
  - Each MCP or AI chat write (`update_file`, `apply_edit`, `create_file`) makes its own commit at once. The tool response includes its `commitId`.
  - MCP `read_file` gives the file's version (the sha256 of its content). `update_file` takes it as `baseVersion` and refuses the write when the file has changed since; without it the file is replaced as it is.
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

Standard library elements keep the pilot's own name-based ids (see below).

**What changes an `@id`:**
- renaming the element or one of its owners;
- moving it to another package;
- changing its metaclass, e.g. `part def` → `item def`;
- for position-keyed elements only, inserting an unnamed sibling of the same metaclass before it.

Edits elsewhere, comments, formatting and changes in other files do not change ids.

**Collisions:** if two elements of one commit produce the same key, the later one gets a position suffix. A warning is then written to `x-systemodel-parse.warnings`, so a commit never contains duplicate ids.

**Versioning:** the rule version (`idScheme`) is stored on the project and on every commit. If the rule changes, old commits keep their ids and the new scheme number marks where the rule changed.

**Advice for integrators:** keep your own business keys primary, such as requirement short names and part numbers, and store `@id` as the SysML reference.

## Standard library elements

Commits contain only the project's own elements. References into the standard library, such as the unit in `attribute massBudget : MassValue = 0.9 [kg];` or the type `MassValue`, carry the library element's own `@id`.

`GET …/commits/{commitId}/elements/{elementId}` answers such an id with a summary from the library the pilot has loaded:

```json
{
  "@id": "bb1d79c2-1306-5b35-a807-93e46fc3431c", "@type": "AttributeUsage",
  "elementId": "bb1d79c2-1306-5b35-a807-93e46fc3431c",
  "declaredName": "kilogram", "declaredShortName": "kg", "name": "kilogram", "shortName": "kg",
  "qualifiedName": "SI::kilogram", "isLibraryElement": true
}
```

- **How to recognize it:** `isLibraryElement: true`. The summary has only these fields; library elements have no relationships endpoint and are not listed under `elements` or `roots`.
- **Lookup order:** an id of the commit is always answered from the commit. Only ids the commit does not contain are looked up in the library. Ids that are in neither return `404`.
- **Pilot unavailable:** if the pilot is down or loading, the lookup returns `503`; retry later.
- **Unnamed library elements** (relationships, implicit features) are resolved too. Their names and `qualifiedName` are `null`.

**Identity across library versions:**
- The ids are derived by the pilot from the library elements themselves (name-based UUIDv5), not from the project. They are the same in every pilot process and on every server that loads the same library version, and they do not depend on the project or commit.
- The library is the one bundled with the pilot (`pilotVersion`, currently 0.63.1, recorded on every commit). A library element keeps its id in a new library version as long as it keeps its name and place in the library.
- If a new library version renames, moves or removes an element, references to it in older commits keep the old id. Since the lookup uses the library loaded now, such an id then returns `404`. The commit's `pilotVersion` tells which library it was parsed with.


## Commit source files (Systemodel extension)

Not part of the OMG API. Two read-only paths let a service that holds only a `sysml-api:read` token run against exactly the model a commit names (the Payanda verification CI uses this):

- `GET /projects/{id}/commits/{commitId}/x-systemodel-files` → `[{name, sha256}]`, sorted by name, no contents.
- `GET /projects/{id}/commits/{commitId}/x-systemodel-files/{name}` → `{name, sha256, commit, content}`; unknown name is 404.

Same access rule as the rest of the API. The head commit id comes from `branches/{mainBranchId}` (`head`).
