# Director authoring

Use this path when the user asks for **multi-state architecture evolution**, **option comparison**, or a **before/after diff**. Compile with `archify director`. Do not author two standalone HTML files and ask the reader to flip tabs.

Read this file instead of `viewer/director.js` or `archify/director/` unless a diagnostic is still unactionable after a failed compile.

## 1. Choose the mode

1. Two snapshots of one change (insert a load balancer, retire a cache) → `mode: "diff"` (the compiler default when there are exactly two states).
2. Three or more living options, or a named evolution (`monolith` → `cache-queue` → `edge`) → `mode: "switch"` (the compiler default when there are three or more states).
3. Override with `"mode"` on `states.json` or `--mode diff|switch`.
4. Keep 2–12 states. State `id` must match `^[a-zA-Z][a-zA-Z0-9_-]*$`.

## 2. Write `states.json` (authoring input)

This file is **not** `schemas/states.schema.json`. That schema is the compiled `#archify-states-data` payload. Do not author `viewBox`, sampled edge `points`, or per-state node boxes.

Required:

| Field | Rule |
|---|---|
| `states` | Array of 2–12 objects |
| `states[].id` | Unique identifier |
| `states[].diagram` **or** `states[].file` (`source` is an alias of `file`) | One native diagram JSON object, or a POSIX-relative path resolved from the `states.json` directory |

Optional document fields: `title`, `mode` (`diff` \| `switch`), `defaultState` (must be a state `id`; default is the first state), `output` / `meta.output` (portable POSIX-relative `.html` path), `transitions` (pair presets, see §3).

Optional per-state fields: `label` (default `id`, max 80; 1–3 words for switcher/pills), `summary` / `tradeoffs` (max 400), `metrics` (string or number values), `transition` (incoming preset only — applies to `*>thisId`), `type` (native diagram type when the diagram omits `diagram_type`).

Supported diagram types: `architecture`, `workflow`, `sequence`, `dataflow`, `lifecycle`, `erd`, `tree`, `class`, `timeline`, `waterfall`.

Paths are 3-OS portable: forward slashes only, no `\\`, no `C:`, no `..`, no trailing spaces. Keep sibling JSON next to `states.json`.

```json
{
  "title": "Checkout evolution",
  "mode": "diff",
  "defaultState": "before",
  "output": "evolution.html",
  "transitions": { "before>after": "insert-between" },
  "states": [
    { "id": "before", "label": "Before", "file": "before.json" },
    { "id": "after", "label": "After", "file": "after.json", "summary": "LB sits on the HTTPS hop." }
  ]
}
```

Stable element `id`s across states are how the compiler matches nodes and edges. Changing an id is a remove+add, not a move.

## 3. One preset per pair

Every directed pair `fromId>toId` gets exactly one of six presets. Do not set both `transitions["a>b"]` and `states[b].transition` for the same pair: the pair key wins, and the extra field is noise.

Resolution order in `resolveTransitionPreset`:

1. `transitions["from>to"]` — string or `{ "preset": "…" }`
2. Destination `states[].transition` (incoming `*>id` only; it does not leak to outgoing `id>*`)
3. Structural inference (`instant` is never inferred)

| Preset | Use when | Inferred when |
|---|---|---|
| `standard` | Ordinary FLIP morph (850 ms) | Default after the other detectors miss |
| `insert-between` | A new node splits an existing edge (`client→api` becomes `client→lb→api`) | An added node sits on a previous `from→to` hop |
| `swap-in-place` | A new node occupies a removed node's slot | An added box overlaps or sits within 8 px of a removed box |
| `expand-fanout` | One source grows two or more new targets | Net added nodes ≥ 2 and they share a `from` |
| `collapse-merge` | Two or more nodes fold into one hop | Net removed nodes ≥ 2 and they shared a `from` or `to` |
| `instant` | Snap with no tween | **Explicit only** — author it, or Still / `prefers-reduced-motion` will snap anyway |

Leave inference alone unless the user names a preset or the motion reads wrong. `standard` is the honest default.

## 4. Compile

Replace `bin/archify.mjs` with the installed skill path. Run from the working directory that holds the JSON:

```bash
node bin/archify.mjs director states.json evolution.html --quality showcase
node bin/archify.mjs director --before before.json --after after.json diff.html --mode diff
node bin/archify.mjs director architecture --before before.json --after after.json --quality standard
```

Flags: `--mode diff|switch`, `--quality standard|showcase`, `--repo-root <path>`. Output defaults to `director.html` when omitted. `--before` and `--after` must be used together; they mint states `before` / `after` with labels `Before` / `After`.

Verify:

1. Exit 0 and the printed path exists.
2. The HTML contains `<script id="archify-states-data" type="application/json">`.
3. `node bin/archify.mjs doctor` reports `[ok] Director compiler`.
4. Open the HTML: `D` cycles forward, `[` / `]` step, `?state=<id>` selects the opening state. Diff shows `+` / `~` / `−` badges; switch does not.

Repair from the CLI diagnostic `code` / `supportedFixes`. Do not hand-edit the compiled payload.

## 5. Bind Story (optional)

After compile, attach a walkthrough with `story interactive` (or `story validate` / `stage` / `video` on a choreography that cites the compiled HTML). Follow [Interactive Story authoring](interactive-story-authoring.md) for `panel`, `floatingCallout`, `camera`, and `card.anchor`. Director fields on a step:

| Field | Contract |
|---|---|
| `state` | One compiled state `id` |
| `switchOptions` | 2–6 **unique** compiled state ids (in-story pills) |
| `transition` | One of the six presets (string). Distinct from choreography `step.transition.from` / `shared` |
| `statePanels` | Map of compiled state `id` → `code-diff` \| `precedence` \| `data` panel |
| `camera.frame` | `tight` \| `balanced` \| `wide` \| `overview` |
| `camera.keepInView` | Node or frame ids, max 24. Defaults `frame` to `balanced` |

Cite ids only. Pixel camera keys (`x`, `y`, `cx`, `cy`, `width`, `height`, `viewBox`, `pan`, `position`, `left`, `top`, `translate`) are rejected. Unknown state / keepInView ids fail closed (`story/unknown-state`, `story/broken-ref`).

`keepInView` holds those boxes in the live Stage / Split / Dock safe area while `frame` sets zoom: `tight` close crop, `balanced` default, `wide` looser, `overview` the union viewBox.

### Never Double-Chrome

Story that uses `state` / `switchOptions` / `statePanels` **owns** the switcher. The Viewer global frosted switcher stays hidden unless the choreography sets `"showGlobalSwitcher": true`. Do not add a second pill bar, Replay control, or badge toggle. In-story pills come from `switchOptions`; Replay lives on the story card (`↻ Replay`). `D` / `[` / `]` stay on the global switcher, so they are silent while Story owns chrome.

## 6. Mobile and Live checklist

1. State `label`s are 1–3 words (`Before`, `Add cache`, `Edge`).
2. `data` panels keep **≤ 4 rows** on mobile (schema allows 6; four stays inside the dock).
3. Precedence lists stay short (2–5 items). Code-diff stays ≤ 12 lines.
4. Below 640 px the canvas SVG legend hides and the legend **bar** sits under the canvas; it must not overlap the zoom dock. Tap targets stay ≥ 44 px. The `[D]` hint is desktop-only.
5. Live pulses run only on the **active** state's edges. Inactive extras stay `data-director-hidden` with paused overlays.
6. `data-motion="still"` and `prefers-reduced-motion: reduce` snap instantly (zero Director rAF), including Story `goTo`.

## 7. Delivery

Hand the compiled HTML (and Story HTML if attached). One sentence for the reader: which state opens, and whether this is a diff or a switch. Do not recap presets, hashes, or the compile command.
