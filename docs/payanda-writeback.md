# Payanda metadata write-back

Payanda plm owns the revision and lifecycle of its Items, and changes the envelope (upper size
limit) of a part through an approved envelope ECO. The model carries them as
`@PayandaItem { revision = "…"; lifecycle = LifecycleState::…; }`. When plm changes
them, Payanda's live-sync service (`model_writeback`) writes the difference back
through this endpoint. Structure still flows the other way (model → plm, read via the
SysML v2 API).

## Endpoint

```
POST /api/payanda/v1/projects/{projectId}/metadata
Authorization: Bearer <mcp_ token with scope payanda:metadata-write>
Content-Type: application/json

{
  "baseCommit": "<commit id> | null",
  "message": "payanda plm: PYD-SPD-0001 A released",
  "edits": [
    {"element": "<MetadataUsage @id>", "metadata": "PayandaItem",
     "values": {"revision": "A", "lifecycle": "released"}}
  ]
}
```

An edit may instead set attribute values of a `@PayandaItem` part def (the envelope, decision
2026-12-10; same token and scope):

```
{"element": "<PartDefinition @id>", "attributes": {"envelopeHeight": "66 [mm]"}}
```

An edit may also add a part to an assembly (decision 2026-12-11; same token and scope): one part usage
inside a `@PayandaItem` part def, whose type is an existing `@PayandaItem` part def or a new one:

```
{"element": "<parent PartDefinition @id>",
 "addPart": {"usage": "braket", "multiplicity": 2,
             "type": {"element": "<PartDefinition @id>"}}}

{"element": "<parent PartDefinition @id>",
 "addPart": {"usage": "braket", "multiplicity": 1,
             "type": {"new": {"name": "MontajBraketi", "partNumber": "PYD-MON-0001",
                              "revision": "A", "lifecycle": "draft",
                              "envelope": {"envelopeLength": "40 [mm]", "envelopeWidth": "22 [mm]", "envelopeHeight": "8 [mm]"},
                              "material": "Aluminum"}}}}
```

An edit may also write a test case (decision 2026-12-16, kind `verification`; same token and scope), from
system2product's Koştur page through Payanda. The element is the verification def to rewrite, or, for a new
test case, its subject (a `@PayandaItem` part def):

```
{"element": "<VerificationCaseDefinition @id | subject PartDefinition @id>",
 "verification": {"shortName": "PAN-VC-011", "name": "HizliDonusDogrulama",
                  "doc": "Senaryo: 2 kg yük, 90° dönüş.",
                  "verifies": ["slewTime"],
                  "criteria": [{"feature": "slewTime90", "op": "<=", "value": "0.9 [s]"}]}}
```

Metadata, attribute, addPart and verification edits can be mixed in one request (one commit). An edit is one kind only.

`projectId` is the SysML v2 API project id (UUID) or the internal id.

| Status | Body | When |
| --- | --- | --- |
| 200 | `{"commitId": "…", "changed": ["<element>", …]}` | at least one value changed; one commit |
| 200 | `{"commitId": null, "changed": []}` | the model already has these values; no commit |
| 409 | `{"error": "…", "element": "…"}` | the element's text changed since `baseCommit`, the element is gone, or a file changed during the write |
| 422 | `{"error": "…", "element"?: "…"}` | metadata, field or attribute not allowlisted, not a `@PayandaItem` part def, invalid value, the element is not such a metadata usage or lacks the field, or the edit would add an error |
| 401 | `{"error": "…"}` | no token, or a token of another scope |
| 403 | `{"error": "…"}` | a JWT or full MCP token (this endpoint needs its own scope), or a project that is neither linked to Payanda nor the caller's own personal project |
| 404 | `{"error": "…"}` | unknown project |
| 503 | `{"error": "…"}` | SysML pilot or diagnostics unavailable; nothing written |

## Rules

- **One contract** (`PAYANDA_WRITE_CONTRACT` in `config/constants.ts`, 2026-12-15): every rule below sits in one table under the kind of Payanda's write queue it serves: `item` (`PayandaItem`), `envelope` (envelope attributes), `assembly_add` (`addPart`), `production` (`ProductionRef`), `evidence` (`Evidence`), `computed` (`ValueSource` and `…Computed` attributes), `verification` (test cases). The allowlists named below are views derived from it; `config/payanda-contract.test.ts` pins them to these exact rules. The request shape is unchanged.
- **Allowlist** (`PAYANDA_METADATA_ALLOWLIST`, derived from the contract): `PayandaItem` (`PayandaCore::PayandaItem`) with `revision` (string, `^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$`) and `lifecycle` (`draft | inReview | released | obsolete`, written as `LifecycleState::<literal>`). `Evidence` (`PayandaCore::Evidence`, decision 2026-12-13) is allowlisted for the doğrulama app: `result` (`EvidenceResult::passed | failed | inconclusive`; `error` is not evidence and is refused), `producedBy` (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`), `runRef` (`^pyd:payanda:Run:[0-9A-Z]{26}$`) and `producedAt` (`YYYY-MM-DDTHH:MM:SSZ`). As with `PayandaItem`, only the values of an existing `@Evidence { … }` usage are replaced; nothing is added. `ProductionRef` (`PayandaCore::ProductionRef`, decision 2026-12-13) is allowlisted for the üretim app: `builtRevision` (as `revision`), `unitsBuilt` and `openWorkOrders` (whole numbers, sent as strings); again only values of an existing `@ProductionRef { … }` are replaced. `ValueSource` (`PayandaCore::ValueSource`, decision 2026-12-13, C2) is allowlisted for computed values: `sourceRef` (`^pyd:payanda:Run:[0-9A-Z]{26}$`) and `recordedAt` (`YYYY-MM-DDTHH:MM:SSZ`), only in a usage whose `source` is already `ValueSourceKind::computed` (else 422); `source` itself is never written. `DesignArtifact` can be added the same way.
- **Attribute allowlist** (`PAYANDA_ATTRIBUTE_ALLOWLIST`): `envelopeLength`, `envelopeWidth`, `envelopeHeight`; value `<number> [mm|cm|m]` (`^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})? \[(?:mm|cm|m)\]$`). The element must be a `PartDefinition` whose text carries `@PayandaItem`, and the attribute must already have a number-with-unit value (`= 60 [mm]`): only that value range is replaced, nothing is added. Computed values (decision 2026-12-13, C2): any attribute named `…Computed` (`^[a-z][A-Za-z0-9_]{0,60}Computed$`) in the same part defs, value a plain number with an optional unit (`1.4105 [kg]`, `0.5923`; no exponent). The new value must have the same unit as the model's value, or none when the model has none (no unit conversion, 422 otherwise). Payanda sends it with the attribute's `@ValueSource` edit (`sourceRef`, `recordedAt`) in one request.
- **Assembly additions** (`addPart`, `PAYANDA_ADD_PART`): Systemodel writes the text itself from checked fields; nothing that exists is changed.
  - The parent must be a `PartDefinition` with `@PayandaItem` and a body. `part <usage>[<n>] : <Type>;` is inserted on its own line before the closing brace, with the body's indentation and the file's line ends (`[n]` only when n > 1, n = 1–100).
  - `type.element`: a `PartDefinition` with `@PayandaItem`; its own name (`part def <'…'> Name`) is the type.
  - `type.new`: names and part number checked (`^[A-Za-z][A-Za-z0-9_]{0,59}$`, `^[A-Z0-9][A-Z0-9-]{2,39}$`), revision and lifecycle as in the metadata allowlist (defaults `A`, `draft`), envelope values as in the attribute allowlist, material without quotes or line breaks. The part def is written after the parent part def: `@PayandaItem { partNumber; revision; lifecycle = LifecycleState::…; }`, `attribute envelope… : LengthValue = …;`, `attribute material : String = "…";` (the file needs `ScalarValues` and ISQ in scope, as the envelope does).
  - Idempotent: a usage of that name already in the parent with that type adds nothing (another type: 422); a part def of that name with the same part number is reused (another part number: 422).
  - The pilot then validates the result like any edit: an unresolved type or a duplicate name is a new error, so 422.
- **Test cases** (`verification`, `PAYANDA_VERIFICATION`, decision 2026-12-16): Systemodel writes the def in one shape, `verification def <'SHORT'> Name { doc /* … */ subject target : Part; objective { verify req; … require constraint { target.attr <op> value } … } }`.
  - Fields: short name `^[A-Z0-9][A-Z0-9-]{2,39}$`, name `^[A-Z][A-Za-z0-9_]{0,59}$`, `verifies` 1–20 requirement usage names, `criteria` 0–10 of `{feature, op, value}` (op `<= >= < > ==`, value a number with an optional unit as for computed values), `doc` up to 2000 characters without `*/` (optional).
  - Update (element is a `VerificationCaseDefinition`): its short name must be the request's. Its body may hold only `doc`, `subject` and an `objective` of `verify` lines and simple criteria (one comparison of a subject attribute with a number); anything else (actions, other members, comments, compound constraints) is 422, so nothing Payanda cannot read back is dropped. The def is rewritten in place; the subject line stays. A new name also renames its usages (`verification x : Old;`) in every file; a name already used in the project is 422.
  - Create (element is a `@PayandaItem` part def, the subject): the short name and name must be unused (422). The def and `verification <name in lowerCamel> : Name;` are written after the file's last verification usage, else after the part def. Retrying a create whose def is already there with this name adds nothing.
  - Unresolved requirements or attributes are pilot errors, so the edit is refused as any edit that adds an error.
- **Locating:** the SysML pilot parses the project's current files with the same namespace and file names as a commit parse, so the `@id`s are the commit's. `/parse` with `locate: [ids]` returns each element's file and character range and its features' value ranges (`ModelExporter.writeLocation`). Only those value ranges are replaced; comments, whitespace and line ends stay byte for byte.
- **Conflict:** with `baseCommit`, the element is located in that commit's snapshot too; its text must be identical now. Other changes in the file are not a conflict. `baseCommit: null` uses the current files.
- **Atomic:** all edits are validated together; a new error from the Systemodel parser or the pilot in any file refuses the whole request (existing errors and warnings do not). The files are written in one transaction that fails if any changed meanwhile, then frozen into one commit: `source = payanda-writeback`, author = the token's owner, description = `message`. The commit is parsed like any other (`x-systemodel-parse`).
- **Access** (decision 2026-12-16): any project linked to Payanda (`payandaLinked`, set by its owner with "Payanda'ya bağla"; never a system project), plus the token owner's own personal (USER) projects. Linking a project is the owner's consent that Payanda plm owns these allowlisted values in it; the commit's author is still the token's owner. MCP writes stay owner-only.

## Token

Scope `payanda:metadata-write` (`TOKEN_SCOPE_PAYANDA_METADATA_WRITE`). It is accepted only by this endpoint; `/mcp`, the SysML v2 API and every other route refuse it. Issued on the server, not from Settings:

```
T="mcp_$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
printf %s "$T" | npx tsx prisma/scoped-token.ts create <email> payanda-writeback payanda:metadata-write 365
```

The token goes from `$T` into the target env file and the database; nothing prints it. Settings → MCP shows it with the "Payanda metadata write only" badge; revoke it there.
