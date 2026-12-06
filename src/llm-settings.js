import { invoke } from '@tauri-apps/api/core';

const endpoints = {
  openAiChat: 'https://api.openai.com/v1',
  googleTranslate: 'https://translation.googleapis.com/language/translate/v2',
  youdaoTranslate: 'https://openapi.youdao.com/v2/api',
};

const template = `
  <div class="setting-group setting-group-stack">
    <div class="settings-llm-heading">
      <div class="setting-info"><h3 data-llm-text="providerTitle"></h3></div>
      <button id="llm-add" type="button" data-llm-text="addProvider"></button>
    </div>
    <div id="llm-providers" class="llm-providers"></div>
    <form id="llm-provider-form" class="llm-form" hidden>
      <label for="llm-name" data-llm-text="name"></label>
      <input id="llm-name" maxlength="120" required>
      <label for="llm-protocol" data-llm-text="protocol"></label>
      <select id="llm-protocol">
        <option value="openAiChat">OpenAI Chat Completions</option>
        <option value="googleTranslate" data-llm-text="googleType"></option>
        <option value="youdaoTranslate" data-llm-text="youdaoType"></option>
      </select>
      <label for="llm-endpoint" data-llm-text="endpoint"></label>
      <input id="llm-endpoint" type="url" required>
      <label id="llm-app-id-label" for="llm-app-id" data-llm-text="appId" hidden></label>
      <input id="llm-app-id" maxlength="128" autocomplete="off" spellcheck="false" hidden>
      <label id="llm-secret-label" for="llm-secret"></label>
      <input id="llm-secret" type="password" autocomplete="off" spellcheck="false">
      <label id="llm-clear-wrapper" class="llm-clear-key">
        <input id="llm-clear-secret" type="checkbox">
        <span data-llm-text="clearSecret"></span>
      </label>
      <div class="workspace-actions llm-form-wide">
        <button id="llm-fetch-models" type="button" data-llm-text="fetchModels"></button>
        <button id="llm-save" type="submit" data-llm-text="saveProvider"></button>
        <button id="llm-cancel" type="button" data-llm-text="cancel"></button>
        <button id="llm-remove" type="button"></button>
      </div>
    </form>
  </div>
  <form id="llm-usage-form" class="setting-group setting-group-stack">
    <div class="setting-info">
      <h3 id="llm-usage-title" data-llm-text="translationTitle"></h3>
      <p data-llm-text="translationDesc"></p>
    </div>
    <div class="llm-form">
      <label for="llm-usage-provider" data-llm-text="providerTitle"></label>
      <select id="llm-usage-provider"></select>
      <label id="llm-usage-model-label" for="llm-usage-model" data-llm-text="model"></label>
      <input id="llm-usage-model" list="llm-models" autocomplete="off" spellcheck="false">
      <datalist id="llm-models"></datalist>
      <div class="workspace-actions llm-form-wide">
        <button type="submit" data-llm-text="saveUsage"></button>
      </div>
    </div>
  </form>
  <p id="llm-status" class="setting-note" role="status" hidden></p>
  <p id="llm-error" class="setting-error" role="alert" hidden></p>
`;

export function createLlmSettings(container, { t, onConfig }) {
  container.innerHTML = template;
  const node = (id) => container.querySelector(`#llm-${id}`);
  const form = node('provider-form');
  const usage = node('usage-form');
  let config = { providers: [], documentTranslation: null };
  let draftId = null;
  let discoveredModels = [];
  let busy = false;
  let confirmRemove = false;
  let message = null;
  let error = '';

  function refresh() {
    for (const element of container.querySelectorAll('[data-llm-text]')) {
      element.textContent = t(`llm.${element.dataset.llmText}`);
    }
    node('usage-provider').options[0].text = t('llm.disabled');
    node('usage-model').placeholder = t('llm.modelPlaceholder');
    node('remove').textContent = t(
      confirmRemove ? 'llm.confirmRemove' : 'llm.remove',
    );
    const provider = config.providers.find(({ id }) => id === draftId);
    const protocol = node('protocol').value;
    const chat = protocol === 'openAiChat';
    const youdao = protocol === 'youdaoTranslate';
    const hasSavedKey =
      provider?.hasSecret &&
      provider.protocol === protocol &&
      (!youdao || provider.appId === node('app-id').value.trim());
    node('endpoint').placeholder = endpoints[protocol];
    node('app-id-label').hidden = !youdao;
    node('app-id').hidden = !youdao;
    node('app-id').required = youdao;
    node('fetch-models').hidden = !chat;
    node('clear-wrapper').hidden = !chat || !hasSavedKey;
    node('secret-label').textContent = t(
      youdao ? 'llm.appSecret' : 'llm.secret',
    );
    node('secret').required = !chat && !hasSavedKey;
    node('secret').placeholder = t(
      hasSavedKey
        ? 'llm.keepSecret'
        : chat
          ? 'llm.optionalSecret'
          : 'llm.requiredSecret',
    );
    node('status').textContent = message ? t(message.key, message.params) : '';
    node('status').hidden = !message;
    node('error').textContent = error;
    node('error').hidden = !error;
  }

  function fillModelOptions() {
    const provider = config.providers.find(
      ({ id }) => id === node('usage-provider').value,
    );
    const chat = provider?.protocol === 'openAiChat';
    node('models').replaceChildren(
      ...(provider?.models ?? []).map((model) => new Option(model, model)),
    );
    node('usage-model-label').hidden = !chat;
    node('usage-model').hidden = !chat;
    node('usage-model').disabled = busy || !chat;
    node('usage-model').required = chat;
  }

  function closeEditor() {
    form.reset();
    form.hidden = true;
    draftId = null;
    discoveredModels = [];
    confirmRemove = false;
  }

  function edit(provider) {
    closeEditor();
    draftId = provider?.id ?? null;
    discoveredModels = [...(provider?.models ?? [])];
    node('name').value = provider?.name ?? '';
    node('protocol').value = provider?.protocol ?? 'openAiChat';
    node('endpoint').value = provider?.endpoint ?? endpoints.openAiChat;
    node('app-id').value = provider?.appId ?? '';
    node('remove').hidden = !provider;
    form.hidden = false;
    error = '';
    message = null;
    refresh();
    node('name').focus();
  }

  function setConfig(next) {
    config = next;
    const selected = config.documentTranslation;
    node('usage-provider').replaceChildren(
      new Option(t('llm.disabled'), ''),
      ...config.providers.map(({ id, name }) => new Option(name, id)),
    );
    node('usage-provider').value = selected?.providerId ?? '';
    node('usage-model').value = selected?.model ?? '';
    node('providers').replaceChildren(
      ...config.providers.map((provider) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'llm-provider';
        const name = document.createElement('strong');
        name.textContent = provider.name;
        const endpoint = document.createElement('code');
        endpoint.className = 'llm-provider-endpoint';
        endpoint.textContent = provider.endpoint;
        button.append(name, endpoint);
        button.addEventListener('click', () => edit(provider));
        return button;
      }),
    );
    fillModelOptions();
    onConfig(next);
    refresh();
  }

  function draft() {
    return {
      id: draftId,
      name: node('name').value.trim(),
      protocol: node('protocol').value,
      endpoint: node('endpoint').value.trim(),
      appId: node('app-id').hidden ? null : node('app-id').value.trim(),
      secret: node('secret').value || null,
      clearSecret: node('clear-secret').checked,
      models: discoveredModels,
    };
  }

  function setBusy(value) {
    busy = value;
    for (const control of container.querySelectorAll('button, input, select')) {
      control.disabled = value;
    }
    fillModelOptions();
  }

  async function operate(action, status) {
    if (busy) return;
    setBusy(true);
    error = '';
    message = status ? { key: status } : null;
    refresh();
    try {
      await action();
    } catch (failure) {
      message = null;
      error = String(failure);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  node('add').addEventListener('click', () => edit());
  node('cancel').addEventListener('click', () => {
    closeEditor();
    message = null;
    error = '';
    refresh();
    node('add').focus();
  });
  node('endpoint').addEventListener('input', () => {
    discoveredModels = [];
    message = null;
    refresh();
  });
  node('protocol').addEventListener('change', () => {
    node('endpoint').value = endpoints[node('protocol').value];
    node('secret').value = '';
    node('clear-secret').checked = false;
    discoveredModels = [];
    message = null;
    error = '';
    refresh();
  });
  node('app-id').addEventListener('input', refresh);
  node('fetch-models').addEventListener('click', () => {
    if (!node('endpoint').reportValidity()) return;
    void operate(async () => {
      discoveredModels = await invoke('fetch_llm_models', { draft: draft() });
      message = {
        key: 'llm.modelsFound',
        params: { count: discoveredModels.length },
      };
    }, 'llm.fetching');
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void operate(async () => {
      const next = await invoke('save_llm_provider', { draft: draft() });
      closeEditor();
      setConfig(next);
      message = { key: 'llm.providerSaved' };
    });
  });
  node('remove').addEventListener('click', () => {
    if (!confirmRemove) {
      confirmRemove = true;
      refresh();
      return;
    }
    void operate(async () => {
      const next = await invoke('remove_llm_provider', { id: draftId });
      closeEditor();
      setConfig(next);
      message = { key: 'llm.providerRemoved' };
    });
  });
  node('usage-provider').addEventListener('change', () => {
    const providerId = node('usage-provider').value;
    node('usage-model').value =
      config.documentTranslation?.providerId === providerId
        ? config.documentTranslation.model
        : '';
    fillModelOptions();
  });
  usage.addEventListener('submit', (event) => {
    event.preventDefault();
    const providerId = node('usage-provider').value;
    const model = node('usage-model').hidden
      ? ''
      : node('usage-model').value.trim();
    void operate(async () => {
      setConfig(
        await invoke('set_document_translation', {
          selection: providerId ? { providerId, model } : null,
        }),
      );
      message = { key: 'llm.usageSaved' };
    });
  });

  setConfig(config);
  return {
    refresh,
    close() {
      closeEditor();
    },
    async load() {
      await operate(async () => setConfig(await invoke('llm_settings')));
    },
  };
}
