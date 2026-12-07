import Anser from 'anser';
import type { TranslatorFn } from './types.ts';

const MAX_LINES = 3000;

// eslint-disable-next-line no-control-regex -- ANSI escape sequences start with ESC.
const ANSI_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
// eslint-disable-next-line no-control-regex -- ANSI SGR color sequences end with "m".
const ANSI_SGR_RE = /\x1b\[[0-9;]*m/;

const STAGE_PREFIX_RE = /^\[(stage-\d+|tester::[^\]]+|compile)\]\s?(.*)$/i;
const PROGRAM_PREFIX_RE = /^\[(your[_-]program)\]\s?(.*)$/i;

const ERROR_PATTERN =
  /(?:^|\s)(?:traceback \(most recent call last\):|error(?:\[e\d+\])?:|fatal(?: error)?:|panic:|thread '.*' panicked|segmentation fault|assertionerror|syntaxerror|typeerror|valueerror|nameerror|keyerror|indexerror|runtimeerror|attributeerror|importerror|modulenotfounderror|exception:|test failed\.?|setup failed\.?|missing starter tool:|could not |exit status [1-9]|exited with(?: code)? [1-9]|command failed|failed to )/i;

const TESTER_FAIL_PATTERN =
  /(?:\btest failed\.?|\bfailed\b|\berror\b|\bexpected\b|\breceived\b|\bmismatch\b|\btimed out\b|\btimeout\b|connection refused|exit code [1-9]|exited with|assertion|panic|✗|✖)/i;

const TESTER_PASS_PATTERN = /(?:\btest passed\.?$|\bpassed\b|✓|✔)/i;

const WARN_PATTERN =
  /(?:^|\s)(?:warning(?:\[[^\]]+\])?:|warn:|deprecationwarning|futurewarning|userwarning)/i;

const TRACE_CONTINUATION_RE =
  /^(?:\s+File ".*", line \d+|\s+at\s+\S+\s*\(|\s*\|\s*[\^~-]+|\s+-->\s+\S+:\d+:\d+)/;

export type TerminalFilter = 'all' | 'program' | 'errors';

export type TerminalLineKind =
  | 'blank'
  | 'build'
  | 'plain'
  | 'tester'
  | 'stage-head'
  | 'command'
  | 'program'
  | 'program-warn'
  | 'program-error'
  | 'warn'
  | 'error'
  | 'pass'
  | 'stage-pass';

export interface ClassifiedTerminalLine {
  section: 'build' | 'test';
  kind: TerminalLineKind;
  tag: string;
  text: string;
  raw: string;
  hasAnsi: boolean;
  isError: boolean;
  isWarning: boolean;
  isProgram: boolean;
}

export interface AnsiToken {
  content: string;
  classes: string[];
  fgRgb: string | null;
  bgRgb: string | null;
}

export interface TerminalLogCounts {
  total: number;
  program: number;
  errors: number;
}

export interface TerminalLogView {
  setPlaceholder(): void;
  clear(): void;
  append(
    chunk: unknown,
    options?: { forceError?: boolean; flush?: boolean },
  ): void;
  flush(): void;
  appendError(message: unknown): void;
  setFilter(nextFilter: TerminalFilter | string): void;
  getFilter(): TerminalFilter;
  refreshLabels(): void;
}

export function stripAnsi(text: unknown): string {
  return String(text).replace(ANSI_RE, '');
}

export function hasAnsiColor(text: unknown): boolean {
  return ANSI_SGR_RE.test(String(text));
}

function ansi256ToRgb(index: string): string | null {
  const n = Number(index);
  if (!Number.isInteger(n) || n < 0 || n > 255) return null;
  if (n >= 16 && n <= 231) {
    const v = n - 16;
    const levels = [0, 95, 135, 175, 215, 255];
    const r = levels[Math.floor(v / 36)];
    const g = levels[Math.floor((v % 36) / 6)];
    const b = levels[v % 6];
    return `${r}, ${g}, ${b}`;
  }
  if (n >= 232) {
    const gray = 8 + (n - 232) * 10;
    return `${gray}, ${gray}, ${gray}`;
  }
  return null;
}

export function parseAnsiTokens(text: unknown): AnsiToken[] {
  return Anser.ansiToJson(String(text), { use_classes: true })
    .filter((token) => token.content.length > 0)
    .map((token) => {
      const classes: string[] = [];
      let fgRgb: string | null = null;
      let bgRgb: string | null = null;

      if (token.fg === 'ansi-truecolor' && token.fg_truecolor) {
        fgRgb = token.fg_truecolor;
      } else if (token.fg?.startsWith('ansi-palette-')) {
        fgRgb = ansi256ToRgb(token.fg.slice('ansi-palette-'.length));
      } else if (token.fg) {
        classes.push(`${token.fg}-fg`);
      }

      if (token.bg === 'ansi-truecolor' && token.bg_truecolor) {
        bgRgb = token.bg_truecolor;
      } else if (token.bg?.startsWith('ansi-palette-')) {
        bgRgb = ansi256ToRgb(token.bg.slice('ansi-palette-'.length));
      } else if (token.bg) {
        classes.push(`${token.bg}-bg`);
      }

      for (const dec of token.decorations ?? []) {
        classes.push(`ansi-${dec}`);
      }

      return {
        content: token.content,
        classes,
        fgRgb,
        bgRgb,
      };
    });
}

export function classifyTerminalLine(
  rawLine: unknown,
  context: { hasTestOutput?: boolean; previousKind?: string } = {},
): ClassifiedTerminalLine {
  const { hasTestOutput = false, previousKind = '' } = context;
  const lineWithAnsi = String(rawLine).replace(/\r$/, '');
  const plain = stripAnsi(lineWithAnsi);
  const trimmed = plain.trim();
  const hasAnsi = hasAnsiColor(lineWithAnsi);

  if (!trimmed) {
    return {
      section: hasTestOutput ? 'test' : 'build',
      kind: 'blank',
      tag: '',
      text: '',
      raw: lineWithAnsi,
      hasAnsi: false,
      isError: false,
      isWarning: false,
      isProgram: false,
    };
  }

  const programMatch = PROGRAM_PREFIX_RE.exec(plain);
  if (programMatch) {
    const text = programMatch[2];
    const isError =
      ERROR_PATTERN.test(text) ||
      (previousKind === 'program-error' && TRACE_CONTINUATION_RE.test(text));
    const isWarning = !isError && WARN_PATTERN.test(text);
    const rawBody = lineWithAnsi.replace(
      // eslint-disable-next-line no-control-regex -- Skip optional ANSI wrappers around prefix.
      /^(?:\x1b\[[0-9;]*m)*\[your[_-]program\](?:\x1b\[[0-9;]*m)*\s?/i,
      '',
    );
    return {
      section: 'test',
      kind: isError ? 'program-error' : isWarning ? 'program-warn' : 'program',
      tag: programMatch[1],
      text,
      raw: rawBody,
      hasAnsi: hasAnsiColor(rawBody),
      isError,
      isWarning,
      isProgram: true,
    };
  }

  const stageMatch = STAGE_PREFIX_RE.exec(plain);
  if (stageMatch) {
    const tag = stageMatch[1];
    const text = stageMatch[2];
    if (tag.toLowerCase() === 'compile') {
      const isError = ERROR_PATTERN.test(text);
      const isWarning = !isError && WARN_PATTERN.test(text);
      return {
        section: 'build',
        kind: isError ? 'error' : isWarning ? 'warn' : 'build',
        tag,
        text,
        raw: lineWithAnsi,
        hasAnsi,
        isError,
        isWarning,
        isProgram: false,
      };
    }

    if (/^\$\s+/.test(text)) {
      return {
        section: 'test',
        kind: 'command',
        tag,
        text,
        raw: lineWithAnsi,
        hasAnsi,
        isError: false,
        isWarning: false,
        isProgram: false,
      };
    }
    if (/^running tests\b/i.test(text)) {
      return {
        section: 'test',
        kind: 'stage-head',
        tag,
        text,
        raw: lineWithAnsi,
        hasAnsi,
        isError: false,
        isWarning: false,
        isProgram: false,
      };
    }
    if (TESTER_FAIL_PATTERN.test(text)) {
      return {
        section: 'test',
        kind: 'error',
        tag,
        text,
        raw: lineWithAnsi,
        hasAnsi,
        isError: true,
        isWarning: false,
        isProgram: false,
      };
    }
    if (TESTER_PASS_PATTERN.test(text)) {
      const isStageSummary = /^test passed\.?$/i.test(text.trim());
      return {
        section: 'test',
        kind: isStageSummary ? 'stage-pass' : 'pass',
        tag,
        text,
        raw: lineWithAnsi,
        hasAnsi,
        isError: false,
        isWarning: false,
        isProgram: false,
      };
    }
    if (WARN_PATTERN.test(text)) {
      return {
        section: 'test',
        kind: 'warn',
        tag,
        text,
        raw: lineWithAnsi,
        hasAnsi,
        isError: false,
        isWarning: true,
        isProgram: false,
      };
    }
    return {
      section: 'test',
      kind: 'tester',
      tag,
      text,
      raw: lineWithAnsi,
      hasAnsi,
      isError: false,
      isWarning: false,
      isProgram: false,
    };
  }

  const isError =
    ERROR_PATTERN.test(plain) ||
    ((previousKind === 'error' || previousKind === 'program-error') &&
      TRACE_CONTINUATION_RE.test(plain));
  const isWarning = !isError && WARN_PATTERN.test(plain);
  const section = hasTestOutput ? 'test' : 'build';
  return {
    section,
    kind: isError
      ? 'error'
      : isWarning
        ? 'warn'
        : section === 'build'
          ? 'build'
          : 'plain',
    tag: '',
    text: plain,
    raw: lineWithAnsi,
    hasAnsi,
    isError,
    isWarning,
    isProgram: false,
  };
}

function appendAnsiSpans(target: HTMLElement, rawText: string): void {
  for (const token of parseAnsiTokens(rawText)) {
    const span = document.createElement('span');
    if (token.classes.length) span.className = token.classes.join(' ');
    if (token.fgRgb) span.style.color = `rgb(${token.fgRgb})`;
    if (token.bgRgb) span.style.backgroundColor = `rgb(${token.bgRgb})`;
    span.textContent = token.content;
    target.append(span);
  }
}

export function createTerminalLogView(
  container: HTMLElement,
  {
    t,
    onCountsChange = () => {},
  }: {
    t: TranslatorFn;
    onCountsChange?: (counts: TerminalLogCounts) => void;
  },
): TerminalLogView {
  let filter: TerminalFilter = 'all';
  let placeholderMode = true;
  let pendingFragment = '';
  let hasTestOutput = false;
  let previousKind = '';
  let totalLines = 0;
  let buildLines = 0;
  let buildErrors = 0;
  let programCount = 0;
  let errorCount = 0;
  let userToggledBuild = false;

  let buildGroup: HTMLDetailsElement | null = null;
  let buildSummaryLabel: HTMLSpanElement | null = null;
  let buildSummaryMeta: HTMLSpanElement | null = null;
  let buildBody: HTMLDivElement | null = null;
  let streamList: HTMLDivElement | null = null;
  let emptyState: HTMLDivElement | null = null;

  function isNearBottom(): boolean {
    return (
      container.scrollHeight - container.scrollTop - container.clientHeight < 48
    );
  }

  function scrollToBottom(): void {
    container.scrollTop = container.scrollHeight;
  }

  function updateEmptyNotice(): void {
    if (!emptyState || placeholderMode) return;
    if (filter === 'program' && programCount === 0) {
      emptyState.textContent = t('output.emptyProgram');
      emptyState.hidden = false;
    } else if (filter === 'errors' && errorCount === 0) {
      emptyState.textContent = t('output.emptyErrors');
      emptyState.hidden = false;
    } else {
      emptyState.hidden = true;
    }
  }

  function updateBuildSummary(): void {
    if (!buildGroup || !buildSummaryLabel || !buildSummaryMeta) return;
    buildSummaryLabel.textContent = t('output.buildSection');
    const parts = [t('output.lineCount', { count: buildLines })];
    if (buildErrors > 0) {
      parts.push(t('output.errorCount', { count: buildErrors }));
    }
    buildSummaryMeta.textContent = parts.join(' · ');
    buildGroup.classList.toggle('has-errors', buildErrors > 0);
  }

  function ensureStructure(): void {
    if (streamList) return;
    container.replaceChildren();
    container.classList.remove('is-placeholder');
    container.dataset.filter = filter;

    buildGroup = document.createElement('details');
    buildGroup.className = 'term-build-group';
    buildGroup.hidden = true;
    buildGroup.open = true;

    const summary = document.createElement('summary');
    summary.className = 'term-build-summary';
    const chevron = document.createElement('span');
    chevron.className = 'term-build-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '▸';
    buildSummaryLabel = document.createElement('span');
    buildSummaryLabel.className = 'term-build-title';
    buildSummaryMeta = document.createElement('span');
    buildSummaryMeta.className = 'term-build-meta';
    summary.append(chevron, buildSummaryLabel, buildSummaryMeta);
    summary.addEventListener('click', () => {
      userToggledBuild = true;
    });

    buildBody = document.createElement('div');
    buildBody.className = 'term-build-body';
    buildGroup.append(summary, buildBody);

    streamList = document.createElement('div');
    streamList.className = 'term-stream';

    emptyState = document.createElement('div');
    emptyState.className = 'term-empty';
    emptyState.hidden = true;

    container.append(buildGroup, streamList, emptyState);
    updateBuildSummary();
  }

  function buildLineNode(entry: ClassifiedTerminalLine): HTMLDivElement {
    const row = document.createElement('div');
    row.className = `term-line is-${entry.kind}`;
    if (entry.isProgram) row.dataset.program = '1';
    if (entry.isError) row.dataset.error = '1';

    if (entry.kind === 'blank') {
      row.textContent = '\u00a0';
      return row;
    }

    if (entry.isProgram) {
      const prefix = document.createElement('span');
      prefix.className = 'term-prefix is-program';
      prefix.textContent = `[${entry.tag}] `;
      const body = document.createElement('span');
      body.className = 'term-body';
      if (entry.hasAnsi) {
        appendAnsiSpans(body, entry.raw);
      } else {
        body.textContent = entry.text;
      }
      row.append(prefix, body);
      return row;
    }

    if (entry.hasAnsi) {
      appendAnsiSpans(row, entry.raw);
      return row;
    }

    if (entry.tag) {
      const prefix = document.createElement('span');
      prefix.className = 'term-prefix';
      prefix.textContent = `[${entry.tag}] `;
      row.append(prefix);
    }

    if (entry.kind === 'command') {
      const prompt = document.createElement('span');
      prompt.className = 'term-prompt';
      prompt.textContent = '$ ';
      const cmd = document.createElement('span');
      cmd.className = 'term-cmd';
      cmd.textContent = entry.text.replace(/^\$\s+/, '');
      row.append(prompt, cmd);
      return row;
    }

    const body = document.createElement('span');
    body.className = 'term-body';
    body.textContent = entry.text;
    row.append(body);
    return row;
  }

  function trimOverflow(): void {
    while (totalLines > MAX_LINES && streamList?.firstElementChild) {
      streamList.firstElementChild.remove();
      totalLines -= 1;
    }
  }

  function pushLine(
    rawLine: string,
    { forceError = false }: { forceError?: boolean } = {},
  ): void {
    const entry = classifyTerminalLine(rawLine, {
      hasTestOutput,
      previousKind,
    });
    if (forceError && entry.kind !== 'blank') {
      entry.kind = entry.isProgram ? 'program-error' : 'error';
      entry.isError = true;
    }
    if (entry.kind === 'blank' && totalLines === 0) return;

    const transitioningToTests = !hasTestOutput && entry.section === 'test';
    if (entry.section === 'test') {
      hasTestOutput = true;
    }
    previousKind = entry.kind;

    ensureStructure();
    const row = buildLineNode(entry);

    if (entry.section === 'build' && buildGroup && buildBody) {
      buildGroup.hidden = false;
      buildBody.append(row);
      buildLines += 1;
      if (entry.isError) {
        buildErrors += 1;
        errorCount += 1;
        buildGroup.open = true;
      }
      updateBuildSummary();
    } else if (streamList) {
      if (
        buildGroup &&
        transitioningToTests &&
        buildLines > 0 &&
        buildErrors === 0 &&
        !userToggledBuild
      ) {
        buildGroup.open = false;
      }
      streamList.append(row);
      if (entry.isProgram) programCount += 1;
      if (entry.isError) errorCount += 1;
    }

    totalLines += 1;
    trimOverflow();
  }

  function notifyCounts(): void {
    updateEmptyNotice();
    onCountsChange({
      total: totalLines,
      program: programCount,
      errors: errorCount,
    });
  }

  return {
    setPlaceholder() {
      placeholderMode = true;
      pendingFragment = '';
      hasTestOutput = false;
      previousKind = '';
      totalLines = 0;
      buildLines = 0;
      buildErrors = 0;
      programCount = 0;
      errorCount = 0;
      userToggledBuild = false;
      buildGroup = null;
      streamList = null;
      emptyState = null;

      container.replaceChildren();
      container.classList.add('is-placeholder');
      container.dataset.filter = filter;
      const p = document.createElement('div');
      p.className = 'term-placeholder';
      p.textContent = t('output.placeholder');
      container.append(p);
      onCountsChange({ total: 0, program: 0, errors: 0 });
    },

    clear() {
      placeholderMode = false;
      pendingFragment = '';
      hasTestOutput = false;
      previousKind = '';
      totalLines = 0;
      buildLines = 0;
      buildErrors = 0;
      programCount = 0;
      errorCount = 0;
      userToggledBuild = false;
      buildGroup = null;
      streamList = null;
      emptyState = null;

      container.replaceChildren();
      container.classList.remove('is-placeholder');
      container.dataset.filter = filter;
      ensureStructure();
      notifyCounts();
    },

    append(chunk, options = {}) {
      const stick = isNearBottom();
      if (placeholderMode) {
        this.clear();
      }
      const combined = pendingFragment + String(chunk);
      const parts = combined.split('\n');
      pendingFragment = parts.pop() ?? '';
      for (const line of parts) {
        pushLine(line, options);
      }
      if (options.flush && pendingFragment) {
        pushLine(pendingFragment, options);
        pendingFragment = '';
      }
      notifyCounts();
      if (stick) scrollToBottom();
    },

    flush() {
      if (!pendingFragment) return;
      const stick = isNearBottom();
      pushLine(pendingFragment);
      pendingFragment = '';
      notifyCounts();
      if (stick) scrollToBottom();
    },

    appendError(message) {
      this.flush();
      this.append(`${String(message)}\n`, { forceError: true, flush: true });
    },

    setFilter(nextFilter) {
      filter =
        nextFilter === 'program' || nextFilter === 'errors'
          ? nextFilter
          : 'all';
      container.dataset.filter = filter;
      updateEmptyNotice();
    },

    getFilter() {
      return filter;
    },

    refreshLabels() {
      if (placeholderMode) {
        const p = container.querySelector('.term-placeholder');
        if (p) p.textContent = t('output.placeholder');
        return;
      }
      updateBuildSummary();
      updateEmptyNotice();
    },
  };
}
