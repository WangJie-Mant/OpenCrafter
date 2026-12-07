import {
  catalogLanguages,
  courseMatches,
  learningResources,
} from './course-discovery.ts';
import { createSetupProgressView } from './setup-progress.ts';
import toolchainsJson from '../catalog/toolchains.json' with { type: 'json' };
import type {
  Course,
  CourseLanguage,
  SetupProgressState,
  ToolchainEntry,
  TranslatorFn,
  UpstreamCourse,
  UpstreamSearchResponse,
} from './types.ts';

const toolchains = toolchainsJson as Record<string, ToolchainEntry>;

type ManagerView = 'browse' | 'configure' | 'downloading';
type ManagerScope = 'all' | 'installed' | 'discover' | 'removed';

interface CourseVariant {
  id: string;
  language: CourseLanguage;
}

interface CatalogBucketEntry {
  course: Course;
  matches: CourseVariant[];
  variants: CourseVariant[];
}

interface PendingRemoval {
  cardKey: string;
  label: string;
  target: { profile: string };
  allowAll: boolean;
  courseTitle: string;
  courseId: string;
  removeVscode: boolean;
}

interface DownloadTarget {
  profileId: string;
  courseTitle: string;
  langTitle: string;
}

export interface CourseManagerState {
  catalog: Course[];
  installed: Set<string>;
  archived: Set<string>;
  vscode?: Set<string>;
  vscodeCached?: Set<string>;
  profile: string;
  language?: CourseLanguage | null;
  activeLanguage?: CourseLanguage | null;
}

export interface DownloadCallbacks {
  onLog: (chunk: unknown) => void;
  onPhase: (patch: Partial<SetupProgressState>) => void;
}

export interface RelocateRequest {
  profile?: string;
  course?: string;
  restore: boolean;
  removeVscode?: boolean;
}

export interface CourseManagerOptions {
  state: () => CourseManagerState;
  t: TranslatorFn;
  select: (profileId: string) => Promise<void>;
  downloadAndOpen: (
    profileId: string,
    callbacks: DownloadCallbacks,
  ) => Promise<string[] | undefined>;
  relocate: (request: RelocateRequest) => Promise<string[] | void>;
  openLink: (url: string) => Promise<void>;
  openVsCode: (profile: string) => Promise<void>;
  search: (force: boolean) => Promise<UpstreamSearchResponse>;
  inspect: (courseId: string) => Promise<void>;
}

export interface CourseManagerController {
  open(): void;
  refreshView(): void;
}

const ICON_BACK = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m15 18-6-6 6-6"/>
  </svg>
`;

const template = `
  <dialog id="course-manager" class="modal-dialog course-manager" aria-labelledby="manager-title">
    <div class="modal-head">
      <div class="manager-title-wrap">
        <button id="manager-back" class="ghost-btn btn-with-icon" type="button" hidden>
          ${ICON_BACK}
          <span id="manager-back-label"></span>
        </button>
        <h2 id="manager-title"></h2>
        <span id="manager-sync-meta" class="manager-sync-meta"></span>
      </div>
      <div class="manager-head-actions">
        <button id="manager-refresh" class="ghost-btn" type="button"></button>
        <button id="manager-close" class="icon-btn" type="button" aria-label="Close">×</button>
      </div>
    </div>

    <div id="manager-browse-view" class="manager-browse-view">
      <div class="manager-controls">
        <div class="manager-search-row">
          <div class="manager-search-box">
            <svg class="manager-search-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="4.8" stroke="currentColor" stroke-width="1.4"/>
              <path d="m10.7 10.7 3.3 3.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
            </svg>
            <input id="manager-query" type="search" autocomplete="off" spellcheck="false">
            <button id="manager-clear-query" class="manager-clear-btn" type="button" hidden>×</button>
          </div>
          <select id="manager-language" class="manager-lang-select"></select>
        </div>

        <div class="manager-toolbar-row">
          <div id="manager-tabs" class="manager-tabs" role="tablist">
            <button id="manager-tab-all" class="manager-tab" type="button" role="tab" data-scope="all" aria-selected="true"></button>
            <button id="manager-tab-installed" class="manager-tab" type="button" role="tab" data-scope="installed" aria-selected="false"></button>
            <button id="manager-tab-discover" class="manager-tab" type="button" role="tab" data-scope="discover" aria-selected="false"></button>
            <button id="manager-tab-removed" class="manager-tab" type="button" role="tab" data-scope="removed" aria-selected="false"></button>
          </div>
          <button id="manager-resource" class="manager-resource-link" type="button" hidden></button>
        </div>
      </div>

      <div id="manager-banner" class="manager-banner" role="status" hidden></div>

      <div id="manager-courses" class="manager-courses"></div>

      <div class="manager-foot">
        <span id="manager-summary"></span>
        <span id="manager-upstream" class="manager-upstream"></span>
      </div>
    </div>

    <div id="manager-configure-view" class="manager-stage-view" hidden>
      <div class="manager-configure-body">
        <div class="manager-configure-header">
          <h3 id="manager-configure-course"></h3>
          <p id="manager-configure-meta" class="manager-configure-meta"></p>
        </div>
        <div class="manager-configure-section">
          <h4 id="manager-configure-lang-title"></h4>
          <p id="manager-configure-lang-desc" class="setting-note"></p>
          <div id="manager-configure-langs" class="configure-lang-grid" role="radiogroup"></div>
          <p id="manager-configure-runtime" class="setting-note" hidden></p>
          <p id="manager-configure-extension" class="setting-note" hidden></p>
        </div>
      </div>
      <div class="manager-stage-foot">
        <button id="manager-configure-cancel" type="button"></button>
        <button id="manager-configure-vscode" type="button" hidden></button>
        <button id="manager-configure-start" class="primary-sm" type="button"></button>
      </div>
    </div>

    <div id="manager-download-view" class="manager-stage-view" hidden>
      <div class="manager-download-body">
        <div class="manager-configure-header">
          <h3 id="manager-download-heading"></h3>
          <p id="manager-download-subtitle" class="manager-configure-meta"></p>
        </div>
        <div id="manager-download-progress"></div>
      </div>
      <div id="manager-download-foot" class="manager-stage-foot" hidden>
        <button id="manager-download-back" type="button"></button>
        <button id="manager-download-retry" class="primary-sm" type="button"></button>
      </div>
    </div>
  </dialog>
`;

export function createCourseManager({
  state,
  t,
  select,
  downloadAndOpen,
  relocate,
  openLink,
  openVsCode,
  search,
  inspect,
}: CourseManagerOptions): CourseManagerController {
  document.body.insertAdjacentHTML('beforeend', template);
  const find = <T extends HTMLElement = HTMLElement>(id: string): T =>
    document.getElementById(`manager-${id}`) as T;
  const dialog = document.getElementById('course-manager') as HTMLDialogElement;
  const choices = new Map<string, string>();

  let view: ManagerView = 'browse';
  let scope: ManagerScope = 'all';
  let languageFilter = '';
  let remoteCourses: UpstreamCourse[] = [];
  let updatedAt = 0;
  let upstreamWarning = '';
  let bannerText = '';
  let bannerKind = 'info';
  let searching = false;
  let busy = false;
  let inspectingId = '';
  let pendingRemoval: PendingRemoval | null = null;

  let configureCourseId = '';
  let configureLangId = '';

  let downloadTarget: DownloadTarget | null = null;
  let downloadFailed = false;

  const progressView = createSetupProgressView(find('download-progress'), {
    t,
  });

  function setBanner(text: string, kind = 'info'): void {
    bannerText = text;
    bannerKind = kind;
    const banner = find('banner');
    banner.textContent = text;
    banner.dataset.kind = kind;
    banner.hidden = !text;
  }

  function clearBanner(): void {
    setBanner('');
  }

  function cancelRemoval(): void {
    pendingRemoval = null;
  }

  async function refresh(force: boolean): Promise<void> {
    if (searching) return;
    searching = true;
    render();
    try {
      const result = await search(force);
      remoteCourses = result.courses ?? [];
      updatedAt = result.updatedAt ?? 0;
      upstreamWarning = result.warning ?? '';
    } catch (error) {
      upstreamWarning = String(error);
    } finally {
      searching = false;
      render();
    }
  }

  async function operate(
    action: () => Promise<void>,
    pendingMsg = '',
    courseId = '',
  ): Promise<void> {
    if (busy) return;
    cancelRemoval();
    busy = true;
    inspectingId = courseId;
    if (pendingMsg) setBanner(pendingMsg, 'info');
    else clearBanner();
    render();
    try {
      await action();
      if (bannerText === pendingMsg) clearBanner();
    } catch (error) {
      setBanner(String(error), 'error');
    } finally {
      busy = false;
      inspectingId = '';
      render();
    }
  }

  function openConfigureView(
    courseId: string,
    selectedLanguage?: string,
  ): void {
    const ctx = state();
    const course = ctx.catalog.find(({ id }) => id === courseId);
    if (!course || !course.languages.length) return;
    configureCourseId = course.id;
    const preferred = [
      selectedLanguage,
      languageFilter,
      ctx.language?.id,
      localStorage.getItem(`language:${course.id}`),
      'go',
      'python',
      'rust',
    ].find(
      (langId): langId is string =>
        Boolean(langId) && course.languages.some((l) => l.id === langId),
    );
    configureLangId = preferred ?? course.languages[0].id;
    view = 'configure';
    render();
  }

  async function startDownloadFlow(
    profileId: string,
    courseTitle: string,
    langTitle: string,
  ): Promise<void> {
    if (busy) return;
    busy = true;
    downloadFailed = false;
    downloadTarget = { profileId, courseTitle, langTitle };
    view = 'downloading';
    progressView.reset();
    render();

    try {
      const warnings = await downloadAndOpen(profileId, {
        onLog: (chunk) => progressView.appendLog(chunk),
        onPhase: (patch) => progressView.update(patch),
      });
      if (warnings?.length) {
        downloadFailed = true;
        progressView.setError(warnings.join('\n'));
        busy = false;
        render();
        return;
      }
      progressView.update({
        step: 4,
        percent: 100,
        detailKey: 'setup.stepDone',
        finished: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 180));
      busy = false;
      view = 'browse';
      downloadTarget = null;
      dialog.close();
    } catch (error) {
      downloadFailed = true;
      progressView.setError(String(error));
      busy = false;
      render();
    }
  }

  function renderConfigureView() {
    const ctx = state();
    const course = ctx.catalog.find(({ id }) => id === configureCourseId);
    if (!course) {
      view = 'browse';
      render();
      return;
    }

    const totalStages = course.tracks.reduce(
      (sum, track) => sum + track.stages.length,
      0,
    );
    find('configure-course').textContent = course.title;
    find('configure-meta').textContent = [
      t('manager.languagesCount', { count: course.languages.length }),
      t('manager.stagesCount', { count: totalStages }),
    ].join(' · ');

    find('configure-lang-title').textContent = t('manager.chooseLanguageTitle');
    find('configure-lang-desc').textContent = t('manager.chooseLanguageDesc');

    const grid = find('configure-langs');
    grid.setAttribute('aria-label', t('manager.chooseLanguageTitle'));
    grid.replaceChildren(
      ...course.languages.map((lang) => {
        const id = `${course.id}-${lang.id}`;
        const installed = ctx.installed.has(id);
        const selected = lang.id === configureLangId;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'radio';
        btn.className = 'configure-lang-btn';
        btn.setAttribute('aria-checked', String(selected));
        btn.disabled = busy;

        const dot = document.createElement('span');
        dot.className = installed ? 'lang-dot is-installed' : 'lang-dot';
        dot.setAttribute('aria-hidden', 'true');

        const label = document.createElement('span');
        label.className = 'configure-lang-name';
        label.textContent = lang.title;

        btn.append(dot, label);
        btn.addEventListener('click', () => {
          configureLangId = lang.id;
          renderConfigureView();
        });
        return btn;
      }),
    );

    const activeLang =
      course.languages.find((l) => l.id === configureLangId) ??
      course.languages[0];
    configureLangId = activeLang.id;

    const runtimeEl = find('configure-runtime');
    const server = toolchains[activeLang.id]?.server[0];
    const tools = [...activeLang.runtime, server].filter(Boolean);
    if (tools.length) {
      runtimeEl.hidden = false;
      runtimeEl.textContent = t('manager.runtimePrefix', {
        tools: tools.join(', '),
      });
    } else {
      runtimeEl.hidden = true;
    }

    const profileId = `${course.id}-${activeLang.id}`;
    const isInstalled = ctx.installed.has(profileId);
    const isArchived = !isInstalled && ctx.archived.has(profileId);
    const extension = toolchains[activeLang.id]?.extension;
    const extensionNote = find('configure-extension');
    extensionNote.hidden = !extension || isArchived;
    extensionNote.textContent =
      extensionNote.hidden || !extension
        ? ''
        : t(
            ctx.vscodeCached?.has(profileId)
              ? 'manager.vscodeCached'
              : 'manager.vscodeLanguageSupport',
            { extension },
          );

    const cancelBtn = find<HTMLButtonElement>('configure-cancel');
    cancelBtn.textContent = t('manager.cancel');
    cancelBtn.disabled = busy;
    const vscodeButton = find<HTMLButtonElement>('configure-vscode');
    vscodeButton.hidden = !isInstalled || !ctx.vscode?.has(profileId);
    vscodeButton.disabled = busy;
    vscodeButton.textContent = t('manager.openVscode');

    const startBtn = find<HTMLButtonElement>('configure-start');
    startBtn.disabled = busy;
    startBtn.textContent = isInstalled
      ? t('manager.configureEnvironment')
      : isArchived
        ? t('manager.restore')
        : t('manager.downloadAndOpen');
  }

  function renderDownloadView() {
    if (!downloadTarget) return;
    find('download-heading').textContent =
      `${downloadTarget.courseTitle} · ${downloadTarget.langTitle}`;
    find('download-subtitle').textContent = t('manager.downloadingSubtitle');
    progressView.render();

    const foot = find('download-foot');
    foot.hidden = !downloadFailed;
    find('download-back').textContent = t('manager.backToList');
    find('download-retry').textContent = t('setup.retry');
  }

  function renderCatalogCard(
    course: Course,
    matches: CourseVariant[],
    variants: CourseVariant[],
    ctx: CourseManagerState,
  ): HTMLElement {
    const { installed, archived, profile, activeLanguage } = ctx;
    const card = document.createElement('section');
    card.className = 'course-card';

    const main = document.createElement('div');
    main.className = 'course-card-main';

    const titleRow = document.createElement('div');
    titleRow.className = 'course-card-title-row';
    const heading = document.createElement('h3');
    heading.textContent = course.title;

    const installedCount = variants.filter(({ id }) =>
      installed.has(id),
    ).length;
    const removedCount = variants.filter(
      ({ id }) => !installed.has(id) && archived.has(id),
    ).length;

    const status = document.createElement('span');
    status.className = 'course-status';
    if (installedCount > 0) {
      status.classList.add('is-downloaded');
      status.textContent =
        installedCount > 1
          ? t('manager.downloadedCount', { count: installedCount })
          : t('manager.statusDownloaded');
    } else if (removedCount > 0) {
      status.classList.add('is-removed');
      status.textContent = t('manager.statusRemoved');
    } else {
      status.textContent = t('manager.statusAvailable');
    }
    titleRow.append(heading, status);

    const savedLanguage = localStorage.getItem(`language:${course.id}`);
    const firstInstalled = matches.find(({ id }) => installed.has(id))?.id;
    const firstArchived = matches.find(({ id }) => archived.has(id))?.id;
    const chosen = [
      choices.get(course.id),
      languageFilter ? `${course.id}-${languageFilter}` : '',
      matches.some((item) => item.id === profile) ? profile : '',
      firstInstalled,
      firstArchived,
      `${course.id}-${savedLanguage}`,
      `${course.id}-${activeLanguage?.id}`,
    ].find((id) => id && matches.some((item) => item.id === id));

    const selectedItem =
      matches.find((item) => item.id === chosen) ?? matches[0];
    const selectedId = selectedItem.id;
    const selectedLang = selectedItem.language;
    const isInstalled = installed.has(selectedId);
    const isArchived = !isInstalled && archived.has(selectedId);

    const meta = document.createElement('div');
    meta.className = 'course-card-meta';
    const parts = [
      t('manager.languagesCount', { count: course.languages.length }),
    ];
    if (selectedLang.runtime.length) {
      parts.push(
        t('manager.runtimePrefix', {
          tools: selectedLang.runtime.join(', '),
        }),
      );
    }
    if (course.unavailable?.length) {
      parts.push(course.unavailable.join(' · '));
    }
    meta.textContent = parts.join(' · ');

    main.append(titleRow, meta);

    const actions = document.createElement('div');
    actions.className = 'course-card-actions';

    const langSelect = document.createElement('select');
    langSelect.className = 'course-lang-select';
    langSelect.setAttribute('aria-label', `${course.shortName} language`);
    for (const { id, language } of matches) {
      const suffix = installed.has(id)
        ? ` · ${t('manager.statusDownloaded')}`
        : archived.has(id)
          ? ` · ${t('manager.statusRemoved')}`
          : '';
      langSelect.add(new Option(language.title + suffix, id));
    }
    langSelect.value = selectedId;
    langSelect.disabled = busy;
    langSelect.addEventListener('change', () => {
      choices.set(course.id, langSelect.value);
      cancelRemoval();
      render();
      find('courses')
        .querySelector<HTMLSelectElement>(
          `select[aria-label="${CSS.escape(course.shortName)} language"]`,
        )
        ?.focus();
    });

    const primaryBtn = document.createElement('button');
    primaryBtn.type = 'button';
    primaryBtn.className = isInstalled ? 'primary-sm' : 'course-action-btn';
    primaryBtn.textContent = isInstalled
      ? t('manager.open')
      : isArchived
        ? t('manager.restore')
        : t('manager.download');
    primaryBtn.disabled = busy;
    primaryBtn.addEventListener('click', () => {
      if (!isInstalled && !isArchived) {
        void startDownloadFlow(
          selectedId,
          course.shortName,
          selectedLang.title,
        );
        return;
      }
      void operate(async () => {
        if (isArchived) await relocate({ profile: selectedId, restore: true });
        await select(selectedId);
        dialog.close();
      });
    });

    actions.append(langSelect, primaryBtn);

    if (isInstalled) {
      const configureBtn = document.createElement('button');
      configureBtn.type = 'button';
      configureBtn.className = 'ghost-btn';
      configureBtn.textContent = t('manager.configureEnvironment');
      configureBtn.disabled = busy;
      configureBtn.addEventListener('click', () =>
        openConfigureView(course.id, selectedLang.id),
      );
      actions.append(configureBtn);
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'ghost-btn danger-ghost';
      removeBtn.textContent = t('manager.remove');
      removeBtn.disabled = busy;
      removeBtn.addEventListener('click', () => {
        pendingRemoval = {
          cardKey: course.id,
          label: `${course.shortName} · ${selectedLang.title}`,
          target: { profile: selectedId },
          allowAll: installedCount > 1,
          courseTitle: course.title,
          courseId: course.id,
          removeVscode: false,
        };
        render();
      });
      actions.append(removeBtn);
    } else if (
      scope !== 'removed' &&
      installedCount === 0 &&
      removedCount === 0 &&
      remoteCourses.some(({ id, tester }) => id === course.id && tester)
    ) {
      const latestBtn = document.createElement('button');
      latestBtn.type = 'button';
      latestBtn.className = 'ghost-btn';
      latestBtn.textContent =
        inspectingId === course.id
          ? t('manager.checking')
          : t('manager.checkLatest');
      latestBtn.disabled = busy;
      latestBtn.addEventListener('click', () => {
        void operate(
          () => inspect(course.id),
          t('manager.checkingCommits'),
          course.id,
        );
      });
      actions.append(latestBtn);
    }

    card.append(main, actions);

    if (pendingRemoval?.cardKey === course.id) {
      const removal = pendingRemoval;
      card.classList.add('is-confirming');
      const confirmBar = document.createElement('div');
      confirmBar.className = 'course-confirm-bar';

      const prompt = document.createElement('span');
      prompt.textContent = t('manager.confirmRemovePrompt', {
        label: removal.label,
      });
      const options = document.createElement('div');
      options.append(prompt);
      const targets = removal.allowAll
        ? variants.filter(({ id }) => installed.has(id))
        : [selectedItem];
      const hasExtension = targets.some(
        ({ language }) => toolchains[language.id]?.extension,
      );
      if (hasExtension) {
        const label = document.createElement('label');
        label.className = 'setting-note';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = removal.removeVscode;
        checkbox.addEventListener('change', () => {
          removal.removeVscode = checkbox.checked;
        });
        label.append(checkbox, t('manager.removeVscode'));
        options.append(document.createElement('br'), label);
      }

      const confirmBtns = document.createElement('div');
      confirmBtns.className = 'course-confirm-btns';

      const confirmOne = document.createElement('button');
      confirmOne.type = 'button';
      confirmOne.className = 'danger-sm';
      confirmOne.textContent = t('manager.confirm');
      confirmOne.disabled = busy;
      confirmOne.addEventListener('click', () => {
        const { target, removeVscode } = removal;
        void operate(async () => {
          const warnings = await relocate({
            ...target,
            restore: false,
            removeVscode,
          });
          if (warnings?.length) setBanner(warnings.join('\n'), 'error');
        });
      });
      confirmBtns.append(confirmOne);

      if (removal.allowAll) {
        const confirmAll = document.createElement('button');
        confirmAll.type = 'button';
        confirmAll.className = 'danger-outline-sm';
        confirmAll.textContent = t('manager.removeAll');
        confirmAll.disabled = busy;
        confirmAll.addEventListener('click', () => {
          const { courseId, removeVscode } = removal;
          void operate(async () => {
            const warnings = await relocate({
              course: courseId,
              restore: false,
              removeVscode,
            });
            if (warnings?.length) setBanner(warnings.join('\n'), 'error');
          });
        });
        confirmBtns.append(confirmAll);
      }

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ghost-btn';
      cancelBtn.textContent = t('manager.cancel');
      cancelBtn.disabled = busy;
      cancelBtn.addEventListener('click', () => {
        cancelRemoval();
        render();
      });
      confirmBtns.append(cancelBtn);

      confirmBar.append(options, confirmBtns);
      card.append(confirmBar);
    }

    return card;
  }

  function renderRemoteCard(course: UpstreamCourse): HTMLElement {
    const card = document.createElement('section');
    card.className = 'course-card is-remote';

    const main = document.createElement('div');
    main.className = 'course-card-main';

    const titleRow = document.createElement('div');
    titleRow.className = 'course-card-title-row';
    const heading = document.createElement('h3');
    heading.textContent = course.title;

    const status = document.createElement('span');
    status.className = 'course-status is-remote';
    status.textContent = course.tester
      ? t('manager.statusGitHub')
      : t('manager.noTester');
    titleRow.append(heading, status);

    const meta = document.createElement('div');
    meta.className = 'course-card-meta';
    meta.textContent = `codecrafters-io/${course.repository}`;

    main.append(titleRow, meta);

    const actions = document.createElement('div');
    actions.className = 'course-card-actions';

    if (course.tester) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'primary-sm';
      addBtn.textContent =
        inspectingId === course.id
          ? t('manager.checking')
          : t('manager.checkAndAdd');
      addBtn.disabled = busy;
      addBtn.addEventListener('click', () => {
        void operate(
          async () => {
            await inspect(course.id);
            const updated = state().catalog.find(({ id }) => id === course.id);
            if (!updated) return;
            if (
              languageFilter &&
              !updated.languages.some(({ id }) => id === languageFilter)
            ) {
              const langLabel =
                find<HTMLSelectElement>('language').selectedOptions[0]?.text ??
                languageFilter;
              setBanner(
                t('manager.incompatibleLang', { lang: langLabel }),
                'warn',
              );
              return;
            }
            openConfigureView(course.id);
          },
          t('manager.checkingCourse'),
          course.id,
        );
      });
      actions.append(addBtn);
    } else {
      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'ghost-btn';
      linkBtn.textContent = t('manager.openGitHub');
      linkBtn.disabled = busy;
      linkBtn.addEventListener('click', () => {
        openLink(
          `https://github.com/codecrafters-io/${course.repository}`,
        ).catch((error) => setBanner(String(error), 'error'));
      });
      actions.append(linkBtn);
    }

    card.append(main, actions);
    return card;
  }

  function render() {
    const isBrowse = view === 'browse';
    const isConfigure = view === 'configure';
    const isDownloading = view === 'downloading';

    find('browse-view').hidden = !isBrowse;
    find('configure-view').hidden = !isConfigure;
    find('download-view').hidden = !isDownloading;

    const backBtn = find<HTMLButtonElement>('back');
    backBtn.hidden = isBrowse || (isDownloading && !downloadFailed);
    backBtn.disabled = busy;
    find('back-label').textContent = t('manager.backToList');

    find('title').textContent = isDownloading
      ? t('manager.downloadingTitle')
      : t('manager.title');
    const closeBtn = find<HTMLButtonElement>('close');
    closeBtn.setAttribute('aria-label', t('manager.close'));
    closeBtn.disabled = busy;
    const refreshBtn = find<HTMLButtonElement>('refresh');
    refreshBtn.hidden = !isBrowse;
    find('sync-meta').hidden = !isBrowse;

    if (isConfigure) {
      renderConfigureView();
      return;
    }
    if (isDownloading) {
      renderDownloadView();
      return;
    }

    const ctx = state();
    const { catalog, installed, archived } = ctx;
    const queryInput = find<HTMLInputElement>('query');
    const query = queryInput.value;
    const list = find('courses');
    const prevScrollTop = list.scrollTop;

    queryInput.placeholder = t('manager.searchPlaceholder');
    queryInput.setAttribute('aria-label', t('manager.searchPlaceholder'));
    queryInput.disabled = busy;
    find('clear-query').hidden = !query || busy;
    find('clear-query').setAttribute('aria-label', t('manager.clearSearch'));

    refreshBtn.textContent = searching
      ? t('manager.syncing')
      : t('manager.syncGitHub');
    refreshBtn.disabled = searching || busy;
    find('sync-meta').textContent = updatedAt
      ? t('manager.syncedAt', {
          time: new Date(updatedAt * 1000).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        })
      : '';

    const availableLanguages = catalogLanguages(catalog);
    const langSelect = find<HTMLSelectElement>('language');
    langSelect.replaceChildren(
      new Option(t('manager.allLanguages'), ''),
      ...availableLanguages.map(({ id, title }) => new Option(title, id)),
    );
    langSelect.value = availableLanguages.some(
      ({ id }) => id === languageFilter,
    )
      ? languageFilter
      : '';
    languageFilter = langSelect.value;
    langSelect.setAttribute('aria-label', t('manager.allLanguages'));
    langSelect.disabled = busy;

    const resource = languageFilter
      ? learningResources[languageFilter]
      : undefined;
    const resourceBtn = find('resource');
    resourceBtn.hidden = !resource;
    if (resource) {
      resourceBtn.textContent = t('manager.tourLink', {
        title: resource.title,
      });
    }

    const matchingCatalog = catalog.filter((course) =>
      courseMatches(course, query, languageFilter),
    );
    const known = new Set(catalog.map(({ id }) => id));
    const showRemoteWhenFiltered =
      !languageFilter || Boolean(query.trim()) || scope === 'discover';
    const matchingRemote = showRemoteWhenFiltered
      ? remoteCourses.filter(
          (course) => !known.has(course.id) && courseMatches(course, query),
        )
      : [];

    const buckets: Record<
      ManagerScope,
      { catalog: CatalogBucketEntry[]; remote: UpstreamCourse[] }
    > = {
      all: { catalog: [], remote: matchingRemote },
      installed: { catalog: [], remote: [] },
      discover: { catalog: [], remote: matchingRemote },
      removed: { catalog: [], remote: [] },
    };

    for (const course of matchingCatalog) {
      const variants = course.languages.map((language) => ({
        language,
        id: `${course.id}-${language.id}`,
      }));
      const filteredVariants = languageFilter
        ? variants.filter(({ language }) => language.id === languageFilter)
        : variants;

      if (filteredVariants.length) {
        buckets.all.catalog.push({
          course,
          matches: filteredVariants,
          variants,
        });
      }

      const installedMatches = filteredVariants.filter(({ id }) =>
        installed.has(id),
      );
      if (installedMatches.length) {
        buckets.installed.catalog.push({
          course,
          matches: installedMatches,
          variants,
        });
      }

      const hasAnyInstalled = variants.some(({ id }) => installed.has(id));
      if (!hasAnyInstalled && filteredVariants.length) {
        buckets.discover.catalog.push({
          course,
          matches: filteredVariants,
          variants,
        });
      }

      const removedMatches = filteredVariants.filter(
        ({ id }) => !installed.has(id) && archived.has(id),
      );
      if (removedMatches.length) {
        buckets.removed.catalog.push({
          course,
          matches: removedMatches,
          variants,
        });
      }
    }

    const tabLabels: Record<ManagerScope, string> = {
      all: t('manager.tabAll'),
      installed: t('manager.tabInstalled'),
      discover: t('manager.tabDiscover'),
      removed: t('manager.tabRemoved'),
    };
    const scopes: readonly ManagerScope[] = [
      'all',
      'installed',
      'discover',
      'removed',
    ];
    for (const key of scopes) {
      const tabBtn = find<HTMLButtonElement>(`tab-${key}`);
      const count = buckets[key].catalog.length + buckets[key].remote.length;
      tabBtn.replaceChildren();
      const labelSpan = document.createElement('span');
      labelSpan.textContent = tabLabels[key];
      const countSpan = document.createElement('span');
      countSpan.className = 'manager-tab-count';
      countSpan.textContent = String(count);
      tabBtn.append(labelSpan, countSpan);
      tabBtn.setAttribute('aria-selected', String(scope === key));
      tabBtn.disabled = busy;
    }

    const activeBucket = buckets[scope];
    const cards = [
      ...activeBucket.catalog.map(({ course, matches, variants }) =>
        renderCatalogCard(course, matches, variants, ctx),
      ),
      ...activeBucket.remote.map((course) => renderRemoteCard(course)),
    ];

    if (cards.length) {
      list.replaceChildren(...cards);
    } else {
      const empty = document.createElement('p');
      empty.className = 'manager-empty';
      if (searching && !remoteCourses.length) {
        empty.textContent = t('manager.searchingEmpty');
      } else {
        const emptyKey = {
          all: 'manager.emptyAll',
          installed: 'manager.emptyInstalled',
          discover: 'manager.emptyDiscover',
          removed: 'manager.emptyRemoved',
        }[scope];
        empty.textContent = t(emptyKey);
      }
      list.replaceChildren(empty);
    }

    list.scrollTop = prevScrollTop;

    find('summary').textContent = t('manager.countSummary', {
      shown: cards.length,
    });
    const upstreamEl = find('upstream');
    upstreamEl.textContent = upstreamWarning;
    upstreamEl.hidden = !upstreamWarning;
    setBanner(bannerText, bannerKind);
  }

  function returnToBrowse() {
    if (busy) return;
    view = 'browse';
    downloadFailed = false;
    downloadTarget = null;
    render();
  }

  find('close').addEventListener('click', () => {
    if (!busy) dialog.close();
  });
  find('back').addEventListener('click', returnToBrowse);
  find('configure-cancel').addEventListener('click', returnToBrowse);
  find('configure-vscode').addEventListener('click', () => {
    const profile = `${configureCourseId}-${configureLangId}`;
    void operate(async () => {
      await openVsCode(profile);
      dialog.close();
    });
  });
  find('download-back').addEventListener('click', returnToBrowse);

  find('configure-start').addEventListener('click', () => {
    const ctx = state();
    const course = ctx.catalog.find(({ id }) => id === configureCourseId);
    const lang = course?.languages.find(({ id }) => id === configureLangId);
    if (!course || !lang) return;
    const profileId = `${course.id}-${lang.id}`;
    const isInstalled = ctx.installed.has(profileId);
    const isArchived = !isInstalled && ctx.archived.has(profileId);
    if (!isArchived) {
      void startDownloadFlow(profileId, course.shortName, lang.title);
      return;
    }
    void operate(async () => {
      if (isArchived) await relocate({ profile: profileId, restore: true });
      await select(profileId);
      dialog.close();
    });
  });

  find('download-retry').addEventListener('click', () => {
    if (!downloadTarget || busy) return;
    void startDownloadFlow(
      downloadTarget.profileId,
      downloadTarget.courseTitle,
      downloadTarget.langTitle,
    );
  });

  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && !busy) dialog.close();
  });

  for (const child of Array.from(find('tabs').children)) {
    const tabBtn = child as HTMLButtonElement;
    tabBtn.addEventListener('click', () => {
      const nextScope = tabBtn.dataset.scope;
      if (
        nextScope === 'all' ||
        nextScope === 'installed' ||
        nextScope === 'discover' ||
        nextScope === 'removed'
      ) {
        scope = nextScope;
      }
      cancelRemoval();
      clearBanner();
      render();
    });
  }

  find('refresh').addEventListener('click', () => {
    void refresh(true);
  });
  find('resource').addEventListener('click', () => {
    const resource = learningResources[languageFilter];
    if (resource) {
      openLink(resource.url).catch((error) =>
        setBanner(String(error), 'error'),
      );
    }
  });
  find('query').addEventListener('input', () => {
    cancelRemoval();
    render();
  });
  find('clear-query').addEventListener('click', () => {
    find<HTMLInputElement>('query').value = '';
    cancelRemoval();
    render();
    find<HTMLInputElement>('query').focus();
  });
  find<HTMLSelectElement>('language').addEventListener('change', () => {
    languageFilter = find<HTMLSelectElement>('language').value;
    cancelRemoval();
    render();
  });

  return {
    open() {
      if (dialog.open) return;
      view = 'browse';
      downloadFailed = false;
      downloadTarget = null;
      cancelRemoval();
      clearBanner();
      render();
      dialog.showModal();
      find('query').focus();
      void refresh(false);
    },
    refreshView() {
      if (dialog.open) render();
    },
  };
}
