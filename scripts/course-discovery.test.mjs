import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { courseMatches, catalogLanguages } from '../src/course-discovery.js';
import {
  messageKeys,
  normalizeCourseLanguage,
  normalizeUiLanguage,
  resolveCourseLanguage,
  translate,
} from '../src/i18n.js';
import {
  initialSetupProgress,
  parseSetupProgress,
} from '../src/setup-progress.js';
import { EditorSelection, EditorState } from '@codemirror/state';
import { indentUnit } from '@codemirror/language';
import {
  computeTooltipSpace,
  createIncompleteValidFor,
  createMessageBatcher,
  EDITOR_INDENT_UNIT,
  EDITOR_TAB_SIZE,
  indentWithSpaces,
  outdentWithSpaces,
  positionCompletionInfo,
  wrapLspCompletionSource,
} from '../src/editor-ux.js';
import {
  classifyTerminalLine,
  parseAnsiTokens,
  stripAnsi,
} from '../src/terminal-log.js';

const catalog = JSON.parse(
  readFileSync(new URL('../catalog/catalog.json', import.meta.url), 'utf8'),
);
const search = (query, language) =>
  catalog
    .filter((course) => courseMatches(course, query, language))
    .map(({ id }) => id);

test('challenge search discovers more projects and recognizes the grip alias', () => {
  assert.deepEqual(search('Build your own grip'), ['grep']);
  assert.deepEqual(search(' SHELL '), ['shell']);
  assert.deepEqual(search('Git'), ['git']);
  assert.deepEqual(search('Rust'), []);
});

test('language tracks keep challenge choices independent', () => {
  assert.deepEqual(search('', 'rust'), [
    'redis',
    'http-server',
    'grep',
    'shell',
    'git',
  ]);
  assert.deepEqual(search('', 'ada'), ['shell']);
  assert.deepEqual(search('grep', 'ada'), []);
  const languages = catalogLanguages(catalog);
  assert.equal(languages.filter(({ id }) => id === 'go').length, 1);
});

test('ui translations resolve English and Simplified Chinese with interpolation', () => {
  assert.equal(normalizeUiLanguage('zh-CN'), 'zh-CN');
  assert.equal(normalizeUiLanguage('unknown'), 'en');
  assert.equal(
    translate('en', 'editor.stageCounter', { current: 2, total: 8 }),
    'Stage 2 / 8',
  );
  assert.equal(
    translate('zh-CN', 'editor.stageCounter', { current: 2, total: 8 }),
    '第 2 / 8 关',
  );
  assert.equal(translate('zh-CN', 'settings.tabGeneral'), '通用');
  assert.equal(translate('zh-CN', 'settings.tabDownload'), '下载');
  assert.deepEqual(messageKeys('en'), messageKeys('zh-CN'));
});

test('course language follows the interface by default and keeps explicit overrides', () => {
  const preference = normalizeCourseLanguage(null);
  assert.equal(resolveCourseLanguage(preference, 'en'), 'en');
  assert.equal(resolveCourseLanguage(preference, 'zh-CN'), 'zh-CN');
  assert.equal(
    resolveCourseLanguage(normalizeCourseLanguage('en'), 'zh-CN'),
    'en',
  );
  assert.equal(
    resolveCourseLanguage(normalizeCourseLanguage('zh-CN'), 'en'),
    'zh-CN',
  );
});

test('setup progress parser advances steps cleanly from setup script output', () => {
  let state = initialSetupProgress();
  assert.equal(state.step, 0);
  state = parseSetupProgress(
    'Fetching build-your-own-sqlite at 0123456789ab over SSH…\n',
    state,
  );
  assert.equal(state.step, 0);
  assert.ok(state.percent >= 25);

  state = parseSetupProgress(
    'Fetching sqlite-tester at 89abcdef0123 over SSH…\n',
    state,
  );
  assert.equal(state.step, 1);
  assert.ok(state.percent >= 50);

  state = parseSetupProgress('Installing Go 1.27.4 in the workspace…\n', state);
  assert.equal(state.step, 2);
  assert.ok(state.percent >= 70);

  state = parseSetupProgress('sqlite-go workspace ready.\n', state);
  assert.equal(state.step, 2);
  state = parseSetupProgress(
    'Configuring go environment and language server…\n',
    state,
  );
  assert.equal(state.detailKey, 'setup.stepEnvironment');
  state = parseSetupProgress('go environment ready.\n', state);
  assert.equal(state.step, 3);
  assert.ok(state.percent >= 90);
  state = parseSetupProgress(
    'Preparing VS Code language support: golang.Go…\n',
    state,
  );
  assert.equal(state.detailKey, 'setup.stepVscode');
});

test('tooltip space and completion info positioning stay bounded inside the editor', () => {
  const { space, maxWidth, maxHeight } = computeTooltipSpace(
    { top: 90, left: 540, right: 1260, bottom: 720 },
    { width: 1280, height: 800 },
  );
  assert.deepEqual(space, { top: 98, left: 548, right: 1252, bottom: 712 });
  assert.ok(maxWidth <= 420 && maxWidth >= 200);
  assert.ok(maxHeight <= 240 && maxHeight >= 120);

  const wide = positionCompletionInfo(
    { textDirection: 0 },
    { top: 200, bottom: 340, left: 600, right: 820 },
    { top: 220, bottom: 242, left: 600, right: 820 },
    { top: 0, bottom: 600, left: 0, right: 500 },
    space,
    { offsetWidth: 220, offsetHeight: 140 },
  );
  assert.equal(wide.class, 'cm-completionInfo-right');
  assert.match(wide.style, /max-width: 340px/);
  assert.match(wide.style, /max-height: 220px/);

  const narrow = positionCompletionInfo(
    { textDirection: 0 },
    { top: 200, bottom: 340, left: 560, right: 860 },
    { top: 220, bottom: 242, left: 560, right: 860 },
    { top: 0, bottom: 400, left: 0, right: 400 },
    { top: 98, left: 548, right: 920, bottom: 712 },
    { offsetWidth: 300, offsetHeight: 140 },
  );
  assert.equal(narrow.class, 'cm-completionInfo-below');
  assert.match(narrow.style, /top: 144px/);
  assert.match(narrow.style, /max-height: 180px/);
});

test('incomplete LSP completions filter locally while matching and requery on miss', async () => {
  const validFor = createIncompleteValidFor(
    [{ label: 'println!' }, { label: 'print!' }, { label: 'format!' }],
    'p',
  );
  assert.equal(validFor('p'), true);
  assert.equal(validFor('pr'), true);
  assert.equal(validFor('pln'), true);
  assert.equal(validFor('pz'), false);
  assert.equal(validFor(''), false);
  assert.equal(validFor('pr.'), false);

  const wrapped = wrapLspCompletionSource(async () => ({
    from: 0,
    options: [{ label: 'println' }, { label: 'printf' }],
    validFor: undefined,
  }));
  const result = await wrapped({
    pos: 1,
    state: { sliceDoc: () => 'p' },
  });
  assert.equal(typeof result.validFor, 'function');
  assert.equal(result.validFor('pri'), true);
  assert.equal(result.validFor('xyz'), false);
});

test('LSP message batcher coalesces synchronous sends in strict FIFO order', async () => {
  const sent = [];
  let releaseFirst;
  const batcher = createMessageBatcher(
    (batch) =>
      new Promise((resolve) => {
        sent.push(batch);
        if (sent.length === 1) {
          releaseFirst = resolve;
        } else {
          resolve();
        }
      }),
  );

  batcher.send('cancel');
  batcher.send('didChange');
  batcher.send('completion');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(sent, [['cancel', 'didChange', 'completion']]);

  batcher.send('hover-1');
  batcher.send('hover-2');
  releaseFirst();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(sent, [
    ['cancel', 'didChange', 'completion'],
    ['hover-1', 'hover-2'],
  ]);

  batcher.close();
  batcher.send('after-close');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 2);
});

test('Tab and Shift-Tab adjust 4-space indentation without yielding focus', () => {
  const createEditor = (doc, selection) => {
    let state = EditorState.create({
      doc,
      selection,
      extensions: [
        EditorState.tabSize.of(EDITOR_TAB_SIZE),
        indentUnit.of(EDITOR_INDENT_UNIT),
      ],
    });
    return {
      get state() {
        return state;
      },
      dispatch(tr) {
        state = tr.state;
      },
    };
  };

  // Collapsed cursor at line start inserts 4 spaces
  const view1 = createEditor('foo', EditorSelection.cursor(0));
  assert.equal(indentWithSpaces(view1), true);
  assert.equal(view1.state.doc.toString(), '    foo');
  assert.equal(view1.state.selection.main.head, 4);

  // Collapsed cursor at column 2 aligns to the 4-space tab stop
  const view2 = createEditor('  foo', EditorSelection.cursor(2));
  assert.equal(indentWithSpaces(view2), true);
  assert.equal(view2.state.doc.toString(), '    foo');
  assert.equal(view2.state.selection.main.head, 4);

  // Multi-line selection indents selected lines by 4 spaces and skips trailing line at col 0
  const view3 = createEditor('a\nb\nc', EditorSelection.range(0, 4));
  assert.equal(indentWithSpaces(view3), true);
  assert.equal(view3.state.doc.toString(), '    a\n    b\nc');

  // Shift-Tab outdents selected lines by 4 spaces and returns true even at column 0
  assert.equal(outdentWithSpaces(view3), true);
  assert.equal(view3.state.doc.toString(), 'a\nb\nc');
  assert.equal(outdentWithSpaces(view3), true);
  assert.equal(view3.state.doc.toString(), 'a\nb\nc');

  // Shift-Tab snaps uneven indentation and literal tabs cleanly to 4-space stops
  const view4 = createEditor('      a\n\tb', EditorSelection.range(0, 10));
  assert.equal(outdentWithSpaces(view4), true);
  assert.equal(view4.state.doc.toString(), '    a\nb');
});

test('terminal log classifier partitions build, tester, program output, passes, and errors', () => {
  assert.equal(stripAnsi('\x1b[32mTest passed.\x1b[0m'), 'Test passed.');

  const build = classifyTerminalLine('Building tokenizer-tester…', {
    hasTestOutput: false,
  });
  assert.equal(build.section, 'build');
  assert.equal(build.kind, 'build');

  const stageHead = classifyTerminalLine(
    '[stage-1] Running tests for UTF-8 bytes',
    { hasTestOutput: false },
  );
  assert.equal(stageHead.section, 'test');
  assert.equal(stageHead.kind, 'stage-head');

  const cmd = classifyTerminalLine(
    '[stage-1] $ ./your_program.sh bytes text.txt',
    { hasTestOutput: true },
  );
  assert.equal(cmd.kind, 'command');

  const prog = classifyTerminalLine(
    '[your_program] [104, 105, 32, 240, 159, 145, 139]',
    { hasTestOutput: true },
  );
  assert.equal(prog.kind, 'program');
  assert.equal(prog.isProgram, true);
  assert.equal(prog.isError, false);

  const progErr = classifyTerminalLine(
    '[your_program] Traceback (most recent call last):',
    { hasTestOutput: true },
  );
  assert.equal(progErr.kind, 'program-error');
  assert.equal(progErr.isProgram, true);
  assert.equal(progErr.isError, true);

  const traceLine = classifyTerminalLine(
    '[your_program]   File "app/main.py", line 12, in main',
    { hasTestOutput: true, previousKind: 'program-error' },
  );
  assert.equal(traceLine.kind, 'program-error');
  assert.equal(traceLine.isError, true);

  const pass = classifyTerminalLine('[stage-1] wave-emoji passed', {
    hasTestOutput: true,
  });
  assert.equal(pass.kind, 'pass');

  const stagePass = classifyTerminalLine('[stage-1] Test passed.', {
    hasTestOutput: true,
  });
  assert.equal(stagePass.kind, 'stage-pass');

  const fail = classifyTerminalLine(
    '[stage-1] Expected "[104, 105]", received "[]"',
    { hasTestOutput: true },
  );
  assert.equal(fail.kind, 'error');
  assert.equal(fail.isError, true);

  const ansiStage = classifyTerminalLine(
    '\x1b[33m[stage-1] \x1b[0m\x1b[1;92mTest passed.\x1b[0m',
    { hasTestOutput: true },
  );
  assert.equal(ansiStage.hasAnsi, true);
  assert.equal(ansiStage.kind, 'stage-pass');

  const tokens = parseAnsiTokens(
    '\x1b[33m[stage-1]\x1b[0m \x1b[1;92mOK\x1b[0m \x1b[38;5;208m256\x1b[0m \x1b[38;2;10;20;30mrgb\x1b[0m',
  );
  assert.deepEqual(tokens[0], {
    content: '[stage-1]',
    classes: ['ansi-yellow-fg'],
    fgRgb: null,
    bgRgb: null,
  });
  assert.deepEqual(tokens[2], {
    content: 'OK',
    classes: ['ansi-bright-green-fg', 'ansi-bold'],
    fgRgb: null,
    bgRgb: null,
  });
  assert.equal(tokens[4].fgRgb, '255, 135, 0');
  assert.equal(tokens[6].fgRgb, '10, 20, 30');
});
