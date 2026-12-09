import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const workflowUrl = new URL('../../../.github/workflows/contributor-cards.yml', import.meta.url);

test('contributor-cards workflow is not registered on this fork', async () => {
  await assert.rejects(() => fs.readFile(workflowUrl, 'utf8'), { code: 'ENOENT' });
});
