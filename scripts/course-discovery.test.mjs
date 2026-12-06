import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { courseMatches, catalogLanguages } from '../src/course-discovery.js';
import {
  normalizeCourseLanguage,
  normalizeUiLanguage,
  resolveCourseLanguage,
  translate,
} from '../src/i18n.js';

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
