import {
  catalogLanguages,
  courseMatches,
  learningResources,
} from './course-discovery.js';

const template = `
  <dialog id="course-manager" class="modal-dialog course-manager" aria-labelledby="manager-title">
    <div class="modal-head">
      <div class="manager-title-wrap">
        <h2 id="manager-title"></h2>
        <span id="manager-sync-meta" class="manager-sync-meta"></span>
      </div>
      <div class="manager-head-actions">
        <button id="manager-refresh" class="ghost-btn" type="button"></button>
        <button id="manager-close" class="icon-btn" type="button" aria-label="Close">×</button>
      </div>
    </div>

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
  </dialog>
`;

export function createCourseManager({
  state,
  t,
  select,
  relocate,
  openLink,
  search,
  inspect,
}) {
  document.body.insertAdjacentHTML('beforeend', template);
  const find = (id) => document.getElementById(`manager-${id}`);
  const dialog = document.getElementById('course-manager');
  const choices = new Map();

  let scope = 'all';
  let languageFilter = '';
  let remoteCourses = [];
  let updatedAt = 0;
  let upstreamWarning = '';
  let bannerText = '';
  let bannerKind = 'info';
  let searching = false;
  let busy = false;
  let inspectingId = '';
  let pendingRemoval = null;

  function setBanner(text, kind = 'info') {
    bannerText = text;
    bannerKind = kind;
    const banner = find('banner');
    banner.textContent = text;
    banner.dataset.kind = kind;
    banner.hidden = !text;
  }

  function clearBanner() {
    setBanner('');
  }

  function cancelRemoval() {
    pendingRemoval = null;
  }

  async function refresh(force) {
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

  async function operate(action, pendingMsg = '', courseId = '') {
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

  function renderCatalogCard(course, matches, variants, ctx) {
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
        .querySelector(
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
      void operate(async () => {
        if (isArchived) await relocate({ profile: selectedId, restore: true });
        dialog.close();
        await select(selectedId, !isInstalled && !isArchived);
      });
    });

    actions.append(langSelect, primaryBtn);

    if (isInstalled) {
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
      card.classList.add('is-confirming');
      const confirmBar = document.createElement('div');
      confirmBar.className = 'course-confirm-bar';

      const prompt = document.createElement('span');
      prompt.textContent = t('manager.confirmRemovePrompt', {
        label: pendingRemoval.label,
      });

      const confirmBtns = document.createElement('div');
      confirmBtns.className = 'course-confirm-btns';

      const confirmOne = document.createElement('button');
      confirmOne.type = 'button';
      confirmOne.className = 'danger-sm';
      confirmOne.textContent = t('manager.confirm');
      confirmOne.disabled = busy;
      confirmOne.addEventListener('click', () => {
        const target = pendingRemoval.target;
        void operate(() => relocate({ ...target, restore: false }));
      });
      confirmBtns.append(confirmOne);

      if (pendingRemoval.allowAll) {
        const confirmAll = document.createElement('button');
        confirmAll.type = 'button';
        confirmAll.className = 'danger-outline-sm';
        confirmAll.textContent = t('manager.removeAll');
        confirmAll.disabled = busy;
        confirmAll.addEventListener('click', () => {
          const courseId = pendingRemoval.courseId;
          void operate(() => relocate({ course: courseId, restore: false }));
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

      confirmBar.append(prompt, confirmBtns);
      card.append(confirmBar);
    }

    return card;
  }

  function renderRemoteCard(course) {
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
            if (
              languageFilter &&
              updated &&
              !updated.languages.some(({ id }) => id === languageFilter)
            ) {
              const langLabel =
                find('language').selectedOptions[0]?.text ?? languageFilter;
              setBanner(
                t('manager.incompatibleLang', { lang: langLabel }),
                'warn',
              );
            }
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
    const ctx = state();
    const { catalog, installed, archived } = ctx;
    const query = find('query').value;
    const list = find('courses');
    const prevScrollTop = list.scrollTop;

    find('title').textContent = t('manager.title');
    find('close').setAttribute('aria-label', t('manager.close'));
    find('close').disabled = busy;
    find('query').placeholder = t('manager.searchPlaceholder');
    find('query').setAttribute('aria-label', t('manager.searchPlaceholder'));
    find('query').disabled = busy;
    find('clear-query').hidden = !query || busy;
    find('clear-query').setAttribute('aria-label', t('manager.clearSearch'));

    find('refresh').textContent = searching
      ? t('manager.syncing')
      : t('manager.syncGitHub');
    find('refresh').disabled = searching || busy;
    find('sync-meta').textContent = updatedAt
      ? t('manager.syncedAt', {
          time: new Date(updatedAt * 1000).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        })
      : '';

    const availableLanguages = catalogLanguages(catalog);
    const langSelect = find('language');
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

    const buckets = {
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

    const tabLabels = {
      all: t('manager.tabAll'),
      installed: t('manager.tabInstalled'),
      discover: t('manager.tabDiscover'),
      removed: t('manager.tabRemoved'),
    };
    for (const key of ['all', 'installed', 'discover', 'removed']) {
      const tabBtn = find(`tab-${key}`);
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

  find('close').addEventListener('click', () => {
    if (!busy) dialog.close();
  });
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && !busy) dialog.close();
  });

  for (const tabBtn of find('tabs').children) {
    tabBtn.addEventListener('click', () => {
      scope = tabBtn.dataset.scope;
      cancelRemoval();
      clearBanner();
      render();
    });
  }

  find('refresh').addEventListener('click', () => refresh(true));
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
    find('query').value = '';
    cancelRemoval();
    render();
    find('query').focus();
  });
  find('language').addEventListener('change', () => {
    languageFilter = find('language').value;
    cancelRemoval();
    render();
  });

  return {
    open() {
      if (dialog.open) return;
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
