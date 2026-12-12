import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { withIsolatedDiagnosticRecording } from '../archify/renderers/shared/diagnostics.mjs';
import { arrowheadForPath } from '../archify/renderers/shared/arrowhead.mjs';
import { analyzeSvgPath } from '../archify/renderers/shared/svg-path-analysis.mjs';
import { textUnits } from '../archify/renderers/shared/utils.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
const example = fileURLToPath(new URL('../examples/archify-repo.architecture.json', import.meta.url));

const LABEL_PAD_X = 6;
const LABEL_RX = 4;
const BEND_CLEARANCE_PAD = 8;
const FANOUT_MIN_SPACING = 28;
const MAX_INTRUSION_PX = 0.5;
const CARD = { type: 'backend', size: [120, 60] };

function architectureDocument({ components, connections, layout }) {
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    ...(layout ? { layout } : {}),
    meta: { title: 'SVG geometry polish', output: 'geometry.html', quality_profile: 'standard' },
    components,
    connections,
  };
}

function compileArchitectureSvg(document) {
  const compiled = withIsolatedDiagnosticRecording(() => compileArchitecture(document));
  return { compiled, svg: compiled.renderSvg(), layout: compiled.buildLayoutReport() };
}

function compileWorkflowSvg(workflow) {
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return result.svg;
}

function markerTags(svg) {
  return [...svg.matchAll(/<marker\b[^>]*>/g)].map(match => match[0]);
}

function assertFlushMarkers(svg, { requireBounded = false } = {}) {
  const markers = markerTags(svg).filter(tag => /\bid="arrowhead/.test(tag));
  assert.ok(markers.length > 0, 'expected shared arrowhead markers');
  assert.equal(markers.some(tag => /refX="9"/.test(tag)), false);
  for (const tag of markers) assert.match(tag, /refX="10"/);
  if (requireBounded) {
    assert.ok(markers.some(tag => /id="arrowhead-bounded-/.test(tag) && /markerUnits="userSpaceOnUse"/.test(tag)));
  }
}

function nodeBoxes(svg) {
  return new Map([...svg.matchAll(/<g\b[^>]*data-node-id="([^"]+)"[^>]*>[\s\S]*?<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" rx="8" class="c-mask"/g)]
    .map(match => [match[1], { x: Number(match[2]), y: Number(match[3]), width: Number(match[4]), height: Number(match[5]) }]));
}

function edgePaths(svg) {
  return [...svg.matchAll(/<path\b([^>]*data-edge-(?:from|id)="[^"]*"[^>]*)>/g)].map(([, attrs]) => {
    const get = name => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
    return {
      from: get('data-edge-from'),
      to: get('data-edge-to'),
      id: get('data-edge-id'),
      points: get('data-composition-points')?.split(';').map(point => point.split(',').map(Number)),
      d: get('d'),
      markerEnd: get('marker-end'),
      strokeWidth: Number(get('stroke-width')),
    };
  }).filter(edge => edge.d && edge.markerEnd);
}

function rectIntrusion(point, rect) {
  if (point[0] < rect.x || point[0] > rect.x + rect.width || point[1] < rect.y || point[1] > rect.y + rect.height) {
    return 0;
  }
  return Math.min(
    point[0] - rect.x, rect.x + rect.width - point[0],
    point[1] - rect.y, rect.y + rect.height - point[1],
  );
}

function assertFlushAgainstBorders(svg) {
  const boxes = nodeBoxes(svg);
  for (const edge of edgePaths(svg)) {
    const dest = boxes.get(edge.to);
    if (!dest) continue;
    const parsed = analyzeSvgPath(edge.d);
    assert.equal(parsed.ok, true, edge.d);
    const marker = arrowheadForPath(parsed.subpaths.at(-1)?.commands, edge.strokeWidth);
    assert.ok(marker, `${edge.from} -> ${edge.to} has a measurable arrowhead`);
    const intrusion = Math.max(0, ...marker.points.map(point => rectIntrusion(point, dest)));
    assert.ok(intrusion <= MAX_INTRUSION_PX, JSON.stringify({ edge: `${edge.from}->${edge.to}`, intrusion }));
  }
}

function orthogonalRuns(points) {
  const runs = [];
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    if (start[0] !== end[0] && start[1] !== end[1]) continue;
    const last = runs.at(-1);
    const connected = last && last.end[0] === start[0] && last.end[1] === start[1];
    const colinear = connected
      && ((last.start[0] === last.end[0] && start[0] === end[0] && last.start[0] === start[0])
        || (last.start[1] === last.end[1] && start[1] === end[1] && last.start[1] === start[1]));
    if (colinear) last.end = [...end];
    else runs.push({ start: [...start], end: [...end] });
  }
  return runs;
}

function longestClearRun(points, width, height) {
  let best = null;
  let bestLength = 0;
  for (const run of orthogonalRuns(points)) {
    const horizontal = run.start[1] === run.end[1];
    const length = Math.abs(horizontal ? run.end[0] - run.start[0] : run.end[1] - run.start[1]);
    const pad = (horizontal ? width : height) / 2 + BEND_CLEARANCE_PAD;
    if (length + 0.0001 < 2 * pad || length < bestLength) continue;
    best = run;
    bestLength = length;
  }
  return best;
}

function connectionLabel(svg, text) {
  const pattern = new RegExp(
    `<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" rx="([^"]+)" class="c-mask"/>\\s*<text x="([^"]+)" y="([^"]+)"[^>]*>${text}</text>`,
  );
  const match = svg.match(pattern);
  assert.ok(match, `missing label ${text}`);
  const [, x, y, width, height, rx, lx, ly] = match.map((value, index) => (index ? Number(value) : value));
  return { x, y, width, height, rx, lx, ly };
}

const facingCards = architectureDocument({
  components: [
    { id: 'source', ...CARD, label: 'Source', pos: [80, 80] },
    { id: 'target', ...CARD, label: 'Target', pos: [320, 80] },
  ],
  connections: [{ id: 'link', from: 'source', to: 'target', label: 'Fetch current metadata' }],
});

const boundedCards = architectureDocument({
  components: [
    { id: 'source', ...CARD, label: 'Source', pos: [80, 80] },
    { id: 'target', ...CARD, label: 'Target', pos: [240, 80] },
  ],
  connections: [{ id: 'wide', from: 'source', to: 'target', width: 8, fromSide: 'right', toSide: 'left' }],
});

test('standard and bounded-scale architecture markers sit flush at refX=10', () => {
  for (const { svg, requireBounded } of [
    { svg: compileArchitectureSvg(facingCards).svg, requireBounded: false },
    { svg: compileArchitectureSvg(boundedCards).svg, requireBounded: true },
  ]) {
    assert.equal(/refX="9"/.test(svg), false);
    assertFlushMarkers(svg, { requireBounded });
    assertFlushAgainstBorders(svg);
  }
});

test('workflow markers use refX=10 and sit flush against node borders', () => {
  const svg = compileWorkflowSvg({
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'SVG geometry polish', output: 'workflow.html' },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'start', type: 'backend', lane: 'main', col: 0, label: 'Start' },
      { id: 'finish', type: 'backend', lane: 'main', col: 1, label: 'Finish' },
    ],
    edges: [{ from: 'start', to: 'finish' }],
  });
  assert.equal(/refX="9"/.test(svg), false);
  assertFlushMarkers(svg);
  assertFlushAgainstBorders(svg);
});

test('automatic crossover underlays use a butt cap and evenodd flush clip', () => {
  const { svg } = compileArchitectureSvg(facingCards);
  assert.match(svg, /data-graph-role="automatic-crossover-underlay"[^>]*stroke-linecap="butt"/);
  assert.match(svg, /clip-path="url\(#automatic-crossover-flush\)"/);
  assert.match(svg, /<clipPath id="automatic-crossover-flush"[^>]*>\s*<path [^>]*clip-rule="evenodd"/);
});

for (const { name, via, label } of [
  { name: 'long vertical run', via: [[360, 110], [360, 400]], label: 'payload' },
  { name: 'long horizontal run', via: [[140, 250], [400, 250]], label: 'status' },
  { name: 'three-segment elbow', via: [[300, 110], [300, 250], [420, 250]], label: 'dispatch' },
]) {
  test(`elbow auto-label sits on the longest clear segment (${name})`, () => {
    const { svg, layout } = compileArchitectureSvg(architectureDocument({
      components: [
        { id: 'source', ...CARD, label: 'Source', pos: [40, 80] },
        { id: 'target', ...CARD, label: 'Target', pos: [420, 260] },
      ],
      connections: [{ id: 'elbow', from: 'source', to: 'target', label, via }],
    }));
    const box = connectionLabel(svg, label);
    const route = layout.connections.find(entry => entry.from === 'source' && entry.to === 'target');
    const run = longestClearRun(route.points, box.width, box.height);
    assert.ok(run, JSON.stringify(route.points));
    const horizontal = run.start[1] === run.end[1];
    const pad = (horizontal ? box.width : box.height) / 2 + BEND_CLEARANCE_PAD;
    const along = horizontal ? box.lx : box.ly;
    const low = Math.min(run.start[horizontal ? 0 : 1], run.end[horizontal ? 0 : 1]);
    const high = Math.max(run.start[horizontal ? 0 : 1], run.end[horizontal ? 0 : 1]);
    assert.ok(along >= low + pad - 0.001 && along <= high - pad + 0.001, JSON.stringify({ box, run }));
    const mid = (low + high) / 2;
    assert.ok(Math.abs(along - mid) <= Math.abs(high - low) / 2 - pad + 0.001);
  });
}

test('connection label masks use 6px padding and rx=4, matching collision boxes', () => {
  const { svg, layout } = compileArchitectureSvg(facingCards);
  const box = connectionLabel(svg, 'Fetch current metadata');
  assert.equal(box.rx, LABEL_RX);
  assert.equal(box.width, Math.max(30, textUnits('Fetch current metadata') * 4.8 + LABEL_PAD_X * 2));
  const report = layout.labels.find(entry => entry.text === 'Fetch current metadata');
  assert.equal(report.width, Math.round(box.width));
  assert.equal(report.height, box.height);
});

test('examples/archify-repo.architecture.json validates with its authored write-IR offset', () => {
  const result = spawnSync(process.execPath, [cli, 'validate', 'architecture', example, '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.ok, true, JSON.stringify(receipt.diagnostics));
});

function bottomFanout(hubWidth, targetXs) {
  const targets = targetXs.map((x, index) => ({
    id: `leaf-${index}`,
    ...CARD,
    label: `Leaf ${index}`,
    pos: [x, 280],
  }));
  return architectureDocument({
    components: [
      { id: 'hub', type: 'backend', label: 'Hub', pos: [200, 80], size: [hubWidth, 60] },
      ...targets,
    ],
    connections: targets.map(target => ({
      id: `to-${target.id}`, from: 'hub', to: target.id,
    })),
  });
}

function hubPorts(svg, count) {
  const hub = nodeBoxes(svg).get('hub');
  const ports = Array.from({ length: count }, (_, index) => {
    const points = edgePaths(svg).find(edge => edge.id === `to-leaf-${index}`).points;
    return points[0];
  });
  return { hub, ports };
}

function onFace(point, hub, face) {
  const [x, y] = point;
  if (face === 'bottom') return Math.abs(y - (hub.y + hub.height)) <= MAX_INTRUSION_PX;
  if (face === 'left') return Math.abs(x - hub.x) <= MAX_INTRUSION_PX;
  if (face === 'right') return Math.abs(x - (hub.x + hub.width)) <= MAX_INTRUSION_PX;
  return false;
}

test('N>=3 bottom fanout spreads across the bottom edge', () => {
  const { svg } = compileArchitectureSvg(bottomFanout(220, [200, 270, 340]));
  const { hub, ports } = hubPorts(svg, 3);
  assert.equal(ports.every(point => onFace(point, hub, 'bottom')), true, JSON.stringify(ports));
  const xs = ports.map(([x]) => x).sort((a, b) => a - b);
  assert.ok(Math.abs(xs[0] - (hub.x + 16)) <= MAX_INTRUSION_PX, JSON.stringify({ xs, hub }));
  assert.ok(Math.abs(xs.at(-1) - (hub.x + hub.width - 16)) <= MAX_INTRUSION_PX, JSON.stringify({ xs, hub }));
  for (let index = 1; index < xs.length; index += 1) {
    assert.ok(xs[index] - xs[index - 1] + 0.001 >= FANOUT_MIN_SPACING);
  }
});

test('N>=3 bottom fanout overflows to adjacent sides below 28px spacing', () => {
  const { svg } = compileArchitectureSvg(bottomFanout(80, [180, 210, 240, 270]));
  const { hub, ports } = hubPorts(svg, 4);
  const bottom = ports.filter(point => onFace(point, hub, 'bottom'));
  const overflow = ports.filter(point => !onFace(point, hub, 'bottom')
    && (onFace(point, hub, 'left') || onFace(point, hub, 'right')));
  assert.ok(bottom.length >= 1, JSON.stringify(ports));
  assert.ok(overflow.length >= 1, JSON.stringify({ hub, ports }));
  assert.equal(bottom.length + overflow.length, ports.length, JSON.stringify({ hub, ports }));
});
