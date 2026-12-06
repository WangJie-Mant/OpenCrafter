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
  assert.equal(state.step, 3);
  assert.ok(state.percent >= 90);
});
