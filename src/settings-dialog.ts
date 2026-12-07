import { invoke } from '@tauri-apps/api/core';
import {
  DOWNLOAD_METHODS,
  THEMES,
  TRANSLATION_API_TYPES,
  TRANSLATION_MODES,
  UI_LANGUAGES,
} from './i18n.ts';
import {
  createLlmSettings,
  createModelCombobox,
  ICON_EYE,
  ICON_EYE_OFF,
} from './llm-settings.ts';
import type {
  CourseLanguagePreference,
  DownloadMethod,
  LlmSettingsResponse,
  ThemePreference,
  TranslationApiKind,
  TranslationMode,
  TranslatorFn,
  UiLanguage,
} from './types.ts';

export type SettingsTab = 'general' | 'download' | 'llm';

export interface SettingsDialogState {
  uiLanguage: UiLanguage;
  courseLanguage: CourseLanguagePreference;
  theme: ThemePreference;
  downloadMethod: DownloadMethod;
  workspaceRoot: string;
}

export interface SettingsDialogOptions {
  state: () => SettingsDialogState;
  t: TranslatorFn;
  onUiLanguageChange: (lang: UiLanguage) => void;
  onCourseLanguageChange: (lang: CourseLanguagePreference) => void;
  onThemeChange: (theme: ThemePreference) => void;
  onDownloadMethodChange: (method: DownloadMethod) => void;
  onChooseWorkspace: (reset: boolean) => Promise<void>;
  onLlmConfig: (config: LlmSettingsResponse) => void;
}

export interface SettingsDialogController {
  loadLlm(): Promise<void>;
  open(initialTab?: SettingsTab): void;
  refresh(): void;
}

interface DownloadConnectivityResponse {
  ok: boolean;
  method: DownloadMethod;
  latencyMs: number;
  detail: string;
}

const ICON_GENERAL = `
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <line x1="4" y1="7" x2="14" y2="7"/>
    <line x1="18" y1="7" x2="20" y2="7"/>
    <circle cx="16" cy="7" r="2"/>
    <line x1="4" y1="17" x2="8" y2="17"/>
    <line x1="12" y1="17" x2="20" y2="17"/>
    <circle cx="10" cy="17" r="2"/>
  </svg>
`;

const ICON_DOWNLOAD = `
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 4v11"/>
    <path d="m7 10 5 5 5-5"/>
    <path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/>
  </svg>
`;

const ICON_LLM = `
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>
    <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/>
  </svg>
`;

const ICON_FOLDER = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 6a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.4.6L12 6h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/>
  </svg>
`;

const ICON_REFRESH = `
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
    <path d="M21 3v6h-6"/>
  </svg>
`;

const ICON_SIGNAL = `
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 12h4l2.5-6 4 12 2.5-6h7"/>
  </svg>
`;

const template = `
  <dialog id="settings-dialog" class="modal-dialog settings-dialog" aria-labelledby="settings-title">
    <div class="settings-layout">
      <aside class="settings-sidebar">
        <div class="settings-sidebar-head">
          <h2 id="settings-title"></h2>
        </div>
        <nav class="settings-nav" role="tablist" aria-orientation="vertical" aria-label="Settings sections">
          <button id="settings-tab-general" class="settings-nav-item" type="button" role="tab" aria-selected="true" aria-controls="settings-panel-general" data-tab="general">
            ${ICON_GENERAL}
            <span id="settings-tab-general-label"></span>
          </button>
          <button id="settings-tab-download" class="settings-nav-item" type="button" role="tab" aria-selected="false" aria-controls="settings-panel-download" data-tab="download">
            ${ICON_DOWNLOAD}
            <span id="settings-tab-download-label"></span>
          </button>
          <button id="settings-tab-llm" class="settings-nav-item" type="button" role="tab" aria-selected="false" aria-controls="settings-panel-llm" data-tab="llm">
            ${ICON_LLM}
            <span id="settings-tab-llm-label"></span>
          </button>
        </nav>
      </aside>

      <div class="settings-content">
        <header class="settings-content-head">
          <h2 id="settings-panel-title"></h2>
          <button id="settings-close" class="icon-btn" type="button" aria-label="Close settings">×</button>
        </header>

        <div class="settings-panels">
          <section id="settings-panel-general" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-general">
            <section class="settings-section" aria-labelledby="settings-section-language">
              <header class="settings-section-head">
                <h3 id="settings-section-language"></h3>
              </header>
              <div class="settings-group-list">
                <div class="settings-row">
                  <div class="setting-info">
                    <h4 id="settings-language-title"></h4>
                    <p id="settings-language-desc"></p>
                  </div>
                  <div id="settings-language-options" class="setting-segmented" role="radiogroup"></div>
                </div>
                <div class="settings-row">
                  <div class="setting-info">
                    <h4 id="settings-course-language-title"></h4>
                    <p id="settings-course-language-desc"></p>
                  </div>
                  <div id="settings-course-language-options" class="setting-segmented" role="radiogroup"></div>
                </div>
              </div>
            </section>

            <section class="settings-section" aria-labelledby="settings-section-theme">
              <header class="settings-section-head">
                <h3 id="settings-section-theme"></h3>
              </header>
              <div class="settings-group-list">
                <div class="settings-row">
                  <div class="setting-info">
                    <h4 id="settings-theme-title"></h4>
                    <p id="settings-theme-desc"></p>
                  </div>
                  <div id="settings-theme-options" class="setting-segmented" role="radiogroup"></div>
                </div>
              </div>
            </section>

            <section class="settings-section" aria-labelledby="settings-section-translation">
              <header class="settings-section-head">
                <h3 id="settings-section-translation"></h3>
                <button id="settings-goto-llm" class="link-btn" type="button"></button>
              </header>
              <form id="settings-translation-usage" class="settings-group-list">
                <div class="settings-row">
                  <div class="setting-info">
                    <h4 id="settings-trans-mode-title"></h4>
                    <p id="settings-trans-mode-desc"></p>
                  </div>
                  <div id="settings-trans-mode-options" class="setting-segmented" role="radiogroup"></div>
                </div>

                <div id="settings-trans-llm-provider-row" class="settings-row" hidden>
                  <div class="setting-info">
                    <h4 id="settings-trans-provider-title"></h4>
                    <p id="settings-trans-provider-desc"></p>
                  </div>
                  <div class="settings-row-control">
                    <select id="settings-trans-provider" class="field-select"></select>
                  </div>
                </div>

                <div id="settings-trans-model-row" class="settings-row" hidden>
                  <div class="setting-info">
                    <h4 id="settings-trans-model-title"></h4>
                    <p id="settings-trans-model-desc"></p>
                  </div>
                  <div class="settings-row-control settings-model-control">
                    <div id="settings-trans-model-box" class="settings-model-box"></div>
                    <button id="settings-trans-refresh-models" class="icon-btn-outline" type="button" aria-label="Fetch models">
                      ${ICON_REFRESH}
                    </button>
                  </div>
                </div>

                <div id="settings-trans-api-type-row" class="settings-row" hidden>
                  <div class="setting-info">
                    <h4 id="settings-trans-api-type-title"></h4>
                    <p id="settings-trans-api-type-desc"></p>
                  </div>
                  <div class="settings-row-control">
                    <select id="settings-trans-api-type" class="field-select"></select>
                  </div>
                </div>

                <div id="settings-trans-api-fields" class="settings-row settings-row-stack" hidden>
                  <div class="api-fields-grid">
                    <div class="llm-field">
                      <label for="settings-trans-api-endpoint" id="settings-trans-api-endpoint-label"></label>
                      <input id="settings-trans-api-endpoint" class="field-input is-mono" type="url" autocomplete="off" spellcheck="false">
                    </div>

                    <div id="settings-trans-api-appid-field" class="llm-field" hidden>
                      <label for="settings-trans-api-appid" id="settings-trans-api-appid-label"></label>
                      <input id="settings-trans-api-appid" class="field-input is-mono" maxlength="128" autocomplete="off" spellcheck="false">
                    </div>

                    <div class="llm-field">
                      <div class="llm-field-head">
                        <label for="settings-trans-api-secret" id="settings-trans-api-secret-label"></label>
                        <span id="settings-trans-api-saved" class="llm-saved-hint" hidden></span>
                      </div>
                      <div class="llm-secret-wrap">
                        <input id="settings-trans-api-secret" class="field-input is-mono" type="password" autocomplete="off" spellcheck="false">
                        <button id="settings-trans-api-eye" class="llm-secret-eye" type="button" aria-pressed="false"></button>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="settings-row settings-row-foot">
                  <div class="settings-foot-feedback">
                    <p id="settings-trans-hint" class="setting-note" hidden></p>
                    <p id="settings-trans-status" class="setting-note" role="status" hidden></p>
                    <p id="settings-trans-error" class="setting-error" role="alert" hidden></p>
                  </div>
                  <button id="settings-trans-save" class="primary-sm" type="submit"></button>
                </div>
              </form>
            </section>
          </section>

          <section id="settings-panel-download" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-download" hidden>
            <section class="settings-section" aria-labelledby="settings-section-download-method">
              <header class="settings-section-head">
                <h3 id="settings-section-download-method"></h3>
              </header>
              <div class="settings-group-list">
                <div class="settings-row">
                  <div class="setting-info">
                    <h4 id="settings-download-title"></h4>
                    <p id="settings-download-desc"></p>
                  </div>
                  <div class="download-method-controls">
                    <div id="settings-download-options" class="setting-segmented" role="radiogroup"></div>
                    <button id="settings-test-connectivity" class="btn-with-icon" type="button">
                      ${ICON_SIGNAL}
                      <span id="settings-test-connectivity-label"></span>
                    </button>
                  </div>
                </div>
                <div id="settings-connectivity-row" class="settings-row connectivity-row" hidden>
                  <span id="settings-connectivity-dot" class="connectivity-dot" aria-hidden="true"></span>
                  <p id="settings-connectivity-text" class="connectivity-text" role="status"></p>
                </div>
              </div>
            </section>

            <section class="settings-section" aria-labelledby="settings-section-storage">
              <header class="settings-section-head">
                <h3 id="settings-section-storage"></h3>
              </header>
              <div class="settings-group-list">
                <div class="settings-row settings-row-stack">
                  <div class="folder-row-head">
                    <div class="setting-info">
                      <h4 id="settings-workspace-title"></h4>
                      <p id="settings-workspace-desc"></p>
                    </div>
                    <div class="folder-row-actions">
                      <button id="settings-choose-folder" type="button"></button>
                      <button id="settings-default-folder" class="ghost-btn" type="button"></button>
                    </div>
                  </div>
                  <div class="folder-path-bar">
                    <span class="folder-path-icon">${ICON_FOLDER}</span>
                    <code id="settings-workspace-path" class="folder-path-text"></code>
                  </div>
                  <p id="settings-workspace-error" class="setting-error" role="alert" hidden></p>
                </div>
              </div>
            </section>
          </section>

          <section id="settings-panel-llm" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-llm" hidden></section>
        </div>
      </div>
    </div>
  </dialog>
`;

function apiSpecFor(protocol: string) {
  return (
    TRANSLATION_API_TYPES.find((item) => item.id === protocol) ??
    TRANSLATION_API_TYPES[0]
  );
}

export function createSettingsDialog({
  state,
  t,
  onUiLanguageChange,
  onCourseLanguageChange,
  onThemeChange,
  onDownloadMethodChange,
  onChooseWorkspace,
  onLlmConfig,
}: SettingsDialogOptions): SettingsDialogController {
  document.body.insertAdjacentHTML('beforeend', template);
  const dialog = document.getElementById(
    'settings-dialog',
  ) as HTMLDialogElement;
  const byId = <T extends HTMLElement = HTMLElement>(id: string): T =>
    document.getElementById(id) as T;

  const tabs: readonly SettingsTab[] = ['general', 'download', 'llm'];
  let activeTab: SettingsTab = 'general';
  let busy = false;
  let translationBusy = false;
  let connectivityTesting = false;
  let connectivityResult: DownloadConnectivityResponse | null = null;

  let translationMode: TranslationMode = 'off';
  let translationProviderId = '';
  let translationModel = '';
  let apiType: TranslationApiKind = 'googleTranslate';
  let apiEndpoint = apiSpecFor('googleTranslate').endpoint;
  let apiAppId = '';
  let apiSecret = '';
  let apiSecretVisible = false;
  let translationStatusKey = '';
  let translationError = '';

  const modelBox = createModelCombobox(byId('settings-trans-model-box'), {
    t,
    onChange(nextModel) {
      translationModel = nextModel;
      translationStatusKey = '';
      translationError = '';
      renderTranslationSection();
    },
  });

  function loadApiDraftFor(
    protocol: string,
    config: LlmSettingsResponse,
  ): void {
    const spec = apiSpecFor(protocol);
    const saved = config.providers.find((p) => p.protocol === spec.id);
    apiType = spec.id;
    apiEndpoint = saved?.endpoint ?? spec.endpoint;
    apiAppId = saved?.appId ?? '';
    apiSecret = '';
    byId<HTMLInputElement>('settings-trans-api-endpoint').value = apiEndpoint;
    byId<HTMLInputElement>('settings-trans-api-appid').value = apiAppId;
    byId<HTMLInputElement>('settings-trans-api-secret').value = '';
  }

  function syncDraftFromConfig(config: LlmSettingsResponse): void {
    const binding = config.documentTranslation;
    const llmProviders = config.providers.filter(
      (p) => p.protocol === 'openAiChat',
    );
    const boundProvider = binding
      ? config.providers.find((p) => p.id === binding.providerId)
      : null;

    if (boundProvider?.protocol === 'openAiChat') {
      translationMode = 'llm';
      translationProviderId = boundProvider.id;
      translationModel = binding?.model ?? '';
      loadApiDraftFor(apiType, config);
    } else if (
      boundProvider &&
      (boundProvider.protocol === 'googleTranslate' ||
        boundProvider.protocol === 'youdaoTranslate')
    ) {
      translationMode = 'api';
      translationProviderId = llmProviders[0]?.id ?? '';
      translationModel = llmProviders[0]?.models[0] ?? '';
      loadApiDraftFor(boundProvider.protocol, config);
    } else {
      translationMode = 'off';
      translationProviderId = llmProviders[0]?.id ?? '';
      translationModel = llmProviders[0]?.models[0] ?? '';
      loadApiDraftFor(apiType, config);
    }
  }

  const llm = createLlmSettings(byId('settings-panel-llm'), {
    t,
    onConfig(nextConfig) {
      syncDraftFromConfig(nextConfig);
      onLlmConfig(nextConfig);
      if (dialog.open) renderTranslationSection();
    },
  });

  function panelTitleKey(tab: SettingsTab): string {
    if (tab === 'download') return 'settings.tabDownload';
    if (tab === 'llm') return 'llm.tab';
    return 'settings.tabGeneral';
  }

  function setActiveTab(tab: SettingsTab): void {
    activeTab = tabs.includes(tab) ? tab : 'general';
    for (const id of tabs) {
      const selected = id === activeTab;
      const button = byId(`settings-tab-${id}`);
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      byId(`settings-panel-${id}`).hidden = !selected;
    }
    byId('settings-panel-title').textContent = t(panelTitleKey(activeTab));
    modelBox.close();
  }

  function renderTranslationSection() {
    const config = llm.getConfig();
    const llmProviders = llm.getLlmProviders();
    const binding = config.documentTranslation;
    const boundProvider = binding
      ? config.providers.find((p) => p.id === binding.providerId)
      : null;

    byId('settings-section-translation').textContent = t(
      'settings.sectionTranslation',
    );
    const gotoLlm = byId('settings-goto-llm');
    gotoLlm.textContent = t('settings.manageProvidersLink');
    gotoLlm.hidden = translationMode !== 'llm';

    byId('settings-trans-mode-title').textContent = t(
      'settings.translationModeTitle',
    );
    byId('settings-trans-mode-desc').textContent = t(
      'settings.translationModeDesc',
    );
    const modeGroup = byId('settings-trans-mode-options');
    modeGroup.setAttribute('aria-label', t('settings.translationModeTitle'));
    modeGroup.replaceChildren(
      ...TRANSLATION_MODES.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'radio';
        btn.className = 'setting-seg-btn';
        btn.textContent = t(item.labelKey);
        btn.disabled = translationBusy;
        btn.setAttribute('aria-checked', String(translationMode === item.id));
        btn.addEventListener('click', () => {
          translationMode = item.id;
          translationStatusKey = '';
          translationError = '';
          if (item.id === 'llm' && !translationProviderId && llmProviders[0]) {
            translationProviderId = llmProviders[0].id;
            translationModel = llmProviders[0].models[0] ?? '';
          }
          if (item.id === 'api') {
            loadApiDraftFor(apiType, config);
          }
          renderTranslationSection();
        });
        return btn;
      }),
    );

    const isLlm = translationMode === 'llm';
    const isApi = translationMode === 'api';

    // LLM mode rows
    byId('settings-trans-llm-provider-row').hidden = !isLlm;
    byId('settings-trans-provider-title').textContent = t(
      'settings.translationProviderTitle',
    );
    byId('settings-trans-provider-desc').textContent = t(
      'settings.translationProviderDesc',
    );
    const providerSelect = byId<HTMLSelectElement>('settings-trans-provider');
    const selectedLlm = llmProviders.find(
      ({ id }) => id === translationProviderId,
    );
    if (!selectedLlm) {
      translationProviderId = llmProviders[0]?.id ?? '';
    }
    const activeLlm = llmProviders.find(
      ({ id }) => id === translationProviderId,
    );
    providerSelect.replaceChildren(
      ...(llmProviders.length
        ? llmProviders.map(({ id, name }) => new Option(name, id))
        : [new Option(t('settings.translationProviderPlaceholder'), '')]),
    );
    providerSelect.value = activeLlm?.id ?? '';
    providerSelect.disabled = translationBusy || !llmProviders.length;
    providerSelect.setAttribute(
      'aria-label',
      t('settings.translationProviderTitle'),
    );

    byId('settings-trans-model-row').hidden = !isLlm || !activeLlm;
    byId('settings-trans-model-title').textContent = t(
      'settings.translationModelTitle',
    );
    byId('settings-trans-model-desc').textContent = t(
      'settings.translationModelDesc',
    );
    modelBox.setState({
      models: activeLlm?.models ?? [],
      value: translationModel,
      disabled: translationBusy || !isLlm || !activeLlm,
      placeholder: t('llm.modelPlaceholder'),
    });
    const refreshBtn = byId<HTMLButtonElement>('settings-trans-refresh-models');
    refreshBtn.disabled = translationBusy || !activeLlm;
    refreshBtn.title = t('llm.fetchModels');
    refreshBtn.setAttribute('aria-label', t('llm.fetchModels'));

    // Translate API mode rows
    byId('settings-trans-api-type-row').hidden = !isApi;
    byId('settings-trans-api-fields').hidden = !isApi;
    byId('settings-trans-api-type-title').textContent = t(
      'settings.translationApiTypeTitle',
    );
    byId('settings-trans-api-type-desc').textContent = t(
      'settings.translationApiTypeDesc',
    );
    const apiSelect = byId<HTMLSelectElement>('settings-trans-api-type');
    apiSelect.replaceChildren(
      ...TRANSLATION_API_TYPES.map(
        (item) => new Option(t(item.labelKey), item.id),
      ),
    );
    apiSelect.value = apiType;
    apiSelect.disabled = translationBusy;
    apiSelect.setAttribute('aria-label', t('settings.translationApiTypeTitle'));

    const savedApiProvider = config.providers.find(
      (p) => p.protocol === apiType,
    );
    const isYoudao = apiType === 'youdaoTranslate';
    const hasSavedApiKey =
      Boolean(savedApiProvider?.hasSecret) &&
      (!isYoudao || (savedApiProvider?.appId ?? '') === apiAppId.trim());

    byId('settings-trans-api-endpoint-label').textContent = t(
      'settings.translationApiEndpointTitle',
    );
    const endpointInput = byId<HTMLInputElement>('settings-trans-api-endpoint');
    endpointInput.placeholder = apiSpecFor(apiType).endpoint;
    endpointInput.disabled = translationBusy;
    if (endpointInput.value !== apiEndpoint) endpointInput.value = apiEndpoint;

    byId('settings-trans-api-appid-field').hidden = !isYoudao;
    byId('settings-trans-api-appid-label').textContent = t(
      'settings.translationApiAppIdTitle',
    );
    const appIdInput = byId<HTMLInputElement>('settings-trans-api-appid');
    appIdInput.placeholder = t('llm.appIdPlaceholder');
    appIdInput.disabled = translationBusy;
    if (appIdInput.value !== apiAppId) appIdInput.value = apiAppId;

    byId('settings-trans-api-secret-label').textContent = t(
      isYoudao
        ? 'settings.translationApiAppSecretTitle'
        : 'settings.translationApiSecretTitle',
    );
    const savedHint = byId('settings-trans-api-saved');
    savedHint.hidden = !hasSavedApiKey;
    savedHint.textContent = t('llm.keySaved');

    const secretInput = byId<HTMLInputElement>('settings-trans-api-secret');
    secretInput.disabled = translationBusy;
    secretInput.type = apiSecretVisible ? 'text' : 'password';
    secretInput.placeholder = t(
      hasSavedApiKey ? 'llm.keepSecret' : 'llm.requiredSecret',
    );
    const eyeBtn = byId<HTMLButtonElement>('settings-trans-api-eye');
    eyeBtn.innerHTML = apiSecretVisible ? ICON_EYE_OFF : ICON_EYE;
    eyeBtn.disabled = translationBusy;
    eyeBtn.setAttribute('aria-pressed', String(apiSecretVisible));
    eyeBtn.setAttribute(
      'aria-label',
      t(apiSecretVisible ? 'llm.hideSecret' : 'llm.showSecret'),
    );

    // Dirty / validity check
    let isDirty = false;
    let isValid = true;
    if (translationMode === 'off') {
      isDirty = Boolean(binding);
    } else if (isLlm) {
      const modelVal = translationModel.trim();
      isValid = Boolean(activeLlm && modelVal);
      isDirty =
        boundProvider?.protocol !== 'openAiChat' ||
        binding?.providerId !== activeLlm?.id ||
        (binding?.model ?? '') !== modelVal;
    } else if (isApi) {
      const endpointVal = apiEndpoint.trim();
      const appIdVal = apiAppId.trim();
      const secretVal = apiSecret.trim();
      isValid =
        Boolean(endpointVal) &&
        (!isYoudao || Boolean(appIdVal)) &&
        (hasSavedApiKey || Boolean(secretVal));
      isDirty =
        boundProvider?.protocol !== apiType ||
        (savedApiProvider?.endpoint ?? '') !== endpointVal ||
        (isYoudao && (savedApiProvider?.appId ?? '') !== appIdVal) ||
        Boolean(secretVal);
    }

    const saveBtn = byId<HTMLButtonElement>('settings-trans-save');
    saveBtn.textContent = t('llm.saveUsage');
    saveBtn.disabled = translationBusy || !isDirty || !isValid;

    const hintEl = byId('settings-trans-hint');
    hintEl.textContent = t('settings.noProvidersHint');
    hintEl.hidden =
      !isLlm ||
      llmProviders.length > 0 ||
      Boolean(translationStatusKey) ||
      Boolean(translationError);

    const statusEl = byId('settings-trans-status');
    statusEl.textContent = translationStatusKey ? t(translationStatusKey) : '';
    statusEl.hidden = !translationStatusKey;

    const errorEl = byId('settings-trans-error');
    errorEl.textContent = translationError;
    errorEl.hidden = !translationError;
  }

  function renderDownloadSection() {
    const { downloadMethod, workspaceRoot } = state();

    byId('settings-section-download-method').textContent = t(
      'settings.sectionDownloadMethod',
    );
    byId('settings-download-title').textContent = t(
      'settings.downloadMethodTitle',
    );
    byId('settings-download-desc').textContent = t(
      'settings.downloadMethodDesc',
    );
    const methodGroup = byId('settings-download-options');
    methodGroup.setAttribute('aria-label', t('settings.downloadMethodTitle'));
    methodGroup.replaceChildren(
      ...DOWNLOAD_METHODS.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'radio';
        btn.className = 'setting-seg-btn';
        btn.textContent = t(item.labelKey);
        btn.disabled = connectivityTesting;
        btn.setAttribute('aria-checked', String(downloadMethod === item.id));
        btn.addEventListener('click', () => {
          if (downloadMethod !== item.id) {
            connectivityResult = null;
          }
          onDownloadMethodChange(item.id);
          renderDownloadSection();
        });
        return btn;
      }),
    );

    const testBtn = byId<HTMLButtonElement>('settings-test-connectivity');
    testBtn.disabled = connectivityTesting;
    byId('settings-test-connectivity-label').textContent = t(
      connectivityTesting
        ? 'settings.testingConnectivity'
        : 'settings.testConnectivity',
    );

    const connRow = byId('settings-connectivity-row');
    if (connectivityResult) {
      connRow.hidden = false;
      const methodLabel =
        connectivityResult.method === 'https'
          ? t('settings.downloadHttps')
          : t('settings.downloadSsh');
      byId('settings-connectivity-dot').className = connectivityResult.ok
        ? 'connectivity-dot is-ok'
        : 'connectivity-dot is-fail';
      const textEl = byId('settings-connectivity-text');
      textEl.className = connectivityResult.ok
        ? 'connectivity-text is-ok'
        : 'connectivity-text is-fail';
      textEl.textContent = connectivityResult.ok
        ? t('settings.connectivityOk', {
            method: methodLabel,
            ms: connectivityResult.latencyMs,
          })
        : t('settings.connectivityFailed', {
            method: methodLabel,
            detail: connectivityResult.detail,
          });
    } else {
      connRow.hidden = true;
    }

    byId('settings-section-storage').textContent = t('settings.sectionStorage');
    byId('settings-workspace-title').textContent = t('settings.workspaceTitle');
    byId('settings-workspace-desc').textContent = t('settings.workspaceDesc');
    const pathEl = byId('settings-workspace-path');
    pathEl.textContent = workspaceRoot || '—';
    pathEl.title = workspaceRoot || '';
    const chooseBtn = byId<HTMLButtonElement>('settings-choose-folder');
    const defaultBtn = byId<HTMLButtonElement>('settings-default-folder');
    chooseBtn.textContent = t('settings.changeFolder');
    defaultBtn.textContent = t('settings.useDefault');
    chooseBtn.disabled = busy;
    defaultBtn.disabled = busy;
  }

  function render() {
    const { uiLanguage, courseLanguage, theme } = state();

    byId('settings-title').textContent = t('settings.title');
    byId('settings-panel-title').textContent = t(panelTitleKey(activeTab));
    const closeBtn = byId<HTMLButtonElement>('settings-close');
    closeBtn.setAttribute('aria-label', t('settings.close'));
    closeBtn.disabled = busy;
    byId('settings-tab-general-label').textContent = t('settings.tabGeneral');
    byId('settings-tab-download-label').textContent = t('settings.tabDownload');
    byId('settings-tab-llm-label').textContent = t('llm.tab');
    llm.refresh();

    // Section 1: Language
    byId('settings-section-language').textContent = t(
      'settings.sectionLanguage',
    );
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

    byId('settings-course-language-title').textContent = t(
      'settings.courseLanguageTitle',
    );
    byId('settings-course-language-desc').textContent = t(
      'settings.courseLanguageDesc',
    );
    const courseLangGroup = byId('settings-course-language-options');
    courseLangGroup.setAttribute(
      'aria-label',
      t('settings.courseLanguageTitle'),
    );
    const courseLangOptions: readonly {
      id: CourseLanguagePreference;
      label: string;
    }[] = [
      { id: 'interface', label: t('settings.followInterface') },
      ...UI_LANGUAGES,
    ];
    courseLangGroup.replaceChildren(
      ...courseLangOptions.map(({ id, label }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'radio';
        btn.className = 'setting-seg-btn';
        btn.textContent = label;
        btn.setAttribute('aria-checked', String(courseLanguage === id));
        btn.addEventListener('click', () => {
          onCourseLanguageChange(id);
          render();
        });
        return btn;
      }),
    );

    // Section 2: Theme
    byId('settings-section-theme').textContent = t('settings.sectionTheme');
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

    renderTranslationSection();
    renderDownloadSection();
  }

  async function runWorkspaceAction(reset: boolean): Promise<void> {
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
    if (!busy && !translationBusy) dialog.close();
  });
  dialog.addEventListener('cancel', (event) => {
    if (busy || translationBusy) event.preventDefault();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && !busy && !translationBusy) dialog.close();
  });
  dialog.addEventListener('close', () => {
    modelBox.close();
    llm.close();
  });

  for (const [index, tab] of tabs.entries()) {
    const tabBtn = byId(`settings-tab-${tab}`);
    tabBtn.addEventListener('click', () => setActiveTab(tab));
    tabBtn.addEventListener('keydown', (event) => {
      const nextKey = event.key === 'ArrowDown' || event.key === 'ArrowRight';
      const prevKey = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
      if (nextKey || prevKey) {
        event.preventDefault();
        const offset = nextKey ? 1 : -1;
        const next = tabs[(index + offset + tabs.length) % tabs.length];
        setActiveTab(next);
        byId(`settings-tab-${next}`).focus();
      }
    });
  }

  byId('settings-goto-llm').addEventListener('click', () => {
    setActiveTab('llm');
  });

  byId<HTMLSelectElement>('settings-trans-provider').addEventListener(
    'change',
    (event) => {
      translationProviderId = (event.target as HTMLSelectElement).value;
      const { documentTranslation } = llm.getConfig();
      const provider = llm
        .getLlmProviders()
        .find(({ id }) => id === translationProviderId);
      if (documentTranslation?.providerId === translationProviderId) {
        translationModel = documentTranslation.model ?? '';
      } else {
        translationModel = provider?.models[0] ?? '';
      }
      translationStatusKey = '';
      translationError = '';
      renderTranslationSection();
    },
  );

  byId('settings-trans-refresh-models').addEventListener('click', async () => {
    if (translationBusy || !translationProviderId) return;
    translationBusy = true;
    translationError = '';
    translationStatusKey = 'llm.fetching';
    renderTranslationSection();
    try {
      const models = await llm.fetchModelsForProvider(translationProviderId);
      if (models.length && !translationModel.trim()) {
        translationModel = models[0];
      }
      translationStatusKey = '';
    } catch (error) {
      translationStatusKey = '';
      translationError = String(error);
    } finally {
      translationBusy = false;
      renderTranslationSection();
    }
  });

  byId<HTMLSelectElement>('settings-trans-api-type').addEventListener(
    'change',
    (event) => {
      loadApiDraftFor(
        (event.target as HTMLSelectElement).value,
        llm.getConfig(),
      );
      translationStatusKey = '';
      translationError = '';
      renderTranslationSection();
    },
  );

  byId<HTMLInputElement>('settings-trans-api-endpoint').addEventListener(
    'input',
    (event) => {
      apiEndpoint = (event.target as HTMLInputElement).value;
      translationStatusKey = '';
      translationError = '';
      renderTranslationSection();
    },
  );

  byId<HTMLInputElement>('settings-trans-api-appid').addEventListener(
    'input',
    (event) => {
      apiAppId = (event.target as HTMLInputElement).value;
      translationStatusKey = '';
      translationError = '';
      renderTranslationSection();
    },
  );

  byId<HTMLInputElement>('settings-trans-api-secret').addEventListener(
    'input',
    (event) => {
      apiSecret = (event.target as HTMLInputElement).value;
      translationStatusKey = '';
      translationError = '';
      renderTranslationSection();
    },
  );

  byId('settings-trans-api-eye').addEventListener('click', () => {
    apiSecretVisible = !apiSecretVisible;
    renderTranslationSection();
    byId('settings-trans-api-secret').focus();
  });

  byId('settings-translation-usage').addEventListener(
    'submit',
    async (event) => {
      event.preventDefault();
      if (translationBusy) return;
      translationBusy = true;
      translationError = '';
      translationStatusKey = '';
      renderTranslationSection();
      try {
        if (translationMode === 'off') {
          await llm.saveTranslationUsage(null);
        } else if (translationMode === 'llm') {
          await llm.saveTranslationUsage({
            providerId: translationProviderId,
            model: modelBox.getValue(),
          });
        } else {
          const spec = apiSpecFor(apiType);
          await llm.saveTranslateApiConfig({
            protocol: apiType,
            name: t(spec.labelKey),
            endpoint: apiEndpoint.trim(),
            appId: apiAppId.trim(),
            secret: apiSecret.trim(),
          });
          apiSecret = '';
          byId<HTMLInputElement>('settings-trans-api-secret').value = '';
        }
        translationStatusKey = 'llm.usageSaved';
      } catch (error) {
        translationError = String(error);
      } finally {
        translationBusy = false;
        renderTranslationSection();
      }
    },
  );

  byId('settings-test-connectivity').addEventListener('click', async () => {
    if (connectivityTesting) return;
    const method = state().downloadMethod;
    connectivityTesting = true;
    connectivityResult = null;
    renderDownloadSection();
    try {
      connectivityResult = await invoke<DownloadConnectivityResponse>(
        'test_download_connectivity',
        {
          method,
        },
      );
    } catch (error) {
      connectivityResult = {
        ok: false,
        method,
        latencyMs: 0,
        detail: String(error),
      };
    } finally {
      connectivityTesting = false;
      renderDownloadSection();
    }
  });

  byId('settings-choose-folder').addEventListener('click', () =>
    runWorkspaceAction(false),
  );
  byId('settings-default-folder').addEventListener('click', () =>
    runWorkspaceAction(true),
  );

  return {
    loadLlm: () => llm.load(),
    open(initialTab = 'general') {
      if (dialog.open) return;
      byId('settings-workspace-error').hidden = true;
      connectivityResult = null;
      apiSecretVisible = false;
      translationStatusKey = '';
      translationError = '';
      syncDraftFromConfig(llm.getConfig());
      setActiveTab(initialTab);
      render();
      dialog.showModal();
    },
    refresh() {
      if (dialog.open) render();
    },
  };
}
