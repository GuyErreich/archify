---
name: archify-explain
description: "Explain any subject step by step with progressive interactive Archify walkthroughs: ideas, concepts, mental models, logic, architecture, workflows, incidents, or codebases. Builds on story interactive: 3-9 revealed steps, highlighted nodes, traced connections, and per-step explanations. The format decides the skill, not whether the topic is code. Requires the companion archify core Skill. Use when the reader needs to learn a system, concept, or causal sequence progressively. Not for PR diffs (use archify-pr) or static reference maps, Explainer pages, or video/GIF exports (use archify)."
license: Apache-2.0
metadata:
  version: "3.3"
  author: tt-a1i
---

# Archify Explain

> **Prerequisite:** This Skill requires the core `archify` Skill. Install both together with `npx -y skills add tt-a1i/archify`.

Turn any subject that benefits from progressive reveal into a step-by-step interactive walkthrough. This Skill is **not code-only**. Use it for ideas, concepts, mental models, logic, architecture, workflows, incidents, or codebases. The format decides the skill: if the reader needs 3–9 steps that show how things connect, use `archify-explain`.

Every command goes through this Skill's wrapper, `bin/archify-explain.mjs`:

```bash
node <archify-explain-root>/bin/archify-explain.mjs story interactive <choreography.json> <out.html>
```

The wrapper delegates unchanged to the installed core `archify` CLI. It never downloads or installs anything. Compile with the default unified `'stage'` layout. Do not pass `--layout` and do not ask the reader to pick a layout. `stage` is the sole unified layout; `stepper`, `popover`, and `rail` are deprecated aliases the compiler still accepts for backward compatibility only.

## Route the request

Use **`archify-explain`** when the reader needs to learn a system, concept, or causal sequence progressively (3–9 steps).

Use plain **`archify`** for static reference maps (whole topology at a glance, ERDs/trees with no sequence), multi-panel prose Explainer pages, video/GIF exports (`story svg|stage|video`), or topics that need only 1–2 steps with no progressive reveal.

Use **`archify-pr`** for branch/PR diff walkthroughs.

Use **ArchifyDirector** when the walkthrough is architecture evolution, option comparison, or a multi-stage topology. Author `states.json`, compile with `archify director` through this wrapper, then bind Story. Do not ship two standalone HTML files. Follow [Director authoring](../archify/references/director-authoring.md).

## Narrate transitions, not inventories

`archify-explain` covers not just what individual nodes do, but how **data, control, dependencies, or concepts flow and connect across steps**. This applies equally to ideas, mental models, logic chains, and processes (cause → effect, premise → conclusion, feedback loops) as to software architecture and codebases.

- Every step narrates a **transition**, not an inventory. Pair `trace` edges with `highlight` nodes so the reader sees which handoff or relationship activates (data, control, dependency, or conceptual cause → effect), not just isolated boxes.
- **Edge labels carry the verb.** Label every traced connection with the concrete handoff (`"validates JWT"`, `"enqueues job"`, `"causes"`, `"depends on"`) and name that handoff in the step `body` ("A sends X to B so C can…").
- Base `explanation` says what the node is and why it exists. `storyNotes[stepId]` says how it interacts with its neighbors **in this step** (what comes in, what goes out, and why that link matters now). Use `body` for the step explanation. Never put `explanation` on a step. Keep `callouts` as the per-node badge map; the floating overlay field is `floatingCallout`.

Read [`references/explain-workflow.md`](references/explain-workflow.md) for CLI forms, the first-idea **STOP** gate, Director compile and Story binding, v2 JSON recipes, pacing, copy limits, overlays, and grounding.

## Workflow

1. **Route & ground the subject** — any topic (ideas, concepts, logic, workflows, incidents, codebases); cite files only when code exists; never invent sources for non-code topics. Route architecture evolution, option comparison, or multi-stage topology to ArchifyDirector (`states.json` + `archify director`). Default visual preset is `classic` and compile layout is `'stage'`. Honor an explicit style, theme, or layout already named in the prompt. Do not ask about `--layout` and do not guess a style.

2. **Hard Gate — First-idea proposal** — present a concise first-idea outline: proposed diagram type, key nodes and transitions, 3–7 step arc, and planned secondary overlays. Use the template in `references/explain-workflow.md`. Include this one-line reminder: visual identity (`S`), page layout Stage / Split / Dock (`L`), and light/dark theme (`T`) are live-switchable in the viewer toolbar once opened. **STOP** and **Wait for explicit approval**. Do not write the full choreography JSON and do not run `story interactive` until the user approves. Do not write `states.json` and do not run `director` until the user approves. Do not compile the HTML story until the user approves.

3. **Build the base diagram** — only after Hard Gate approval. Build or reuse a native Archify diagram. Edges carry verb labels. Every node has its own `explanation`. Omit `meta.visual_preset` for `classic` unless the prompt named `classic`, `signal-flow`, `blueprint`, or `editorial`.

   ```bash
   node <archify-explain-root>/bin/archify-explain.mjs finalize <type> <diagram.json> <out.html>
   ```

4. **Structure 3–7 steps (max 9)** — reveal progressively. Each step highlights 1–3 nodes and traces the active edges. End on a full-topology overview.

5. **Set per-step camera focus & card anchor** — set `camera` (`mode`: `auto` | `focus` | `overview`, optional `targets`, `zoom` 0.6–2.2, `padding`, `durationMs`) and `card.anchor` (`auto` | `top-right` | `bottom-left` | `top-left` | `bottom-right`) so the active flow stays in the clear safe zone. An explicit `card.anchor` is a preference; the unified stage can still flip it if it collides with highlighted nodes or overlays.

6. **Attach at most one secondary overlay** — pick from the overlay decision table: `code-diff`, `precedence`, `data`, `floatingCallout`, or none. `panel` XOR `floatingCallout`. Keep the final overview step clean with the explanation card only.

7. **Compile & pass the v2 gate** — only after Hard Gate approval. Compile with default unified `'stage'` layout unless the prompt already named a layout. Never ask about `--layout`. Require exit 0, zero `MISSING_EXPLANATION` warnings, copy within limits (`body` 1–2 sentences, ≤180 chars recommended / ≤240 schema max), and zero overlap with active nodes.

   ```bash
   node <archify-explain-root>/bin/archify-explain.mjs story interactive <choreography.json> <out.html>
   node <archify-explain-root>/bin/archify-explain.mjs story interactive <native.html> <brief.json> <out.html>
   ```

   Treat `MISSING_EXPLANATION` stderr warnings as a quality gate. Resolve them before delivering: every highlighted node needs authored `explanation` and/or `storyNotes[stepId]`. `trace.pulse` defaults to `true` when `trace.edges` is non-empty.

## Director path (evolution / options / stages)

Keep the Hard Gate. After approval, compile one ArchifyDirector Viewer, then bind Story. Details: [Director authoring](../archify/references/director-authoring.md).

1. **Author `states.json`** — 2–12 states, each with `diagram` or `file`. Two snapshots → `mode: "diff"` (`before` → `after`). Three or more named stages → `mode: "switch"`. One preset per `fromId>toId` pair.
2. **Compile Director** — `node <archify-explain-root>/bin/archify-explain.mjs director states.json <out.html>` (or `--before` / `--after`; flags `--mode`, `--quality`, `--repo-root`). Confirm `#archify-states-data`.
3. **Bind Story** — `step.state`, `step.switchOptions` (2–6 unique compiled ids), `step.transition` (one of six presets; not `from` / `shared`), `step.statePanels`.
4. **Frame** — `stepCamera.frame` (`tight` | `balanced` | `wide` | `overview`) and `keepInView` (node/frame ids, max 24). Cite ids only.
5. **Never Double-Chrome** — Story that uses `state` / `switchOptions` / `statePanels` owns the switcher. Do not add a second pill bar. Then compile `story interactive` against the Director HTML.

## Overlay decision table

| Overlay | When | Limits |
| --- | --- | --- |
| Explanation card | Every step | Step `body`: 1–2 sentences, ≤180 chars recommended / ≤240 schema max |
| `panel: code-diff` | A cited code change is the evidence for this hop | 6–10 lines (`kind`: `ctx` \| `add` \| `del`) |
| `panel: precedence` | Ranked rules, overrides, or who-wins | 2–5 ranked tiers with 1-word tags |
| `panel: data` | A compact payload, metric, or record | 3–6 rows |
| `floatingCallout` | Call out one active edge or node in the canvas | `heading` + `summary` + optional `routeLabel` + `chips` max 8 |
| None | Final overview, or the card already carries the hop | Explanation card only |

A step may include `panel` or `floatingCallout`, never both. Do not name the overlay `callout`; `callouts` remains the per-node badge map.

## Grounding

- **Codebases / repos:** cite source files and lines when docs or code exist.
- **Ideas, concepts, mental models, logic:** ground in the user's brief and clear domain logic. Do not fabricate code references.
- **Incidents / workflows:** ground in the given timeline, runbook, or observed facts.

## Missing core Skill

If the wrapper exits with `archify-explain/core-skill-missing`, the core `archify` Skill is not installed or `ARCHIFY_BIN` is wrong. Report the diagnostic and the install command it suggests. Never run `npx skills add`, install, update, or uninstall the core Skill yourself unless the user explicitly asks.
