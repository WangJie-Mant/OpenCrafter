import type { SetupProgressState, TranslatorFn } from './types.ts';

export const SETUP_STEPS = [
  { id: 'repo', labelKey: 'setup.stepRepo' },
  { id: 'tester', labelKey: 'setup.stepTester' },
  { id: 'starter', labelKey: 'setup.stepStarter' },
  { id: 'open', labelKey: 'setup.stepOpening' },
] as const;

export function initialSetupProgress(): SetupProgressState {
  return {
    step: 0,
    percent: 10,
    detailKey: 'setup.stepRepo',
    finished: false,
  };
}

export function parseSetupProgress(
  chunk: unknown,
  current: SetupProgressState = initialSetupProgress(),
): SetupProgressState {
  const next: SetupProgressState = { ...current };
  const lines = String(chunk)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (/^Fetching\s+\S+-tester\b/i.test(line)) {
      next.step = Math.max(next.step, 1);
      next.percent = Math.max(next.percent, 52);
      next.detailKey = 'setup.stepTester';
    } else if (/^Fetching\s+/i.test(line)) {
      if (next.step === 0 && next.percent >= 26) {
        next.step = 1;
        next.percent = Math.max(next.percent, 52);
        next.detailKey = 'setup.stepTester';
      } else {
        next.step = Math.max(next.step, 0);
        next.percent = Math.max(next.percent, 28);
        next.detailKey = 'setup.stepRepo';
      }
    } else if (/^Installing Go\b/i.test(line)) {
      next.step = Math.max(next.step, 2);
      next.percent = Math.max(next.percent, 72);
      next.detailKey = 'setup.stepToolchain';
    } else if (/workspace ready\.?$/i.test(line)) {
      next.step = Math.max(next.step, 2);
      next.percent = Math.max(next.percent, 76);
      next.detailKey = 'setup.stepStarter';
    } else if (
      /^Configuring\s+.+ environment and language server/i.test(line)
    ) {
      next.step = Math.max(next.step, 2);
      next.percent = Math.max(next.percent, 82);
      next.detailKey = 'setup.stepEnvironment';
    } else if (/environment ready\.?$/i.test(line)) {
      next.step = Math.max(next.step, 3);
      next.percent = Math.max(next.percent, 90);
      next.detailKey = 'setup.stepOpening';
    } else if (/^Preparing VS Code language support:/i.test(line)) {
      next.step = Math.max(next.step, 3);
      next.percent = Math.max(next.percent, 90);
      next.detailKey = 'setup.stepVscode';
    }
  }

  return next;
}

export interface SetupProgressView {
  reset(): void;
  update(patch: Partial<SetupProgressState>): void;
  appendLog(text: unknown): void;
  setError(message: unknown): void;
  render(): void;
}

// eslint-disable-next-line no-control-regex -- ANSI terminal sequences start with ESC.
const ANSI_CSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;

export function createSetupProgressView(
  container: HTMLElement,
  { t }: { t: TranslatorFn },
): SetupProgressView {
  container.innerHTML = `
    <div class="setup-progress">
      <div class="setup-progress-head">
        <span class="setup-progress-status"></span>
        <span class="setup-progress-pct">0%</span>
      </div>
      <div class="setup-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <div class="setup-progress-fill"></div>
      </div>
      <ol class="setup-steps"></ol>
      <div class="setup-error-box" role="alert" hidden></div>
      <div class="setup-log-wrap">
        <button class="ghost-btn setup-log-toggle" type="button" aria-expanded="false"></button>
        <pre class="setup-log-pre" hidden></pre>
      </div>
    </div>
  `;

  const statusEl = container.querySelector<HTMLElement>(
    '.setup-progress-status',
  )!;
  const pctEl = container.querySelector<HTMLElement>('.setup-progress-pct')!;
  const trackEl = container.querySelector<HTMLElement>(
    '.setup-progress-track',
  )!;
  const fillEl = container.querySelector<HTMLElement>('.setup-progress-fill')!;
  const stepsEl = container.querySelector<HTMLElement>('.setup-steps')!;
  const errorEl = container.querySelector<HTMLElement>('.setup-error-box')!;
  const logToggle =
    container.querySelector<HTMLButtonElement>('.setup-log-toggle')!;
  const logPre = container.querySelector<HTMLPreElement>('.setup-log-pre')!;

  let logOpen = false;
  let state = {
    ...initialSetupProgress(),
    error: '',
    log: '',
  };

  logToggle.addEventListener('click', () => {
    logOpen = !logOpen;
    logPre.hidden = !logOpen;
    logToggle.setAttribute('aria-expanded', String(logOpen));
    render();
  });

  function render(): void {
    const pct = Math.min(100, Math.max(0, Math.round(state.percent)));
    statusEl.textContent = state.error
      ? t('setup.failedStatus')
      : state.finished
        ? t('setup.stepDone')
        : t(state.detailKey);
    pctEl.textContent = `${pct}%`;
    trackEl.setAttribute('aria-valuenow', String(pct));
    fillEl.style.width = `${pct}%`;
    fillEl.classList.toggle('is-error', Boolean(state.error));
    fillEl.classList.toggle('is-done', state.finished && !state.error);
    fillEl.classList.toggle('is-active', !state.finished && !state.error);

    stepsEl.replaceChildren(
      ...SETUP_STEPS.map((item, index) => {
        const li = document.createElement('li');
        li.className = 'setup-step-item';
        const isDone = state.finished || index < state.step;
        const isActive = !state.finished && index === state.step;
        if (isDone) li.classList.add('is-done');
        else if (isActive) {
          li.classList.add(state.error ? 'is-error' : 'is-active');
        }

        const icon = document.createElement('span');
        icon.className = 'setup-step-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = isDone
          ? '✓'
          : isActive && state.error
            ? '!'
            : String(index + 1);

        const label = document.createElement('span');
        label.className = 'setup-step-label';
        label.textContent = t(item.labelKey);

        li.append(icon, label);
        return li;
      }),
    );

    errorEl.textContent = state.error;
    errorEl.hidden = !state.error;

    const hasLog = Boolean(state.log.trim());
    logToggle.hidden = !hasLog;
    logToggle.textContent = t(
      logOpen ? 'setup.hideDetails' : 'setup.showDetails',
    );
    logPre.textContent = state.log;
    logPre.hidden = !logOpen || !hasLog;
    if (logOpen) logPre.scrollTop = logPre.scrollHeight;
  }

  return {
    reset() {
      logOpen = false;
      state = {
        ...initialSetupProgress(),
        error: '',
        log: '',
      };
      render();
    },
    update(patch) {
      state = { ...state, ...patch };
      render();
    },
    appendLog(text) {
      const clean = String(text).replace(ANSI_CSI_RE, '');
      const progress = parseSetupProgress(clean, state);
      state = {
        ...state,
        ...progress,
        log: (state.log + clean).slice(-50_000),
      };
      render();
    },
    setError(message) {
      state = { ...state, error: String(message) };
      render();
    },
    render,
  };
}
