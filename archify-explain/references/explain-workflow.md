# Explain workflow

Use this reference after routing to `archify-explain`. Every command runs through `bin/archify-explain.mjs`; it delegates unchanged to the core Skill. The walkthrough teaches a causal sequence. It is not a static inventory of boxes.

`archify-explain` is **not code-only**. It explains any subject that benefits from step-by-step progressive reveal: ideas, concepts, mental models, logic, architecture, workflows, incidents, or codebases. The format decides the skill, not whether the topic is code.

## Narrate transitions, not inventories

Cover how **data, control, dependencies, or concepts flow and connect across steps**, not only what each node is.

This rule applies equally to ideas, mental models, logic chains, and processes (cause → effect, premise → conclusion, feedback loops) as to software architecture and codebases.

- **Every step is a transition.** Pair `trace` edges with `highlight` nodes so the reader sees which handoff or relationship activates in that step (data, control, dependency, or conceptual cause → effect). Isolated highlighted boxes without a traced connection are an inventory, not an explanation.
- **Edge labels carry the verb.** Label every traced connection with the concrete handoff or relationship, for example `"validates JWT"`, `"enqueues job"`, `"causes"`, `"depends on"`. Name that handoff in the step `body`: "A sends X to B so C can…".
- **Split invariant vs step-local copy.** Node `explanation` is why the node exists (stable across the walkthrough). `storyNotes[stepId]` is how it interacts with its neighbors **in this step**: what comes in, what goes out, and why that link matters now. Step copy lives on `body`. Never put `explanation` on a step.

## CLI

```sh
# Choreography JSON (inline diagram or path to native HTML / diagram JSON)
node <archify-explain-root>/bin/archify-explain.mjs story interactive <choreography.json> <out.html>

# Native Viewer HTML + brief JSON
node <archify-explain-root>/bin/archify-explain.mjs story interactive <native.html> <brief.json> <out.html>

# Render a base native diagram when no Viewer HTML exists yet
node <archify-explain-root>/bin/archify-explain.mjs finalize <type> <diagram.json> <out.html>

# Architecture evolution / option comparison / multi-stage topology (ArchifyDirector)
node <archify-explain-root>/bin/archify-explain.mjs director states.json <out.html>
node <archify-explain-root>/bin/archify-explain.mjs director --before before.json --after after.json <out.html> --mode diff
node <archify-explain-root>/bin/archify-explain.mjs director architecture --before before.json --after after.json --quality showcase --repo-root <repo>
```

Compile with the default unified `'stage'` layout. Do not pass `--layout` and do not ask the reader to pick a layout. `stage` is the sole unified compile layout; `stepper`, `popover`, and `rail` are deprecated aliases the compiler still accepts for backward compatibility only.

Default visual preset is `classic`. Honor an explicit style, theme, or layout already named in the prompt. Do not guess a style and never ask about `--layout`.

Once the HTML story is open, the viewer toolbar can live-switch visual identity (`S`), page layout Stage / Split / Dock (`L`), and light/dark theme (`T`).

The wrapper never downloads or installs anything. If it exits with `archify-explain/core-skill-missing`, report that diagnostic and the suggested `npx -y skills add tt-a1i/archify --skill archify --global --copy --yes` command. Never auto-install.

## Hard Gate — First-idea proposal

Present a concise first-idea outline, then **STOP** and **Wait for explicit approval**. Do not write the full choreography JSON and do not run `story interactive` until the user approves. Do not write `states.json` and do not run `director` until the user approves.

### First-idea proposal template

```text
Diagram type: <architecture|workflow|sequence|dataflow|lifecycle|erd|class|tree|timeline|waterfall>
Key nodes: <id — one-line role; 4–8 nodes>
Key transitions: <from → to (verb label); the hops the story traces>
Step arc (3–7, max 9):
  1. <title> — <visible/highlight/trace>
  2. …
  N. See the whole path — overview, explanation card only
Planned overlays: <per step: none | panel:code-diff | panel:precedence | panel:data | floatingCallout>
Director: <none | diff: before→after | switch: id,id,…>
Live viewer controls: visual identity (S), page layout Stage/Split/Dock (L), and light/dark theme (T) are live-switchable in the toolbar once opened.
```

Keep the outline short. After explicit approval, omit `meta.visual_preset` unless the prompt named `classic`, `signal-flow`, `blueprint`, or `editorial`, then build the base diagram, author the full choreography, and compile. When Director is planned, author `states.json` and compile ArchifyDirector before Story.

## Director (evolution / options / stages)

Use this path when the walkthrough is **architecture evolution**, **option comparison**, or a **multi-stage topology**. Compile with `archify director` through this wrapper. Do not author two standalone HTML files and ask the reader to flip tabs. Follow [Director authoring](../../archify/references/director-authoring.md) (`archify/references/director-authoring.md`).

1. **Author `states.json`** — 2–12 states; each has `diagram` or `file` (`source` aliases `file`). Two snapshots → `mode: "diff"` (`before` → `after`). Three or more named stages → `mode: "switch"`. Override with `"mode"` or `--mode diff|switch`. State `id` matches `^[a-zA-Z][a-zA-Z0-9_-]*$`. Keep sibling JSON next to `states.json`. POSIX-relative paths only.
2. **One preset per pair** — every `fromId>toId` gets exactly one of `standard`, `insert-between`, `swap-in-place`, `expand-fanout`, `collapse-merge`, `instant`. Do not set both `transitions["a>b"]` and `states[b].transition` for the same pair.
3. **Compile** — run from the directory that holds the JSON. Confirm exit 0, the printed path exists, and the HTML contains `<script id="archify-states-data" type="application/json">`. `--before` and `--after` must be used together; they mint states `before` / `after`.
4. **Bind Story** — `step.state`, `step.switchOptions` (2–6 unique compiled ids), `step.transition` (preset string; not choreography `from` / `shared`), `step.statePanels` (compiled id → `code-diff` | `precedence` | `data`). Frame with `stepCamera.frame` (`tight` | `balanced` | `wide` | `overview`) and `keepInView` (node/frame ids, max 24). Cite ids only; pixel camera keys fail closed.
5. **Never Double-Chrome** — Story that uses `state` / `switchOptions` / `statePanels` owns the switcher. Do not add a second pill bar, Replay control, or badge toggle. Then compile `story interactive` against the Director HTML.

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

```json
{
  "id": "seeAfter",
  "title": "After the split",
  "body": "The load balancer sits on the HTTPS hop so the API no longer faces the client.",
  "state": "after",
  "switchOptions": ["before", "after"],
  "transition": "insert-between",
  "statePanels": {
    "after": { "type": "data", "title": "After", "rows": [{ "key": "hop", "value": "client to lb to api" }] }
  },
  "camera": { "frame": "balanced", "keepInView": ["client", "lb", "api"] }
}
```

Ordinary single-topology progressive reveal still uses one native diagram and `story interactive` without Director fields.

## Choreography fields that matter

Interactive compile accepts a `story-choreography` document (`schema_version: 1`) matching `archify/schemas/story-choreography.schema.json`:

- omit `layout`, or set `"layout": "stage"`; deprecated `stepper` / `popover` / `rail` compile as `stage`
- `views[]`: `{ id, type, diagram }` or `{ id, type, input }` pointing at native HTML or diagram JSON
- `callouts`: per-node badge map (`{ "<nodeId>": { "text": "NEW", "tone": "added" } }`). Not the floating overlay.
- `steps[]`: `id`, `view`, `title`, `body` (never `explanation` on a step), `visible`, `highlight` (falls back to `focus`), `trace` (`edges`, optional `pulse`), optional `storyNotes`, `camera`, `card`, `panel`, `floatingCallout`. On Director HTML also `step.state`, `step.switchOptions`, `step.transition` (preset string), `step.statePanels`, `stepCamera.frame`, `keepInView`.

Put invariant node `explanation` on the diagram nodes (architecture `components`, workflow `nodes`, lifecycle `states`, and the other native types that accept it). Per-step notes go on the step as `storyNotes: { "<nodeId>": "…" }` or on `elements.<id>.storyNotes.<stepId>`.

`trace.edges` must cite an authored edge `id` or a `from~to` key present in that view. `trace.pulse` defaults to `true` when `trace.edges` is non-empty.

A `version: 2` brief with `scenes[].points[]` (`anchor`, optional `via` edge, `title`, `text` / `storyNote`) compiles against an existing native HTML file. Prefer choreography when you need explicit `visible`, `highlight`, `trace`, `camera`, `card`, `panel`, or `floatingCallout` per step.

## v2 JSON recipes

Each recipe below is valid against `archify/schemas/story-choreography.schema.json`. Drop the step objects into `steps[]`. A step may include `panel` or `floatingCallout`, never both.

### `camera`

`mode` is `auto`, `focus`, or `overview`. Optional `targets` (node or edge ids), `zoom` (0.6–2.2; the compiler clamps outside that range), `padding`, and `durationMs`.

```json
{
  "camera": { "mode": "auto" }
}
```

```json
{
  "camera": {
    "mode": "focus",
    "targets": ["gateway", "c_req"],
    "zoom": 1.2,
    "padding": 32,
    "durationMs": 450
  }
}
```

```json
{
  "camera": {
    "mode": "overview",
    "padding": 24,
    "durationMs": 400
  }
}
```

### `card`

`card.anchor` parks the explanation card in a corner so the active flow stays in the clear safe zone. An explicit `card.anchor` is a preference; the unified stage can still flip it if it collides with highlighted nodes or overlays.

```json
{
  "card": { "anchor": "auto" }
}
```

```json
{
  "card": { "anchor": "top-right" }
}
```

Valid `anchor` values: `auto`, `top-right`, `bottom-left`, `top-left`, `bottom-right`.

### `panel` (`type: "code-diff"`)

Author 6–10 lines for a readable hop. Schema cap is 1–12. Each line needs `kind` (`ctx` | `add` | `del`) and `text`; `num` is optional.

```json
{
  "panel": {
    "type": "code-diff",
    "title": "dispatch.ts",
    "file": "src/dispatch.ts",
    "badge": "PR",
    "lines": [
      { "num": 10, "kind": "ctx", "text": "function dispatch(job) {" },
      { "num": 11, "kind": "ctx", "text": "  if (!job) return;" },
      { "num": 12, "kind": "del", "text": "  queue.push(job);" },
      { "num": 12, "kind": "add", "text": "  queue.enqueue(job);" },
      { "num": 13, "kind": "add", "text": "  metrics.inc('enqueue');" },
      { "num": 14, "kind": "ctx", "text": "  return job.id;" },
      { "num": 15, "kind": "ctx", "text": "}" }
    ]
  }
}
```

### `panel` (`type: "precedence"`)

2–5 ranked tiers. Put a 1-word tag on `badge` when the rank needs a chip.

```json
{
  "panel": {
    "type": "precedence",
    "title": "Who decides",
    "subtitle": "Highest rank wins",
    "items": [
      { "rank": 1, "label": "Explicit override", "detail": "CLI flag", "badge": "win", "tone": "accent" },
      { "rank": 2, "label": "Authored spec", "badge": "spec" },
      { "rank": 3, "label": "Default stage", "badge": "base" }
    ]
  }
}
```

### `panel` (`type: "data"`)

Author 3–6 rows. Schema cap is 1–6. Each row needs `key` and `value`.

```json
{
  "panel": {
    "type": "data",
    "title": "Request",
    "subtitle": "Inbound job",
    "rows": [
      { "key": "method", "value": "POST", "badge": "http", "tone": "accent" },
      { "key": "path", "value": "/jobs" },
      { "key": "queue", "value": "jobs.inbound" },
      { "key": "timeout", "value": "5s" }
    ]
  }
}
```

### `floatingCallout` (`targetType: "edge"`)

Required: `targetType`, `targetId`, `heading`, `summary`. Optional: `routeLabel`, `chips` (max 8), `side` (`auto` | `right` | `left` | `top` | `bottom`).

```json
{
  "floatingCallout": {
    "targetType": "edge",
    "targetId": "c_req",
    "heading": "Request path",
    "summary": "The browser posts a job through this edge.",
    "routeLabel": "POST /jobs",
    "chips": ["sync", "edge"],
    "side": "right"
  }
}
```

### `floatingCallout` (`targetType: "node"`)

```json
{
  "floatingCallout": {
    "targetType": "node",
    "targetId": "gateway",
    "heading": "Front door",
    "summary": "TLS terminates here before routing.",
    "side": "auto"
  }
}
```

### `trace` with `pulse: true`

`pulse` defaults to `true` when `edges` is non-empty. Set it only to opt out (`false`) or to make the default explicit.

```json
{
  "trace": {
    "edges": ["c_req"],
    "pulse": true
  }
}
```

### Full copy-paste choreography

One complete `schema_version: 1` document. Step 2 uses `floatingCallout`; step 3 uses `panel`. The overview step keeps the explanation card only.

```json
{
  "schema_version": 1,
  "kind": "story-choreography",
  "id": "gatewayWalkthrough",
  "title": "How a job reaches the worker",
  "layout": "stage",
  "views": [
    {
      "id": "arch",
      "type": "architecture",
      "diagram": {
        "schema_version": 1,
        "diagram_type": "architecture",
        "meta": {
          "title": "Gateway path",
          "output": "gateway-path.html",
          "quality_profile": "standard"
        },
        "components": [
          {
            "id": "client",
            "type": "frontend",
            "label": "Client",
            "sublabel": "browser",
            "explanation": "The browser is the caller. It posts a job so the gateway can accept work. It does not talk to the queue directly.",
            "pos": [40, 48],
            "size": [140, 64]
          },
          {
            "id": "gateway",
            "type": "backend",
            "label": "Gateway",
            "sublabel": "edge",
            "explanation": "The gateway terminates TLS and routes inbound jobs. It is the only public entry; later hops never see the browser.",
            "pos": [240, 48],
            "size": [150, 64]
          },
          {
            "id": "queue",
            "type": "messagebus",
            "label": "Queue",
            "sublabel": "jobs.inbound",
            "explanation": "The queue buffers accepted jobs so the worker can drain them later. It decouples accepting a request from finishing the work.",
            "pos": [460, 48],
            "size": [150, 64]
          },
          {
            "id": "worker",
            "type": "backend",
            "label": "Worker",
            "sublabel": "consumer",
            "explanation": "The worker drains the queue and does the job. It never accepts public HTTP; it only runs because the queue handed it work.",
            "pos": [680, 48],
            "size": [150, 64]
          }
        ],
        "connections": [
          { "id": "c_req", "from": "client", "to": "gateway", "label": "posts job" },
          { "id": "c_enq", "from": "gateway", "to": "queue", "label": "enqueues job" },
          { "id": "c_drain", "from": "queue", "to": "worker", "label": "drains job" }
        ]
      }
    }
  ],
  "steps": [
    {
      "id": "meetGateway",
      "view": "arch",
      "title": "Meet the gateway",
      "body": "Name the public entry so later hops have a front door to follow.",
      "visible": ["client", "gateway"],
      "highlight": ["gateway"],
      "camera": { "mode": "auto" },
      "card": { "anchor": "auto" },
      "storyNotes": {
        "gateway": "This step only names the gateway. No job has been posted yet, so the later enqueue has not started."
      }
    },
    {
      "id": "postJob",
      "view": "arch",
      "title": "Post the job",
      "body": "The browser posts a job to the gateway so the edge can accept public work.",
      "visible": ["client", "gateway"],
      "highlight": ["client", "gateway"],
      "camera": { "mode": "focus", "targets": ["client", "gateway", "c_req"], "zoom": 1.2, "padding": 32, "durationMs": 450 },
      "card": { "anchor": "top-right" },
      "trace": { "edges": ["c_req"], "pulse": true },
      "floatingCallout": {
        "targetType": "edge",
        "targetId": "c_req",
        "heading": "Request path",
        "summary": "The browser posts a job through this edge.",
        "routeLabel": "POST /jobs",
        "chips": ["sync", "edge"],
        "side": "auto"
      },
      "storyNotes": {
        "client": "The browser sends the job on this hop. That outbound post is the only way work enters the system.",
        "gateway": "The post arrives here. The gateway still has not enqueued; it only accepted the public call."
      }
    },
    {
      "id": "enqueueJob",
      "view": "arch",
      "title": "Enqueue the job",
      "body": "The gateway enqueues the job so the worker can drain it without holding the HTTP call.",
      "visible": ["client", "gateway", "queue"],
      "highlight": ["gateway", "queue"],
      "camera": { "mode": "focus", "targets": ["gateway", "queue"], "zoom": 1.15, "durationMs": 400 },
      "card": { "anchor": "top-right" },
      "trace": { "edges": ["c_enq"], "pulse": true },
      "panel": {
        "type": "code-diff",
        "title": "dispatch.ts",
        "file": "src/dispatch.ts",
        "badge": "PR",
        "lines": [
          { "num": 10, "kind": "ctx", "text": "function dispatch(job) {" },
          { "num": 11, "kind": "ctx", "text": "  if (!job) return;" },
          { "num": 12, "kind": "del", "text": "  queue.push(job);" },
          { "num": 12, "kind": "add", "text": "  queue.enqueue(job);" },
          { "num": 13, "kind": "add", "text": "  metrics.inc('enqueue');" },
          { "num": 14, "kind": "ctx", "text": "  return job.id;" },
          { "num": 15, "kind": "ctx", "text": "}" }
        ]
      },
      "storyNotes": {
        "gateway": "Accepted work leaves as an enqueue. The HTTP caller no longer waits on the worker.",
        "queue": "The job lands on jobs.inbound. The worker has not started; it will drain this buffer next."
      }
    },
    {
      "id": "drainJob",
      "view": "arch",
      "title": "Drain the queue",
      "body": "The queue hands the job to the worker so the consumer can finish the work offline.",
      "visible": ["client", "gateway", "queue", "worker"],
      "highlight": ["queue", "worker"],
      "camera": { "mode": "focus", "targets": ["queue", "worker"], "zoom": 1.1 },
      "card": { "anchor": "top-left" },
      "trace": { "edges": ["c_drain"], "pulse": true },
      "panel": {
        "type": "data",
        "title": "Job",
        "subtitle": "Queued payload",
        "rows": [
          { "key": "queue", "value": "jobs.inbound" },
          { "key": "method", "value": "POST", "badge": "http" },
          { "key": "path", "value": "/jobs" },
          { "key": "timeout", "value": "5s" }
        ]
      },
      "storyNotes": {
        "queue": "The buffer yields the job. This outbound drain is the only way the worker receives work.",
        "worker": "The job arrives from the queue. The worker never accepted the original HTTP post."
      }
    },
    {
      "id": "seeWholePath",
      "view": "arch",
      "title": "See the whole path",
      "body": "The client posts, the gateway enqueues, and the worker drains, so accept and finish stay decoupled.",
      "visible": ["client", "gateway", "queue", "worker"],
      "highlight": ["client", "gateway", "queue", "worker"],
      "camera": { "mode": "overview", "padding": 24, "durationMs": 400 },
      "card": { "anchor": "bottom-right" },
      "storyNotes": {
        "gateway": "In the full topology the gateway still only accepts and enqueues. It never drains.",
        "worker": "In the full topology the worker still only drains. Public HTTP never reaches it."
      }
    }
  ]
}
```

Use `panel: precedence` on a hop that ranks rules instead of showing a payload. Do not add `panel` or `floatingCallout` to the final overview step.

## Step pacing and progressive reveal

- Sweet spot: **3–7 steps**. Hard ceiling: **9 steps** (keys `1`–`9` jump to a step).
- Start small: **2–4 visible nodes**. Add **1–3 nodes or one causal hop** per step.
- Keep prior nodes visible so the canvas stays spatially continuous. Do not hide the path already walked.
- Highlight **1–3 nodes** per step, and trace the edges that fire in that step. End on a full-topology overview.
- Treat `MISSING_EXPLANATION` stderr warnings as a **quality gate**. The compiler warns when a highlighted node has neither `explanation` nor `storyNotes[stepId]`. Resolve every warning before delivering.

## Clutter cap

A step may include `panel` or `floatingCallout`, never both. The explanation card is present on every step. Keep the final overview step clean: explanation card only, no secondary overlay.

Pick the overlay from the table in `SKILL.md`. Prefer none when the step `body` already names the hop.

## Copy (plain text only)

The Viewer renders these strings with `textContent`. Do not put Markdown, HTML, or emphasis markers in titles, bodies, explanations, or story notes.

| Field | Job | Length | Voice |
| --- | --- | --- | --- |
| Step `title` | Name the transition | ≤ 5 words, active verb phrase | "Trip the breaker", not "The Open State" |
| Step `body` | Explain *why* this hop happens | 1–2 sentences, ≤ 180 characters (schema cap 240) | "A sends X to B so C can…" |
| Node `explanation` | Invariant "why it exists" | 150–450 characters (hard cap 1200) | Active voice. Do not repeat the node label/sublabel or dump file paths. |
| `storyNotes[stepId]` | What it does *in this step* | 80–240 characters (hard cap 2000) | Add only when the step is specific or the node is revisited. Cover inbound/outbound handoff. |

Bottom-line first. No filler such as "This component is responsible for…".

## Grounding by subject

**Codebases and repositories.** Cite source files and line ranges when the explanation claims a behavior that lives in code or docs. Pin revision when the diagram already carries `meta.repository`. Do not invent paths.

**Ideas, concepts, mental models, and logic.** Ground in the user's brief and clear domain logic (definitions, premises, causal rules). Do not fabricate file paths, function names, or line numbers to look like a codebase walkthrough.

**Incidents and workflows.** Ground in the given timeline, runbook, ticket, or observed facts. Name the actual signal, owner, and next hop. Do not invent telemetry or services that were not in the brief.

## Quality gate before delivery

0. Confirm the first-idea Hard Gate received explicit approval. Do not compile without it.
1. Compile with the wrapper (`story interactive`) using default unified `'stage'` layout. Do not pass `--layout`. For Director, compile `director` first, then `story interactive` against that HTML.
2. Confirm exit status 0.
3. Confirm stderr has **zero** `MISSING_EXPLANATION` warnings.
4. Confirm every step traces at least one labeled edge (or an explicit first-step establish of the starting node, then traces from step 2).
5. Confirm copy stays inside the length and voice rules above.
6. Confirm `camera` and `card.anchor` leave the active nodes in the clear safe zone, with zero overlap against the explanation card, panel, or `floatingCallout`. On Director HTML, confirm `stepCamera.frame` and `keepInView` cite ids only.
7. Confirm each step has at most one secondary overlay (`panel` XOR `floatingCallout`), and the final overview step has none.
8. If Director: confirm `#archify-states-data`, one preset per pair, Story bindings (`step.state`, `step.switchOptions`, `step.transition`, `step.statePanels`), and Never Double-Chrome.

If the core Skill is missing, stop. Report `archify-explain/core-skill-missing` and the suggested install command. Do not auto-install.
