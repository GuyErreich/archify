import fs from 'node:fs';
import path from 'node:path';
import {
  extractQualityArgs,
  extractRepoRootArgs,
  rejectCliArgument,
} from '../bin/cli/runtime.mjs';
import { publishOutputAtomically } from '../renderers/shared/cli.mjs';
import { resolveOutputPath } from '../renderers/shared/output-path.mjs';
import {
  compileDirectorDocument,
  DIRECTOR_TYPES,
  pairDocument,
} from './compile-states.mjs';

function readJsonFile(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    rejectCliArgument(`Input could not be read: ${error.message}`, {
      code: 'director/input-read',
      subject: { input: filePath },
      evidence: { reason: error.message },
      supportedFixes: ['provide a readable JSON file'],
    });
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    rejectCliArgument(`Input JSON could not be parsed: ${error.message}`, {
      code: 'director/json-parse',
      subject: { input: filePath },
      evidence: { reason: error.message },
      supportedFixes: ['repair the JSON syntax and retry'],
    });
  }
}

function takeOption(args, index, name) {
  const arg = args[index];
  const prefix = `${name}=`;
  if (arg === name) {
    const value = args[index + 1];
    if (!value || value.startsWith('--')) {
      rejectCliArgument(`${name} requires a value.`, {
        code: 'cli/missing-option-value',
        subject: { option: name },
        supportedFixes: [`provide a path after ${name}`],
      });
    }
    return { value, consumed: 2 };
  }
  if (arg.startsWith(prefix)) {
    const value = arg.slice(prefix.length);
    if (!value) {
      rejectCliArgument(`${name} requires a value.`, {
        code: 'cli/missing-option-value',
        subject: { option: name },
      });
    }
    return { value, consumed: 1 };
  }
  return null;
}

function parseDirectorArgs(rawArgs) {
  const qualityArgs = extractQualityArgs(rawArgs);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const positional = [];
  let before;
  let after;
  let mode;
  const rest = repoArgs.rest;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    const beforeOpt = takeOption(rest, index, '--before');
    if (beforeOpt) {
      before = beforeOpt.value;
      index += beforeOpt.consumed - 1;
      continue;
    }
    const afterOpt = takeOption(rest, index, '--after');
    if (afterOpt) {
      after = afterOpt.value;
      index += afterOpt.consumed - 1;
      continue;
    }
    const modeOpt = takeOption(rest, index, '--mode');
    if (modeOpt) {
      mode = modeOpt.value;
      index += modeOpt.consumed - 1;
      continue;
    }
    if (arg.startsWith('--')) {
      rejectCliArgument(`Unknown director option "${arg}".`, {
        code: 'cli/unknown-option',
        subject: { option: arg },
        supportedFixes: ['remove the unknown option and retry'],
      });
    }
    positional.push(arg);
  }
  if (mode && mode !== 'diff' && mode !== 'switch') {
    rejectCliArgument('Director mode must be "diff" or "switch".', {
      code: 'director/invalid-mode',
      subject: { mode },
      supportedFixes: ['use --mode diff or --mode switch'],
    });
  }
  return {
    positional,
    before,
    after,
    mode,
    quality: qualityArgs.quality,
    repoRoot: repoArgs.repoRoot,
  };
}

function directorUsage() {
  rejectCliArgument(
    'Use: archify director <states.json> [output.html]\n'
    + '  or: archify director [type] --before <file> --after <file> [output.html]',
    {
      code: 'cli/invalid-arguments',
      supportedFixes: [
        'use: archify director <states.json> [output.html]',
        'use: archify director [type] --before <file> --after <file> [output.html]',
      ],
    },
  );
}

function buildDocument(options) {
  const { positional, before, after, mode } = options;
  const files = [...positional];
  let type;
  if (files[0] && DIRECTOR_TYPES.includes(files[0])) type = files.shift();
  if (before || after) {
    if (!before || !after) {
      rejectCliArgument('Director --before and --after must be used together.', {
        code: 'director/incomplete-pair',
        subject: { option: before ? '--after' : '--before' },
        supportedFixes: ['pass both --before <file> and --after <file>'],
      });
    }
    const output = files.find((item) => item.endsWith('.html')) || (files.length === 1 ? files[0] : undefined);
    const extra = files.filter((item) => item !== output);
    if (extra.length) directorUsage();
    const beforePath = path.resolve(before);
    const afterPath = path.resolve(after);
    return {
      document: pairDocument({
        before: readJsonFile(beforePath),
        after: readJsonFile(afterPath),
        beforePath,
        afterPath,
        mode: mode || 'diff',
        type,
      }),
      baseDir: path.dirname(beforePath),
      fallbackType: type,
      output,
      inputPaths: [beforePath, afterPath],
    };
  }
  const input = files[0];
  const output = files[1];
  if (!input || files.length > 2) directorUsage();
  const inputPath = path.resolve(input);
  return {
    document: readJsonFile(inputPath),
    baseDir: path.dirname(inputPath),
    fallbackType: type,
    output,
    inputPaths: [inputPath],
    mode,
  };
}

export async function commandDirector(args) {
  const options = parseDirectorArgs(args);
  const built = buildDocument(options);
  const { html } = await compileDirectorDocument(built.document, {
    baseDir: built.baseDir,
    fallbackType: built.fallbackType,
    mode: built.mode || options.mode,
    quality: options.quality,
    repoRoot: options.repoRoot,
  });
  const { outputPath } = resolveOutputPath({
    requestedOutput: built.output,
    authoredOutput: built.document?.output || built.document?.meta?.output,
    defaultOutput: 'director.html',
    inputPaths: built.inputPaths,
    cwd: process.cwd(),
  });
  publishOutputAtomically(outputPath, html);
  console.log(outputPath);
}
