import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { compileDirectorDocument, normalizeDirectorDocument } from '../archify/director/compile-states.mjs';

const root = fileURLToPath(new URL('../archify/', import.meta.url));
const cli = path.join(root, 'bin/archify.mjs');
const schema = (name) => JSON.parse(fs.readFileSync(path.join(root, 'schemas', name), 'utf8'));
const schemaOk = new Ajv2020({ strict: true, allowUnionTypes: true }).addSchema(schema('common.schema.json')).compile(schema('states.schema.json'));
const n = (id, type, x, y) => ({ id, type, label: id, pos: [x, y], size: [120, 56] });
const e = (from, to, label) => ({ id: `${from}-${to}`, from, to, label });
const arch = (title, components, connections) => ({ schema_version: 1, diagram_type: 'architecture', meta: { title, output: `${title}.html`, quality_profile: 'standard' }, components, connections });
const before = arch('Before', [n('client', 'external', 40, 200), n('api', 'backend', 280, 200), n('cache', 'database', 280, 40), n('worker', 'backend', 520, 200)], [e('client', 'api', 'HTTPS'), e('api', 'cache', 'read'), e('api', 'worker', 'jobs')]);
const after = arch('After', [n('client', 'external', 40, 200), n('lb', 'cloud', 280, 200), n('api', 'backend', 520, 200)], [e('client', 'lb', 'HTTPS'), e('lb', 'api', 'HTTPS')]);
const optionB = arch('OptionB', [n('client', 'external', 40, 200), n('api', 'backend', 280, 200), n('db', 'database', 520, 200)], [e('client', 'api', 'HTTPS'), e('api', 'db', 'SQL')]);
const stub = { diagram_type: 'architecture' };
const script = (html) => { const m = /<script id="archify-states-data" type="application\/json">([^<]*)<\/script>/.exec(html); assert.ok(m, 'missing #archify-states-data'); return JSON.parse(m[1]); };
function contract(payload, mode, ids) {
  assert.equal(schemaOk(payload), true, JSON.stringify(schemaOk.errors));
  assert.equal(payload.version, 1); assert.equal(payload.mode, mode); assert.ok(ids.includes(payload.defaultState));
  assert.equal(payload.viewBox.length, 4); assert.ok(payload.viewBox[2] > 0 && payload.viewBox[3] > 0);
  for (const state of payload.states) for (const edge of Object.values(state.edges)) { assert.equal(edge.points.length, 24); if (edge.label) assert.equal(edge.labelPos?.length, 2); }
}

test('director compiles a 2-state Load Balancer diff via CLI', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-director-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'before.json'), JSON.stringify(before));
  fs.writeFileSync(path.join(dir, 'after.json'), JSON.stringify(after));
  const run = (args) => { const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr || r.stdout); };
  run(['director', 'architecture', '--before', 'before.json', '--after', 'after.json', 'diff.html']);
  const html = fs.readFileSync(path.join(dir, 'diff.html'), 'utf8'); const payload = script(html); const delta = payload.transitions['before>after'];
  contract(payload, 'diff', ['before', 'after']);
  assert.deepEqual([delta.nodes.lb, delta.nodes.api, delta.nodes.cache, delta.nodes.worker, delta.edges['client-api']], ['added', 'moved', 'removed', 'removed', 'rewired']);
  assert.equal(delta.preset, 'insert-between');
  assert.equal(payload.states[0].edges['client-api'].label, 'HTTPS');
  assert.match(html, /data-director-el="edge-label"[^>]*data-director-key="client-api"|data-director-key="client-api"[^>]*data-director-el="edge-label"/);
  run(['render', 'architecture', 'before.json', 'plain.html']);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'plain.html'), 'utf8'), /id="archify-states-data"/);
});

test('director compiles a 3-state switch without removed diff badges', async () => {
  const { html, payload } = await compileDirectorDocument({ mode: 'switch', defaultState: 'optionA', states: [
    { id: 'optionA', label: 'Option A', summary: 'Keep cache', tradeoffs: 'ops', metrics: { rps: 1 }, diagram: before },
    { id: 'optionB', label: 'Option B', summary: 'Use DB', tradeoffs: 'cost', metrics: { rps: 2 }, diagram: optionB },
    { id: 'optionC', label: 'Option C', summary: 'Add LB', tradeoffs: 'hops', metrics: { rps: 3 }, diagram: after },
  ] });
  contract(payload, 'switch', ['optionA', 'optionB', 'optionC']);
  for (const transition of Object.values(payload.transitions)) {
    assert.equal(typeof transition.preset, 'string');
    assert.notEqual(transition.preset, 'instant');
  }
  assert.deepEqual(payload.states.map((s) => [s.label, s.summary, s.metrics.rps]), [['Option A', 'Keep cache', 1], ['Option B', 'Use DB', 2], ['Option C', 'Add LB', 3]]);
  assert.equal(script(html).mode, 'switch');
  assert.doesNotMatch(html, /<[a-z]+[^>]*\sdata-change(?:-badge)?="removed"/);
});

for (const [name, document, code] of [
  ['too few states', { states: [{ id: 'a', diagram: stub }] }, 'director/too-few-states'],
  ['unknown defaultState', { defaultState: 'nope', states: [{ id: 'a', diagram: stub }, { id: 'b', diagram: stub }] }, 'director/unknown-default'],
  ['invalid mode', { mode: 'morph', states: [{ id: 'a', diagram: stub }, { id: 'b', diagram: stub }] }, 'director/invalid-mode'],
  ['duplicate state ids', { states: [{ id: 'a', diagram: stub }, { id: 'a', diagram: stub }] }, 'director/duplicate-id'],
]) test(`director rejects ${name}`, () => { assert.throws(() => normalizeDirectorDocument(document), (err) => err.archifyArgument?.code === code); });
