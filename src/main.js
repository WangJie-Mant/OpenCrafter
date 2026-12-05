import { Channel, invoke } from '@tauri-apps/api/core';
import { basicSetup, EditorView } from 'codemirror';
import { Compartment, EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { syntaxHighlighting } from '@codemirror/language';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import './style.css';

document.querySelector('#app').innerHTML = `
  <aside class="sidebar">
    <div class="brand"><span class="brand-icon" aria-hidden="true">›_</span><span>AutoCrafter</span></div>
    <button id="course-switcher" class="course" type="button" aria-haspopup="dialog" disabled>
      <span class="course-icon" aria-hidden="true">◇</span>
      <span class="course-name"><strong id="course-name">Courses</strong><span id="course-language" class="muted"></span></span>
      <span aria-hidden="true" class="muted">⌄</span>
    </button>
    <label class="track-picker" for="tracks">Stage track<select id="tracks" disabled></select></label>
    <div class="progress-line"><span>Track progress</span><span id="progress-label">0 / 0</span></div>
    <progress id="progress" aria-label="Track progress" max="1" value="0"></progress>
    <nav class="stages" aria-label="Stages" id="stages"></nav>
    <button id="workspace-folder" class="sidebar-foot" type="button" disabled><span class="status-dot"></span>Open workspace folder</button>
  </aside>
  <main class="main">
    <header class="toolbar">
      <div class="breadcrumb"><span id="course-short-name">Courses</span> <span aria-hidden="true">/</span> <strong id="breadcrumb">Go</strong></div>
      <div class="toolbar-controls">
        <button id="save" type="button" disabled>Save <kbd>⌘ S</kbd></button>
        <button id="run" class="primary" type="button" disabled><span aria-hidden="true">▷</span> Run tests</button>
      </div>
    </header>
    <section id="setup" class="setup" hidden>
      <div class="setup-card">
        <h1 id="setup-title">Download workspace</h1>
        <p id="setup-details">Download the starter and official tester over GitHub SSH.</p>
        <code id="setup-path"></code>
        <button id="prepare" class="primary" type="button">Download course</button>
      </div>
    </section>
    <div id="workbench" class="workbench" hidden>
      <section class="instructions" aria-labelledby="stage-title">
        <div class="section-bar"><span>Instructions</span><span id="stage-label" class="muted"></span></div>
        <article>
          <h1 id="stage-title"></h1>
          <div id="description" class="markdown"></div>
          <button id="next" type="button" hidden>Next stage <span aria-hidden="true">→</span></button>
        </article>
      </section>
      <section class="source" aria-label="Source editor">
        <div class="section-bar">
          <div class="file-control"><span id="file-language" class="file-icon" aria-hidden="true"></span><select id="files" aria-label="Source file"></select></div>
          <button id="new-file" type="button" aria-label="New source file" title="New source file">+</button>
        </div>
        <form id="file-form" class="file-form" hidden>
          <label for="filename">New source file</label>
          <input id="filename" placeholder="server.go" autocomplete="off" required>
          <button type="submit">Create</button><button id="cancel-file" type="button">Cancel</button>
        </form>
        <div id="editor"></div>
        <div class="editor-foot"><span id="file-path"></span><span id="file-state"></span></div>
      </section>
    </div>
    <section class="output" aria-labelledby="output-heading">
      <div class="section-bar"><span id="output-heading">Test output</span><span id="result" role="status">Ready</span></div>
      <pre id="log" tabindex="0" aria-label="Command output">Run a stage to see the official tester output.</pre>
    </section>
  </main>
  <dialog id="course-dialog" aria-labelledby="course-dialog-title">
    <form id="course-form">
      <div class="dialog-header"><h2 id="course-dialog-title">Course library</h2><button type="button" id="close-library" aria-label="Close course library">×</button></div>
      <div id="courses" class="library-choices" role="group" aria-label="Challenge"></div>
      <div id="languages" class="library-choices languages" role="group" aria-label="Language"></div>
      <p class="muted" id="selection-summary"></p>
      <div class="dialog-actions"><button type="submit" class="primary" id="select-workspace">Open workspace</button></div>
    </form>
  </dialog>
`;

const byId = (id) => document.getElementById(id);
const readOnly = new Compartment();
const languageExtensions = {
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
  libraryCourse: null,
  libraryLanguage: null,
  installed: new Set(),
  profile: '',
  course: null,
  language: null,
  track: '',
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
};

const isDirty = () =>
  Boolean(model.editor && model.editor.state.doc.toString() !== model.saved);

function updateControls() {
  const unavailable = model.busy || model.loadingFile;
  byId('save').disabled = unavailable || !isDirty();
  byId('run').disabled =
    unavailable || !model.ready || !model.stage || !model.file;
  byId('files').disabled = unavailable;
  byId('new-file').disabled = unavailable;
  byId('prepare').disabled = unavailable;
  byId('prepare').textContent = model.busy ? 'Downloading…' : 'Download course';
  byId('course-switcher').disabled =
    unavailable || !model.catalog.length || !model.course;
  byId('tracks').disabled = unavailable || !model.ready;
  byId('workspace-folder').disabled = unavailable || !model.ready;
  byId('file-state').textContent = isDirty()
    ? 'Unsaved changes'
    : model.file
      ? 'Saved locally'
      : '';
  if (model.editor && model.editor.state.readOnly !== unavailable) {
    model.editor.dispatch({
      effects: readOnly.reconfigure(EditorState.readOnly.of(unavailable)),
    });
  }
}

function setResult(text, kind = '') {
  byId('result').textContent = text;
  byId('result').className = kind;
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
  setResult('Error', 'error');
  appendLog(`\n${String(error)}\n`);
}

function completedInTrack() {
  return model.stages.filter((stage) => model.completed.includes(stage.slug))
    .length;
}

function renderNavigation() {
  const list = byId('stages');
  list.replaceChildren();
  for (const [index, stage] of model.stages.entries()) {
    const button = document.createElement('button');
    const step = document.createElement('span');
    const label = document.createElement('span');
    const completed = model.completed.includes(stage.slug);
    step.className = completed ? 'step step-done' : 'step';
    step.textContent = completed ? '✓' : String(index + 1).padStart(2, '0');
    if (completed)
      button.setAttribute('aria-label', `${stage.title}, completed`);
    label.textContent = stage.title;
    button.append(step, label);
    button.type = 'button';
    button.disabled = !model.ready;
    if (stage.slug === model.stage) button.setAttribute('aria-current', 'step');
    button.addEventListener('click', () => selectStage(stage.slug));
    list.append(button);
  }
  byId('progress-label').textContent =
    `${completedInTrack()} / ${model.stages.length}`;
  byId('progress').max = Math.max(1, model.stages.length);
  byId('progress').value = completedInTrack();
  const current = model.stages.findIndex((stage) => stage.slug === model.stage);
  byId('next').hidden =
    current < 0 ||
    current === model.stages.length - 1 ||
    !model.completed.includes(model.stage);
}

async function selectStage(slug) {
  if (model.busy) return;
  const index = model.stages.findIndex((stage) => stage.slug === slug);
  if (index < 0) return;
  model.stage = slug;
  renderNavigation();
  const stage = model.stages[index];
  byId('breadcrumb').textContent = stage.title;
  byId('stage-label').textContent =
    `Stage ${index + 1} of ${model.stages.length}`;
  byId('stage-title').textContent = stage.title;
  byId('description').textContent = 'Loading instructions…';
  const profile = model.profile;
  try {
    const [content, { renderStageMarkdown }] = await Promise.all([
      invoke('read_stage', { profile, slug }),
      import('./stage-markdown.js'),
    ]);
    if (model.profile === profile && model.stage === slug)
      byId('description').innerHTML = renderStageMarkdown(content);
  } catch (error) {
    if (model.profile === profile && model.stage === slug)
      byId('description').textContent = String(error);
  }
  updateControls();
}

function renderFiles() {
  byId('files').replaceChildren(
    ...model.files.map((name) => new Option(name, name)),
  );
  byId('files').value = model.file ?? '';
}

async function editorFor(code) {
  const language = await languageExtensions[model.language.id]();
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
    byId('file-path').textContent = `app/${name}`;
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
  updateControls();
}

function showTrackOptions() {
  byId('tracks').replaceChildren(
    ...model.course.tracks.map((track) => {
      const done = track.stages.filter(({ slug }) =>
        model.completed.includes(slug),
      ).length;
      return new Option(
        `${track.title} (${done}/${track.stages.length})`,
        track.id,
      );
    }),
  );
  byId('tracks').value = model.track;
}

async function showTrack(id) {
  if (!model.course || model.busy) return;
  const track =
    model.course.tracks.find((item) => item.id === id) ??
    model.course.tracks[0];
  model.track = track.id;
  model.stage = null;
  model.stages = track.stages;
  showTrackOptions();
  localStorage.setItem(`track:${model.profile}`, track.id);
  renderNavigation();
  if (model.ready) {
    const next = track.stages.find(
      ({ slug }) => !model.completed.includes(slug),
    );
    await selectStage(next?.slug ?? track.stages[0].slug);
  }
}

async function activateWorkspace(id) {
  if (model.busy || model.loadingFile) return;
  const option = workspaceOptions().find((item) => item.id === id);
  if (!option) return;
  if (model.profile === id) {
    byId('course-dialog').close();
    return;
  }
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
  });
  byId('course-dialog').close();
  byId('file-form').hidden = true;
  byId('course-name').textContent = course.title;
  byId('course-language').textContent = language.title;
  byId('course-short-name').textContent = course.shortName;
  byId('breadcrumb').textContent = language.title;
  byId('file-language').textContent = language.extension;
  byId('filename').placeholder = `server.${language.extension}`;
  byId('setup-title').textContent = `${course.shortName} · ${language.title}`;
  byId('setup-details').textContent =
    language.id === 'python'
      ? 'Download the starter and tester over GitHub SSH. The Python starter uses uv.'
      : 'Download the starter and official tester over GitHub SSH.';
  byId('log').textContent = 'Run a stage to see the official tester output.';
  setResult('Ready');
  localStorage.setItem('autocrafter-profile', id);
  applyStatus(status);
  await Promise.all([
    showTrack(localStorage.getItem(`track:${id}`) ?? 'base'),
    status.ready ? selectFile(status.files[0]) : Promise.resolve(),
  ]);
}

function selectedWorkspace() {
  return `${model.libraryCourse.id}-${model.libraryLanguage.id}`;
}

function renderChoices(element, options, selected, onChoose, focus) {
  const nodes = options.map((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = option.title;
    button.setAttribute('aria-pressed', String(option === selected));
    button.addEventListener('click', () => onChoose(option));
    return button;
  });
  element.replaceChildren(...nodes);
  if (focus) nodes[options.indexOf(selected)]?.focus();
}

function showLibrary(focus) {
  const course = model.libraryCourse;
  renderChoices(
    byId('courses'),
    model.catalog,
    course,
    (option) => {
      model.libraryCourse = option;
      model.libraryLanguage =
        option.languages.find(({ id }) => id === model.libraryLanguage.id) ??
        option.languages[0];
      showLibrary('course');
    },
    focus === 'course',
  );
  renderChoices(
    byId('languages'),
    course.languages,
    model.libraryLanguage,
    (option) => {
      model.libraryLanguage = option;
      showLibrary('language');
    },
    focus === 'language',
  );
  const count = course.tracks.reduce(
    (total, track) => total + track.stages.length,
    0,
  );
  const installed = model.installed.has(selectedWorkspace());
  byId('selection-summary').textContent =
    `${count} stages · ${installed ? 'Downloaded' : 'Available to download'}`;
  byId('select-workspace').textContent = installed
    ? 'Open workspace'
    : 'Select workspace';
}

async function initialize() {
  const { courses, installed } = await invoke('course_catalog');
  model.catalog = courses;
  model.installed = new Set(installed);
  const saved = localStorage.getItem('autocrafter-profile');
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
  byId('log').textContent = '';
  setResult('Running…');
  updateControls();
  try {
    await saveSource();
    const result = await invoke('run_stage', {
      profile: model.profile,
      slug,
      log: commandLog(),
    });
    model.completed = result.completed;
    showTrackOptions();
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
  model.busy = true;
  byId('log').textContent = '';
  setResult('Setting up…');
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
    await Promise.all([showTrack(model.track), selectFile(status.files[0])]);
  }
}

byId('save').addEventListener('click', save);
byId('run').addEventListener('click', run);
byId('prepare').addEventListener('click', () => prepare().catch(showError));
byId('files').addEventListener('change', (event) =>
  selectFile(event.target.value),
);
byId('next').addEventListener('click', () => {
  const index = model.stages.findIndex((stage) => stage.slug === model.stage);
  if (model.stages[index + 1]) void selectStage(model.stages[index + 1].slug);
});
byId('new-file').addEventListener('click', () => {
  byId('file-form').hidden = false;
  byId('filename').focus();
});
byId('cancel-file').addEventListener('click', () => {
  byId('file-form').hidden = true;
});
byId('file-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (model.busy || model.loadingFile) return;
  const input = byId('filename');
  const name = input.value.trim();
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
    input.value = '';
    event.target.hidden = true;
  } catch (error) {
    showError(error);
  } finally {
    model.busy = false;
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
  if (
    (event.metaKey || event.ctrlKey) &&
    event.key.toLowerCase() === 's' &&
    !event.defaultPrevented
  ) {
    event.preventDefault();
    void save();
  }
});
window.addEventListener('beforeunload', (event) => {
  if (isDirty()) {
    event.preventDefault();
    event.returnValue = '';
  }
});

byId('course-switcher').addEventListener('click', () => {
  model.libraryCourse = model.course;
  model.libraryLanguage = model.language;
  showLibrary();
  byId('course-dialog').showModal();
});
byId('close-library').addEventListener('click', () =>
  byId('course-dialog').close(),
);
byId('course-form').addEventListener('submit', (event) => {
  event.preventDefault();
  activateWorkspace(selectedWorkspace()).catch((error) => {
    byId('selection-summary').textContent = String(error);
    showError(error);
  });
});
byId('tracks').addEventListener('change', (event) =>
  showTrack(event.target.value).catch(showError),
);
byId('workspace-folder').addEventListener('click', () =>
  invoke('open_workspace', { profile: model.profile }).catch(showError),
);

initialize().catch(showError);
