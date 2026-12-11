import { validateSchema } from '../renderers/shared/validator.mjs';
import { TRANSITION_PRESETS, isTransitionPreset } from './match-elements.mjs';

export const CAMERA_FRAMES = Object.freeze(['tight', 'balanced', 'wide', 'overview']);
const CAMERA_FRAME_SET = new Set(CAMERA_FRAMES);
const STATES_SCRIPT = /<script\b[^>]*\bid=["']archify-states-data["'][^>]*>([\s\S]*?)<\/script>/i;

export function isCameraFrame(value) {
  return CAMERA_FRAME_SET.has(value);
}

export function readDirectorPayload(html) {
  if (typeof html !== 'string' || !html) return null;
  const match = STATES_SCRIPT.exec(html);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch (error) {
    const failure = new Error(`#archify-states-data is not valid JSON: ${error.message}`);
    failure.code = 'director/invalid-payload';
    throw failure;
  }
}

export function directorStateIds(payload) {
  return new Set((payload?.states || []).map((state) => state?.id).filter(Boolean));
}

export function unionNodeFrameIds(payload) {
  const ids = new Set();
  for (const state of payload?.states || []) {
    for (const id of Object.keys(state.nodes || {})) ids.add(id);
    for (const [key, frame] of Object.entries(state.frames || {})) {
      ids.add(key);
      if (frame?.id) ids.add(frame.id);
      if (frame?.label) ids.add(frame.label);
    }
  }
  return ids;
}

export function validateDirectorPayload(payload) {
  validateSchema('states', payload);
}

export function storyUsesDirectorStates(steps) {
  return (steps || []).some((step) => step.state || step.switchOptions || step.statePanels);
}

export function validateStoryDirector(steps, payload, fail) {
  if (!storyUsesDirectorStates(steps)) return;
  if (!payload) {
    fail('story/missing-states', 'Story director fields require compiled director states.', {
      stage: 'compile',
      supportedFixes: [
        'compile two or more views with archify director, or embed #archify-states-data in the native HTML',
      ],
    });
  }
  const stateIds = directorStateIds(payload);
  const check = (step, id, option) => {
    if (stateIds.has(id)) return;
    fail('story/unknown-state', `Step "${step.id}" ${option} "${id}" is not a compiled director state.`, {
      subject: { step: step.id, state: id, option },
      supportedFixes: ['cite a state id from the compiled #archify-states-data payload'],
    });
  };
  for (const step of steps) {
    if (step.state) check(step, step.state, 'state');
    for (const id of step.switchOptions || []) check(step, id, 'switchOptions');
    for (const id of Object.keys(step.statePanels || {})) check(step, id, 'statePanels');
  }
}

export { TRANSITION_PRESETS, isTransitionPreset };
