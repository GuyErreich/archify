# Interactive Story authoring

Use this path when the user asks for a **Viewer HTML walkthrough** with companion panels, floating callouts, or camera framing. Compile with `story interactive`. Do not author `story-document` JSON; that payload is compiled output.

Read this file instead of `archify/story/interactive-plan.mjs` unless a diagnostic is still unactionable after a failed compile.

For `story scan|draft|attach` and `story validate|svg|stage|video`, follow [Story authoring](story-authoring.md). For multi-state Director HTML, follow [Director authoring](director-authoring.md) then bind Story here.

## 1. Choose the input

1. One native Viewer HTML plus a v2 brief → `story interactive <native.html> <brief.json> <out.html>`.
2. One or more views with v2 step fields → a `schema_version: 1` choreography JSON.
3. Director HTML walkthrough → choreography that cites the compiled HTML; bind `state` / `switchOptions` / `statePanels` per [Director authoring](director-authoring.md#5-bind-story-optional).

## 2. Compile

Replace `bin/archify.mjs` with the installed skill path. Run from the working directory that holds the JSON:

```bash
node bin/archify.mjs story interactive choreography.json walkthrough.html --json
node bin/archify.mjs story interactive native.html brief.json walkthrough.html --layout stage --json
```

Flags: `--layout stage|stepper|popover|rail`, `--repo-root <path>`, `--json`. Default `layout` is `stage`. `stepper`, `popover`, and `rail` remain accepted deprecated aliases and compile as `stage`. `--layout` overrides authored `layout`. Unknown values fail (`cli/unsupported-option` or `story/invalid-layout`).

Paths are 3-OS portable: forward slashes only, no `\`, no `C:`, no `..`, no trailing spaces.

Verify:

1. Exit 0 and the printed path exists.
2. The HTML contains `<script type="application/json" id="archify-story-data">`.
3. Repair from the CLI diagnostic `code` / `supportedFixes`. Do not hand-edit the compiled payload.

## 3. Write the choreography

Required: `schema_version: 1`, `views` (1–12), `steps` (1–16). Each step needs `title` (max 120) and `body` (max 240). Optional step `id` must match `^[a-zA-Z][a-zA-Z0-9_-]*$`.

Keep `body` as the step explanation. `callouts` stays the per-node badge map. Optional v2 step fields below.

```json
{
  "schema_version": 1,
  "title": "Gateway walkthrough",
  "views": [{ "id": "arch", "type": "architecture", "input": "gateway.json" }],
  "steps": [
    { "id": "intro", "view": "arch", "title": "Meet the gateway", "body": "Traffic enters through the gateway.", "focus": ["gateway"] }
  ]
}
```

A view takes native `.json` `input`, rendered `.html` `input`, or inline `diagram`. Step `view` defaults to the first view `id`.

## 4. `panel` (`code-diff` | `precedence` | `data`)

`panel.type` must be `code-diff`, `precedence`, or `data`. Every panel needs `title` (max 120). Optional `badge` max 24.

**`code-diff`:** required `lines` (1–12). Each line needs `kind` (`ctx` | `add` | `del`) and `text` (max 240); optional `num` ≥ 1. Optional `file` (max 240).

```json
{
  "type": "code-diff",
  "title": "dispatch.ts",
  "file": "src/dispatch.ts",
  "badge": "PR",
  "lines": [
    { "num": 10, "kind": "ctx", "text": "function dispatch(job) {" },
    { "num": 11, "kind": "del", "text": "  queue.push(job);" },
    { "num": 11, "kind": "add", "text": "  queue.enqueue(job);" }
  ]
}
```

**`precedence`:** required `items` (2–5). Each item needs `rank` and `label` (max 80); optional `detail` (max 160), `badge`, `tone` (max 32). Optional `subtitle` (max 160).

```json
{
  "type": "precedence",
  "title": "Who decides",
  "subtitle": "Highest rank wins",
  "items": [
    { "rank": 1, "label": "Explicit override", "detail": "CLI flag", "badge": "win", "tone": "accent" },
    { "rank": 2, "label": "Authored spec" }
  ]
}
```

**`data`:** required `rows` (1–6). Each row needs `key` (max 80) and `value` (max 160); optional `badge`, `tone`. Optional `subtitle`. Keep **≤ 4 rows** on mobile.

```json
{
  "type": "data",
  "title": "Request",
  "subtitle": "Inbound job",
  "rows": [
    { "key": "method", "value": "POST", "badge": "http", "tone": "accent" },
    { "key": "path", "value": "/jobs" }
  ]
}
```

## 5. `floatingCallout`

One edge or node callout. Required: `targetType` (`edge` | `node`), `targetId` (an id in that step's view), `heading` (max 80), `summary` (max 240). Optional: `routeLabel` (max 80), `chips` (≤ 8 strings, each max 32), `side` (`auto` | `right` | `left` | `top` | `bottom`). Unknown `targetId` fails (`story/broken-ref`).

```json
{
  "targetType": "edge",
  "targetId": "c_req",
  "heading": "Request path",
  "summary": "The browser posts a job through this edge.",
  "routeLabel": "POST /jobs",
  "chips": ["sync", "edge"],
  "side": "right"
}
```

```json
{
  "targetType": "node",
  "targetId": "gateway",
  "heading": "Front door",
  "summary": "TLS terminates here before routing.",
  "side": "auto"
}
```

## 6. `panel` vs `floatingCallout`

A step may include `panel` or `floatingCallout`, not both. Combining them fails (`story/overlay-conflict`). Use `statePanels` on Director steps when the companion panel must change with the option; that is still a panel overlay.

## 7. `camera`

Optional object. Allowed keys: `mode` (`auto` | `overview` | `focus`), `targets` (node or edge ids, max 24), `zoom` (clamped to 0.6–2.2; out-of-range values warn `CAMERA_ZOOM_CLAMPED`), `padding` (≥ 0), `durationMs` (≥ 0), `frame` (`tight` | `balanced` | `wide` | `overview`), `keepInView` (node or frame ids, max 24). `keepInView` without `frame` defaults `frame` to `balanced`.

Cite ids only. Pixel keys (`x`, `y`, `cx`, `cy`, `width`, `height`, `viewBox`, `pan`, `position`, `left`, `top`, `translate`) fail (`story/invalid-camera`). Unknown `targets` / `keepInView` ids fail (`story/broken-ref`).

```json
{ "mode": "focus", "targets": ["gateway", "c_req"], "zoom": 1.2 }
```

```json
{ "frame": "balanced", "keepInView": ["gateway"] }
```

## 8. `card.anchor`

Optional. `card.anchor` must be `auto`, `top-right`, `bottom-left`, `top-left`, or `bottom-right`.

```json
{ "anchor": "top-right" }
```

## 9. Other v2 step fields

- `trace.pulse` defaults to `true` when `trace.edges` is non-empty. Set `false` to disable.
- Director bindings (`state`, `switchOptions`, `transition`, `statePanels`, `camera.frame`, `camera.keepInView`) stay on [Director authoring](director-authoring.md#5-bind-story-optional). Leave `showGlobalSwitcher` false.

## 10. Delivery

Hand the compiled HTML. One sentence for the reader: what the walkthrough explains. Do not recap flags, hashes, or the compile command.
