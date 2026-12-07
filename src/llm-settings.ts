import { invoke } from '@tauri-apps/api/core';
import type {
  DocumentTranslationSelection,
  LlmProviderDraft,
  LlmProviderSummary,
  LlmSettingsResponse,
  TranslationApiKind,
  TranslatorFn,
} from './types.ts';

interface StatusMessage {
  key: string;
  params?: Record<string, string | number>;
}

export interface ModelComboboxState {
  models?: string[];
  value?: string;
  disabled?: boolean;
  placeholder?: string;
}

export interface ModelCombobox {
  setState(state: ModelComboboxState): void;
  getValue(): string;
  close(): void;
}

export interface TranslateApiConfigInput {
  protocol: TranslationApiKind;
  name: string;
  endpoint: string;
  appId: string;
  secret: string;
}

export interface LlmSettingsController {
  refresh(): void;
  getConfig(): LlmSettingsResponse;
  getLlmProviders(): LlmProviderSummary[];
  close(): void;
  load(): Promise<void>;
  saveTranslationUsage(
    selection: DocumentTranslationSelection | null,
  ): Promise<LlmSettingsResponse>;
  saveTranslateApiConfig(
    input: TranslateApiConfigInput,
  ): Promise<LlmSettingsResponse>;
  fetchModelsForProvider(providerId: string): Promise<string[]>;
}

const DEFAULT_OPENAI_ENDPOINT = 'https://api.openai.com/v1';

const ICON_PLUS = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14"/>
  </svg>
`;

const ICON_BACK = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m15 18-6-6 6-6"/>
  </svg>
`;

const ICON_REFRESH = `
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
    <path d="M21 3v6h-6"/>
  </svg>
`;

const ICON_SPARKLES = `
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>
    <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/>
  </svg>
`;

export const ICON_EYE = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/>
    <circle cx="12" cy="12" r="3"/>
  </svg>
`;

export const ICON_EYE_OFF = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/>
    <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/>
    <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/>
    <line x1="2" y1="2" x2="22" y2="22"/>
  </svg>
`;

const ICON_CHEVRON = `
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6"/>
  </svg>
`;

const ICON_EDIT = `
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>
  </svg>
`;

const ICON_SEARCH = `
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7"/>
    <path d="m20 20-3.5-3.5"/>
  </svg>
`;

export function createModelCombobox(
  container: HTMLElement,
  { t, onChange }: { t: TranslatorFn; onChange: (value: string) => void },
): ModelCombobox {
  container.innerHTML = `
    <div class="model-combobox">
      <div class="model-combobox-input-wrap">
        <input class="model-combobox-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" autocomplete="off" spellcheck="false">
        <button class="model-combobox-toggle" type="button" tabindex="-1" aria-label="Toggle models">${ICON_CHEVRON}</button>
      </div>
      <div class="model-combobox-menu" role="listbox" hidden></div>
    </div>
  `;

  const root = container.querySelector<HTMLElement>('.model-combobox')!;
  const input = container.querySelector<HTMLInputElement>(
    '.model-combobox-input',
  )!;
  const toggle = container.querySelector<HTMLButtonElement>(
    '.model-combobox-toggle',
  )!;
  const menu = container.querySelector<HTMLElement>('.model-combobox-menu')!;

  let models: string[] = [];
  let value = '';
  let filtering = false;
  let open = false;
  let activeIndex = -1;
  let disabled = false;

  function filteredItems(): { matches: string[]; custom: string } {
    const query = filtering ? input.value.trim().toLowerCase() : '';
    const matches = query
      ? models.filter((model) => model.toLowerCase().includes(query))
      : models;
    const raw = input.value.trim();
    const hasExact = models.some((m) => m === raw);
    return { matches, custom: raw && !hasExact ? raw : '' };
  }

  function setOpen(next: boolean): void {
    if (disabled && next) return;
    open = next;
    menu.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (open) {
      activeIndex = -1;
      const scrollHost = root.closest('.settings-panels');
      const hostRect = scrollHost
        ? scrollHost.getBoundingClientRect()
        : { top: 0, bottom: window.innerHeight };
      const inputRect = root.getBoundingClientRect();
      const spaceBelow = hostRect.bottom - inputRect.bottom;
      const spaceAbove = inputRect.top - hostRect.top;
      menu.classList.toggle(
        'is-upward',
        spaceBelow < 215 && spaceAbove > spaceBelow,
      );
      renderMenu();
    }
  }

  function selectValue(next: string): void {
    value = next;
    input.value = next;
    filtering = false;
    setOpen(false);
    onChange(next);
  }

  function renderMenu(): void {
    const { matches, custom } = filteredItems();
    const nodes: HTMLButtonElement[] = [];

    for (const model of matches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'option';
      btn.className = 'model-combobox-option';
      const selected = model === value;
      btn.setAttribute('aria-selected', String(selected));
      btn.dataset.value = model;

      const label = document.createElement('span');
      label.className = 'model-combobox-name';
      label.textContent = model;

      const check = document.createElement('span');
      check.className = 'model-combobox-check';
      check.setAttribute('aria-hidden', 'true');
      check.textContent = selected ? '✓' : '';

      btn.append(label, check);
      btn.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        selectValue(model);
      });
      nodes.push(btn);
    }

    if (custom) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'option';
      btn.className = 'model-combobox-option is-custom';
      btn.setAttribute('aria-selected', 'false');
      btn.dataset.value = custom;
      btn.textContent = t('llm.useCustomModel', { model: custom });
      btn.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        selectValue(custom);
      });
      nodes.push(btn);
    }

    if (!nodes.length) {
      const empty = document.createElement('p');
      empty.className = 'model-combobox-empty';
      empty.textContent = models.length
        ? t('llm.noModelsMatch')
        : t('llm.noModelsFetched');
      menu.replaceChildren(empty);
      return;
    }

    menu.replaceChildren(...nodes);
    highlightActive();
  }

  function highlightActive(): void {
    const options = [
      ...menu.querySelectorAll<HTMLButtonElement>('.model-combobox-option'),
    ];
    options.forEach((option, index) => {
      option.classList.toggle('is-active', index === activeIndex);
    });
    if (activeIndex >= 0 && options[activeIndex]) {
      options[activeIndex].scrollIntoView({ block: 'nearest' });
    }
  }

  input.addEventListener('focus', () => {
    if (models.length) {
      filtering = false;
      setOpen(true);
    }
  });

  input.addEventListener('input', () => {
    value = input.value;
    filtering = true;
    setOpen(true);
    onChange(value);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open) {
        filtering = false;
        setOpen(true);
      }
      const options = [
        ...menu.querySelectorAll<HTMLButtonElement>('.model-combobox-option'),
      ];
      if (!options.length) return;
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      activeIndex =
        activeIndex < 0
          ? delta > 0
            ? 0
            : options.length - 1
          : (activeIndex + delta + options.length) % options.length;
      highlightActive();
      return;
    }
    if (event.key === 'Enter' && open && activeIndex >= 0) {
      const options = [
        ...menu.querySelectorAll<HTMLButtonElement>('.model-combobox-option'),
      ];
      const chosen = options[activeIndex]?.dataset.value;
      if (chosen !== undefined) {
        event.preventDefault();
        selectValue(chosen);
      }
    }
  });

  toggle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (disabled) return;
    filtering = false;
    setOpen(!open);
    if (open) input.focus();
  });

  document.addEventListener('pointerdown', (event) => {
    if (open && event.target instanceof Node && !root.contains(event.target)) {
      setOpen(false);
    }
  });

  return {
    setState({
      models: nextModels,
      value: nextValue,
      disabled: isDisabled,
      placeholder,
    }) {
      models = [...(nextModels ?? [])];
      if (typeof nextValue === 'string' && nextValue !== value) {
        value = nextValue;
        input.value = nextValue;
      }
      disabled = Boolean(isDisabled);
      input.disabled = disabled;
      toggle.disabled = disabled;
      if (placeholder !== undefined) input.placeholder = placeholder;
      if (disabled) setOpen(false);
      else if (open) renderMenu();
    },
    getValue: () => input.value.trim(),
    close: () => setOpen(false),
  };
}

const template = `
  <div id="llm-list-view" class="llm-view">
    <section class="settings-section">
      <header class="settings-section-head">
        <h3 id="llm-section-title"></h3>
        <button id="llm-add" class="primary-sm btn-with-icon" type="button">
          ${ICON_PLUS}
          <span id="llm-add-label"></span>
        </button>
      </header>
      <div id="llm-empty" class="llm-empty" hidden>
        <div class="llm-empty-icon">${ICON_SPARKLES}</div>
        <h4 id="llm-empty-title"></h4>
        <p id="llm-empty-desc"></p>
        <button id="llm-empty-add" class="primary-sm btn-with-icon" type="button">
          ${ICON_PLUS}
          <span id="llm-empty-add-label"></span>
        </button>
      </div>
      <div id="llm-providers" class="settings-group-list" hidden></div>
    </section>
    <p id="llm-list-status" class="setting-note" role="status" hidden></p>
    <p id="llm-list-error" class="setting-error" role="alert" hidden></p>
  </div>

  <div id="llm-editor-view" class="llm-view" hidden>
    <div class="llm-editor-head">
      <div class="llm-editor-head-left">
        <button id="llm-back" class="ghost-btn btn-with-icon" type="button">
          ${ICON_BACK}
          <span id="llm-back-label"></span>
        </button>
        <h3 id="llm-editor-title"></h3>
      </div>
      <div id="llm-delete-wrap" class="llm-delete-wrap" hidden>
        <button id="llm-remove" class="ghost-btn danger-ghost" type="button"></button>
        <button id="llm-remove-cancel" class="ghost-btn" type="button" hidden></button>
      </div>
    </div>

    <form id="llm-provider-form" class="llm-editor-form">
      <div class="llm-fields-card">
        <div class="llm-field">
          <label for="llm-name" id="llm-name-label"></label>
          <input id="llm-name" class="field-input" maxlength="120" required>
        </div>

        <div class="llm-field">
          <label for="llm-endpoint" id="llm-endpoint-label"></label>
          <input id="llm-endpoint" class="field-input is-mono" type="url" required>
        </div>

        <div class="llm-field">
          <div class="llm-field-head">
            <label for="llm-secret" id="llm-secret-label"></label>
            <span id="llm-secret-saved" class="llm-saved-hint" hidden></span>
          </div>
          <div class="llm-secret-wrap">
            <input id="llm-secret" class="field-input is-mono" type="password" autocomplete="off" spellcheck="false">
            <button id="llm-toggle-secret" class="llm-secret-eye" type="button" aria-pressed="false"></button>
          </div>
          <label id="llm-clear-wrapper" class="llm-clear-key" hidden>
            <input id="llm-clear-secret" type="checkbox">
            <span id="llm-clear-secret-label"></span>
          </label>
        </div>
      </div>

      <section id="llm-models-section" class="llm-models-section">
        <div class="llm-models-head">
          <div class="llm-models-title-wrap">
            <h4 id="llm-models-title"></h4>
            <span id="llm-models-count" class="llm-models-count"></span>
          </div>
          <button id="llm-fetch-models" class="btn-with-icon" type="button">
            ${ICON_REFRESH}
            <span id="llm-fetch-label"></span>
          </button>
        </div>

        <div id="llm-models-search-wrap" class="llm-models-search" hidden>
          <span class="llm-models-search-icon">${ICON_SEARCH}</span>
          <input id="llm-models-filter" class="field-input" type="search" autocomplete="off" spellcheck="false">
        </div>

        <div id="llm-models-list" class="llm-models-list"></div>
      </section>

      <div class="llm-editor-foot">
        <div class="llm-editor-feedback">
          <p id="llm-editor-status" class="setting-note" role="status" hidden></p>
          <p id="llm-editor-error" class="setting-error" role="alert" hidden></p>
        </div>
        <div class="llm-editor-actions">
          <button id="llm-cancel" type="button"></button>
          <button id="llm-save" class="primary-sm" type="submit"></button>
        </div>
      </div>
    </form>
  </div>
`;

export function createLlmSettings(
  container: HTMLElement,
  {
    t,
    onConfig,
  }: {
    t: TranslatorFn;
    onConfig: (config: LlmSettingsResponse) => void;
  },
): LlmSettingsController {
  container.innerHTML = template;
  const node = <T extends HTMLElement = HTMLElement>(id: string): T =>
    container.querySelector<T>(`#llm-${id}`)!;
  const form = node<HTMLFormElement>('provider-form');

  let config: LlmSettingsResponse = {
    providers: [],
    documentTranslation: null,
  };
  let editing = false;
  let draftId: string | null = null;
  let discoveredModels: string[] = [];
  let modelFilter = '';
  let pickedTranslationModel = '';
  let secretVisible = false;
  let busy = false;
  let confirmRemove = false;
  let listMessage: StatusMessage | null = null;
  let listError = '';
  let editorMessage: StatusMessage | null = null;
  let editorError = '';

  const llmProviders = (): LlmProviderSummary[] =>
    config.providers.filter((provider) => provider.protocol === 'openAiChat');

  function renderProviderList(): void {
    const providers = llmProviders();
    const hasProviders = providers.length > 0;
    node('add').hidden = !hasProviders;
    node('empty').hidden = hasProviders;
    node('providers').hidden = !hasProviders;

    const listEl = node('providers');
    listEl.replaceChildren(
      ...providers.map((provider) => {
        const row = document.createElement('div');
        row.className = 'settings-row llm-provider-row';
        row.tabIndex = 0;
        row.setAttribute('role', 'button');

        const info = document.createElement('div');
        info.className = 'llm-provider-info';

        const name = document.createElement('strong');
        name.className = 'llm-provider-name';
        name.textContent = provider.name;

        const endpoint = document.createElement('code');
        endpoint.className = 'llm-provider-endpoint';
        endpoint.textContent = provider.endpoint;

        info.append(name, endpoint);

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'ghost-btn btn-with-icon llm-edit-btn';
        editBtn.innerHTML = `${ICON_EDIT}<span></span>`;
        editBtn.querySelector('span')!.textContent = t('llm.edit');
        editBtn.disabled = busy;
        editBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          openEditor(provider);
        });

        row.addEventListener('click', () => {
          if (!busy) openEditor(provider);
        });
        row.addEventListener('keydown', (event) => {
          if ((event.key === 'Enter' || event.key === ' ') && !busy) {
            event.preventDefault();
            openEditor(provider);
          }
        });

        row.append(info, editBtn);
        return row;
      }),
    );
  }

  function renderModelsSection() {
    node('models-title').textContent = t('llm.modelsSection');
    node('models-count').textContent = discoveredModels.length
      ? t('llm.modelsCount', { count: discoveredModels.length })
      : '';
    node('fetch-label').textContent = busy
      ? t('llm.fetching')
      : t('llm.fetchModels');

    const searchWrap = node('models-search-wrap');
    searchWrap.hidden = discoveredModels.length <= 6;
    node<HTMLInputElement>('models-filter').placeholder = t('llm.filterModels');
    node<HTMLInputElement>('models-filter').setAttribute(
      'aria-label',
      t('llm.filterModels'),
    );

    const listEl = node('models-list');
    if (!discoveredModels.length) {
      const empty = document.createElement('p');
      empty.className = 'llm-models-empty';
      empty.textContent = t('llm.noModelsFetched');
      listEl.replaceChildren(empty);
      return;
    }

    const query = modelFilter.trim().toLowerCase();
    const visible = query
      ? discoveredModels.filter((m) => m.toLowerCase().includes(query))
      : discoveredModels;

    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'llm-models-empty';
      empty.textContent = t('llm.noModelsMatch');
      listEl.replaceChildren(empty);
      return;
    }

    listEl.replaceChildren(
      ...visible.map((modelId) => {
        const isPicked = pickedTranslationModel === modelId;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'llm-model-item';
        btn.setAttribute('aria-pressed', String(isPicked));
        btn.disabled = busy;

        const name = document.createElement('span');
        name.className = 'llm-model-id';
        name.textContent = modelId;

        const action = document.createElement('span');
        action.className = isPicked
          ? 'llm-model-state is-selected'
          : 'llm-model-state';
        action.textContent = isPicked
          ? `✓ ${t('llm.selectedForTranslation')}`
          : t('llm.setAsTranslationModel');

        btn.append(name, action);
        btn.addEventListener('click', () => {
          pickedTranslationModel = isPicked ? '' : modelId;
          renderModelsSection();
        });
        return btn;
      }),
    );
  }

  function refresh() {
    node('list-view').hidden = editing;
    node('editor-view').hidden = !editing;

    node('section-title').textContent = t('llm.sectionProviders');
    node('add-label').textContent = t('llm.addProvider');
    node('empty-title').textContent = t('llm.emptyTitle');
    node('empty-desc').textContent = t('llm.emptyDesc');
    node('empty-add-label').textContent = t('llm.addProvider');

    node('list-status').textContent = listMessage
      ? t(listMessage.key, listMessage.params)
      : '';
    node('list-status').hidden = !listMessage;
    node('list-error').textContent = listError;
    node('list-error').hidden = !listError;

    renderProviderList();

    node('back-label').textContent = t('llm.back');
    node('editor-title').textContent = t(
      draftId ? 'llm.editProvider' : 'llm.addProvider',
    );
    node('delete-wrap').hidden = !draftId;
    node('remove').textContent = t(
      confirmRemove ? 'llm.confirmRemove' : 'llm.remove',
    );
    node('remove').className = confirmRemove
      ? 'danger-sm'
      : 'ghost-btn danger-ghost';
    node('remove-cancel').hidden = !confirmRemove;
    node('remove-cancel').textContent = t('llm.cancel');

    node('name-label').textContent = t('llm.name');
    node<HTMLInputElement>('name').placeholder = t('llm.namePlaceholder');
    node('endpoint-label').textContent = t('llm.endpoint');
    node<HTMLInputElement>('endpoint').placeholder = DEFAULT_OPENAI_ENDPOINT;
    node('secret-label').textContent = t('llm.secret');
    node('clear-secret-label').textContent = t('llm.clearSecret');
    node('cancel').textContent = t('llm.cancel');
    node('save').textContent = t('llm.saveProvider');

    const provider = llmProviders().find(({ id }) => id === draftId);
    const hasSavedKey = Boolean(provider?.hasSecret);

    node('secret-saved').hidden = !hasSavedKey;
    node('secret-saved').textContent = t('llm.keySaved');
    node('clear-wrapper').hidden = !hasSavedKey;
    const secretInput = node<HTMLInputElement>('secret');
    secretInput.required = false;
    secretInput.placeholder = t(
      hasSavedKey ? 'llm.keepSecret' : 'llm.optionalSecret',
    );
    secretInput.type = secretVisible ? 'text' : 'password';
    node('toggle-secret').innerHTML = secretVisible ? ICON_EYE_OFF : ICON_EYE;
    node('toggle-secret').setAttribute('aria-pressed', String(secretVisible));
    node('toggle-secret').setAttribute(
      'aria-label',
      t(secretVisible ? 'llm.hideSecret' : 'llm.showSecret'),
    );

    node('editor-status').textContent = editorMessage
      ? t(editorMessage.key, editorMessage.params)
      : '';
    node('editor-status').hidden = !editorMessage;
    node('editor-error').textContent = editorError;
    node('editor-error').hidden = !editorError;

    renderModelsSection();
  }

  function closeEditor() {
    form.reset();
    editing = false;
    draftId = null;
    discoveredModels = [];
    modelFilter = '';
    pickedTranslationModel = '';
    secretVisible = false;
    confirmRemove = false;
    editorMessage = null;
    editorError = '';
  }

  function openEditor(provider: LlmProviderSummary | null = null): void {
    closeEditor();
    editing = true;
    draftId = provider?.id ?? null;
    discoveredModels = [...(provider?.models ?? [])];
    pickedTranslationModel =
      provider && config.documentTranslation?.providerId === provider.id
        ? (config.documentTranslation.model ?? '')
        : '';
    node<HTMLInputElement>('name').value = provider?.name ?? '';
    node<HTMLInputElement>('endpoint').value =
      provider?.endpoint ?? DEFAULT_OPENAI_ENDPOINT;
    node<HTMLInputElement>('models-filter').value = '';
    listMessage = null;
    listError = '';
    refresh();
    node<HTMLInputElement>('name').focus();
  }

  function setConfig(next: LlmSettingsResponse): void {
    config = next;
    onConfig(next);
    refresh();
  }

  function buildDraft(): LlmProviderDraft {
    return {
      id: draftId,
      name: node<HTMLInputElement>('name').value.trim(),
      protocol: 'openAiChat',
      endpoint: node<HTMLInputElement>('endpoint').value.trim(),
      appId: null,
      secret: node<HTMLInputElement>('secret').value || null,
      clearSecret: node<HTMLInputElement>('clear-secret').checked,
      models: discoveredModels,
    };
  }

  function setBusy(value: boolean): void {
    busy = value;
    for (const control of container.querySelectorAll<
      HTMLButtonElement | HTMLInputElement | HTMLSelectElement
    >('button, input, select')) {
      control.disabled = value;
    }
  }

  async function operate(
    action: () => Promise<void>,
    statusKey = '',
    target: 'editor' | 'list' = 'editor',
  ): Promise<void> {
    if (busy) return;
    setBusy(true);
    if (target === 'editor') {
      editorError = '';
      editorMessage = statusKey ? { key: statusKey } : null;
    } else {
      listError = '';
      listMessage = statusKey ? { key: statusKey } : null;
    }
    refresh();
    try {
      await action();
    } catch (failure) {
      if (target === 'editor') {
        editorMessage = null;
        editorError = String(failure);
      } else {
        listMessage = null;
        listError = String(failure);
      }
    } finally {
      setBusy(false);
      refresh();
    }
  }

  node('add').addEventListener('click', () => openEditor(null));
  node('empty-add').addEventListener('click', () => openEditor(null));

  const exitEditor = () => {
    closeEditor();
    refresh();
  };
  node('back').addEventListener('click', exitEditor);
  node('cancel').addEventListener('click', exitEditor);

  node('toggle-secret').addEventListener('click', () => {
    secretVisible = !secretVisible;
    refresh();
    node('secret').focus();
  });

  node('endpoint').addEventListener('input', () => {
    discoveredModels = [];
    modelFilter = '';
    pickedTranslationModel = '';
    editorMessage = null;
    refresh();
  });

  node<HTMLInputElement>('models-filter').addEventListener('input', (event) => {
    modelFilter = (event.target as HTMLInputElement).value;
    renderModelsSection();
  });

  node('fetch-models').addEventListener('click', () => {
    if (!node<HTMLInputElement>('endpoint').reportValidity()) return;
    void operate(async () => {
      discoveredModels = await invoke<string[]>('fetch_llm_models', {
        draft: buildDraft(),
      });
      modelFilter = '';
      node<HTMLInputElement>('models-filter').value = '';
      if (
        pickedTranslationModel &&
        !discoveredModels.includes(pickedTranslationModel)
      ) {
        pickedTranslationModel = '';
      }
      editorMessage = {
        key: 'llm.modelsFound',
        params: { count: discoveredModels.length },
      };
    }, 'llm.fetching');
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const currentDraft = buildDraft();
    const chosenModel = pickedTranslationModel;
    const wasNew = !currentDraft.id;
    const previousIds = new Set(config.providers.map(({ id }) => id));

    void operate(async () => {
      let next = await invoke<LlmSettingsResponse>('save_llm_provider', {
        draft: currentDraft,
      });
      const savedProvider = wasNew
        ? next.providers.find(({ id }) => !previousIds.has(id))
        : next.providers.find(({ id }) => id === currentDraft.id);
      if (savedProvider && chosenModel) {
        next = await invoke<LlmSettingsResponse>('set_document_translation', {
          selection: {
            providerId: savedProvider.id,
            model: chosenModel,
          },
        });
      }
      closeEditor();
      listMessage = { key: 'llm.providerSaved' };
      setConfig(next);
    });
  });

  node('remove').addEventListener('click', () => {
    if (!confirmRemove) {
      confirmRemove = true;
      refresh();
      return;
    }
    const id = draftId;
    void operate(async () => {
      const next = await invoke<LlmSettingsResponse>('remove_llm_provider', {
        id,
      });
      closeEditor();
      listMessage = { key: 'llm.providerRemoved' };
      setConfig(next);
    });
  });

  node('remove-cancel').addEventListener('click', () => {
    confirmRemove = false;
    refresh();
  });

  setConfig(config);

  return {
    refresh,
    getConfig: () => config,
    getLlmProviders: llmProviders,
    close() {
      closeEditor();
      listMessage = null;
      listError = '';
      refresh();
    },
    async load() {
      await operate(
        async () =>
          setConfig(await invoke<LlmSettingsResponse>('llm_settings')),
        '',
        'list',
      );
    },
    async saveTranslationUsage(selection) {
      const next = await invoke<LlmSettingsResponse>(
        'set_document_translation',
        { selection },
      );
      setConfig(next);
      return next;
    },
    async saveTranslateApiConfig({ protocol, name, endpoint, appId, secret }) {
      const existing = config.providers.find((p) => p.protocol === protocol);
      const needsProviderSave =
        !existing ||
        Boolean(secret) ||
        existing.endpoint !== endpoint ||
        (protocol === 'youdaoTranslate' && (existing.appId ?? '') !== appId);

      let providerId = existing?.id;

      if (needsProviderSave) {
        const previousIds = new Set(config.providers.map(({ id }) => id));
        const savedConfig = await invoke<LlmSettingsResponse>(
          'save_llm_provider',
          {
            draft: {
              id: existing?.id ?? null,
              name,
              protocol,
              endpoint,
              appId: protocol === 'youdaoTranslate' ? appId : null,
              secret: secret || null,
              clearSecret: false,
              models: [],
            } satisfies LlmProviderDraft,
          },
        );
        const saved = existing
          ? savedConfig.providers.find(({ id }) => id === existing.id)
          : savedConfig.providers.find(({ id }) => !previousIds.has(id));
        providerId = saved?.id;
      }

      if (!providerId) {
        throw new Error('Could not resolve translation API provider.');
      }
      const nextConfig = await invoke<LlmSettingsResponse>(
        'set_document_translation',
        {
          selection: { providerId, model: '' },
        },
      );
      setConfig(nextConfig);
      return nextConfig;
    },
    async fetchModelsForProvider(providerId) {
      const provider = llmProviders().find(({ id }) => id === providerId);
      if (!provider) return [];
      const draft: LlmProviderDraft = {
        id: provider.id,
        name: provider.name,
        protocol: 'openAiChat',
        endpoint: provider.endpoint,
        appId: null,
        secret: null,
        clearSecret: false,
        models: provider.models,
      };
      const models = await invoke<string[]>('fetch_llm_models', { draft });
      const next = await invoke<LlmSettingsResponse>('save_llm_provider', {
        draft: { ...draft, models },
      });
      setConfig(next);
      return models;
    },
  };
}
