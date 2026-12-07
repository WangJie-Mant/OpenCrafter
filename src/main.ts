import { Channel, invoke } from '@tauri-apps/api/core';
import { basicSetup, EditorView } from 'codemirror';
import { autocompletion } from '@codemirror/autocomplete';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { keymap, tooltips } from '@codemirror/view';
import {
  defaultHighlightStyle,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import {
  createCourseManager,
  type DownloadCallbacks,
  type RelocateRequest,
} from './course-manager.ts';
import { createLanguageTools } from './editor-lsp.ts';
import {
  createEditorTooltipSpace,
  EDITOR_INDENT_UNIT,
  EDITOR_TAB_SIZE,
  indentWithSpaces,
  outdentWithSpaces,
  positionCompletionInfo,
} from './editor-ux.ts';
import {
  normalizeCourseLanguage,
  normalizeUiLanguage,
  resolveCourseLanguage,
  translate,
} from './i18n.ts';
import { createSettingsDialog } from './settings-dialog.ts';
import { createSetupProgressView } from './setup-progress.ts';
import { createTerminalLogView } from './terminal-log.ts';
import type {
  Course,
  CourseCatalogResponse,
  CourseLanguage,
  CourseLanguagePreference,
  CourseStage,
  CourseTrack,
  DocumentTranslationSelection,
  DownloadMethod,
  LspStatus,
  ResolvedTheme,
  StageContent,
  TestRunResult,
  ThemePreference,
  TranslatorFn,
  UiLanguage,
  UpstreamSearchResponse,
  WorkspaceOption,
  WorkspaceStatus,
} from './types.ts';
import './style.css';

const STORAGE = {
  profile: 'opencrafter-profile',
  sidebar: 'opencrafter-sidebar',
  outputOpen: 'opencrafter-output-open',
  outputHeight: 'opencrafter-output-height',
  splitRatio: 'opencrafter-split-ratio',
  uiLanguage: 'opencrafter-ui-language',
  courseLanguage: 'opencrafter-course-language',
  theme: 'opencrafter-theme',
  downloadMethod: 'opencrafter-download-method',
};

const DEFAULT_SPLIT = 42;
const DEFAULT_OUTPUT_HEIGHT = 210;

document.querySelector('#app')!.innerHTML = `
  <header class="topbar">
    <div class="topbar-left">
      <button id="toggle-sidebar" class="icon-btn" type="button" aria-expanded="true">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" stroke-width="1.4"/>
          <path d="M5.5 2.5v11" stroke="currentColor" stroke-width="1.4"/>
        </svg>
      </button>
      <div class="brand" aria-label="OpenCrafter">
        <span class="brand-mark" aria-hidden="true">›_</span>
        <span class="brand-name">OpenCrafter</span>
      </div>
      <span class="topbar-sep" aria-hidden="true"></span>
      <div class="course-entry-group">
        <div id="course-picker" class="picker">
          <button id="course-trigger" class="picker-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
            <span id="course-trigger-label" class="picker-label"></span>
            <span class="picker-chevron" aria-hidden="true">▾</span>
          </button>
          <div id="course-popover" class="picker-popover" hidden>
            <div id="course-popover-search-wrap" class="picker-search-wrap" hidden>
              <input id="course-popover-search" type="search" autocomplete="off" spellcheck="false">
            </div>
            <div id="course-popover-list" class="picker-list" role="listbox"></div>
          </div>
        </div>
        <button id="add-course" class="add-course-btn" type="button" aria-haspopup="dialog">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
          </svg>
        </button>
      </div>
      <div id="language-picker" class="picker">
        <button id="language-trigger" class="picker-trigger" type="button" aria-haspopup="listbox" aria-expanded="false">
          <span id="language-trigger-dot" class="lang-dot" aria-hidden="true"></span>
          <span id="language-trigger-label" class="picker-label"></span>
          <span class="picker-chevron" aria-hidden="true">▾</span>
        </button>
        <div id="language-popover" class="picker-popover is-language-popover" hidden>
          <div id="language-popover-list" class="picker-list" role="listbox"></div>
        </div>
      </div>
    </div>
    <div class="topbar-right">
      <div class="step-group" role="group" aria-label="Stage navigation">
        <button id="prev-stage" class="step-btn" type="button" disabled>‹</button>
        <button id="next-stage" class="step-btn" type="button" disabled>›</button>
      </div>
      <button id="run" class="primary" type="button" disabled>
        <span class="run-glyph" aria-hidden="true">▶</span>
        <span id="run-label"></span>
        <kbd>⌘↵</kbd>
      </button>
      <button id="open-settings" class="icon-btn" type="button" aria-haspopup="dialog">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/>
          <circle cx="12" cy="12" r="3"/>
        </svg>
      </button>
    </div>
  </header>
  <div class="workspace-shell">
    <aside class="sidebar" aria-label="Tracks and stages">
      <div class="sidebar-top">
        <div class="progress-row">
          <span id="progress-title" class="progress-title"></span>
          <span id="progress-label" class="progress-count">0 / 0</span>
        </div>
        <progress id="progress" aria-label="Course progress" max="1" value="0"></progress>
        <div class="filter-box">
          <svg class="filter-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.8" stroke="currentColor" stroke-width="1.4"/>
            <path d="m10.7 10.7 3.3 3.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
          </svg>
          <input id="stage-filter" type="search" autocomplete="off" spellcheck="false">
          <kbd class="filter-kbd">⌘K</kbd>
        </div>
      </div>
      <nav id="stages" class="stages" aria-label="Tracks and stages"></nav>
      <button id="workspace-folder" class="sidebar-foot" type="button" disabled>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3l1.5 1.5H13A1.5 1.5 0 0 1 14.5 5v7.5A1.5 1.5 0 0 1 13 14H3a1.5 1.5 0 0 1-1.5-1.5v-9Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
        </svg>
        <span id="workspace-folder-label"></span>
      </button>
    </aside>
    <main class="main">
      <section id="setup" class="setup" hidden>
        <div class="setup-card">
          <span id="setup-badge" class="setup-badge"></span>
          <h1 id="setup-title"></h1>
          <p id="setup-details"></p>
          <div class="folder-path-bar setup-path-bar">
            <span class="folder-path-icon" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 6a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.4.6L12 6h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/>
              </svg>
            </span>
            <code id="setup-path" class="folder-path-text"></code>
          </div>
          <div id="setup-progress-wrap" hidden></div>
          <div id="setup-actions" class="setup-actions">
            <button id="prepare" class="primary" type="button"></button>
          </div>
        </div>
      </section>
      <div id="workbench" class="workbench" hidden>
        <section class="instructions" aria-labelledby="stage-title">
          <div class="section-bar">
            <span id="track-crumb" class="track-crumb"></span>
            <span id="stage-label" class="stage-counter"></span>
          </div>
          <article id="instructions-article">
            <h1 id="stage-title"></h1>
            <div id="stage-language-controls" hidden>
              <p id="stage-language-note" class="setting-note" role="status" hidden></p>
              <button id="translate-stage" type="button" hidden></button>
            </div>
            <p id="stage-translation-error" class="setting-error" role="alert" hidden></p>
            <div id="description" class="markdown"></div>
            <div id="stage-next-wrap" class="stage-next-wrap" hidden>
              <button id="next" class="next-btn" type="button">
                <span><span id="continue-prefix"></span> <strong id="next-stage-name"></strong></span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </article>
        </section>
        <div id="splitter-v" class="splitter-v" role="separator" aria-orientation="vertical" aria-label="Resize instructions and editor" title="Drag to resize · Double-click to reset"></div>
        <section class="source" aria-label="Source editor">
          <div class="section-bar editor-bar">
            <div class="tabs-scroll">
              <div id="file-tabs" class="file-tabs" role="tablist" aria-label="Source files"></div>
              <button id="new-file" class="tab-add" type="button">+</button>
            </div>
            <div class="editor-actions">
              <div id="language-support" class="lsp-control" hidden>
                <span id="language-server-state" class="lsp-pill" role="status">
                  <span class="lsp-dot" aria-hidden="true"></span>
                  <span id="language-server-label" class="lsp-label"></span>
                </span>
                <button id="install-language-support" class="lsp-install-btn" type="button" hidden></button>
              </div>
              <button id="save" class="save-btn" type="button" disabled><span id="save-label"></span> <kbd>⌘S</kbd></button>
            </div>
          </div>
          <form id="file-form" class="file-form" hidden>
            <label for="filename"><span id="new-file-label"></span> <code id="source-folder-label"></code></label>
            <input id="filename" placeholder="server.go" autocomplete="off" spellcheck="false" required>
            <button id="create-file-btn" type="submit" class="primary-sm"></button>
            <button id="cancel-file" type="button"></button>
            <span id="file-error" class="file-error" role="alert"></span>
          </form>
          <div id="editor"></div>
        </section>
      </div>
      <section id="output" class="output" aria-labelledby="output-heading">
        <div id="splitter-h" class="splitter-h" role="separator" aria-orientation="horizontal" aria-label="Resize test output" title="Drag to resize output"></div>
        <div class="section-bar output-bar">
          <div class="output-left">
            <button id="toggle-output" class="output-toggle" type="button" aria-expanded="false" aria-controls="log">
              <span id="output-chevron" class="chevron" aria-hidden="true">▸</span>
              <span id="output-heading"></span>
              <kbd>⌘J</kbd>
            </button>
            <span id="result" role="status"></span>
            <div id="log-filters" class="output-filters" role="tablist" aria-label="Output filter">
              <button class="output-filter is-active" type="button" role="tab" aria-selected="true" data-filter="all">
                <span id="filter-all-label"></span>
              </button>
              <button class="output-filter" type="button" role="tab" aria-selected="false" data-filter="program">
                <span id="filter-program-label"></span>
                <span id="filter-program-count" class="output-filter-count" hidden></span>
              </button>
              <button class="output-filter" type="button" role="tab" aria-selected="false" data-filter="errors">
                <span id="filter-errors-label"></span>
                <span id="filter-errors-count" class="output-filter-count is-error" hidden></span>
              </button>
            </div>
          </div>
          <div class="output-actions">
            <button id="output-next" class="next-inline" type="button" hidden></button>
            <button id="clear-log" class="ghost-btn" type="button"></button>
          </div>
        </div>
        <div id="log" tabindex="0" role="log" aria-label="Command output" hidden></div>
      </section>
    </main>
  </div>
`;

const byId = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as T;
const readOnly = new Compartment();
const editorTheme = new Compartment();
const colorSchemeMedia = window.matchMedia('(prefers-color-scheme: light)');

const languageExtensions: Record<string, () => Promise<Extension>> = {
  rust: () => import('@codemirror/lang-rust').then(({ rust }) => rust()),
  typescript: () =>
    import('@codemirror/lang-javascript').then(({ javascript }) =>
      javascript({ typescript: true }),
    ),
  go: () => import('@codemirror/lang-go').then(({ go }) => go()),
  python: () =>
    import('@codemirror/lang-python').then(({ python }) => python()),
  javascript: () =>
    import('@codemirror/lang-javascript').then(({ javascript }) =>
      javascript(),
    ),
};

function normalizeTheme(value: string | null | undefined): ThemePreference {
  return value === 'light' || value === 'system' ? value : 'dark';
}

function normalizeDownloadMethod(
  value: string | null | undefined,
): DownloadMethod {
  return value === 'https' ? 'https' : 'ssh';
}

interface AppModel {
  catalog: Course[];
  installed: Set<string>;
  archived: Set<string>;
  vscode: Set<string>;
  vscodeCached: Set<string>;
  workspaceRoot: string;
  profile: string;
  course: Course | null;
  language: CourseLanguage | null;
  track: string;
  openTracks: Set<string>;
  filter: string;
  coursePopoverFilter: string;
  openPicker: 'course' | 'language' | null;
  ready: boolean;
  stages: CourseStage[];
  completed: string[];
  files: string[];
  stage: string | null;
  file: string | null;
  editor: EditorView | null;
  saved: string;
  busy: boolean;
  installingLsp: boolean;
  loadingFile: boolean;
  setupActive: boolean;
  setupFailed: boolean;
  outputOpen: boolean;
  sidebarCollapsed: boolean;
  uiLanguage: UiLanguage;
  courseLanguage: CourseLanguagePreference;
  llmTranslation: DocumentTranslationSelection | null;
  theme: ThemePreference;
  downloadMethod: DownloadMethod;
  resultKey: string;
  resultKind: string;
}

const model: AppModel = {
  catalog: [],
  installed: new Set(),
  archived: new Set(),
  vscode: new Set(),
  vscodeCached: new Set(),
  workspaceRoot: '',
  profile: '',
  course: null,
  language: null,
  track: '',
  openTracks: new Set(['base']),
  filter: '',
  coursePopoverFilter: '',
  openPicker: null,
  ready: false,
  stages: [],
  completed: [],
  files: [],
  stage: null,
  file: null,
  editor: null,
  saved: '',
  busy: false,
  installingLsp: false,
  loadingFile: false,
  setupActive: false,
  setupFailed: false,
  outputOpen: false,
  sidebarCollapsed: false,
  uiLanguage: normalizeUiLanguage(localStorage.getItem(STORAGE.uiLanguage)),
  courseLanguage: normalizeCourseLanguage(
    localStorage.getItem(STORAGE.courseLanguage),
  ),
  llmTranslation: null,
  theme: normalizeTheme(localStorage.getItem(STORAGE.theme)),
  downloadMethod: normalizeDownloadMethod(
    localStorage.getItem(STORAGE.downloadMethod),
  ),
  resultKey: 'output.ready',
  resultKind: '',
};

const t: TranslatorFn = (key, params) =>
  translate(model.uiLanguage, key, params);
let languageToolStatus: LspStatus | null = null;
function renderLanguageToolStatus(): void {
  const container = byId('language-support');
  const pill = byId('language-server-state');
  const label = byId('language-server-label');
  const installBtn = byId<HTMLButtonElement>('install-language-support');
  container.hidden = !languageToolStatus;
  if (!languageToolStatus) return;

  const { state, program, extension } = languageToolStatus;
  const displayName = extension || program;
  const visualState = model.installingLsp ? 'installing' : state;
  label.textContent = displayName;
  pill.className = `lsp-pill is-${visualState}`;

  const detail =
    extension && program && extension !== program
      ? `${extension} · ${program}`
      : displayName;
  if (visualState === 'installing') {
    pill.title = t('output.installingLsp');
  } else if (state === 'ready') {
    pill.title = t('editor.lspReady', { name: detail });
  } else if (state === 'starting') {
    pill.title = t('editor.lspStarting', { name: detail });
  } else {
    pill.title = t('editor.lspUnavailable', { name: detail });
  }

  const showInstall = state === 'unavailable' || model.installingLsp;
  installBtn.hidden = !showInstall;
  installBtn.disabled = model.busy || model.loadingFile || !model.ready;
  installBtn.textContent = model.installingLsp
    ? t('editor.lspInstallingBtn')
    : t('editor.lspInstallBtn');
  installBtn.title = t('editor.lspInstallTitle', { name: displayName });
}

const languageTools = createLanguageTools({
  reportStatus(status) {
    languageToolStatus = status;
    renderLanguageToolStatus();
  },
  async openFile(name) {
    if (!model.files.includes(name)) return null;
    await selectFile(name);
    return model.file === name ? model.editor : null;
  },
});
const setupProgressView = createSetupProgressView(byId('setup-progress-wrap'), {
  t,
});
const terminalLog = createTerminalLogView(byId('log'), {
  t,
  onCountsChange({ program, errors }) {
    const progCount = byId('filter-program-count');
    const errCount = byId('filter-errors-count');
    progCount.textContent = String(program);
    progCount.hidden = program === 0;
    errCount.textContent = String(errors);
    errCount.hidden = errors === 0;
  },
});

const isDirty = () =>
  Boolean(model.editor && model.editor.state.doc.toString() !== model.saved);

function resolvedTheme(): ResolvedTheme {
  if (model.theme === 'system') {
    return colorSchemeMedia.matches ? 'light' : 'dark';
  }
  return model.theme;
}

function editorThemeExtensions(): Extension[] {
  const isDark = resolvedTheme() === 'dark';
  return [
    EditorView.darkTheme.of(isDark),
    syntaxHighlighting(isDark ? oneDarkHighlightStyle : defaultHighlightStyle),
  ];
}

function applyTheme(theme: ThemePreference = model.theme): void {
  model.theme = normalizeTheme(theme);
  localStorage.setItem(STORAGE.theme, model.theme);
  const resolved = resolvedTheme();
  document.documentElement.dataset.theme = resolved;
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) schemeMeta.setAttribute('content', resolved);
  if (model.editor) {
    model.editor.dispatch({
      effects: editorTheme.reconfigure(editorThemeExtensions()),
    });
  }
}

colorSchemeMedia.addEventListener('change', () => {
  if (model.theme === 'system') applyTheme('system');
});

function currentTrack(): CourseTrack | null {
  if (!model.course) return null;
  return (
    model.course.tracks.find((item) => item.id === model.track) ??
    model.course.tracks[0]
  );
}

function setSidebarCollapsed(collapsed: boolean): void {
  model.sidebarCollapsed = collapsed;
  byId('app').classList.toggle('sidebar-collapsed', collapsed);
  byId('toggle-sidebar').setAttribute('aria-expanded', String(!collapsed));
  localStorage.setItem(STORAGE.sidebar, collapsed ? '1' : '0');
}

function setOutputOpen(open: boolean): void {
  model.outputOpen = open;
  byId('output').classList.toggle('is-open', open);
  byId('log').hidden = !open;
  byId('toggle-output').setAttribute('aria-expanded', String(open));
  byId('output-chevron').textContent = open ? '▾' : '▸';
  localStorage.setItem(STORAGE.outputOpen, open ? '1' : '0');
}

function applySplitRatio(percent: number): number {
  const clamped = Math.min(68, Math.max(24, percent));
  byId('workbench').style.setProperty('--split-left', `${clamped}%`);
  return clamped;
}

function applyOutputHeight(px: number): number {
  const maxHeight = Math.max(240, Math.round(window.innerHeight * 0.62));
  const clamped = Math.min(maxHeight, Math.max(110, px));
  byId('output').style.setProperty('--output-height', `${clamped}px`);
  return clamped;
}

function closePickers(restoreFocus = false): void {
  const active = model.openPicker;
  if (!active) return;
  model.openPicker = null;
  byId('course-popover').hidden = true;
  byId('language-popover').hidden = true;
  byId('course-trigger').setAttribute('aria-expanded', 'false');
  byId('language-trigger').setAttribute('aria-expanded', 'false');
  if (restoreFocus) {
    byId(active === 'course' ? 'course-trigger' : 'language-trigger').focus();
  }
}

function openPicker(kind: 'course' | 'language'): void {
  if (model.busy || model.loadingFile) return;
  if (model.openPicker === kind) {
    closePickers();
    return;
  }
  closePickers();
  model.openPicker = kind;
  if (kind === 'course') {
    model.coursePopoverFilter = '';
    const searchInput = byId<HTMLInputElement>('course-popover-search');
    searchInput.value = '';
    renderCoursePopover();
    byId('course-popover').hidden = false;
    byId('course-trigger').setAttribute('aria-expanded', 'true');
    if (model.catalog.length > 5) {
      searchInput.focus();
    } else {
      byId('course-popover-list')
        .querySelector<HTMLElement>('[aria-selected="true"]')
        ?.focus();
    }
  } else {
    renderLanguagePopover();
    byId('language-popover').hidden = false;
    byId('language-trigger').setAttribute('aria-expanded', 'true');
    byId('language-popover-list')
      .querySelector<HTMLElement>('[aria-selected="true"]')
      ?.focus();
  }
}

function renderCoursePopover(): void {
  const listEl = byId('course-popover-list');
  const searchWrap = byId('course-popover-search-wrap');
  const searchInput = byId<HTMLInputElement>('course-popover-search');
  searchInput.placeholder = t('topbar.courseFilterPlaceholder');
  searchInput.setAttribute('aria-label', t('topbar.courseFilterPlaceholder'));
  searchWrap.hidden = model.catalog.length <= 5;

  const query = model.coursePopoverFilter.trim().toLowerCase();
  const filtered = model.catalog.filter((course) => {
    if (!query) return true;
    return [
      course.id,
      course.shortName,
      course.title,
      ...(course.aliases ?? []),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'picker-empty';
    empty.textContent = t('topbar.noCoursesMatch');
    listEl.replaceChildren(empty);
    return;
  }

  const nodes = filtered.map((course) => {
    const isActive = model.course?.id === course.id;
    const downloadedCount = course.languages.filter(({ id }) =>
      model.installed.has(`${course.id}-${id}`),
    ).length;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'option';
    btn.className = 'picker-option';
    btn.setAttribute('aria-selected', String(isActive));

    const left = document.createElement('span');
    left.className = 'picker-option-main';
    const title = document.createElement('span');
    title.className = 'picker-option-title';
    title.textContent = course.shortName;
    const sub = document.createElement('span');
    sub.className = 'picker-option-sub';
    sub.textContent = course.title;
    left.append(title, sub);

    const right = document.createElement('span');
    right.className = 'picker-option-meta';
    if (downloadedCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'picker-badge is-downloaded';
      badge.textContent = t('manager.downloadedCount', {
        count: downloadedCount,
      });
      right.append(badge);
    }
    const check = document.createElement('span');
    check.className = 'picker-check';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = isActive ? '✓' : '';
    right.append(check);

    btn.append(left, right);
    btn.addEventListener('click', () => {
      closePickers();
      const preference = localStorage.getItem(`language:${course.id}`);
      const lang =
        course.languages.find(({ id }) => id === preference) ??
        course.languages.find(({ id }) => id === model.language?.id) ??
        course.languages[0];
      void activateWorkspace(`${course.id}-${lang.id}`).catch(showError);
    });
    return btn;
  });

  listEl.replaceChildren(...nodes);
}

function renderLanguagePopover() {
  const listEl = byId('language-popover-list');
  if (!model.course || !model.language) {
    listEl.replaceChildren();
    return;
  }

  const activeCourse = model.course;
  const activeLanguage = model.language;
  const languages = activeCourse.languages;
  listEl.classList.toggle('is-grid', languages.length >= 8);

  const nodes = languages.map((language) => {
    const id = `${activeCourse.id}-${language.id}`;
    const installed = model.installed.has(id);
    const isActive = language.id === activeLanguage.id;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'option';
    btn.className = 'picker-option is-lang';
    btn.setAttribute('aria-selected', String(isActive));
    btn.title = `${language.title} · ${installed ? t('topbar.languageDownloaded') : t('topbar.languageNotDownloaded')}`;

    const left = document.createElement('span');
    left.className = 'picker-option-lang';
    const dot = document.createElement('span');
    dot.className = installed ? 'lang-dot is-installed' : 'lang-dot';
    dot.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.textContent = language.title;
    left.append(dot, name);

    const check = document.createElement('span');
    check.className = 'picker-check';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = isActive ? '✓' : '';

    btn.append(left, check);
    btn.addEventListener('click', () => {
      closePickers();
      void activateWorkspace(id).catch(showError);
    });
    return btn;
  });

  listEl.replaceChildren(...nodes);
}

function renderTopSwitchers(): void {
  const courseTrigger = byId<HTMLButtonElement>('course-trigger');
  const langTrigger = byId<HTMLButtonElement>('language-trigger');
  if (!model.course || !model.language) {
    byId('course-trigger-label').textContent = '';
    byId('language-trigger-label').textContent = '';
    courseTrigger.disabled = true;
    langTrigger.disabled = true;
    return;
  }

  byId('course-trigger-label').textContent = model.course.shortName;
  courseTrigger.title = model.course.title;

  const installed = model.installed.has(model.profile);
  byId('language-trigger-label').textContent = model.language.title;
  byId('language-trigger-dot').className = installed
    ? 'lang-dot is-installed'
    : 'lang-dot';
  langTrigger.title = `${model.language.title} · ${installed ? t('topbar.languageDownloaded') : t('topbar.languageNotDownloaded')}`;

  if (model.openPicker === 'course') renderCoursePopover();
  if (model.openPicker === 'language') renderLanguagePopover();
}

function updateSetupCopy() {
  const isArchived = model.archived.has(model.profile);
  byId('setup-badge').textContent = isArchived
    ? t('setup.restoreBadge')
    : t('setup.badge');
  byId('setup-details').textContent = isArchived
    ? t('setup.restoreDetails')
    : model.downloadMethod === 'https'
      ? t('setup.httpsDetails')
      : t('setup.sshDetails');
}

function updateControls() {
  const unavailable = model.busy || model.loadingFile;
  const dirty = isDirty();
  const currentIndex = model.stages.findIndex(
    (stage) => stage.slug === model.stage,
  );

  byId<HTMLButtonElement>('save').disabled = unavailable || !dirty;
  byId<HTMLButtonElement>('run').disabled =
    unavailable || !model.ready || !model.stage || !model.file;
  byId<HTMLButtonElement>('prev-stage').disabled =
    unavailable || !model.ready || currentIndex <= 0;
  byId<HTMLButtonElement>('next-stage').disabled =
    unavailable ||
    !model.ready ||
    currentIndex < 0 ||
    currentIndex >= model.stages.length - 1;
  byId<HTMLButtonElement>('new-file').disabled = unavailable || !model.ready;
  byId<HTMLButtonElement>('prepare').disabled = unavailable;
  byId<HTMLButtonElement>('add-course').disabled =
    unavailable || !model.catalog.length;
  byId<HTMLButtonElement>('course-trigger').disabled =
    unavailable || !model.catalog.length;
  byId<HTMLButtonElement>('language-trigger').disabled =
    unavailable || !model.course;
  byId('prepare').textContent = model.busy
    ? t('setup.workingBtn')
    : model.setupFailed
      ? t('setup.retry')
      : model.archived.has(model.profile)
        ? t('setup.restoreBtn')
        : t('setup.downloadBtn');
  byId('setup-actions').hidden = model.setupActive && !model.setupFailed;
  byId<HTMLButtonElement>('workspace-folder').disabled =
    unavailable || !model.ready;

  if (unavailable) closePickers();
  renderLanguageToolStatus();

  for (const child of Array.from(byId('file-tabs').children)) {
    const tab = child as HTMLButtonElement;
    const isActive = tab.dataset.file === model.file;
    tab.classList.toggle('is-dirty', isActive && dirty);
    tab.disabled = unavailable;
  }

  if (model.editor && model.editor.state.readOnly !== unavailable) {
    model.editor.dispatch({
      effects: readOnly.reconfigure(EditorState.readOnly.of(unavailable)),
    });
  }
}

function setResultStatus(key: string, kind = ''): void {
  model.resultKey = key;
  model.resultKind = kind;
  const el = byId('result');
  el.textContent = t(key);
  el.className = kind;
}

function appendLog(text: string): void {
  terminalLog.append(text);
}

function commandLog(): Channel<string> {
  const channel = new Channel<string>();
  channel.onmessage = appendLog;
  return channel;
}

function showError(error: unknown): void {
  setOutputOpen(true);
  setResultStatus('output.error', 'error');
  terminalLog.appendError(error);
}

function renderNavigation() {
  const list = byId('stages');
  list.replaceChildren();
  if (!model.course) return;

  const query = model.filter.trim().toLowerCase();
  let totalStages = 0;
  let totalDone = 0;
  let shownTracks = 0;

  for (const track of model.course.tracks) {
    totalStages += track.stages.length;
    const trackDone = track.stages.filter(({ slug }) =>
      model.completed.includes(slug),
    ).length;
    totalDone += trackDone;

    const trackMatches = query && track.title.toLowerCase().includes(query);
    const stages =
      query && !trackMatches
        ? track.stages.filter(
            (stage) =>
              stage.title.toLowerCase().includes(query) ||
              stage.slug.toLowerCase().includes(query),
          )
        : track.stages;

    if (query && !stages.length) continue;
    shownTracks += 1;

    const group = document.createElement('div');
    group.className = 'track-group';

    const expanded = Boolean(query) || model.openTracks.has(track.id);
    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'track-toggle';
    header.setAttribute('aria-expanded', String(expanded));
    if (track.id === model.track) {
      header.classList.add('is-current-track');
    }

    const left = document.createElement('span');
    left.className = 'track-toggle-left';
    const chev = document.createElement('span');
    chev.className = 'track-chev';
    chev.setAttribute('aria-hidden', 'true');
    chev.textContent = expanded ? '▾' : '▸';
    const title = document.createElement('span');
    title.className = 'track-name';
    title.textContent = track.title;
    left.append(chev, title);

    const badge = document.createElement('span');
    badge.className =
      trackDone === track.stages.length && track.stages.length > 0
        ? 'track-count is-complete'
        : 'track-count';
    badge.textContent = `${trackDone}/${track.stages.length}`;

    header.append(left, badge);
    header.addEventListener('click', () => {
      if (model.openTracks.has(track.id)) {
        model.openTracks.delete(track.id);
      } else {
        model.openTracks.add(track.id);
      }
      renderNavigation();
    });
    group.append(header);

    if (expanded) {
      const items = document.createElement('div');
      items.className = 'track-stages';
      for (const stage of stages) {
        const index = track.stages.indexOf(stage);
        const button = document.createElement('button');
        const step = document.createElement('span');
        const label = document.createElement('span');
        const completed = model.completed.includes(stage.slug);
        button.type = 'button';
        button.className = 'stage-item';
        button.disabled = !model.ready;
        if (!model.ready) {
          button.title = t('sidebar.downloadToOpen');
        }
        step.className = completed ? 'step step-done' : 'step';
        step.textContent = completed ? '✓' : String(index + 1).padStart(2, '0');
        label.className = 'stage-name';
        label.textContent = stage.title;
        if (completed) {
          button.setAttribute('aria-label', `${stage.title}, completed`);
        }
        if (stage.slug === model.stage) {
          button.setAttribute('aria-current', 'step');
        }
        button.append(step, label);
        button.addEventListener('click', () =>
          selectStage(stage.slug, track.id),
        );
        items.append(button);
      }
      group.append(items);
    }

    list.append(group);
  }

  if (query && shownTracks === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-stages';
    empty.textContent = t('sidebar.noStages');
    list.append(empty);
  }

  const activeButton = list.querySelector('[aria-current="step"]');
  activeButton?.scrollIntoView({ block: 'nearest' });

  byId('progress-label').textContent = `${totalDone} / ${totalStages}`;
  const progressBar = byId<HTMLProgressElement>('progress');
  progressBar.max = Math.max(1, totalStages);
  progressBar.value = totalDone;

  const current = model.stages.findIndex((stage) => stage.slug === model.stage);
  const nextStage = model.stages[current + 1];
  const canAdvance =
    current >= 0 &&
    Boolean(nextStage) &&
    Boolean(model.stage && model.completed.includes(model.stage));

  byId('stage-next-wrap').hidden = !canAdvance;
  byId('output-next').hidden = !canAdvance;
  byId('next-stage-name').textContent = nextStage
    ? nextStage.title
    : t('editor.nextStageDefault');
}

function updateStageCounter() {
  const track = currentTrack();
  if (!track || !model.stage) {
    byId('track-crumb').textContent = t('editor.instructions');
    byId('stage-label').textContent = '';
    return;
  }
  const index = track.stages.findIndex((stage) => stage.slug === model.stage);
  if (index < 0) return;
  byId('track-crumb').textContent = track.title;
  byId('stage-label').textContent = t('editor.stageCounter', {
    current: index + 1,
    total: track.stages.length,
  });
}

async function selectStage(slug: string, trackId?: string): Promise<void> {
  if (model.busy || !model.course) return;
  const ownerTrack =
    (trackId
      ? model.course.tracks.find((item) => item.id === trackId)
      : undefined) ??
    model.course.tracks.find((item) =>
      item.stages.some((stage) => stage.slug === slug),
    );
  if (!ownerTrack?.stages.some((stage) => stage.slug === slug)) return;

  model.track = ownerTrack.id;
  model.stages = ownerTrack.stages;
  model.openTracks.add(ownerTrack.id);
  model.stage = slug;
  localStorage.setItem(`track:${model.profile}`, ownerTrack.id);

  renderNavigation();
  updateStageCounter();
  updateControls();

  await loadStageInstructions();
}

const courseLocale = () =>
  resolveCourseLanguage(model.courseLanguage, model.uiLanguage);
let instructionRequest = 0;

interface LessonContext {
  profile: string;
  slug: string | null;
  locale: UiLanguage;
  workspaceRoot: string;
  key: string;
}

interface DisplayedLesson extends LessonContext {
  content: StageContent;
}

let displayedLesson: DisplayedLesson | null = null;
let translatingLesson: string | null = null;
let translationError: { key: string; message: string } | null = null;

function lessonContext(): LessonContext {
  const { profile, stage: slug, workspaceRoot } = model;
  const locale = courseLocale();
  return {
    profile,
    slug,
    locale,
    workspaceRoot,
    key: JSON.stringify([workspaceRoot, profile, slug, locale]),
  };
}

function updateStageTranslation(): void {
  const context = lessonContext();
  const lesson = displayedLesson?.content;
  const isCurrent = displayedLesson?.key === context.key;
  const fallback = Boolean(
    lesson && displayedLesson && lesson.language !== displayedLesson.locale,
  );
  const canTranslate = Boolean(
    model.llmTranslation && (fallback || lesson?.machineTranslated),
  );
  const note = byId('stage-language-note');
  const action = byId<HTMLButtonElement>('translate-stage');
  const error = byId('stage-translation-error');

  note.hidden = !fallback && !lesson?.machineTranslated;
  const noteText = lesson?.machineTranslated
    ? t('llm.machineTranslation')
    : t(
        canTranslate
          ? 'llm.englishOriginal'
          : 'editor.configureTranslationHint',
      );
  if (note.textContent !== noteText) note.textContent = noteText;
  action.hidden = !canTranslate;
  action.disabled = Boolean(translatingLesson) || !isCurrent;
  action.textContent = t(
    translatingLesson === context.key
      ? 'llm.translatingStage'
      : lesson?.machineTranslated
        ? 'llm.retranslateStage'
        : 'llm.translateStage',
  );
  byId('stage-language-controls').hidden = note.hidden && action.hidden;
  error.textContent =
    isCurrent && translationError?.key === context.key
      ? translationError.message
      : '';
  error.hidden = !error.textContent;
}

function displayLesson(
  context: LessonContext,
  content: StageContent,
  renderMarkdown: (markdown: string) => string,
): void {
  const stageChanged = displayedLesson?.slug !== context.slug;
  displayedLesson = { ...context, content };
  byId('stage-title').textContent = content.title;
  const description = byId('description');
  description.lang = content.language;
  description.innerHTML = renderMarkdown(content.markdown);
  description.removeAttribute('aria-busy');
  if (stageChanged) byId('instructions-article').scrollTop = 0;
  updateStageTranslation();
}

async function loadStageInstructions() {
  const context = lessonContext();
  const { profile, slug, locale, workspaceRoot, key } = context;
  const previous =
    displayedLesson?.key === key ? displayedLesson.content : null;
  const request = ++instructionRequest;
  const description = byId('description');
  if (!slug || !model.ready) {
    displayedLesson = null;
    description.removeAttribute('aria-busy');
    updateStageTranslation();
    return;
  }
  const title = model.stages.find((stage) => stage.slug === slug)?.title ?? '';
  // Keep the rendered lesson and its language status together until the next one is ready.
  if (
    !displayedLesson ||
    displayedLesson.profile !== profile ||
    displayedLesson.workspaceRoot !== workspaceRoot ||
    displayedLesson.locale !== locale
  ) {
    displayedLesson = null;
    byId('stage-title').textContent = title;
    description.textContent = t('editor.loadingInstructions');
  }
  description.setAttribute('aria-busy', 'true');
  updateStageTranslation();
  const current = () =>
    request === instructionRequest && lessonContext().key === key;
  try {
    const [content, { renderStageMarkdown }] = await Promise.all([
      invoke<StageContent>('read_stage', { profile, slug, locale }),
      import('./stage-markdown.ts'),
    ]);
    if (current()) {
      displayLesson(
        context,
        previous?.cacheWarning && content.language !== locale
          ? previous
          : content,
        renderStageMarkdown,
      );
    }
  } catch (error) {
    if (current()) {
      displayedLesson = null;
      byId('stage-title').textContent = title;
      description.textContent = String(error);
      description.removeAttribute('aria-busy');
      byId('instructions-article').scrollTop = 0;
      updateStageTranslation();
    }
  }
}

async function translateStage() {
  const context = lessonContext();
  const { key, profile, slug, locale } = context;
  if (
    translatingLesson ||
    displayedLesson?.key !== key ||
    !model.llmTranslation
  )
    return;
  translatingLesson = key;
  translationError = null;
  updateStageTranslation();
  try {
    const [content, { renderStageMarkdown }] = await Promise.all([
      invoke<StageContent>('translate_stage', {
        profile,
        slug,
        locale,
        refresh: displayedLesson.content.machineTranslated,
      }),
      import('./stage-markdown.ts'),
    ]);
    if (lessonContext().key === key) {
      instructionRequest += 1;
      translationError = content.cacheWarning
        ? { key, message: content.cacheWarning }
        : null;
      displayLesson(context, content, renderStageMarkdown);
    }
  } catch (error) {
    translationError = { key, message: String(error) };
  } finally {
    translatingLesson = null;
    updateStageTranslation();
  }
}

function renderFiles() {
  const tabs = byId('file-tabs');
  const dirty = isDirty();
  const nodes = model.files.map((name) => {
    const button = document.createElement('button');
    const dot = document.createElement('span');
    const label = document.createElement('span');
    const isActive = name === model.file;
    button.type = 'button';
    button.role = 'tab';
    button.className = 'file-tab';
    button.dataset.file = name;
    button.setAttribute('aria-selected', String(isActive));
    if (isActive && dirty) button.classList.add('is-dirty');
    dot.className = 'dirty-dot';
    dot.setAttribute('aria-hidden', 'true');
    label.textContent = name;
    button.append(label, dot);
    button.addEventListener('click', () => selectFile(name));
    return button;
  });
  tabs.replaceChildren(...nodes);
  tabs
    .querySelector('[aria-selected="true"]')
    ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

async function editorFor(code: string, name: string): Promise<void> {
  if (!model.language) return;
  const languageId = model.language.id;
  const language = (await languageExtensions[languageId]?.()) ?? [];
  model.editor?.destroy();
  model.editor = new EditorView({
    doc: code,
    parent: byId('editor'),
    extensions: [
      keymap.of([
        {
          key: 'Mod-s',
          run: () => {
            void save();
            return true;
          },
        },
        {
          key: 'Mod-Enter',
          run: () => {
            void run();
            return true;
          },
        },
        {
          key: 'Tab',
          run: indentWithSpaces,
          shift: outdentWithSpaces,
        },
      ]),
      basicSetup,
      EditorState.tabSize.of(EDITOR_TAB_SIZE),
      indentUnit.of(EDITOR_INDENT_UNIT),
      tooltips({ tooltipSpace: createEditorTooltipSpace() }),
      autocompletion({
        activateOnTypingDelay: 60,
        interactionDelay: 40,
        updateSyncTime: 40,
        maxRenderedOptions: 80,
        positionInfo: positionCompletionInfo,
      }),
      language,
      languageTools.compartment.of(languageTools.fallbackExtensions),
      editorTheme.of(editorThemeExtensions()),
      readOnly.of(EditorState.readOnly.of(false)),
      EditorView.contentAttributes.of({ 'aria-label': 'Source code' }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          languageTools.changed();
          queueMicrotask(updateControls);
        }
      }),
    ],
  });
  void languageTools.attach(model.editor, {
    profile: model.profile,
    root: model.workspaceRoot,
    language: languageId,
    name,
  });
}

async function saveSource(): Promise<void> {
  if (!model.file || !model.editor || !isDirty()) return;
  const content = model.editor.state.doc.toString();
  await invoke('save_source', {
    profile: model.profile,
    name: model.file,
    content,
    expected: model.saved,
  });
  model.saved = content;
  languageTools.saved(model.file, content);
}

async function selectFile(name: string | undefined): Promise<void> {
  if (!name || name === model.file || model.busy || model.loadingFile) return;
  model.loadingFile = true;
  updateControls();
  try {
    await saveSource();
    const code = await invoke<string>('read_source', {
      profile: model.profile,
      name,
    });
    await editorFor(code, name);
    model.file = name;
    model.saved = code;
  } catch (error) {
    showError(error);
  } finally {
    model.loadingFile = false;
    renderFiles();
    updateControls();
  }
}

function workspaceOptions(): WorkspaceOption[] {
  return model.catalog.flatMap((course) =>
    course.languages.map((language) => ({
      id: `${course.id}-${language.id}`,
      course,
      language,
    })),
  );
}

function applyStatus(status: WorkspaceStatus): void {
  Object.assign(model, {
    ready: status.ready,
    completed: status.completed,
    files: status.files,
  });
  if (status.ready) model.installed.add(model.profile);
  const pathEl = byId('setup-path');
  pathEl.textContent = status.root;
  pathEl.title = status.root;
  byId('setup').hidden = status.ready;
  byId('workbench').hidden = !status.ready;
  if (status.ready) {
    model.setupActive = false;
    model.setupFailed = false;
    byId('setup-progress-wrap').hidden = true;
  }
  renderTopSwitchers();
  renderFiles();
  updateSetupCopy();
  updateControls();
}

async function openInitialTrack(id: string): Promise<void> {
  if (!model.course || model.busy) return;
  const track =
    model.course.tracks.find((item) => item.id === id) ??
    model.course.tracks[0];
  model.track = track.id;
  model.stage = null;
  model.stages = track.stages;
  model.openTracks = new Set([track.id]);
  localStorage.setItem(`track:${model.profile}`, track.id);
  renderNavigation();
  if (model.ready) {
    const next = track.stages.find(
      ({ slug }) => !model.completed.includes(slug),
    );
    await selectStage(next?.slug ?? track.stages[0].slug, track.id);
  }
}

async function activateWorkspace(id: string, reload = false): Promise<void> {
  if (model.busy || model.loadingFile || (!reload && model.profile === id))
    return;
  const option = workspaceOptions().find((item) => item.id === id);
  if (!option) return;

  model.busy = true;
  updateControls();
  let status: WorkspaceStatus;
  try {
    await saveSource();
    status = await invoke<WorkspaceStatus>('workspace_status', { profile: id });
  } finally {
    model.busy = false;
    updateControls();
  }

  const { course, language } = option;
  model.editor?.destroy();
  languageTools.close();
  Object.assign(model, {
    profile: id,
    course,
    language,
    file: null,
    editor: null,
    saved: '',
    filter: '',
    setupActive: false,
    setupFailed: false,
  });
  byId('setup-progress-wrap').hidden = true;
  byId<HTMLInputElement>('stage-filter').value = '';
  byId('file-form').hidden = true;
  byId('file-error').textContent = '';
  byId<HTMLInputElement>('filename').placeholder =
    `server.${language.extension}`;
  byId('source-folder-label').textContent =
    `${language.entry.split('/').slice(0, -1).join('/')}/`;
  byId('setup-title').textContent = `${course.shortName} · ${language.title}`;
  terminalLog.setPlaceholder();
  setResultStatus('output.ready');
  localStorage.setItem(STORAGE.profile, id);
  localStorage.setItem(`language:${course.id}`, language.id);
  applyStatus(status);
  await Promise.all([
    openInitialTrack(localStorage.getItem(`track:${id}`) ?? 'base'),
    status.ready ? selectFile(status.files[0]) : Promise.resolve(),
  ]);
}

function stepStage(delta: number): void {
  const track = currentTrack();
  if (!track) return;
  const index = track.stages.findIndex((stage) => stage.slug === model.stage);
  const target = track.stages[index + delta];
  if (target) void selectStage(target.slug, track.id);
}

function setupDragSplitters(): void {
  const vertical = byId('splitter-v');
  vertical.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const workbench = byId('workbench');
    const rect = workbench.getBoundingClientRect();
    if (!rect.width) return;
    vertical.setPointerCapture(event.pointerId);
    document.body.classList.add('is-resizing-col');

    const onMove = (moveEvent: PointerEvent) => {
      const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      const saved = applySplitRatio(pct);
      localStorage.setItem(STORAGE.splitRatio, String(Math.round(saved)));
    };
    const onStop = () => {
      document.body.classList.remove('is-resizing-col');
      vertical.removeEventListener('pointermove', onMove);
      vertical.removeEventListener('pointerup', onStop);
      vertical.removeEventListener('pointercancel', onStop);
    };
    vertical.addEventListener('pointermove', onMove);
    vertical.addEventListener('pointerup', onStop);
    vertical.addEventListener('pointercancel', onStop);
  });
  vertical.addEventListener('dblclick', () => {
    applySplitRatio(DEFAULT_SPLIT);
    localStorage.setItem(STORAGE.splitRatio, String(DEFAULT_SPLIT));
  });

  const horizontal = byId('splitter-h');
  horizontal.addEventListener('pointerdown', (event) => {
    if (!model.outputOpen) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = byId('output').getBoundingClientRect().height;
    horizontal.setPointerCapture(event.pointerId);
    document.body.classList.add('is-resizing-row');

    const onMove = (moveEvent: PointerEvent) => {
      const next = applyOutputHeight(
        startHeight + (startY - moveEvent.clientY),
      );
      localStorage.setItem(STORAGE.outputHeight, String(next));
    };
    const onStop = () => {
      document.body.classList.remove('is-resizing-row');
      horizontal.removeEventListener('pointermove', onMove);
      horizontal.removeEventListener('pointerup', onStop);
      horizontal.removeEventListener('pointercancel', onStop);
    };
    horizontal.addEventListener('pointermove', onMove);
    horizontal.addEventListener('pointerup', onStop);
    horizontal.addEventListener('pointercancel', onStop);
  });
}

function applyTranslations() {
  document.documentElement.lang = model.uiLanguage;

  byId('toggle-sidebar').setAttribute('aria-label', t('topbar.toggleSidebar'));
  byId('toggle-sidebar').title = `${t('topbar.toggleSidebar')} (⌘B)`;
  byId('course-trigger').setAttribute('aria-label', t('topbar.courseLabel'));
  byId('add-course').setAttribute('aria-label', t('topbar.addCourse'));
  byId('add-course').title = t('topbar.addCourse');
  byId('language-trigger').setAttribute(
    'aria-label',
    t('topbar.languageLabel'),
  );
  byId('prev-stage').setAttribute('aria-label', t('topbar.prevStage'));
  byId('prev-stage').title = t('topbar.prevStage');
  byId('next-stage').setAttribute('aria-label', t('topbar.nextStage'));
  byId('next-stage').title = t('topbar.nextStage');
  byId('run-label').textContent = t('topbar.runTests');
  byId('run').title = t('topbar.runTestsTitle');
  byId('open-settings').setAttribute('aria-label', t('topbar.settings'));
  byId('open-settings').title = t('topbar.settingsTitle');

  byId('progress-title').textContent = t('sidebar.progress');
  const stageFilterInput = byId<HTMLInputElement>('stage-filter');
  stageFilterInput.placeholder = t('sidebar.filterPlaceholder');
  stageFilterInput.setAttribute('aria-label', t('sidebar.filterAria'));
  byId('workspace-folder-label').textContent = t('sidebar.openFolder');

  byId('continue-prefix').textContent = t('editor.continueTo');
  byId('new-file').setAttribute('aria-label', t('editor.newFileTitle'));
  byId('new-file').title = t('editor.newFileTitle');
  byId('save-label').textContent = t('editor.save');
  byId('save').title = t('editor.saveTitle');
  byId('new-file-label').textContent = t('editor.newFileIn');
  byId('create-file-btn').textContent = t('editor.create');
  byId('cancel-file').textContent = t('editor.cancel');
  renderLanguageToolStatus();

  byId('output-heading').textContent = t('output.heading');
  byId('toggle-output').title = t('output.toggleTitle');
  byId('output-next').textContent = t('output.nextStage');
  byId('clear-log').textContent = t('output.clear');
  byId('filter-all-label').textContent = t('output.filterAll');
  byId('filter-program-label').textContent = t('output.filterProgram');
  byId('filter-errors-label').textContent = t('output.filterErrors');
  terminalLog.refreshLabels();
  setResultStatus(model.resultKey, model.resultKind);

  updateSetupCopy();
  setupProgressView.render();
  renderTopSwitchers();
  renderNavigation();
  updateStageCounter();
  updateControls();
  courseManager.refreshView();
  settingsDialog.refresh();
  updateStageTranslation();
}

async function initialize() {
  applyTheme(model.theme);
  setSidebarCollapsed(localStorage.getItem(STORAGE.sidebar) === '1');
  setOutputOpen(localStorage.getItem(STORAGE.outputOpen) === '1');
  const savedSplit = Number(localStorage.getItem(STORAGE.splitRatio));
  applySplitRatio(
    Number.isFinite(savedSplit) && savedSplit > 0 ? savedSplit : DEFAULT_SPLIT,
  );
  const savedHeight = Number(localStorage.getItem(STORAGE.outputHeight));
  applyOutputHeight(
    Number.isFinite(savedHeight) && savedHeight > 0
      ? savedHeight
      : DEFAULT_OUTPUT_HEIGHT,
  );
  setupDragSplitters();
  applyTranslations();

  await Promise.all([refreshCatalog(), settingsDialog.loadLlm()]);
  const saved = localStorage.getItem(STORAGE.profile);
  const first =
    workspaceOptions().find(({ id }) => id === saved) ?? workspaceOptions()[0];
  await activateWorkspace(first.id);
}

async function installLanguageSupport() {
  if (model.busy || model.loadingFile || !model.ready || !model.profile) return;
  const profile = model.profile;
  model.busy = true;
  model.installingLsp = true;
  terminalLog.clear();
  setResultStatus('output.installingLsp', 'running');
  updateControls();

  let installed = false;
  try {
    await invoke('install_language_support', {
      profile,
      log: commandLog(),
    });
    terminalLog.flush();
    await refreshCatalog();
    setResultStatus('output.lspReady', 'passed');
    installed = true;
  } catch (error) {
    showError(error);
  } finally {
    model.busy = false;
    model.installingLsp = false;
    updateControls();
  }

  if (
    installed &&
    model.profile === profile &&
    model.editor &&
    model.file &&
    model.language
  ) {
    void languageTools.attach(model.editor, {
      profile: model.profile,
      root: model.workspaceRoot,
      language: model.language.id,
      name: model.file,
      force: true,
    });
  }
}

async function save(): Promise<void> {
  if (model.busy || model.loadingFile || !isDirty()) return;
  model.busy = true;
  updateControls();
  try {
    await saveSource();
  } catch (error) {
    showError(error);
  } finally {
    model.busy = false;
    updateControls();
  }
}

async function run(): Promise<void> {
  if (byId<HTMLButtonElement>('run').disabled) return;
  const slug = model.stage;
  model.busy = true;
  setOutputOpen(true);
  terminalLog.clear();
  setResultStatus('output.running', 'running');
  updateControls();
  try {
    await saveSource();
    const result = await invoke<TestRunResult>('run_stage', {
      profile: model.profile,
      slug,
      log: commandLog(),
    });
    terminalLog.flush();
    model.completed = result.completed;
    setResultStatus(
      result.passed ? 'output.passed' : 'output.failed',
      result.passed ? 'passed' : 'error',
    );
    renderNavigation();
  } catch (error) {
    showError(error);
  } finally {
    model.busy = false;
    updateControls();
  }
}

async function prepare(): Promise<void> {
  if (model.archived.has(model.profile)) {
    await manageLocal(() =>
      invoke('manage_download', { profile: model.profile, restore: true }),
    );
    return;
  }
  model.busy = true;
  model.setupActive = true;
  model.setupFailed = false;
  byId('setup-progress-wrap').hidden = false;
  setupProgressView.reset();
  updateControls();

  const channel = new Channel<string>();
  channel.onmessage = (chunk) => setupProgressView.appendLog(chunk);

  let status: WorkspaceStatus | undefined;
  let warnings: string[] | undefined;
  try {
    warnings = await invoke<string[]>('prepare_workspace', {
      profile: model.profile,
      log: channel,
    });
    setupProgressView.update({
      step: 3,
      percent: 92,
      detailKey: 'setup.stepOpening',
    });
    await refreshCatalog();
    status = await invoke<WorkspaceStatus>('workspace_status', {
      profile: model.profile,
    });
  } catch (error) {
    model.setupFailed = true;
    setupProgressView.setError(error);
  } finally {
    model.busy = false;
    updateControls();
  }
  if (status?.ready) {
    Object.assign(model, {
      ready: status.ready,
      completed: status.completed,
      files: status.files,
    });
    model.installed.add(model.profile);
    renderTopSwitchers();
    renderFiles();
    await Promise.all([
      openInitialTrack(model.track),
      selectFile(status.files[0]),
    ]);
    setupProgressView.update({
      step: 4,
      percent: 100,
      detailKey: 'setup.stepDone',
      finished: true,
    });
    applyStatus(status);
    if (warnings?.length) showError(warnings.join('\n'));
  }
}

function closeFileForm(): void {
  byId('file-form').hidden = true;
  byId('file-error').textContent = '';
  byId<HTMLInputElement>('filename').value = '';
}

byId('course-trigger').addEventListener('click', () => openPicker('course'));
byId('language-trigger').addEventListener('click', () =>
  openPicker('language'),
);
byId<HTMLInputElement>('course-popover-search').addEventListener(
  'input',
  (event) => {
    model.coursePopoverFilter = (event.target as HTMLInputElement).value;
    renderCoursePopover();
  },
);

for (const popoverId of ['course-popover', 'language-popover']) {
  byId(popoverId).addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePickers(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [
      ...byId(popoverId).querySelectorAll<HTMLElement>(
        '.picker-option:not(:disabled)',
      ),
    ];
    if (!items.length) return;
    event.preventDefault();
    const activeEl = document.activeElement as HTMLElement | null;
    const idx = activeEl ? items.indexOf(activeEl) : -1;
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const next =
      idx < 0
        ? delta > 0
          ? 0
          : items.length - 1
        : (idx + delta + items.length) % items.length;
    items[next].focus();
  });
}

document.addEventListener('pointerdown', (event) => {
  if (
    model.openPicker &&
    (!(event.target instanceof Element) || !event.target.closest('.picker'))
  ) {
    closePickers();
  }
});

byId('install-language-support').addEventListener('click', () => {
  void installLanguageSupport();
});
byId('save').addEventListener('click', save);
byId('run').addEventListener('click', run);
byId('prepare').addEventListener('click', () => prepare().catch(showError));
byId('prev-stage').addEventListener('click', () => stepStage(-1));
byId('next-stage').addEventListener('click', () => stepStage(1));
byId('next').addEventListener('click', () => stepStage(1));
byId('output-next').addEventListener('click', () => stepStage(1));

byId('toggle-sidebar').addEventListener('click', () =>
  setSidebarCollapsed(!model.sidebarCollapsed),
);
byId('toggle-output').addEventListener('click', () =>
  setOutputOpen(!model.outputOpen),
);
byId('clear-log').addEventListener('click', () => {
  terminalLog.clear();
  if (!model.busy) setResultStatus('output.ready');
});

for (const button of document.querySelectorAll<HTMLButtonElement>(
  '#log-filters .output-filter',
)) {
  button.addEventListener('click', () => {
    const next = button.dataset.filter ?? 'all';
    terminalLog.setFilter(next);
    for (const item of document.querySelectorAll<HTMLButtonElement>(
      '#log-filters .output-filter',
    )) {
      const selected = item.dataset.filter === next;
      item.classList.toggle('is-active', selected);
      item.setAttribute('aria-selected', String(selected));
    }
  });
}

byId<HTMLInputElement>('stage-filter').addEventListener('input', (event) => {
  model.filter = (event.target as HTMLInputElement).value;
  renderNavigation();
});
byId<HTMLInputElement>('stage-filter').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && model.filter) {
    event.preventDefault();
    model.filter = '';
    (event.target as HTMLInputElement).value = '';
    renderNavigation();
  }
});

byId('new-file').addEventListener('click', () => {
  const form = byId('file-form');
  form.hidden = false;
  byId('file-error').textContent = '';
  byId<HTMLInputElement>('filename').focus();
});
byId('cancel-file').addEventListener('click', closeFileForm);
byId('filename').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeFileForm();
    model.editor?.focus();
  }
});
byId('file-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (model.busy || model.loadingFile) return;
  const input = byId<HTMLInputElement>('filename');
  const name = input.value.trim();
  byId('file-error').textContent = '';
  model.busy = true;
  updateControls();
  let created = false;
  try {
    await saveSource();
    await invoke('create_source', { profile: model.profile, name });
    model.files = (
      await invoke<WorkspaceStatus>('workspace_status', {
        profile: model.profile,
      })
    ).files;
    created = true;
    closeFileForm();
  } catch (error) {
    byId('file-error').textContent = String(error);
  } finally {
    model.busy = false;
    renderFiles();
    updateControls();
  }
  if (created) await selectFile(name);
});

byId('description').addEventListener('click', (event) => {
  const link =
    event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!link) return;
  event.preventDefault();
  invoke('open_reference', { url: link.getAttribute('href') }).catch(showError);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && model.openPicker) {
    event.preventDefault();
    closePickers(true);
    return;
  }
  if (event.defaultPrevented || !(event.metaKey || event.ctrlKey)) return;
  const key = event.key.toLowerCase();
  if (key === 's') {
    event.preventDefault();
    void save();
  } else if (key === 'enter') {
    event.preventDefault();
    void run();
  } else if (key === 'b') {
    event.preventDefault();
    setSidebarCollapsed(!model.sidebarCollapsed);
  } else if (key === 'j') {
    event.preventDefault();
    setOutputOpen(!model.outputOpen);
  } else if (key === 'k') {
    event.preventDefault();
    setSidebarCollapsed(false);
    const filterInput = byId<HTMLInputElement>('stage-filter');
    filterInput.focus();
    filterInput.select();
  } else if (key === ',') {
    event.preventDefault();
    settingsDialog.open('general');
  }
});

window.addEventListener('beforeunload', (event) => {
  if (isDirty()) {
    event.preventDefault();
    event.returnValue = '';
  }
});

byId('workspace-folder').addEventListener('click', () =>
  invoke('open_workspace', { profile: model.profile }).catch(showError),
);

async function refreshCatalog(): Promise<void> {
  const {
    courses,
    installed = [],
    archived = [],
    vscode = [],
    vscodeCached = [],
    root,
  } = await invoke<CourseCatalogResponse>('course_catalog');
  model.catalog = courses;
  model.installed = new Set(installed);
  model.archived = new Set(archived);
  model.vscode = new Set(vscode);
  model.vscodeCached = new Set(vscodeCached);
  model.workspaceRoot = root;
  settingsDialog.refresh();
}

async function manageLocal(action: () => Promise<unknown>): Promise<void> {
  if (model.busy || model.loadingFile) return;
  model.busy = true;
  updateControls();
  let changed: unknown;
  try {
    await saveSource();
    changed = await action();
    if (changed !== false) await refreshCatalog();
  } finally {
    model.busy = false;
    updateControls();
  }
  if (changed !== false) {
    const options = workspaceOptions();
    const selected =
      options.find(({ id }) => id === model.profile) ?? options[0];
    if (selected) await activateWorkspace(selected.id, true);
  }
}

async function inspectCourse(id: string): Promise<void> {
  if (model.busy || model.loadingFile) return;
  model.busy = true;
  updateControls();
  try {
    await invoke('inspect_upstream', { id });
    await refreshCatalog();
    renderTopSwitchers();
  } finally {
    model.busy = false;
    updateControls();
  }
}

async function relocateCourse(
  target: RelocateRequest,
): Promise<string[] | undefined> {
  if (model.busy || model.loadingFile) return;
  model.busy = true;
  updateControls();
  let affectsActive: boolean;
  let warnings: string[] | undefined;
  try {
    await saveSource();
    warnings = await invoke<string[]>('manage_download', { ...target });
    await refreshCatalog();
    renderTopSwitchers();
    affectsActive =
      target.profile === model.profile || target.course === model.course?.id;
  } finally {
    model.busy = false;
    updateControls();
  }
  if (affectsActive) {
    await activateWorkspace(model.profile, true);
  }
  return warnings;
}

async function downloadAndOpenCourse(
  id: string,
  { onLog, onPhase }: DownloadCallbacks,
): Promise<string[] | undefined> {
  if (model.busy || model.loadingFile) return;
  model.busy = true;
  updateControls();
  let warnings: string[] | undefined;
  try {
    await saveSource();
    const channel = new Channel<string>();
    channel.onmessage = (chunk) => onLog?.(chunk);
    warnings = await invoke<string[]>('prepare_workspace', {
      profile: id,
      log: channel,
    });
    onPhase?.({
      step: 3,
      percent: 90,
      detailKey: 'setup.stepOpening',
    });
    await refreshCatalog();
  } finally {
    model.busy = false;
    updateControls();
  }
  await activateWorkspace(id, true);
  return warnings;
}

const courseManager = createCourseManager({
  state: () => model,
  t,
  openLink: (url) => invoke('open_reference', { url }),
  async openVsCode(profile) {
    await invoke('open_course_vscode', { profile });
    await refreshCatalog();
  },
  search: (refresh) =>
    invoke<UpstreamSearchResponse>('search_upstream', { refresh }),
  inspect: inspectCourse,
  select: async (id) => {
    try {
      await activateWorkspace(id, true);
    } catch (error) {
      showError(error);
    }
  },
  downloadAndOpen: downloadAndOpenCourse,
  relocate: relocateCourse,
});

const settingsDialog = createSettingsDialog({
  state: () => model,
  t,
  onUiLanguageChange: (lang) => {
    const previousLocale = courseLocale();
    model.uiLanguage = normalizeUiLanguage(lang);
    localStorage.setItem(STORAGE.uiLanguage, model.uiLanguage);
    applyTranslations();
    if (previousLocale !== courseLocale()) void loadStageInstructions();
    else updateStageTranslation();
  },
  onCourseLanguageChange: (value) => {
    const previousLocale = courseLocale();
    model.courseLanguage = normalizeCourseLanguage(value);
    localStorage.setItem(STORAGE.courseLanguage, model.courseLanguage);
    if (previousLocale !== courseLocale()) void loadStageInstructions();
  },
  onThemeChange: (theme) => {
    applyTheme(theme);
  },
  onDownloadMethodChange: (method) => {
    model.downloadMethod = normalizeDownloadMethod(method);
    localStorage.setItem(STORAGE.downloadMethod, model.downloadMethod);
    updateSetupCopy();
  },
  onChooseWorkspace: (reset) =>
    manageLocal(() => invoke('choose_workspace', { reset })),
  onLlmConfig: ({ documentTranslation }) => {
    model.llmTranslation = documentTranslation;
    updateStageTranslation();
  },
});

byId('add-course').addEventListener('click', () => {
  closePickers();
  courseManager.open();
});
byId('translate-stage').addEventListener('click', () => void translateStage());
byId('open-settings').addEventListener('click', () => {
  closePickers();
  settingsDialog.open('general');
});

initialize().catch(showError);
