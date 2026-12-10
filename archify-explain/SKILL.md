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
node <archify-explain-root>/bin/archify-explain.mjs story interactive <choreography.json> <out.html> [--layout stepper|popover|rail]
```

The wrapper delegates unchanged to the installed core `archify` CLI. It never downloads or installs anything.

## Route the request

Use **`archify-explain`** when the reader needs to learn a system, concept, or causal sequence progressively (3–9 steps).

Use plain **`archify`** for static reference maps (whole topology at a glance, ERDs/trees with no sequence), multi-panel prose Explainer pages, video/GIF exports (`story svg|stage|video`), or topics that need only 1–2 steps with no progressive reveal.

Use **`archify-pr`** for branch/PR diff walkthroughs.

## Narrate transitions, not inventories

`archify-explain` covers not just what individual nodes do, but how **data, control, dependencies, or concepts flow and connect across steps**. This applies equally to ideas, mental models, logic chains, and processes (cause → effect, premise → conclusion, feedback loops) as to software architecture and codebases.

- Every step narrates a **transition**, not an inventory. Pair `trace` edges with `highlight` nodes so the reader sees which handoff or relationship activates (data, control, dependency, or conceptual cause → effect), not just isolated boxes.
- **Edge labels carry the verb.** Label every traced connection with the concrete handoff (`"validates JWT"`, `"enqueues job"`, `"causes"`, `"depends on"`) and name that handoff in the step `body` ("A sends X to B so C can…").
- Base `explanation` says what the node is and why it exists. `storyNotes[stepId]` says how it interacts with its neighbors **in this step** (what comes in, what goes out, and why that link matters now).

Read [`references/explain-workflow.md`](references/explain-workflow.md) for CLI forms, pacing, layouts, copy limits, and grounding.

## Workflow

1. Inspect the input: the user's brief, domain logic, or codebase. Do not invent code citations for non-code subjects.
2. Render or reuse a base native Archify HTML file:

   ```bash
   node <archify-explain-root>/bin/archify-explain.mjs finalize <type> <diagram.json> <out.html>
   ```

3. Author choreography or brief JSON with `steps`, `visible`, `highlight`, `trace`, node `explanation`, per-step `storyNotes`, and `layout`.
4. Compile the interactive walkthrough:

   ```bash
   node <archify-explain-root>/bin/archify-explain.mjs story interactive <choreography.json> <out.html> [--layout stepper|popover|rail]
   node <archify-explain-root>/bin/archify-explain.mjs story interactive <native.html> <brief.json> <out.html> [--layout stepper|popover|rail]
   ```

5. Treat `MISSING_EXPLANATION` stderr warnings as a quality gate. Resolve them before delivering: every highlighted node needs authored `explanation` and/or `storyNotes[stepId]`. Honor an explicit user layout choice.

## Grounding

- **Codebases / repos:** cite source files and lines when docs or code exist.
- **Ideas, concepts, mental models, logic:** ground in the user's brief and clear domain logic. Do not fabricate code references.
- **Incidents / workflows:** ground in the given timeline, runbook, or observed facts.

## Missing core Skill

If the wrapper exits with `archify-explain/core-skill-missing`, the core `archify` Skill is not installed or `ARCHIFY_BIN` is wrong. Report the diagnostic and the install command it suggests. Never run `npx skills add`, install, update, or uninstall the core Skill yourself unless the user explicitly asks.
