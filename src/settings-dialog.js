import { DOWNLOAD_METHODS, THEMES, UI_LANGUAGES } from './i18n.js';

const template = `
  <dialog id="settings-dialog" class="modal-dialog settings-dialog" aria-labelledby="settings-title">
    <div class="modal-head">
      <h2 id="settings-title"></h2>
      <button id="settings-close" class="icon-btn" type="button" aria-label="Close settings">×</button>
    </div>
    <div class="settings-shell">
      <nav class="settings-tabs" role="tablist" aria-label="Settings sections">
        <button id="settings-tab-general" class="settings-tab" type="button" role="tab" aria-selected="true" aria-controls="settings-panel-general" data-tab="general">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="2.2" stroke="currentColor" stroke-width="1.4"/>
            <path d="M8 1.5v1.7M8 12.8v1.7M1.5 8h1.7M12.8 8h1.7M3.4 3.4l1.2 1.2M11.4 11.4l1.2 1.2M12.6 3.4l-1.2 1.2M4.6 11.4l-1.2 1.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
          </svg>
          <span id="settings-tab-general-label"></span>
        </button>
        <button id="settings-tab-download" class="settings-tab" type="button" role="tab" aria-selected="false" aria-controls="settings-panel-download" data-tab="download">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 2.2v7.6M5 7l3 3 3-3M2.5 11.8v1.2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span id="settings-tab-download-label"></span>
        </button>
      </nav>

      <div class="settings-panels">
        <section id="settings-panel-general" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-general">
          <div class="setting-group">
            <div class="setting-info">
              <h3 id="settings-language-title"></h3>
              <p id="settings-language-desc"></p>
            </div>
            <div id="settings-language-options" class="setting-segmented" role="radiogroup"></div>
          </div>

          <div class="setting-group">
            <div class="setting-info">
              <h3 id="settings-theme-title"></h3>
              <p id="settings-theme-desc"></p>
            </div>
            <div id="settings-theme-options" class="setting-segmented" role="radiogroup"></div>
          </div>
        </section>

        <section id="settings-panel-download" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-download" hidden>
          <div class="setting-group setting-group-stack">
            <div class="setting-info">
              <h3 id="settings-download-title"></h3>
              <p id="settings-download-desc"></p>
            </div>
            <div id="settings-download-options" class="method-cards" role="radiogroup"></div>
            <p id="settings-download-note" class="setting-note"></p>
          </div>

          <div class="setting-group setting-group-stack">
            <div class="setting-info">
              <h3 id="settings-workspace-title"></h3>
              <p id="settings-workspace-desc"></p>
            </div>
            <div class="workspace-box">
              <code id="settings-workspace-path" class="workspace-path"></code>
              <div class="workspace-actions">
                <button id="settings-choose-folder" type="button"></button>
                <button id="settings-default-folder" type="button"></button>
              </div>
            </div>
            <p id="settings-workspace-error" class="setting-error" role="alert" hidden></p>
          </div>
        </section>
      </div>
    </div>
  </dialog>
`;

export function createSettingsDialog({
  state,
  t,
  onUiLanguageChange,
  onThemeChange,
  onDownloadMethodChange,
  onChooseWorkspace,
}) {
  document.body.insertAdjacentHTML('beforeend', template);
  const dialog = document.getElementById('settings-dialog');
  const byId = (id) => document.getElementById(id);

  let activeTab = 'general';
  let busy = false;

  function setActiveTab(tab) {
    activeTab = tab === 'download' ? 'download' : 'general';
    const isGeneral = activeTab === 'general';
    byId('settings-tab-general').setAttribute(
      'aria-selected',
      String(isGeneral),
    );
    byId('settings-tab-download').setAttribute(
      'aria-selected',
      String(!isGeneral),
    );
    byId('settings-panel-general').hidden = !isGeneral;
    byId('settings-panel-download').hidden = isGeneral;
  }

  function render() {
    const { uiLanguage, theme, downloadMethod, workspaceRoot } = state();

    byId('settings-title').textContent = t('settings.title');
    byId('settings-close').setAttribute('aria-label', t('settings.close'));
    byId('settings-close').disabled = busy;
    byId('settings-tab-general-label').textContent = t('settings.tabGeneral');
    byId('settings-tab-download-label').textContent = t('settings.tabDownload');

    byId('settings-language-title').textContent = t('settings.languageTitle');
    byId('settings-language-desc').textContent = t('settings.languageDesc');
    const langGroup = byId('settings-language-options');
    langGroup.setAttribute('aria-label', t('settings.languageTitle'));
    langGroup.replaceChildren(
      ...UI_LANGUAGES.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'radio';
        btn.className = 'setting-seg-btn';
        btn.textContent = item.label;
        btn.setAttribute('aria-checked', String(uiLanguage === item.id));
        btn.addEventListener('click', () => {
          onUiLanguageChange(item.id);
          render();
        });
        return btn;
      }),
    );

    byId('settings-theme-title').textContent = t('settings.themeTitle');
    byId('settings-theme-desc').textContent = t('settings.themeDesc');
    const themeGroup = byId('settings-theme-options');
    themeGroup.setAttribute('aria-label', t('settings.themeTitle'));
    themeGroup.replaceChildren(
      ...THEMES.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'radio';
        btn.className = 'setting-seg-btn';
        const swatch = document.createElement('span');
        swatch.className = `theme-swatch is-${item.id}`;
        swatch.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = t(item.labelKey);
        btn.append(swatch, label);
        btn.setAttribute('aria-checked', String(theme === item.id));
        btn.addEventListener('click', () => {
          onThemeChange(item.id);
          render();
        });
        return btn;
      }),
    );

    byId('settings-download-title').textContent = t(
      'settings.downloadMethodTitle',
    );
    byId('settings-download-desc').textContent = t(
      'settings.downloadMethodDesc',
    );
    byId('settings-download-note').textContent = t('settings.downloadNote');
    const methodGroup = byId('settings-download-options');
    methodGroup.setAttribute('aria-label', t('settings.downloadMethodTitle'));
    methodGroup.replaceChildren(
      ...DOWNLOAD_METHODS.map((item) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.role = 'radio';
        card.className = 'method-card';
        const selected = downloadMethod === item.id;
        card.setAttribute('aria-checked', String(selected));

        const top = document.createElement('div');
        top.className = 'method-card-top';
        const radio = document.createElement('span');
        radio.className = 'method-radio';
        radio.setAttribute('aria-hidden', 'true');
        const title = document.createElement('strong');
        title.textContent = t(item.titleKey);
        top.append(radio, title);

        const desc = document.createElement('p');
        desc.className = 'method-card-desc';
        desc.textContent = t(item.descKey);

        const code = document.createElement('code');
        code.className = 'method-card-example';
        code.textContent = item.example;

        card.append(top, desc, code);
        card.addEventListener('click', () => {
          onDownloadMethodChange(item.id);
          render();
        });
        return card;
      }),
    );

    byId('settings-workspace-title').textContent = t('settings.workspaceTitle');
    byId('settings-workspace-desc').textContent = t('settings.workspaceDesc');
    byId('settings-workspace-path').textContent = workspaceRoot || '—';
    const chooseBtn = byId('settings-choose-folder');
    const defaultBtn = byId('settings-default-folder');
    chooseBtn.textContent = t('settings.changeFolder');
    defaultBtn.textContent = t('settings.useDefault');
    chooseBtn.disabled = busy;
    defaultBtn.disabled = busy;
  }

  async function runWorkspaceAction(reset) {
    if (busy) return;
    busy = true;
    const errorEl = byId('settings-workspace-error');
    errorEl.hidden = true;
    errorEl.textContent = '';
    render();
    try {
      await onChooseWorkspace(reset);
    } catch (error) {
      errorEl.textContent = String(error);
      errorEl.hidden = false;
    } finally {
      busy = false;
      render();
    }
  }

  byId('settings-close').addEventListener('click', () => {
    if (!busy) dialog.close();
  });
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && !busy) dialog.close();
  });

  const tabs = [byId('settings-tab-general'), byId('settings-tab-download')];
  for (const tabBtn of tabs) {
    tabBtn.addEventListener('click', () => {
      setActiveTab(tabBtn.dataset.tab);
    });
    tabBtn.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const next = tabBtn.dataset.tab === 'general' ? 'download' : 'general';
        setActiveTab(next);
        byId(`settings-tab-${next}`).focus();
      }
    });
  }

  byId('settings-choose-folder').addEventListener('click', () =>
    runWorkspaceAction(false),
  );
  byId('settings-default-folder').addEventListener('click', () =>
    runWorkspaceAction(true),
  );

  return {
    open(initialTab = 'general') {
      if (dialog.open) return;
      byId('settings-workspace-error').hidden = true;
      setActiveTab(initialTab);
      render();
      dialog.showModal();
    },
    refresh() {
      if (dialog.open) render();
    },
  };
}
