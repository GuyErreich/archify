# Explain workflow

Use this reference after routing to `archify-explain`. Every command runs through `bin/archify-explain.mjs`; it delegates unchanged to the core Skill. The walkthrough teaches a causal sequence. It is not a static inventory of boxes.

`archify-explain` is **not code-only**. It explains any subject that benefits from step-by-step progressive reveal: ideas, concepts, mental models, logic, architecture, workflows, incidents, or codebases. The format decides the skill, not whether the topic is code.

## Narrate transitions, not inventories

Cover how **data, control, dependencies, or concepts flow and connect across steps**, not only what each node is.

This rule applies equally to ideas, mental models, logic chains, and processes (cause → effect, premise → conclusion, feedback loops) as to software architecture and codebases.

- **Every step is a transition.** Pair `trace` edges with `highlight` nodes so the reader sees which handoff or relationship activates in that step (data, control, dependency, or conceptual cause → effect). Isolated highlighted boxes without a traced connection are an inventory, not an explanation.
- **Edge labels carry the verb.** Label every traced connection with the concrete handoff or relationship, for example `"validates JWT"`, `"enqueues job"`, `"causes"`, `"depends on"`. Name that handoff in the step `body`: "A sends X to B so C can…".
- **Split invariant vs step-local copy.** Node `explanation` is why the node exists (stable across the walkthrough). `storyNotes[stepId]` is how it interacts with its neighbors **in this step**: what comes in, what goes out, and why that link matters now.

## CLI

```sh
# Choreography JSON (inline diagram or path to native HTML / diagram JSON)
node <archify-explain-root>/bin/archify-explain.mjs story interactive <choreography.json> <out.html> [--layout stepper|popover|rail]

# Native Viewer HTML + brief JSON
node <archify-explain-root>/bin/archify-explain.mjs story interactive <native.html> <brief.json> <out.html> [--layout stepper|popover|rail]

# Render a base native diagram when no Viewer HTML exists yet
node <archify-explain-root>/bin/archify-explain.mjs finalize <type> <diagram.json> <out.html>
```

`--layout` on the command line overrides an authored `layout` on the choreography or brief. Valid values: `stepper`, `popover`, `rail`. Always honor an explicit user layout choice.

The wrapper never downloads or installs anything. If it exits with `archify-explain/core-skill-missing`, report that diagnostic and the suggested `npx -y skills add tt-a1i/archify --skill archify --global --copy --yes` command. Never auto-install.

## Choreography fields that matter

Interactive compile accepts a `story-choreography` document (`schema_version: 1`) with:

- `layout`: `stepper` (default when omitted), `popover`, or `rail`
- `views[]`: `{ id, type, diagram }` or `{ id, type, input }` pointing at native HTML or diagram JSON
- `steps[]`: `id`, `view`, `title`, `body`, `visible`, `highlight` (falls back to `focus`), `trace.edges`, optional per-step `storyNotes` map of `elementId → text`

Put invariant node `explanation` on the diagram nodes (architecture `components`, workflow `nodes`, lifecycle `states`, and the other native types that accept it). Per-step notes go on the step as `storyNotes: { "<nodeId>": "…" }` or on `elements.<id>.storyNotes.<stepId>`.

`trace.edges` must cite an authored edge `id` or a `from~to` key present in that view.

A `version: 2` brief with `scenes[].points[]` (`anchor`, optional `via` edge, `title`, `text` / `storyNote`) compiles against an existing native HTML file. Prefer choreography when you need explicit `visible`, `highlight`, and `trace` per step.

## Step pacing and progressive reveal

- Sweet spot: **3–7 steps**. Hard ceiling: **9 steps** (keys `1`–`9` jump to a step).
- Start small: **2–4 visible nodes**. Add **1–3 nodes or one causal hop** per step.
- Keep prior nodes visible so the canvas stays spatially continuous. Do not hide the path already walked.
- Highlight **1–3 nodes** per step, and trace the edges that fire in that step.
- Treat `MISSING_EXPLANATION` stderr warnings as a **quality gate**. The compiler warns when a highlighted node has neither `explanation` nor `storyNotes[stepId]`. Resolve every warning before delivering.

## Layout selection

| Layout | Use when | Typical length | Chrome |
| --- | --- | --- | --- |
| `stepper` (default) | Linear tutorials, onboarding, flows | 3–6 steps | Unobstructed wide canvas |
| `popover` | Canvas-first exploratory reading | any in range | Minimal chrome: floating pill + in-place popovers |
| `rail` | Chaptered or reference walkthroughs | 5–9 steps | Non-linear chapter jumping |

If the user names a layout, use that layout. Otherwise pick from the table.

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

1. Compile with the wrapper (`story interactive`) for the chosen layout.
2. Confirm exit status 0.
3. Confirm stderr has **zero** `MISSING_EXPLANATION` warnings.
4. Confirm every step traces at least one labeled edge (or an explicit first-step establish of the starting node, then traces from step 2).
5. Confirm copy stays inside the length and voice rules above.

If the core Skill is missing, stop. Report `archify-explain/core-skill-missing` and the suggested install command. Do not auto-install.
