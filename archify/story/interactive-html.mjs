import { STORY_LAYOUTS } from './interactive-plan.mjs';

const LAYOUTS = new Set(STORY_LAYOUTS);
const STORY_DATA_SCRIPT = /<script\b[^>]*\bid=["']archify-story-data["'][^>]*>[\s\S]*?<\/script>/i;
const HTML_ROOT = /<html\b([^>]*)>/i;

export function serializeStoryDocumentJson(document) {
  return JSON.stringify(document).replace(/[<>&\u2028\u2029]/g, (character) => (
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  ));
}

function storyDataScript(document) {
  return `<script type="application/json" id="archify-story-data">${serializeStoryDocumentJson(document)}</script>`;
}

function setRootLayout(html, layout) {
  const match = HTML_ROOT.exec(html);
  if (!match) return `<html data-story-layout="${layout}">${html}</html>`;
  let attrs = match[1] || '';
  attrs = attrs.replace(/\s*data-story-layout\s*=\s*(["']).*?\1/i, '');
  attrs = attrs.replace(/\s*data-story-layout\s*=\s*[^\s>]+/i, '');
  const rebuilt = attrs.trim()
    ? ` ${attrs.trim()} data-story-layout="${layout}"`
    : ` data-story-layout="${layout}"`;
  return `${html.slice(0, match.index)}<html${rebuilt}>${html.slice(match.index + match[0].length)}`;
}

export function buildInteractiveStoryHtml(nativeHtml, document) {
  if (typeof nativeHtml !== 'string' || !nativeHtml.trim()) {
    throw new Error('buildInteractiveStoryHtml needs the native Viewer HTML.');
  }
  if (!document || typeof document !== 'object') {
    throw new Error('buildInteractiveStoryHtml needs a compiled StoryDocument.');
  }
  const layout = LAYOUTS.has(document.layout) ? document.layout : 'stepper';
  const script = storyDataScript(document);
  let html = setRootLayout(nativeHtml, layout);
  if (STORY_DATA_SCRIPT.test(html)) {
    html = html.replace(STORY_DATA_SCRIPT, script);
  } else if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${script}\n</body>`);
  } else {
    html += `\n${script}\n`;
  }
  return html;
}
