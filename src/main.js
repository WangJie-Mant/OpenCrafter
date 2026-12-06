import { Channel, invoke } from '@tauri-apps/api/core';
import { basicSetup, EditorView } from 'codemirror';
import { Compartment, EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { syntaxHighlighting } from '@codemirror/language';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { createCourseManager } from './course-manager.js';
import './style.css';

const STORAGE = {
  profile: 'autocrafter-profile',
  sidebar: 'autocrafter-sidebar',
  outputOpen: 'autocrafter-output-open',
  outputHeight: 'autocrafter-output-height',
  splitRatio: 'autocrafter-split-ratio',
};

const DEFAULT_SPLIT = 42;
const DEFAULT_OUTPUT_HEIGHT = 210;

document.querySelector('#app').innerHTML = `
  <header class="topbar">
    <div class="topbar-left">
      <button id="toggle-sidebar" class="icon-btn" type="button" aria-label="Toggle sidebar" aria-expanded="true" title="Toggle sidebar (⌘B)">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" stroke-width="1.4"/>
          <path d="M5.5 2.5v11" stroke="currentColor" stroke-width="1.4"/>
        </svg>
      </button>
      <div class="brand" aria-label="AutoCrafter">
        <span class="brand-mark" aria-hidden="true">›_</span>
        <span class="brand-name">AutoCrafter</span>
      </div>
      <span class="topbar-sep" aria-hidden="true"></span>
      <button id="manage-courses" type="button" aria-haspopup="dialog">Courses</button>
      <div id="course-switcher" class="segmented" role="group" aria-label="Challenge"></div>
      <div id="language-switcher" class="segmented languages" role="group" aria-label="Language"></div>
    </div>
    <div class="topbar-right">
      <div class="step-group" role="group" aria-label="Stage navigation">
        <button id="prev-stage" class="step-btn" type="button" aria-label="Previous stage" title="Previous stage" disabled>‹</button>
        <button id="next-stage" class="step-btn" type="button" aria-label="Next stage" title="Next stage" disabled>›</button>
      </div>
      <button id="run" class="primary" type="button" title="Save and run tests (⌘↵)" disabled>
        <span class="run-glyph" aria-hidden="true">▶</span>
        <span>Run tests</span>
        <kbd>⌘↵</kbd>
      </button>
    </div>
  </header>
  <div class="workspace-shell">
    <aside class="sidebar" aria-label="Tracks and stages">
      <div class="sidebar-top">
        <div class="progress-row">
          <span class="progress-title">Course progress</span>
          <span id="progress-label" class="progress-count">0 / 0</span>
        </div>
        <progress id="progress" aria-label="Course progress" max="1" value="0"></progress>
        <div class="filter-box">
          <svg class="filter-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.8" stroke="currentColor" stroke-width="1.4"/>
            <path d="m10.7 10.7 3.3 3.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
          </svg>
          <input id="stage-filter" type="search" placeholder="Filter stages…" aria-label="Filter stages" autocomplete="off" spellcheck="false">
          <kbd class="filter-kbd">⌘K</kbd>
        </div>
      </div>
      <nav id="stages" class="stages" aria-label="Tracks and stages"></nav>
      <button id="workspace-folder" class="sidebar-foot" type="button" disabled>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3l1.5 1.5H13A1.5 1.5 0 0 1 14.5 5v7.5A1.5 1.5 0 0 1 13 14H3a1.5 1.5 0 0 1-1.5-1.5v-9Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
        </svg>
        <span>Open workspace folder</span>
      </button>
    </aside>
    <main class="main">
      <section id="setup" class="setup" hidden>
        <div class="setup-card">
          <span class="setup-badge">Setup required</span>
          <h1 id="setup-title">Download workspace</h1>
          <p id="setup-details">Download the starter and official tester over GitHub SSH.</p>
          <code id="setup-path" class="setup-path"></code>
          <button id="prepare" class="primary" type="button">Download course</button>
        </div>
      </section>
      <div id="workbench" class="workbench" hidden>
        <section class="instructions" aria-labelledby="stage-title">
          <div class="section-bar">
            <span id="track-crumb" class="track-crumb">Instructions</span>
            <span id="stage-label" class="stage-counter"></span>
          </div>
          <article id="instructions-article">
            <h1 id="stage-title"></h1>
            <div id="description" class="markdown"></div>
            <div id="stage-next-wrap" class="stage-next-wrap" hidden>
              <button id="next" class="next-btn" type="button">
                <span>Continue to <strong id="next-stage-name">next stage</strong></span>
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
              <button id="new-file" class="tab-add" type="button" aria-label="New source file" title="New source file">+</button>
            </div>
            <div class="editor-actions">
              <span id="file-state" class="file-state"></span>
              <button id="save" class="save-btn" type="button" title="Save file (⌘S)" disabled>Save <kbd>⌘S</kbd></button>
            </div>
          </div>
          <form id="file-form" class="file-form" hidden>
            <label for="filename">New file in <code id="source-folder-label"></code></label>
            <input id="filename" placeholder="server.go" autocomplete="off" spellcheck="false" required>
            <button type="submit" class="primary-sm">Create</button>
            <button id="cancel-file" type="button">Cancel</button>
            <span id="file-error" class="file-error" role="alert"></span>
          </form>
          <div id="editor"></div>
        </section>
      </div>
      <section id="output" class="output" aria-labelledby="output-heading">
        <div id="splitter-h" class="splitter-h" role="separator" aria-orientation="horizontal" aria-label="Resize test output" title="Drag to resize output"></div>
        <div class="section-bar output-bar">
          <div class="output-left">
            <button id="toggle-output" class="output-toggle" type="button" aria-expanded="false" aria-controls="log" title="Toggle test output (⌘J)">
              <span id="output-chevron" class="chevron" aria-hidden="true">▸</span>
              <span id="output-heading">Test output</span>
              <kbd>⌘J</kbd>
            </button>
            <span id="result" role="status">Ready</span>
          </div>
          <div class="output-actions">
            <button id="output-next" class="next-inline" type="button" hidden>Next stage →</button>
            <button id="clear-log" class="ghost-btn" type="button" title="Clear output">Clear</button>
          </div>
        </div>
        <pre id="log" tabindex="0" aria-label="Command output" hidden>Run a stage to see the official tester output.</pre>
      </section>
    </main>
  </div>
`;

const byId = (id) => document.getElementById(id);
const readOnly = new Compartment();
const languageExtensions = {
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

const model = {
  catalog: [],
  installed: new Set(),
  archived: new Set(),
  workspaceRoot: '',
  profile: '',
  course: null,
  language: null,
  track: '',
  openTracks: new Set(['base']),
  filter: '',
  ready: false,
  stages: [],
  completed: [],
  files: [],
  stage: null,
  file: null,
  editor: null,
  saved: '',
  busy: false,
  loadingFile: false,
  outputOpen: false,
  sidebarCollapsed: false,
};

const isDirty = () =>
  Boolean(model.editor && model.editor.state.doc.toString() !== model.saved);

function currentTrack() {
  if (!model.course) return null;
  return (
    model.course.tracks.find((item) => item.id === model.track) ??
    model.course.tracks[0]
  );
}

function setSidebarCollapsed(collapsed) {
  model.sidebarCollapsed = collapsed;
  byId('app').classList.toggle('sidebar-collapsed', collapsed);
  byId('toggle-sidebar').setAttribute('aria-expanded', String(!collapsed));
  localStorage.setItem(STORAGE.sidebar, collapsed ? '1' : '0');
}

function setOutputOpen(open) {
  model.outputOpen = open;
  byId('output').classList.toggle('is-open', open);
  byId('log').hidden = !open;
  byId('toggle-output').setAttribute('aria-expanded', String(open));
  byId('output-chevron').textContent = open ? '▾' : '▸';
  localStorage.setItem(STORAGE.outputOpen, open ? '1' : '0');
}

function applySplitRatio(percent) {
  const clamped = Math.min(68, Math.max(24, percent));
  byId('workbench').style.setProperty('--split-left', `${clamped}%`);
  return clamped;
}

function applyOutputHeight(px) {
  const maxHeight = Math.max(240, Math.round(window.innerHeight * 0.62));
  const clamped = Math.min(maxHeight, Math.max(110, px));
  byId('output').style.setProperty('--output-height', `${clamped}px`);
  return clamped;
}

function updateControls() {
  const unavailable = model.busy || model.loadingFile;
  const dirty = isDirty();
  const currentIndex = model.stages.findIndex(
    (stage) => stage.slug === model.stage,
  );

  byId('save').disabled = unavailable || !dirty;
  byId('run').disabled =
    unavailable || !model.ready || !model.stage || !model.file;
  byId('prev-stage').disabled =
    unavailable || !model.ready || currentIndex <= 0;
  byId('next-stage').disabled =
    unavailable ||
    !model.ready ||
    currentIndex < 0 ||
    currentIndex >= model.stages.length - 1;
  byId('new-file').disabled = unavailable || !model.ready;
  byId('prepare').disabled = unavailable;
  byId('manage-courses').disabled = unavailable || !model.catalog.length;
  byId('prepare').textContent = model.busy
    ? 'Working…'
    : model.archived.has(model.profile)
      ? 'Restore workspace'
      : 'Download course';
  byId('workspace-folder').disabled = unavailable || !model.ready;

  for (const btn of byId('course-switcher').children) {
    btn.disabled = unavailable;
  }
  for (const btn of byId('language-switcher').children) {
    btn.disabled = unavailable;
  }

  const stateEl = byId('file-state');
  stateEl.textContent = dirty ? 'Unsaved' : model.file ? 'Saved' : '';
  stateEl.classList.toggle('is-dirty', dirty);

  for (const tab of byId('file-tabs').children) {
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

function setResult(text, kind = '') {
  const el = byId('result');
  el.textContent = text;
  el.className = kind;
}

function appendLog(text) {
  const log = byId('log');
  // eslint-disable-next-line no-control-regex -- ANSI terminal sequences start with ESC.
  const clean = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  log.textContent = (log.textContent + clean).slice(-150_000);
  log.scrollTop = log.scrollHeight;
}

function commandLog() {
  const channel = new Channel();
  channel.onmessage = appendLog;
  return channel;
}

function showError(error) {
  setOutputOpen(true);
  setResult('Error', 'error');
  appendLog(`\n${String(error)}\n`);
}

function renderTopSwitchers() {
  const courseEl = byId('course-switcher');
  const langEl = byId('language-switcher');
  if (!model.course || !model.language) {
    courseEl.replaceChildren();
    langEl.replaceChildren();
    return;
  }

  const quickCourses = model.catalog.filter(
    (course, index) => index < 2 || course.id === model.course.id,
  );
  const courseNodes = quickCourses.map((course) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'seg-btn';
    button.textContent = course.shortName;
    button.title = course.title;
    button.setAttribute('aria-pressed', String(course.id === model.course.id));
    button.addEventListener('click', () => {
      const preference = localStorage.getItem(`language:${course.id}`);
      const lang =
        course.languages.find(({ id }) => id === preference) ??
        course.languages.find(({ id }) => id === model.language.id) ??
        course.languages[0];
      void activateWorkspace(`${course.id}-${lang.id}`).catch(showError);
    });
    return button;
  });
  courseEl.replaceChildren(...courseNodes);

  const quickLanguages = model.course.languages
    .filter(
      ({ id }) =>
        id === model.language.id || ['go', 'python', 'javascript'].includes(id),
    )
    .sort(
      (a, b) =>
        Number(b.id === model.language.id) - Number(a.id === model.language.id),
    );
  const langNodes = quickLanguages.slice(0, 3).map((language) => {
    const id = `${model.course.id}-${language.id}`;
    const installed = model.installed.has(id);
    const button = document.createElement('button');
    const dot = document.createElement('span');
    const text = document.createElement('span');
    button.type = 'button';
    button.className = 'seg-btn';
    button.setAttribute(
      'aria-pressed',
      String(language.id === model.language.id),
    );
    button.title = `${language.title} · ${installed ? 'Downloaded' : 'Download required'}`;
    dot.className = installed ? 'lang-dot is-installed' : 'lang-dot';
    dot.setAttribute('aria-hidden', 'true');
    text.textContent = language.title;
    button.append(dot, text);
    button.addEventListener('click', () => {
      void activateWorkspace(id).catch(showError);
    });
    return button;
  });
  langEl.replaceChildren(...langNodes);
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
          button.title = 'Download course to open stage';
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
    empty.textContent = 'No matching stages.';
    list.append(empty);
  }

  const activeButton = list.querySelector('[aria-current="step"]');
  activeButton?.scrollIntoView({ block: 'nearest' });

  byId('progress-label').textContent = `${totalDone} / ${totalStages}`;
  byId('progress').max = Math.max(1, totalStages);
  byId('progress').value = totalDone;

  const current = model.stages.findIndex((stage) => stage.slug === model.stage);
  const nextStage = model.stages[current + 1];
  const canAdvance =
    current >= 0 && Boolean(nextStage) && model.completed.includes(model.stage);

  byId('stage-next-wrap').hidden = !canAdvance;
  byId('output-next').hidden = !canAdvance;
  if (nextStage) {
    byId('next-stage-name').textContent = nextStage.title;
  }
}

async function selectStage(slug, trackId) {
  if (model.busy || !model.course) return;
  const ownerTrack =
    (trackId && model.course.tracks.find((item) => item.id === trackId)) ??
    model.course.tracks.find((item) =>
      item.stages.some((stage) => stage.slug === slug),
    );
  if (!ownerTrack) return;

  const index = ownerTrack.stages.findIndex((stage) => stage.slug === slug);
  if (index < 0) return;

  model.track = ownerTrack.id;
  model.stages = ownerTrack.stages;
  model.openTracks.add(ownerTrack.id);
  model.stage = slug;
  localStorage.setItem(`track:${model.profile}`, ownerTrack.id);

  renderNavigation();

  const stage = ownerTrack.stages[index];
  byId('track-crumb').textContent = ownerTrack.title;
  byId('stage-label').textContent =
    `Stage ${index + 1} / ${ownerTrack.stages.length}`;
  byId('stage-title').textContent = stage.title;
  byId('description').textContent = 'Loading instructions…';
  byId('instructions-article').scrollTop = 0;

  const profile = model.profile;
  try {
    const [content, { renderStageMarkdown }] = await Promise.all([
      invoke('read_stage', { profile, slug }),
      import('./stage-markdown.js'),
    ]);
    if (model.profile === profile && model.stage === slug) {
      byId('description').innerHTML = renderStageMarkdown(content);
    }
  } catch (error) {
    if (model.profile === profile && model.stage === slug) {
      byId('description').textContent = String(error);
    }
  }
  updateControls();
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

async function editorFor(code) {
  const language = (await languageExtensions[model.language.id]?.()) ?? [];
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
      ]),
      basicSetup,
      language,
      syntaxHighlighting(oneDarkHighlightStyle),
      readOnly.of(EditorState.readOnly.of(false)),
      EditorView.darkTheme.of(true),
      EditorView.contentAttributes.of({ 'aria-label': 'Source code' }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) queueMicrotask(updateControls);
      }),
    ],
  });
}

async function saveSource() {
  if (!model.file || !isDirty()) return;
  const content = model.editor.state.doc.toString();
  await invoke('save_source', {
    profile: model.profile,
    name: model.file,
    content,
    expected: model.saved,
  });
  model.saved = content;
}

async function selectFile(name) {
  if (!name || name === model.file || model.busy || model.loadingFile) return;
  model.loadingFile = true;
  updateControls();
  try {
    await saveSource();
    const code = await invoke('read_source', { profile: model.profile, name });
    await editorFor(code);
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

function workspaceOptions() {
  return model.catalog.flatMap((course) =>
    course.languages.map((language) => ({
      id: `${course.id}-${language.id}`,
      course,
      language,
    })),
  );
}

function applyStatus(status) {
  Object.assign(model, {
    ready: status.ready,
    completed: status.completed,
    files: status.files,
  });
  if (status.ready) model.installed.add(model.profile);
  byId('setup-path').textContent = status.root;
  byId('setup').hidden = status.ready;
  byId('workbench').hidden = !status.ready;
  renderTopSwitchers();
  renderFiles();
  updateControls();
}

async function openInitialTrack(id) {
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

async function activateWorkspace(id, reload = false) {
  if (model.busy || model.loadingFile || (!reload && model.profile === id))
    return;
  const option = workspaceOptions().find((item) => item.id === id);
  if (!option) return;

  model.busy = true;
  updateControls();
  let status;
  try {
    await saveSource();
    status = await invoke('workspace_status', { profile: id });
  } finally {
    model.busy = false;
    updateControls();
  }

  const { course, language } = option;
  model.editor?.destroy();
  Object.assign(model, {
    profile: id,
    course,
    language,
    file: null,
    editor: null,
    saved: '',
    filter: '',
  });
  byId('stage-filter').value = '';
  byId('file-form').hidden = true;
  byId('file-error').textContent = '';
  byId('filename').placeholder = `server.${language.extension}`;
  byId('source-folder-label').textContent =
    `${language.entry.split('/').slice(0, -1).join('/')}/`;
  byId('setup-title').textContent = `${course.shortName} · ${language.title}`;
  byId('setup-details').textContent = model.archived.has(id)
    ? 'Restore the source files and resume your progress.'
    : 'Download the starter and official tester over GitHub SSH.';
  byId('log').textContent = 'Run a stage to see the official tester output.';
  setResult('Ready');
  localStorage.setItem(STORAGE.profile, id);
  localStorage.setItem(`language:${course.id}`, language.id);
  applyStatus(status);
  await Promise.all([
    openInitialTrack(localStorage.getItem(`track:${id}`) ?? 'base'),
    status.ready ? selectFile(status.files[0]) : Promise.resolve(),
  ]);
}

function stepStage(delta) {
  const track = currentTrack();
  if (!track) return;
  const index = track.stages.findIndex((stage) => stage.slug === model.stage);
  const target = track.stages[index + delta];
  if (target) void selectStage(target.slug, track.id);
}

function setupDragSplitters() {
  const vertical = byId('splitter-v');
  vertical.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const workbench = byId('workbench');
    const rect = workbench.getBoundingClientRect();
    if (!rect.width) return;
    vertical.setPointerCapture(event.pointerId);
    document.body.classList.add('is-resizing-col');

    const onMove = (moveEvent) => {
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

    const onMove = (moveEvent) => {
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

async function initialize() {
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

  await refreshCatalog();
  const saved = localStorage.getItem(STORAGE.profile);
  const first =
    workspaceOptions().find(({ id }) => id === saved) ?? workspaceOptions()[0];
  await activateWorkspace(first.id);
}

async function save() {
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

async function run() {
  if (byId('run').disabled) return;
  const slug = model.stage;
  model.busy = true;
  setOutputOpen(true);
  byId('log').textContent = '';
  setResult('Running…', 'running');
  updateControls();
  try {
    await saveSource();
    const result = await invoke('run_stage', {
      profile: model.profile,
      slug,
      log: commandLog(),
    });
    model.completed = result.completed;
    setResult(
      result.passed ? 'Passed' : 'Failed',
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

async function prepare() {
  if (model.archived.has(model.profile)) {
    await manageLocal(() =>
      invoke('manage_download', { profile: model.profile, restore: true }),
    );
    return;
  }
  model.busy = true;
  setOutputOpen(true);
  byId('log').textContent = '';
  setResult('Setting up…', 'running');
  updateControls();
  let status;
  try {
    await invoke('prepare_workspace', {
      profile: model.profile,
      log: commandLog(),
    });
    status = await invoke('workspace_status', { profile: model.profile });
    setResult('Workspace ready', 'passed');
  } catch (error) {
    showError(error);
  } finally {
    model.busy = false;
    updateControls();
  }
  if (status) {
    applyStatus(status);
    await Promise.all([
      openInitialTrack(model.track),
      selectFile(status.files[0]),
    ]);
  }
}

function closeFileForm() {
  byId('file-form').hidden = true;
  byId('file-error').textContent = '';
  byId('filename').value = '';
}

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
  byId('log').textContent = '';
  if (!model.busy) setResult('Ready');
});

byId('stage-filter').addEventListener('input', (event) => {
  model.filter = event.target.value;
  renderNavigation();
});
byId('stage-filter').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && model.filter) {
    event.preventDefault();
    model.filter = '';
    event.target.value = '';
    renderNavigation();
  }
});

byId('new-file').addEventListener('click', () => {
  const form = byId('file-form');
  form.hidden = false;
  byId('file-error').textContent = '';
  byId('filename').focus();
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
  const input = byId('filename');
  const name = input.value.trim();
  byId('file-error').textContent = '';
  model.busy = true;
  updateControls();
  let created = false;
  try {
    await saveSource();
    await invoke('create_source', { profile: model.profile, name });
    model.files = (
      await invoke('workspace_status', { profile: model.profile })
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
  const link = event.target.closest('a[href]');
  if (!link) return;
  event.preventDefault();
  invoke('open_reference', { url: link.getAttribute('href') }).catch(showError);
});

document.addEventListener('keydown', (event) => {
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
    byId('stage-filter').focus();
    byId('stage-filter').select();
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

async function refreshCatalog() {
  const { courses, installed, archived, root } = await invoke('course_catalog');
  model.catalog = courses;
  model.installed = new Set(installed);
  model.archived = new Set(archived);
  model.workspaceRoot = root;
}

async function manageLocal(action) {
  if (model.busy || model.loadingFile) return;
  model.busy = true;
  updateControls();
  let changed;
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

const courseManager = createCourseManager({
  state: () => model,
  openLink: (url) => invoke('open_reference', { url }),
  search: (refresh) => invoke('search_upstream', { refresh }),
  inspect: (id) => manageLocal(() => invoke('inspect_upstream', { id })),
  select: async (id, download) => {
    try {
      await activateWorkspace(id);
      if (download) await prepare();
    } catch (error) {
      showError(error);
    }
  },
  configure: (reset) =>
    manageLocal(() => invoke('choose_workspace', { reset })),
  relocate: (target) => manageLocal(() => invoke('manage_download', target)),
});

byId('manage-courses').addEventListener('click', () => courseManager.open());

initialize().catch(showError);
