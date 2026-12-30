#!/usr/bin/env node
// Smoke test for a running sysml-pilot (default http://127.0.0.1:3004).
// Checks: parse ok, expected element kinds/values, roots, identity stability
// (comment change, file order), no duplicate ids, broken file -> partial.
// Usage: node scripts/smoke.mjs [--url http://127.0.0.1:3004] [--token-file ../api-server/.env]
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const url = opt('--url', 'http://127.0.0.1:3004');
let token = process.env.INTERNAL_API_TOKEN;
try {
  const env = readFileSync(opt('--token-file', join(here, '../../api-server/.env')), 'utf8');
  token ??= env.match(/^INTERNAL_API_TOKEN=["']?([^"'\r\n]+)/m)?.[1];
} catch { /* no env file */ }

const NS = '0f0e0d0c-0b0a-5908-8706-050403020100';
const dir = join(here, '../test-models');
const files = readdirSync(dir).filter(f => f.endsWith('.sysml')).sort()
  .map(name => ({ name, content: readFileSync(join(dir, name), 'utf8') }));

let failed = 0;
const check = (ok, msg, seen) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${ok || !seen ? '' : `: ${seen}`}`); if (!ok) failed++; };

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const h = await (await fetch(`${url}/health`)).json();
      if (h.status === 'ok') return h;
      if (h.status === 'error') throw new Error(h.error);
    } catch (e) { if (i === 59) throw e; }
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Error('pilot not ready');
}

// Every view of this run goes through the server's own contract check: one it refuses is never stored or served.
// view-contract.ts has only types to strip, which node does itself from 22.18 on; an older node skips this check and says so.
let contract = null;
try {
  contract = await import('../../api-server/src/lib/view-contract.ts');
} catch (e) {
  if (!['ERR_UNKNOWN_FILE_EXTENSION', 'ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING'].includes(e?.code)) throw e;
}
const offContract = [];
let viewsSeen = 0;
function checkContract(r) {
  if (!contract || !Array.isArray(r.partDefinitions)) return;
  const { status, files: parsed, issues, ms: _ms, ...view } = r;
  viewsSeen++;
  offContract.push(...contract.validateView(contract.projectView({ ...view, projectId: view.projectId ?? 'p', commitId: view.commitId ?? 'c', parse: { status, files: parsed ?? [], issues: issues ?? [] } })));
}

async function parse(fs, extra = {}) {
  const t = Date.now();
  const res = await fetch(`${url}/parse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) },
    body: JSON.stringify({ namespace: NS, files: fs, ...extra }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const r = await res.json();
  r.ms = Date.now() - t;
  if (extra.view) checkContract(r);
  return r;
}

const health = await waitReady();
console.log('health:', JSON.stringify(health));

const r1 = await parse(files);
console.log(`parse 1: ${r1.ms} ms, ${r1.elements.length} elements, status ${r1.status}, issues ${r1.issues.length}, warnings ${r1.warnings.length}`);
for (const i of r1.issues) console.log(`  ${i.severity} ${i.file}:${i.line}:${i.column} ${i.message}`);
for (const w of r1.warnings) console.log(`  id-warning: ${w}`);
check(r1.status === 'ok', 'status ok');
check(r1.idScheme === 1, 'idScheme 1');

const byId = new Map(r1.elements.map(e => [e['@id'], e]));
check(byId.size === r1.elements.length, 'no duplicate @id');
const ofType = t => r1.elements.filter(e => e['@type'] === t);
const pod = ofType('PartDefinition').find(e => e.declaredName === 'Pod');
check(!!pod, 'PartDefinition Pod present');
check(ofType('MetadataUsage').length >= 3, 'MetadataUsage elements present');
check(r1.elements.some(e => e['@type'] === 'LiteralString' && e.value === 'PN-POD-0001'), 'partNumber literal "PN-POD-0001" readable');
check(r1.elements.some(e => e['@type'] === 'LiteralInteger' && e.value === 3), 'multiplicity literal 3 readable');
check(ofType('SatisfyRequirementUsage').length === 2, '2 SatisfyRequirementUsage');
check(ofType('AllocationUsage').length === 1, '1 AllocationUsage');
const rootNames = r1.roots.map(id => byId.get(id)?.declaredName).sort();
check(JSON.stringify(rootNames) === JSON.stringify(['CoreLib', 'PodModel']), `roots = CoreLib, PodModel (got ${rootNames})`);
check(r1.roots.every(id => !byId.get(id)?.owner), 'roots have no owner');
const owned = r1.elements.filter(e => e['@type'] === 'FeatureMembership' && e.source?.[0]?.['@id'] === pod?.['@id']);
check(owned.length >= 2, `Pod has outgoing FeatureMemberships (${owned.length})`);
const v4 = r1.elements.filter(e => e['@id'][14] !== '5').length;
check(v4 === 0, `all element ids are UUIDv5 (${v4} not)`);

// Identity: a comment change and a different file order keep every id.
const changed = files.map(f => ({ ...f, content: f.content.replace('// COMMENT-MARKER', '// a different, longer comment') }));
const r2 = await parse(changed);
const ids1 = r1.elements.map(e => e['@id']).sort();
const ids2 = r2.elements.map(e => e['@id']).sort();
const same = ids1.length === ids2.length && ids1.every((x, i) => x === ids2[i]);
check(same, `comment change keeps all ${ids1.length} ids (${r2.ms} ms)`);
const r3 = await parse([...files].reverse());
const ids3 = r3.elements.map(e => e['@id']).sort();
check(ids1.length === ids3.length && ids1.every((x, i) => x === ids3[i]), 'reversed file order keeps all ids');

// Unrelated edit: adding a part def elsewhere keeps Pod's id.
const edited = files.map(f => f.name === 'PodModel.sysml'
  ? { ...f, content: f.content.replace('part pod : Pod;', 'part def Extra;\n    part pod : Pod;') } : f);
const r4 = await parse(edited);
check(r4.elements.some(e => e['@id'] === pod?.['@id']), 'unrelated addition keeps Pod id');

// Broken file: commit is partial, errors are reported, service survives.
const r5 = await parse([...files, { name: 'Broken.sysml', content: 'package Broken { part def X { }' }]);
check(r5.status === 'partial', `broken file -> partial (got ${r5.status})`);
check(r5.issues.some(i => i.file === 'Broken.sysml' && i.severity === 'error'), 'broken file error reported');
const after = await waitReady();
check(after.status === 'ok', 'service still healthy');

// issuesOnly: diagnostics without elements.
const r6 = await parse([{ name: 'Broken.sysml', content: 'package Broken { part def X { }' }], { issuesOnly: true });
check(Array.isArray(r6.issues) && r6.issues.length > 0 && r6.elements === undefined, 'issuesOnly returns issues, no elements');
check(r6.issues.every(i => Number.isInteger(i.endLine) && Number.isInteger(i.endColumn)), 'issues carry endLine/endColumn');

// locate: source ranges of elements by id (api-server payanda-writeback). Offsets are
// UTF-16 indices into the content as sent, so JS slice() gives the element's text,
// also with CRLF line ends and non-ASCII text before the element.
const metaIds = ofType('MetadataUsage').map(e => e['@id']);
const podMeta = 'PN-POD-0001';
async function checkLocate(fs, label) {
  const r = await parse(fs, { locate: [...metaIds, '00000000-0000-5000-8000-000000000000'] });
  check(r.elements === undefined && Array.isArray(r.locations), `${label}: locate returns locations, no elements`);
  const text = (l, s, e) => fs.find(f => f.name === l.file).content.slice(s, e);
  const loc = r.locations.find(l => text(l, l.start, l.end).includes(podMeta));
  check(!!loc && loc.type === 'MetadataUsage' && loc.metadataDefinition === 'CoreLib::ItemInfo',
    `${label}: Pod's @ItemInfo located (${loc?.type}, ${loc?.metadataDefinition})`);
  if (!loc) return;
  check(text(loc, loc.start, loc.end).startsWith('@ItemInfo {') && text(loc, loc.start, loc.end).endsWith('}'),
    `${label}: element range is the whole usage`);
  const f = n => loc.features.find(x => x.name === n);
  check(text(loc, f('revision')?.valueStart, f('revision')?.valueEnd) === '"B"', `${label}: revision value range is "B"`);
  check(text(loc, f('lifecycle')?.valueStart, f('lifecycle')?.valueEnd) === 'LifecycleState::released',
    `${label}: lifecycle value range is LifecycleState::released`);
  check(r.locations.length === metaIds.length, `${label}: unknown id is left out (${r.locations.length}/${metaIds.length})`);
}
// A part def's own attribute values too (payanda-writeback attribute edits: the envelope).
async function checkLocatePartDef(fs, label) {
  const r = await parse(fs, { locate: [pod['@id']] });
  const loc = r.locations?.[0];
  const text = (s, e) => fs.find(f => f.name === loc.file).content.slice(s, e);
  check(!!loc && loc.type === 'PartDefinition' && text(loc.start, loc.end).startsWith('part def Pod {'),
    `${label}: part def Pod located (${loc?.type})`);
  if (!loc) return;
  const mb = loc.features.find(x => x.name === 'massBudget');
  check(text(mb?.valueStart, mb?.valueEnd) === '4.5 [kg]', `${label}: massBudget value range is "4.5 [kg]" (${mb && text(mb.valueStart, mb.valueEnd)})`);
  check(text(loc.start, loc.end).includes('@ItemInfo'), `${label}: part def range includes its metadata usage`);
}
await checkLocatePartDef(files, 'locate part def');
await checkLocatePartDef(files.map(f => ({ ...f, content: f.content.replace(/\r?\n/g, '\r\n') })), 'locate part def CRLF');

// Payanda assembly addition (api-server payanda-writeback.ts, addPart): the text it writes must parse with
// no issues: a usage with multiplicity inside a @PayandaItem part def and a new part def with envelope + material.
{
  const core = ['package PayandaCore {', '    private import ScalarValues::*;',
    '    enum def LifecycleState { draft; inReview; released; obsolete; }',
    '    metadata def PayandaItem { attribute partNumber : String; attribute revision : String; attribute lifecycle : LifecycleState; }',
    '}', ''].join('\n');
  const model = ['package Asm {', '    private import ScalarValues::*;', '    private import ISQ::*;', '    private import SI::*;',
    '    private import PayandaCore::*;',
    '    part def Kutu {',
    '        @PayandaItem { partNumber = "PYD-KUT-0001"; revision = "A"; lifecycle = LifecycleState::released; }',
    '        attribute envelopeLength : LengthValue = 120 [mm];',
    '        part braket[2] : MontajBraketi;',
    '    }',
    '',
    '    part def MontajBraketi {',
    '        @PayandaItem { partNumber = "PYD-MON-0001"; revision = "A"; lifecycle = LifecycleState::draft; }',
    '        attribute envelopeLength : LengthValue = 40 [mm];',
    '        attribute envelopeWidth : LengthValue = 22 [mm];',
    '        attribute envelopeHeight : LengthValue = 8 [mm];',
    '        attribute material : String = "Aluminum";',
    '    }',
    '}', ''].join('\n');
  const ra = await parse([{ name: 'PayandaCore.sysml', content: core }, { name: 'Asm.sysml', content: model }], { issuesOnly: true });
  check(ra.status === 'ok' && ra.issues.length === 0,
    `payanda addPart text parses without issues (${ra.status}: ${ra.issues.map(i => `${i.line}: ${i.message}`).join('; ')})`);
}

await checkLocate(files, 'locate');
await checkLocate(files.map(f => ({ ...f, content: f.content.replace(/\r?\n/g, '\r\n') })), 'locate CRLF');
await checkLocate(files.map(f => ({ ...f, content: f.content.replace('// COMMENT-MARKER', '// Türkçe şğİ 😀 yorum') })),
  'locate non-ASCII');

// references: every declared name and every reference, with offsets into the content as sent (MCP rename_element, remove_part).
{
  const content = ["package 'Çatı' {", '  // 😀 Cover', "  package Lib { part def <'C1'> Cover { attribute mass : ScalarValues::Real; } }",
    '  private import Lib::*;', '  part def Lid :> Lib::Cover { attribute :>> mass; }', '  part c : C1; part l : Lid;',
    '  attribute m = c.mass + l.mass;', '}', ''].join('\r\n');
  const r = await parse([{ name: 'refs.sysml', content }], { references: true });
  const named = n => r.elements.find(e => e.name === n);
  const written = r.references.flatMap(x => x.names).map(n => [content.slice(n.start, n.end), n.to, n.library]);
  const to = (text, el) => written.filter(w => w[0] === text && w[1] === el.n).length;
  const redefined = r.elements.find(e => e.namedBy === named('mass').n);
  check(r.status === 'ok' && content.slice(named('Cover').nameStart, named('Cover').nameEnd) === 'Cover' && named('Cover').shortName === 'C1',
    'references: a declaration with its name range (CRLF, emoji)');
  check(to('Cover', named('Cover')) === 1 && to('C1', named('Cover')) === 1 && to('Lib', named('Lib')) === 2,
    'references: name, short name and the package in a qualified name');
  check(redefined && to('mass', redefined) === 1 && to('mass', named('mass')) === 2, 'references: a redefinition is named by the redefined feature');
  check(written.some(w => w[0] === 'Real' && w[1] === null && w[2] === 'ScalarValues::Real'), 'references: a library element by its name');
}

// Regression: a broken file that names a library package (error recovery
// exported "ScalarValues") used to drop the library from the index for
// every later request until a restart.
const libUser = {
  name: 'LibUser.sysml',
  content: ['package LibUser {', '  private import ScalarValues::*;', '  attribute x : Real;', '}', ''].join('\n'),
};
await parse([{
  name: 'Poison.sysml',
  content: ['package R {', '  import ScalarValues::*;', '  part def Car { attribute m : Real }', '}', ''].join('\n'),
}]);
await parse([{ name: 'Poison.sysml', content: ['package R {', '  import ISQ::*;', '}', ''].join('\n') }], { issuesOnly: true });
const r7 = await parse([libUser]);
check(r7.status === 'ok', `library still resolves after broken library imports (got ${r7.status}: ${r7.issues.map(i => i.message).join('; ')})`);

// Standard library lookup: the unit in `4.5 [kg]` references SI::kilogram by the
// library's own id, which is not in the commit; /library/elements resolves it.
async function library(ids) {
  const res = await fetch(`${url}/library/elements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) throw new Error(`library HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}
const inCommit = new Set(r1.elements.map(e => e['@id']));
const unitRefs = r1.elements.filter(e => e['@type'] === 'FeatureReferenceExpression')
  .map(e => e.referent?.['@id']).filter(id => id && !inCommit.has(id));
const lib = await library([...new Set(unitRefs)]);
const kgEl = lib.elements.find(e => e.qualifiedName === 'SI::kilogram');
check(kgEl?.declaredShortName === 'kg' && kgEl['@type'] === 'AttributeUsage', `library: [kg] referent resolves to SI::kilogram <kg> (${lib.elements.length}/${new Set(unitRefs).size} referents found)`);
// The id is derived from the library, so it is the same in every pilot process.
check(kgEl?.['@id'] === 'bb1d79c2-1306-5b35-a807-93e46fc3431c', 'library: SI::kilogram has its stable id');
const external = new Set();
for (const e of r1.elements) for (const v of Object.values(e)) for (const r of [v].flat()) {
  if (r && typeof r === 'object' && r['@id'] && !inCommit.has(r['@id'])) external.add(r['@id']);
}
const all = await library([...external].slice(0, 1000));
console.log(`library: ${all.elements.length}/${Math.min(external.size, 1000)} external references resolved`);
check(all.elements.length > 0 && all.elements.every(e => e.isLibraryElement && (!e.name || e.qualifiedName)),
  'library: resolved references are library elements; named ones carry a qualified name');
const user = await library([r1.elements[0]['@id']]);
check(user.elements.length === 0 && user.missing.length === 1, 'library: a user element id is not answered from the library');

// Regression: a file whose top-level name is a library package's (a copy of a
// library file, or `package Connections`) replaced that package in the shared
// index; removing it dropped the library's entry, and every later request then
// failed (e.g. "An allocation must be typed by allocation definitions"), while
// /health still said ok. Such a file is now rejected and never indexed.
const allocModel = {
  name: 'Alloc.sysml',
  content: ['package AllocCheck {', '  part def A;', '  part a : A;', '  part b : A;', '  allocate a to b;', '  connect a to b;', '}', ''].join('\n'),
};
for (const clash of [
  'standard library package Connections {\n  abstract connection def Connection;\n}\n',
  'package Connections {\n  part def Pipe;\n}\n',
]) {
  const rc = await parse([{ name: 'Clash.sysml', content: clash }], { issuesOnly: true });
  check(rc.status === 'failed' && rc.issues.some(i => /name of a standard library package/.test(i.message)),
    `library-name clash is rejected: ${clash.split('\n')[0]}`);
  check(rc.issues.some(i => /Rename it\.$/.test(i.message)), 'a package named like a library package is told to rename');
}
// `import ScalarValues::*;` without visibility is a syntax error whose recovery leaves an element named
// ScalarValues. It is not a package to rename: the message says `private import`.
for (const line of ['  import ScalarValues::*;', '  import ISQ::*;', '  import ScalarValues::Real;', '  import all ScalarValues::*;', '  /* c */ import ScalarValues::*;']) {
  const ri = await parse([{ name: 'Import.sysml', content: ['package ImportCheck {', '  part def A;', line, '}', ''].join('\n') }], { issuesOnly: true });
  const text = ri.issues.map(i => `${i.line}: ${i.message}`).join(' | ');
  check(ri.status === 'failed' && /private import/.test(text) && !/Rename it/.test(text), `${line.trim()} is told to write private import (${text})`);
  check(ri.issues.some(i => i.line === 3 && /private import/.test(i.message)), `${line.trim()}: reported on the import's line`);
}
{
  // Copies of the library's own files (the Examples project used to ship them)
  // broke Parts, Allocations, … for every later request.
  const libDir = join(here, '../lib/sysml.library/Systems Library');
  const copies = readdirSync(libDir).filter(f => f.endsWith('.sysml')).sort()
    .map(name => ({ name, content: readFileSync(join(libDir, name), 'utf8') }));
  await parse(copies, { issuesOnly: true });
  const ra = await parse([allocModel], { issuesOnly: true });
  check(ra.status === 'ok' && ra.issues.length === 0,
    `library intact after parsing ${copies.length} library copies (${ra.issues.map(i => i.message).join('; ') || 'no issues'})`);
}
check((await waitReady()).status === 'ok', 'service healthy after library-name clashes');

// Repo examples (EN + TR, one parse per subproject folder, as the Examples
// projects commit them) parse without pilot errors.
{
  const { statSync } = await import('node:fs');
  let dirs = 0, errors = 0;
  for (const root of ['examples', 'examples-tr']) {
    const base = join(here, '../../api-server/prisma', root);
    for (const d of readdirSync(base).sort()) {
      const dir = join(base, d);
      if (!statSync(dir).isDirectory()) continue;
      const fs = readdirSync(dir).filter(f => f.endsWith('.sysml')).sort()
        .map(name => ({ name, content: readFileSync(join(dir, name), 'utf8') }));
      if (!fs.length) continue;
      dirs++;
      const r = await parse(fs, { issuesOnly: true });
      for (const i of r.issues.filter(x => x.severity === 'error')) {
        errors++;
        console.log(`  ${root}/${d}/${i.file}:${i.line}:${i.column} ${i.message}`);
      }
    }
  }
  check(dirs >= 10 && errors === 0, `repo examples parse without pilot errors (${dirs} folders, ${errors} errors)`);
}

// Engineering view (view: true | {projectId, commitId}): ViewExporter, contract sozlesme/gorunum/v1.
{
  const v1 = await parse(files, { view: { projectId: 'p-1', commitId: 'c-1' } });
  const v2 = await parse(files, { view: { projectId: 'p-1', commitId: 'c-1' } });
  const strip = ({ ms, ...rest }) => JSON.stringify(rest);
  check(v1.viewVersion === '1' && v1.projectId === 'p-1' && v1.commitId === 'c-1' && v1.pilotVersion === health.pilotVersion,
    'view: version, project, commit and pilot version are echoed');
  check(v1.elements === undefined && v1.status === 'ok' && Array.isArray(v1.issues), 'view: verdict next to the view, no elements');
  check(strip(v1) === strip(v2), 'view: same input gives byte-identical output (deterministic)');
  const pod1 = v1.partDefinitions.find(p => p.name === 'Pod');
  check(!!pod1 && pod1.id === pod['@id'], 'view: Pod part definition carries the same @id as the element export');
  check(pod1?.attributes.some(a => a.name === 'massBudget' && a.value === 4.5 && a.unit === 'kg'), 'view: attribute value 4.5 [kg] read as number and unit');
  check(pod1?.usages.some(u => u.name === 'connector' && u.multiplicity === 3 && u.definition?.name === 'Plug'), 'view: usage connector[3] : Plug');
  check(v1.relations.filter(r => r.kind === 'satisfy').length === 2 && v1.relations.filter(r => r.kind === 'allocate').length === 1,
    'view: 2 satisfy and 1 allocate relations');
  check(v1.requirementDefinitions.some(r => r.shortName === 'POD-001' && /4\.5 kg/.test(r.doc ?? '')), 'view: requirement definition short name and doc');
  check(v1.actionDefinitions.some(a => a.name === 'ConditionPower') && v1.actions.some(a => a.name === 'conditionPower'), 'view: action definition and action');
  const names = v1.partDefinitions.map(p => p.qualifiedName);
  check(JSON.stringify(names) === JSON.stringify([...names].sort()), 'view: lists are sorted by qualified name');
  // a file with errors is left out of the view and reported
  const bad = await parse([...files, { name: 'Broken.sysml', content: 'package Broken { part def X : ; }' }], { view: true });
  check(bad.status === 'partial' && bad.files.some(f => f.name === 'Broken.sysml' && f.status === 'failed')
    && !bad.partDefinitions.some(p => p.qualifiedName.startsWith('Broken')), 'view: failed file is reported and left out');
  const both = await fetch(`${url}/parse`, { method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) },
    body: JSON.stringify({ namespace: NS, files, view: true, issuesOnly: true }) });
  check(both.status === 400, `view with issuesOnly is refused (HTTP ${both.status})`);
  check((await (await fetch(`${url}/health`)).json()).status === 'ok', 'view: service still healthy');

  // behavior flows (partDefinitions[].flows): state machine and action flow read as text
  const beh = await parse([{ name: 'Beh.sysml', content: [
    'package Beh {',
    '  private import ScalarValues::*;',
    '  action def Work; action def Stop;',
    '  item def Cmd;',
    '  state def Modes {',
    '    entry; then off;',
    '    state off;',
    '    state on { entry action start : Work; exit action halt : Stop; }',
    '    transition go first off accept Cmd if true then on;',
    '    transition back first on accept Cmd then off;',
    '  }',
    '  action def Run { action w : Work; first start; then w; then done; }',
    '  part def Machine {',
    '    exhibit state modes : Modes;',
    '    perform action run : Run;',
    '    action loose : Work;',
    '  }',
    '}'].join('\n') }], { view: true });
  const mach = beh.partDefinitions.find(p => p.name === 'Machine');
  const modes = mach?.flows.find(f => f.name === 'modes');
  check(beh.status === 'ok' && mach?.flows.length === 3, 'view: flows of a part definition (exhibit state, perform action, action) in declaration order');
  check(modes?.kind === 'state' && modes.definition === 'Modes' && modes.initial === 'off'
    && modes.nodes.length === 2 && modes.nodes.find(n => n.id === 'on')?.entry === 'start'
    && modes.edges.some(e => e.name === 'go' && e.from === 'off' && e.to === 'on' && e.trigger === 'Cmd' && e.guard === 'true'),
    'view: state flow has nodes, entry/exit, initial state, trigger and guard');
  const run = mach?.flows.find(f => f.name === 'run');
  check(run?.kind === 'action' && run.initial === 'start' && run.nodes.some(n => n.kind === 'done')
    && run.edges.length === 2, 'view: action flow has start and done');
  check(mach?.actions.find(a => a.name === 'run')?.actionDefinition?.name === 'Run'
    && mach?.actions.find(a => a.name === 'loose')?.actionDefinition?.name === 'Work', 'view: actionDefinition of an action is its type');

  // @ValueSource.ownerApp (additive to v1): carried next to source/sourceRef/recordedAt, null when not written.
  const own = await parse([{ name: 'Own.sysml', content: [
    'package Own {',
    '  private import ScalarValues::*;',
    '  metadata def ValueSource { attribute source : String; attribute ownerApp : String[0..1]; }',
    '  part def U {',
    '    attribute m : Real = 1.0 { @ValueSource { source = "computed"; ownerApp = "cad"; } }',
    '    attribute n : Real = 2.0 { @ValueSource { source = "budget"; } }',
    '  }',
    '}'].join('\n') }], { view: true });
  const u = own.partDefinitions?.find(p => p.name === 'U');
  check(own.status === 'ok' && u?.attributes.find(a => a.name === 'm')?.valueSource?.ownerApp === 'cad'
    && u?.attributes.find(a => a.name === 'n')?.valueSource?.ownerApp === null, 'view: @ValueSource.ownerApp is carried, null when absent');

  // What the rules that read the view need (additive to v1): where a mark is written, references, untyped usages.
  const facts = await parse([{ name: 'Facts.sysml', content: [
    'package Facts {',
    '  private import ScalarValues::*;',
    '  metadata def PayandaItem { attribute partNumber : String; }',
    '  part def B;',
    '  part def U {',
    '    attribute partNumber : String = "PYD-000001";',
    '    part b : B;',
    '    ref part r : B;',
    '    part x;',
    '  }',
    '  part u : U { @PayandaItem { partNumber = "PYD-000002"; } }',
    '}'].join('\n') }], { view: true });
  const usages = facts.partDefinitions?.find(p => p.name === 'U')?.usages ?? [];
  const by = n => usages.find(u => u.name === n);
  check(by('b')?.typed === true && by('b')?.isReference === false && by('r')?.isReference === true && by('x')?.typed === false,
    'view: usages say whether they are typed and referential');
  check(facts.marks?.length === 1 && facts.marks[0].onPartDefinition === false && facts.marks[0].values.partNumber === 'PYD-000002'
    && facts.marks[0].fieldLocs.partNumber.line === 11, 'view: a @PayandaItem outside a part def is listed with its places');
  const plain = (facts.plainPartNumbers ?? []).filter(p => p.value !== null); // the declaration of the mark has no value
  check(plain.length === 1 && plain[0].value === 'PYD-000001'
    && plain[0].loc.line === 6 && plain[0].loc.column > 1, 'view: a plain partNumber attribute is listed');

  // A criterion that is not `subject.attribute <op> value [unit]` is not in `criteria`: it is listed as unmapped.
  const crit = await parse([{ name: 'Crit.sysml', content: [
    'package Crit {',
    '  private import ScalarValues::*;',
    '  part def U { attribute m : Real; attribute limit : Real; }',
    '  requirement def R;',
    '  requirement r : R;',
    "  verification def <'V-1'> Check {",
    '    subject u : U;',
    '    objective { verify r; require constraint { u.m <= 5.0 } require constraint { u.m <= u.limit } }',
    '  }',
    '}'].join('\n') }], { view: true });
  const missed = crit.unmapped?.filter(x => x.reason === 'unsupported-criterion') ?? [];
  check(crit.verifications?.[0]?.criteria.length === 1 && missed.length === 1 && missed[0].owner === 'Crit::Check',
    'view: an unsupported verification criterion is listed under its case');
}

{
  const nested = await parse([{ name: 'n.sysml', content: [
    'package Nested {',
    '  requirement def Standalone;',
    "  part def Sistem { requirement <'REQ-01'> alone : Standalone; }",
    '}'].join('\n') }], { view: true });
  check(nested.requirements?.[0]?.owner?.name === 'Sistem' && (nested.unmapped ?? []).length === 0,
    'view: a requirement inside a part def is listed, not reported as unmapped');
}

{
  // The same name defined twice: the pilot gives the later one no qualified name; the view must still have it.
  const ask = async () => ({ ...await parse([
    { name: 'd.sysml', content: [
      'package Dup {',
      '  part def Twice { attribute a : ScalarValues::Real; attribute a : ScalarValues::Real; part v : Other; }',
      '  part def Twice { port p : Pt; perform action run : Run; }',
      '  part def Twice;',
      '  part def Other; port def Pt; port def Pt;',
      '  requirement def ReqT; requirement def ReqT;',
      "  requirement <'R-1'> r : ReqT; requirement <'R-2'> r : ReqT;",
      '  action def Run; action def Run;',
      '  part system : Twice { satisfy r; } part system : Twice;',
      "  verification def <'V-1'> Check { subject s : Twice; objective { verify r; } }",
      "  verification def <'V-2'> Check { subject s : Twice; objective { verify r; } }",
      "  package Inner { part def 'My Part'; } package Inner { part def 'My Part'; part def Deep { part d : 'My Part'; } }",
      '}'].join('\n') },
    { name: 'e.sysml', content: 'package Root { part def X; }\npackage Root { part def X; }' },
  ], { view: true }), ms: 0 });
  const dup = await ask();
  const lists = ['partDefinitions', 'requirements', 'requirementDefinitions', 'actionDefinitions', 'verifications'];
  const named = lists.flatMap(k => dup[k] ?? []);
  const count = qn => named.filter(e => e.qualifiedName === qn).length;
  check(dup.status === 'ok' && named.length > 0 && named.every(e => typeof e.qualifiedName === 'string'),
    'view: every definition has a qualified name when a name is defined twice',
    named.filter(e => typeof e.qualifiedName !== 'string').map(e => e.name).join());
  check(count('Dup::Twice') === 3 && count('Dup::r') === 2 && count('Dup::ReqT') === 2 && count('Dup::Run') === 2 && count('Dup::Check') === 2,
    'view: same-named definitions all keep the name they were written with');
  check(count("Dup::Inner::'My Part'") === 2 && count('Dup::Inner::Deep') === 1 && count('Root::X') === 2,
    'view: definitions inside a same-named package are qualified by its name');
  check(new Set(named.map(e => e.id)).size === named.length, 'view: same-named definitions have ids of their own');
  check(dup.issues?.some(i => i.severity === 'warning' && /Duplicate/.test(i.message)), 'view: the duplicate name is still a warning');
  check(JSON.stringify(await ask()) === JSON.stringify(dup), 'view: a model with duplicate names gives the same view again');
}

{
  // `if`, `while`, `loop … until`, `for`: one action node with its condition and the flows of its branches or body.
  const flowOf = (view) => view.partDefinitions?.find(p => p.name === 'Stove')?.flows?.[0];
  const src = [
    'package Blocks {',
    '  private import ScalarValues::*;',
    '  action def Heat {',
    '    attribute t : Integer = 18; attribute goals : Integer[0..*];',
    '    action first1 { assign t := 18; }',
    '    then loop action named { assign t := t + 1; } until t >= 22;',
    '    then action both while t < 30 { action a1; then action a2; } until t == 29;',
    '    then action pick if t > 40 { action hot; } else if t > 20 { action warm; } else { action cold; }',
    '    then action only if t > 5 { action nest while t < 9 { if t > 6 { assign t := 0; } } }',
    '    then action count for i : Integer in 1..3 { assign t := t + i; }',
    '    then action each for g in goals { }',
    '    then action opaque if SequenceFunctions::size(goals) > 1 { action q; }',
    '    then action mixed { assign t := 1; if t > 0 { assign t := 2; } }',
    '    then action typed loop action : Step { } until t > 3;',
    '    then action again loop action : Heat { } until t > 3;',
    '    then done;',
    '  }',
    '  action def Step { action s1; then action s2; }',
    '  part def Stove { perform action heat : Heat; }',
    '}'].join('\n');
  const view = await parse([{ name: 'b.sysml', content: src }], { view: true });
  const flow = flowOf(view);
  const n = Object.fromEntries((flow?.nodes ?? []).map(x => [x.id, x]));
  check(view.status === 'ok' && flow.nodes.every(x => x.kind === 'action' || x.kind === 'done'), 'blocks: control actions stay action nodes',
    JSON.stringify(view.issues?.filter(i => i.severity === 'error')));
  const names = (b) => b?.nodes.map(x => x.name).join();
  check(n.action2?.control === 'while' && n.action2.name === 'named' && !('condition' in n.action2) && n.action2.until === 't >= 22'
    && n.action2.untilExpr?.isl === '>=' && n.action2.blocks.body.initial === 'action2.body.action1'
    && n.action2.blocks.body.nodes[0].assigns[0].target === 't', 'blocks: loop until (a name after `loop action` is the body\'s)');
  check(n.both?.condition === 't < 30' && n.both.until === 't == 29' && n.both.blocks.body.initial === 'both.body.a1'
    && n.both.blocks.body.edges.length === 1 && n.both.blocks.body.edges[0].id === 'both.body.e1'
    && n.both.blocks.body.edges[0].to === 'both.body.a2', 'blocks: while with until, steps in order');
  const elseIf = n.pick?.blocks.else.nodes[0];
  check(n.pick?.control === 'if' && names(n.pick.blocks.then) === 'hot' && n.pick.blocks.else.nodes.length === 1 && elseIf.control === 'if'
    && elseIf.condition === 't > 20' && names(elseIf.blocks.then) === 'warm' && names(elseIf.blocks.else) === 'cold', 'blocks: else if is one if node in else');
  const inner = n.only?.blocks.then.nodes[0];
  check(n.only && !('else' in n.only.blocks) && inner.id === 'only.then.nest' && inner.control === 'while'
    && inner.blocks.body.nodes[0].blocks.then.nodes[0].id === 'only.then.nest.body.action1.then.action1', 'blocks: a loop inside an if, no else');
  check(n.count?.control === 'for' && n.count.variable === 'i' && n.count.sequence === '1 .. 3' && !('sequenceExpr' in n.count)
    && n.count.blocks.body.nodes[0].assigns[0].value.b.ad === 'i', 'blocks: for over a range keeps the text only');
  check(n.each?.sequenceExpr?.ad === 'goals' && n.each.blocks.body.nodes.length === 0 && n.each.blocks.body.initial === null, 'blocks: an empty body is an empty block');
  check(n.opaque?.condition === 'size(goals) > 1' && !('conditionExpr' in n.opaque), 'blocks: a condition without a tree keeps its text only');
  check(n.first1?.assigns?.[0].value.v === 18 && !('assigns' in n.mixed), 'blocks: assignments of an action, not when some depend on a condition');
  check(names(n.typed?.blocks.body) === 's1,s2' && !('body' in (n.again?.blocks ?? { body: 1 })), 'blocks: a typed body is its definition, never itself again');
  const ids = [], walk = (b) => { for (const x of b.nodes) { ids.push(x.id); Object.values(x.blocks ?? {}).forEach(walk); } b.edges.forEach(e => ids.push(e.id)); };
  walk(flow);
  check(new Set(ids).size === ids.length, 'blocks: node and edge ids are unique in the flow', String(ids.length));
  const moved = await parse([{ name: 'b.sysml', content: src }, { name: 'z.sysml', content: 'package Z { part def Other; }' }], { view: true });
  check(JSON.stringify(flowOf(moved)) === JSON.stringify(flow), 'blocks: the same flow when another file is added');
}

// Assignments of an action whose content is elsewhere: in its definition (names of the definition are those of the action) or in the action it refers to.
{
  const content = `package E4 {
    action def Set { in goal : ScalarValues::Integer; attribute x : ScalarValues::Integer; assign x := goal + 1; }
    action def Maybe { in c : ScalarValues::Boolean; attribute x : ScalarValues::Integer; if c { assign x := 2; } }
    action def Self { attribute x : ScalarValues::Integer; assign x := 1; action again : Self; }
    item def Pair { attribute left : ScalarValues::Integer; }
    action def Write { in ref p : P; assign p.x := 4; } action def Own { item pair : Pair; assign pair.left := 4; }
    action def Sub :> Set; action def Both :> Set { assign x := 9; }
    part def P { attribute x : ScalarValues::Integer; attribute y : ScalarValues::Integer;
      action ready { assign x := 7; } ref part others : P[*];
      exhibit state s { entry; then a;
        state a { entry action one : Set; do action : Maybe; exit action me : Self; }
        state b { entry action sub : Sub; do action both : Both; exit ready; }
        state d { entry action mine : Set { assign y := 8; } do action over : Set { assign x := 8; } }
        state w { entry action wr : Write; do action own : Own; exit action mix { assign y := 1; action inner : Write; } }
        state l { entry action each { for p : P in others { assign p.x := 1; } } }
        transition first a do action eff : Set then b; transition first b then d; transition first d then w; }
      perform action f { action g : Set; }
      perform action h { action tour for p : P in others { assign p.x := 1; assign y := 2; } } } }`;
  const v = await parse([{ name: 'e4.sysml', content }], { view: true });
  const flows = v.partDefinitions[0].flows;
  const [a, b, d, g, w, l, tour] = ['a', 'b', 'd', 'g', 'w', 'l', 'tour'].map(id => flows.flatMap(f => f.nodes).find(x => x.id === id));
  const targets = list => (list ?? []).map(t => t.target ?? t).join();
  check(v.status === 'ok' && targets(a.entryAssigns) === 'one.x' && a.entryAssigns[0].value.a.ad === 'one.goal' && targets(g.assigns) === 'g.x'
    && targets(flows.flatMap(f => f.edges).find(e => e.effect).effectAssigns) === 'eff.x', 'typed action: the assignments of its definition, under the name of the action');
  check(targets(a.doConditional) === 'Maybe.x' && !('doAssigns' in a), 'typed action: conditional ones in the definition');
  check(targets(a.exitAssigns) === 'me.x', 'typed action: a definition that contains itself is read once');
  check(targets(b.entryAssigns) === 'sub.x' && targets(b.doConditional) === 'both.x', 'typed action: inherited content; a second assignment in unknown order is not certain');
  check(targets(b.exitAssigns) === 'x', 'referred action: its assignments, names as written');
  check(targets(d.entryAssigns) === 'y,mine.x' && targets(d.doConditional) === 'over.x', 'typed action with a body of its own: certain when the order does not matter');
  check(targets(w.entryConditional) === 'wr.p.x,…' && !('entryAssigns' in w) && targets(w.exitConditional) === 'y,inner.p.x,…',
    'typed action: an element set through a parameter leaves every value uncertain', JSON.stringify(w));
  const steps = tour?.blocks?.body?.nodes ?? [];
  check(targets(l.entryConditional) === 'p.x,…' && targets(steps[0]?.conditional) === 'p.x,…' && !('assigns' in (steps[0] ?? {})) && targets(steps[1]?.assigns) === 'y',
    'for: an element set through the loop variable leaves every value uncertain', JSON.stringify([l, tour]));
  check(targets(w.doAssigns) === 'own.pair.left' && !('doConditional' in w), 'typed action: an item of its own is not a parameter', JSON.stringify(w));
}

// The steps of an entry / do / exit / effect with conditional assignments: a block next to the list of targets.
{
  const content = `package E5 {
    action def Decide { attribute n : ScalarValues::Integer; first start; then assign n := 1; then if n > 0 { assign n := 2; } }
    action def Outer { attribute x : ScalarValues::Integer; action step : Decide { assign x := 1; } }
    part def P { attribute n : ScalarValues::Integer; attribute ok : ScalarValues::Boolean;
      action other { assign n := 0; if ok { assign n := 1; } }
      exhibit state s { entry; then a;
        state a { entry action eval { first start; then assign n := 0; then action loop1 while n < 3 { assign n := n + 1; }
            then if ok { assign n := 7; } else { assign n := 8; } }
          do action typed : Decide; exit other; }
        state b { entry action plain { assign n := 1; } do action far { in ref p : P; if ok { assign p.n := 1; } }
          exit action both : Decide { if ok { assign n := 5; } } }
        state c { entry action nested : Outer; }
        transition first a do action eff { if ok { assign n := 4; } } then b; transition first b then c; } } }`;
  const v = await parse([{ name: 'e5.sysml', content }], { view: true });
  const flow = v.partDefinitions?.find(p => p.name === 'P')?.flows.find(f => f.name === 's') ?? { nodes: [], edges: [] };
  const [a, b, c] = ['a', 'b', 'c'].map(id => flow.nodes.find(x => x.id === id) ?? {});
  const ids = block => (block?.nodes ?? []).map(n => n.id).sort().join();
  const e = a.entryBlock, loop = e?.nodes.find(n => n.control === 'while'), choice = e?.nodes.find(n => n.control === 'if');
  check(v.status === 'ok' && a.entryConditional?.join() === 'n' && e?.initial === 'a.entry.start' && e.nodes.length === 4 && e.edges.length === 3
    && loop?.id === 'a.entry.loop1' && loop.blocks.body.nodes[0].assigns[0].target === 'n' && loop.blocks.body.nodes[0].id.startsWith('a.entry.loop1.body.')
    && choice?.blocks.then.nodes[0].assigns[0].value.v === 7 && choice.blocks.else.nodes[0].assigns[0].value.v === 8,
    'entry block: assignments, loop and if as steps', JSON.stringify([v.issues, a]));
  const typedIf = a.doBlock?.nodes.find(n => n.control === 'if');
  check(a.doConditional?.join() === 'typed.n' && a.doBlock?.nodes.some(n => n.assigns?.[0].target === 'typed.n') && typedIf?.conditionExpr.a.ad === 'typed.n'
    && typedIf.blocks.then.nodes[0].assigns[0].target === 'typed.n', 'do block: steps of the definition, under the name of the action', JSON.stringify(a.doBlock));
  check(a.exitBlock?.nodes.length === 2 && a.exitBlock.initial === null, 'exit block: a referred action; no order in the model, no first step', JSON.stringify(a.exitBlock));
  const eff = flow.edges.find(x => x.effect);
  check(eff?.effectConditional?.join() === 'n' && ids(eff.effectBlock).startsWith(`${eff.id}.effect.`), 'effect block', JSON.stringify(eff));
  check(b.entryAssigns && !('entryBlock' in b) && b.doConditional?.includes('…') && !('doBlock' in b) && b.exitConditional && !('exitBlock' in b),
    'no block: certain assignments, one through a parameter, steps in two places', JSON.stringify(b));
  check(c.entryConditional?.includes('nested.x') && c.entryConditional.includes('nested.step.n'),
    'typed action in a definition: a name of the outer definition keeps its own path', JSON.stringify(c));
}

// true/false and texts in conditions and assignments (once refused by the server's contract check).
{
  const content = `package Sabit { part def P { attribute x : ScalarValues::Boolean; attribute m : ScalarValues::String;
    exhibit state s { entry; then a; state a { entry action set { assign x := true; assign m := "a"; } } state b;
      transition first a if m == "a" then b; transition first b if x == false then a; } } }`;
  const v = await parse([{ name: 'sabit.sysml', content }], { view: true });
  const f = v.partDefinitions?.[0].flows[0];
  check(f?.nodes.find(n => n.id === 'a').entryAssigns.map(x => x.value.v).join() === 'true,a' && f.edges.map(e => e.guardExpr?.b.v).join() === 'a,false',
    'view: boolean and text constants', JSON.stringify([v.issues, f]));
}

// An attribute def that is only what a transition accepts is read as the trigger: not reported as unread.
{
  const content = `package Tetik {
    attribute def Tick; attribute def Both; attribute def Alone; attribute def Based :> Tick2; attribute def Tick2;
    part def P { attribute b : Both;
      exhibit state s { entry; then a; state a; state b1;
        transition first a accept Tick then b1; transition first b1 accept t : Both then a; transition first a accept Tick2 then b1; } } }`;
  const v = await parse([{ name: 'tetik.sysml', content }], { view: true });
  check(v.status === 'ok' && (v.unmapped ?? []).map(u => u.name).sort().join() === 'Alone,Based,Both,Tick2'
    && v.partDefinitions[0].flows[0].edges[0].trigger === 'Tick',
    'view: an attribute def used only as a trigger is not reported, one with another use is', JSON.stringify([v.issues, v.unmapped]));
}

// Assignments of entry / do / exit / effect: only when they always run (no if, loop, decide or guard inside); the text stays.
{
  const content = `package E2 { part def P {
    attribute x : ScalarValues::Integer; attribute y : ScalarValues::Integer; attribute c : ScalarValues::Boolean;
    exhibit state s { entry; then a;
      state a { entry action { assign y := 1; if c { assign x := 2; } else { assign x := 3; assign y := 4; } } do action { while c { assign x := 3; } } exit action { assign x := 4; } }
      state b { entry action { first start; then decide; if c then p; if not c then q; action p assign x := 5; action q assign x := 6; }
        exit action { action inner { if c { assign x := 7; } } } }
      transition first a if c do action { if c { assign x := 8; } } then b;
      transition first b do action { assign x := 9; } then a; }
    perform action f { action g { first start; then decide; if c then p; if not c then q; action p assign x := 5; action q assign x := 6; }
      action h { action h1 assign x := 1; then action h2 assign x := 2; } } } }`;
  const v = await parse([{ name: 'e2.sysml', content }], { view: true });
  const flows = v.partDefinitions[0].flows;
  const node = id => flows.flatMap(f => f.nodes).find(x => x.id === id);
  const [a, b, g, h] = ['a', 'b', 'g', 'h'].map(node);
  const [toB, toA] = flows.find(f => f.kind === 'state').edges.filter(e => e.effect);
  check(v.status === 'ok' && !('entryAssigns' in a) && !('doAssigns' in a) && a.entry && a.do, 'assigns: not of an entry with an if or a do with a loop, the text stays');
  check(a.exitAssigns?.length === 1 && a.exitAssigns[0].value.v === 4 && toA.effectAssigns?.[0].value.v === 9, 'assigns: of an exit and an effect that always run');
  check(!('effectAssigns' in toB) && toB.effect && !('exitAssigns' in b), 'assigns: not of an effect with an if, nor of one nested deeper');
  check(JSON.stringify([a.entryConditional, a.doConditional, b.entryConditional, b.exitConditional, toB.effectConditional, g.conditional])
    === '[["y","x"],["x"],["x"],["x"],["x"],["x"]]', 'assigns: the targets of conditional ones instead, once each, in the order of the text');
  check(!('exitConditional' in a) && !('effectConditional' in toA) && !('conditional' in h),
    'assigns: no list where all always run');
  check(!('entryAssigns' in b) && !('assigns' in g) && h.assigns?.length === 2, 'assigns: not of the branches of a decide; steps in order are kept');
}

if (!contract) console.log(`SKIP  the server's contract check of the views: needs node 22.18 or newer, this is ${process.version}`);
else check(viewsSeen > 0 && offContract.length === 0, `the server's contract check accepts every view of this run (${viewsSeen})`, offContract.slice(0, 5).join('; '));
console.log(failed ?`\n${failed} check(s) FAILED` : '\nALL SMOKE CHECKS PASSED');
process.exit(failed ? 1 : 0);
