import {
  catalogLanguages,
  courseMatches,
  learningResources,
} from './course-discovery.js';

const template = `
  <dialog id="course-manager" class="course-manager" aria-labelledby="course-manager-title">
    <div class="manager-header">
      <h2 id="course-manager-title">Course library</h2>
      <button id="manager-close" class="icon-btn" type="button" aria-label="Close course library">×</button>
    </div>
    <div class="manager-workspace">
      <div><strong>Workspace</strong><code id="manager-path"></code></div>
      <button id="manager-choose" type="button">Change folder</button>
      <button id="manager-reset" type="button">Use default</button>
    </div>
    <div class="manager-actions" role="group" aria-label="Browse by">
      <button id="manager-challenges" class="seg-btn" type="button" aria-pressed="true">Challenges</button>
      <button id="manager-tracks" class="seg-btn" type="button" aria-pressed="false">Language tracks</button>
      <button id="manager-refresh" type="button">Refresh GitHub</button>
    </div>
    <div id="manager-track-options" class="manager-actions" hidden>
      <select id="manager-language" aria-label="Language track"></select>
      <span id="manager-track-count"></span>
      <button id="manager-resource" type="button" hidden></button>
    </div>
    <div class="manager-filter">
      <input id="manager-query" type="search" aria-label="Search courses" placeholder="Search challenges…" autocomplete="off">
      <select id="manager-filter" aria-label="Download status">
        <option value="all">All courses</option>
        <option value="installed">Downloaded</option>
        <option value="archived">Removed</option>
      </select>
    </div>
    <p id="manager-upstream" role="status" hidden></p>
    <p id="manager-message" role="status" hidden></p>
    <div id="manager-confirm" class="manager-actions" hidden>
      <button id="manager-confirm-remove" type="button">Remove</button>
      <button id="manager-cancel-remove" type="button">Cancel</button>
    </div>
    <div id="manager-courses"></div>
  </dialog>
`;

function button(label, onClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.addEventListener('click', onClick);
  return element;
}

export function createCourseManager({
  state,
  select,
  configure,
  relocate,
  openLink,
  search,
  inspect,
}) {
  document.body.insertAdjacentHTML('beforeend', template);
  const find = (id) => document.getElementById(`manager-${id}`);
  const dialog = document.getElementById('course-manager');
  const choices = new Map();
  let pendingRemoval = null;
  let busy = false;
  let mode = 'challenges';
  let track = '';
  let remoteCourses = [];
  let searching = false;
  let upstreamStatus = '';

  async function refresh(force) {
    if (searching) return;
    searching = true;
    render();
    try {
      const result = await search(force);
      remoteCourses = result.courses;
      upstreamStatus =
        result.warning ??
        `GitHub course list updated ${new Date(result.updatedAt * 1000).toLocaleString()}.`;
    } catch (error) {
      upstreamStatus = String(error);
    } finally {
      searching = false;
      render();
    }
  }

  function message(text) {
    find('message').textContent = text;
    find('message').hidden = !text;
  }

  function cancelRemoval() {
    pendingRemoval = null;
    find('confirm').hidden = true;
    message('');
  }

  async function operate(action, pending = '') {
    if (busy) return;
    cancelRemoval();
    busy = true;
    message(pending);
    render();
    try {
      await action();
      if (find('message').textContent === pending) message('');
    } catch (error) {
      message(String(error));
    } finally {
      busy = false;
      render();
    }
  }

  function confirmRemoval(label, target) {
    pendingRemoval = target;
    message(
      `Remove ${label} from this Workspace? Its files can be restored from the Removed list.`,
    );
    find('confirm').hidden = false;
    find('confirm-remove').focus();
  }

  function render() {
    const {
      catalog,
      installed,
      archived,
      workspaceRoot,
      profile,
      language: activeLanguage,
    } = state();
    const query = find('query').value;
    const filter = find('filter').value;
    const list = find('courses');
    const isTrack = mode === 'tracks';
    const available = catalogLanguages(catalog);
    if (isTrack && !available.some(({ id }) => id === track)) {
      track = available.some(({ id }) => id === activeLanguage?.id)
        ? activeLanguage.id
        : (available[0]?.id ?? '');
    }
    find('challenges').setAttribute('aria-pressed', String(!isTrack));
    find('tracks').setAttribute('aria-pressed', String(isTrack));
    find('track-options').hidden = !isTrack;
    find('language').replaceChildren(
      ...available.map(({ id, title }) => new Option(title, id)),
    );
    find('language').value = track;
    const resource = isTrack ? learningResources[track] : undefined;
    find('resource').hidden = !resource;
    if (resource) find('resource').textContent = resource.title;
    const matchingCourses = catalog.filter((course) =>
      courseMatches(course, query, isTrack ? track : ''),
    );
    find('track-count').textContent =
      `${matchingCourses.length} verified challenges`;
    const status = searching
      ? 'Reading the GitHub course list…'
      : upstreamStatus;
    find('upstream').textContent = status;
    find('upstream').hidden = !status || filter !== 'all';
    find('refresh').disabled = searching || busy;
    find('path').textContent = workspaceRoot;
    for (const id of [
      'choose',
      'reset',
      'query',
      'filter',
      'close',
      'challenges',
      'tracks',
      'language',
    ]) {
      find(id).disabled = busy;
    }
    list.replaceChildren();

    for (const course of matchingCourses) {
      const variants = course.languages.map((language) => ({
        language,
        id: `${course.id}-${language.id}`,
      }));
      const matches = variants.filter(
        ({ id, language }) =>
          (!isTrack || language.id === track) &&
          (filter === 'all' ||
            (filter === 'installed' ? installed : archived).has(id)),
      );
      if (!matches.length) continue;

      const card = document.createElement('section');
      card.className = 'manager-course';
      const heading = document.createElement('h3');
      heading.textContent = course.title;
      const group = document.createElement('div');
      group.className = 'manager-actions';
      const languages = document.createElement('select');
      languages.setAttribute('aria-label', `${course.shortName} language`);
      const savedLanguage = localStorage.getItem(`language:${course.id}`);
      const chosen = [
        choices.get(course.id),
        profile,
        `${course.id}-${savedLanguage}`,
        `${course.id}-${activeLanguage?.id}`,
      ].find((id) => matches.some((item) => item.id === id));
      for (const { id, language } of matches) {
        const status = installed.has(id)
          ? ' · downloaded'
          : archived.has(id)
            ? ' · removed'
            : '';
        languages.add(new Option(language.title + status, id));
      }
      languages.value = chosen ?? matches[0].id;
      languages.disabled = busy;
      const id = languages.value;
      const { language } = matches.find((item) => item.id === id);
      languages.addEventListener('change', () => {
        choices.set(course.id, languages.value);
        cancelRemoval();
        render();
        list
          .querySelector(
            `select[aria-label="${CSS.escape(course.shortName)} language"]`,
          )
          ?.focus();
      });
      const isArchived = !installed.has(id) && archived.has(id);
      const selectLabel = installed.has(id)
        ? 'Open'
        : isArchived
          ? 'Restore'
          : 'Download';
      const action = button(selectLabel, () =>
        operate(async () => {
          if (isArchived) await relocate({ profile: id, restore: true });
          dialog.close();
          await select(id, !installed.has(id) && !isArchived);
        }),
      );
      action.disabled = busy;
      if (!isTrack) group.append(languages);
      group.append(action);
      if (installed.has(id)) {
        const remove = button('Remove', () =>
          confirmRemoval(`${course.shortName} · ${language.title}`, {
            profile: id,
          }),
        );
        remove.disabled = busy;
        group.append(remove);
      }
      if (
        filter === 'all' &&
        !variants.some(({ id }) => installed.has(id) || archived.has(id)) &&
        remoteCourses.some(({ id, tester }) => id === course.id && tester)
      ) {
        const latest = button('Check latest', () =>
          operate(
            () => inspect(course.id),
            'Checking the latest official commits…',
          ),
        );
        latest.disabled = busy;
        group.append(latest);
      }
      card.append(heading, group);
      if (course.unavailable?.length) {
        const unavailable = document.createElement('p');
        unavailable.textContent = course.unavailable.join(' · ');
        card.append(unavailable);
      }
      if (
        filter === 'installed' &&
        variants.filter((item) => installed.has(item.id)).length > 1
      ) {
        const removeAll = button('Remove all downloaded languages', () =>
          confirmRemoval(course.title, { course: course.id }),
        );
        removeAll.disabled = busy;
        card.append(removeAll);
      }
      if (language.runtime.length) {
        const runtime = document.createElement('p');
        runtime.textContent = `To run: ${language.runtime.join(', ')}`;
        card.append(runtime);
      }
      list.append(card);
    }

    if (filter === 'all') {
      const known = new Set(catalog.map(({ id }) => id));
      for (const course of remoteCourses.filter(
        (course) => !known.has(course.id) && courseMatches(course, query),
      )) {
        const card = document.createElement('section');
        card.className = 'manager-course';
        const heading = document.createElement('h3');
        heading.textContent = course.title;
        const group = document.createElement('div');
        group.className = 'manager-actions';
        const action = course.tester
          ? button('Check languages', () =>
              operate(async () => {
                await inspect(course.id);
                if (
                  isTrack &&
                  !state()
                    .catalog.find(({ id }) => id === course.id)
                    ?.languages.some(({ id }) => id === track)
                ) {
                  message(
                    `This challenge does not provide a compatible ${find('language').selectedOptions[0]?.text ?? track} starter.`,
                  );
                }
              }, 'Checking published starters and tester…'),
            )
          : button('Open GitHub ↗', () =>
              openLink(
                `https://github.com/codecrafters-io/${course.repository}`,
              ).catch((error) => message(String(error))),
            );
        action.disabled = busy;
        group.append(action);
        card.append(heading, group);
        if (!course.tester) {
          const details = document.createElement('p');
          details.textContent = 'No matching public tester repository.';
          card.append(details);
        }
        list.append(card);
      }
    }

    if (!list.childElementCount) {
      const empty = document.createElement('p');
      empty.textContent = searching
        ? 'Searching GitHub…'
        : 'No matching challenges.';
      list.append(empty);
    }
  }

  find('close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  for (const view of ['challenges', 'tracks']) {
    find(view).addEventListener('click', () => {
      mode = view;
      find('query').value = '';
      cancelRemoval();
      render();
    });
  }
  find('language').addEventListener('change', () => {
    track = find('language').value;
    cancelRemoval();
    render();
  });
  find('refresh').addEventListener('click', () => refresh(true));
  find('resource').addEventListener('click', () => {
    const resource = learningResources[track];
    if (resource)
      openLink(resource.url).catch((error) => message(String(error)));
  });
  find('query').addEventListener('input', () => {
    cancelRemoval();
    render();
  });
  find('filter').addEventListener('change', () => {
    cancelRemoval();
    render();
  });
  find('choose').addEventListener('click', () =>
    operate(() => configure(false)),
  );
  find('reset').addEventListener('click', () => operate(() => configure(true)));
  find('cancel-remove').addEventListener('click', cancelRemoval);
  find('confirm-remove').addEventListener('click', () => {
    const target = pendingRemoval;
    if (target) void operate(() => relocate({ ...target, restore: false }));
  });

  return {
    open() {
      if (dialog.open) return;
      cancelRemoval();
      render();
      dialog.showModal();
      find('query').focus();
      void refresh(false);
    },
  };
}
