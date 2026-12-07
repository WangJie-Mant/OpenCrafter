import type {
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
} from '@codemirror/autocomplete';
import {
  countColumn,
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type Transaction,
} from '@codemirror/state';
import type { EditorView, Rect } from '@codemirror/view';

export const EDITOR_TAB_SIZE = 4;
export const EDITOR_INDENT_UNIT = ' '.repeat(EDITOR_TAB_SIZE);

const DEFAULT_MAX_DOC_CHARS = 4000;
const MIN_TOOLTIP_WIDTH = 220;
const MIN_TOOLTIP_HEIGHT = 140;
const MIN_SIDE_INFO_WIDTH = 190;
const MAX_SIDE_INFO_WIDTH = 340;
const MAX_NARROW_INFO_WIDTH = 360;
const MAX_SIDE_INFO_HEIGHT = 220;
const MAX_NARROW_INFO_HEIGHT = 180;

export interface TooltipSpaceResult {
  space: Rect;
  maxWidth: number;
  maxHeight: number;
}

export function computeTooltipSpace(
  editorRect: Pick<Rect, 'top' | 'left' | 'right' | 'bottom'>,
  viewport: { width: number; height: number },
  pad = 8,
): TooltipSpaceResult {
  const winTop = pad;
  const winLeft = pad;
  const winRight = Math.max(winLeft + MIN_TOOLTIP_WIDTH, viewport.width - pad);
  const winBottom = Math.max(
    winTop + MIN_TOOLTIP_HEIGHT,
    viewport.height - pad,
  );

  let left = Math.max(winLeft, editorRect.left + pad);
  let right = Math.min(winRight, editorRect.right - pad);
  let top = Math.max(winTop, editorRect.top + pad);
  let bottom = Math.min(winBottom, editorRect.bottom - pad);

  if (right - left < MIN_TOOLTIP_WIDTH) {
    const targetWidth = Math.min(360, winRight - winLeft);
    left = Math.max(winLeft, Math.min(left, winRight - targetWidth));
    right = Math.min(winRight, left + targetWidth);
  }
  if (bottom - top < MIN_TOOLTIP_HEIGHT) {
    top = winTop;
    bottom = winBottom;
  }

  const width = Math.max(MIN_TOOLTIP_WIDTH, right - left);
  const height = Math.max(MIN_TOOLTIP_HEIGHT, bottom - top);
  const maxWidth = Math.max(200, Math.min(420, Math.floor(width * 0.88)));
  const maxHeight = Math.max(120, Math.min(240, Math.floor(height * 0.44)));

  return {
    space: { top, left, right, bottom },
    maxWidth,
    maxHeight,
  };
}

export function createEditorTooltipSpace(): (view: EditorView) => Rect {
  let lastWidth = 0;
  let lastHeight = 0;
  return (view) => {
    const { space, maxWidth, maxHeight } = computeTooltipSpace(
      view.dom.getBoundingClientRect(),
      { width: window.innerWidth, height: window.innerHeight },
    );
    if (maxWidth !== lastWidth) {
      view.dom.style.setProperty('--editor-tooltip-max-w', `${maxWidth}px`);
      lastWidth = maxWidth;
    }
    if (maxHeight !== lastHeight) {
      view.dom.style.setProperty('--editor-tooltip-max-h', `${maxHeight}px`);
      lastHeight = maxHeight;
    }
    return space;
  };
}

export function positionCompletionInfo(
  view: Pick<EditorView, 'textDirection'>,
  list: Rect,
  option: Rect,
  info: Rect,
  space: Rect,
  tooltip?: Pick<HTMLElement, 'offsetWidth' | 'offsetHeight'>,
): { style: string; class: string } {
  const rtl = (view?.textDirection as number | undefined) === 1;
  const scaleX = tooltip?.offsetWidth
    ? (list.right - list.left) / tooltip.offsetWidth || 1
    : 1;
  const scaleY = tooltip?.offsetHeight
    ? (list.bottom - list.top) / tooltip.offsetHeight || 1
    : 1;
  const spaceLeft = Math.max(0, list.left - space.left - 6);
  const spaceRight = Math.max(0, space.right - list.right - 6);
  const infoWidth = Math.max(0, info.right - info.left);
  const infoHeight = Math.max(0, info.bottom - info.top);

  let placeLeft = rtl;
  if (
    placeLeft &&
    spaceLeft < Math.min(infoWidth || MIN_SIDE_INFO_WIDTH, spaceRight)
  ) {
    placeLeft = false;
  } else if (
    !placeLeft &&
    spaceRight < Math.min(infoWidth || MIN_SIDE_INFO_WIDTH, spaceLeft)
  ) {
    placeLeft = true;
  }

  const sideSpace = placeLeft ? spaceLeft : spaceRight;
  if (sideSpace >= MIN_SIDE_INFO_WIDTH) {
    const maxWidth = Math.min(MAX_SIDE_INFO_WIDTH, Math.floor(sideSpace));
    const availHeight = Math.max(96, Math.floor(space.bottom - space.top - 8));
    const maxHeight = Math.min(MAX_SIDE_INFO_HEIGHT, availHeight);
    const clampedHeight = Math.min(infoHeight || maxHeight, maxHeight);
    const alignedTop = Math.max(
      space.top,
      Math.min(option.top, space.bottom - clampedHeight),
    );
    const offset = alignedTop - list.top;
    return {
      style: `top: ${offset / scaleY}px; max-width: ${maxWidth / scaleX}px; max-height: ${maxHeight / scaleY}px`,
      class: placeLeft ? 'cm-completionInfo-left' : 'cm-completionInfo-right',
    };
  }

  const availWidth = Math.max(180, Math.floor(space.right - space.left - 8));
  const maxWidth = Math.min(MAX_NARROW_INFO_WIDTH, availWidth);
  const spaceBelow = Math.max(0, space.bottom - list.bottom - 6);
  const spaceAbove = Math.max(0, list.top - space.top - 6);
  const placeBelow =
    spaceBelow >= Math.min(infoHeight || 140, 140) || spaceBelow >= spaceAbove;
  const availHeight = Math.max(
    84,
    Math.floor(placeBelow ? spaceBelow : spaceAbove),
  );
  const maxHeight = Math.min(MAX_NARROW_INFO_HEIGHT, availHeight);
  const leftOffset = Math.max(
    space.left - list.left,
    Math.min(0, space.right - maxWidth - list.left),
  );
  const verticalGap = list.bottom - list.top + 4;
  return {
    style: `${placeBelow ? 'top' : 'bottom'}: ${verticalGap / scaleY}px; left: ${leftOffset / scaleX}px; max-width: ${maxWidth / scaleX}px; max-height: ${maxHeight / scaleY}px`,
    class: placeBelow ? 'cm-completionInfo-below' : 'cm-completionInfo-above',
  };
}

export function matchesSubsequence(candidate: string, query: string): boolean {
  if (!query) return true;
  if (!candidate || query.length > candidate.length) return false;
  let qi = 0;
  for (let i = 0; i < candidate.length && qi < query.length; i += 1) {
    if (candidate.charCodeAt(i) === query.charCodeAt(qi)) {
      qi += 1;
    }
  }
  return qi === query.length;
}

export function createIncompleteValidFor(
  options: readonly Pick<Completion, 'label' | 'displayLabel'>[],
  initialPrefix = '',
): (text: string) => boolean {
  const candidates = options.map((option) =>
    String(option.label ?? option.displayLabel ?? '').toLowerCase(),
  );
  const minLength = initialPrefix.length;
  return (text) => {
    if (!/^\w*$/.test(text)) return false;
    if (text.length < minLength) return false;
    if (!text) return true;
    const query = text.toLowerCase();
    for (let i = 0; i < candidates.length; i += 1) {
      if (matchesSubsequence(candidates[i], query)) return true;
    }
    return false;
  };
}

export function wrapLspCompletionSource(
  source: CompletionSource,
): CompletionSource {
  return async (
    context: CompletionContext,
  ): Promise<CompletionResult | null> => {
    const result = await source(context);
    if (!result || result.validFor || !result.options?.length) return result;
    const initialPrefix = context.state.sliceDoc(result.from, context.pos);
    return {
      ...result,
      validFor: createIncompleteValidFor(result.options, initialPrefix),
    };
  };
}

export function truncateDomFragment(
  fragment: DocumentFragment,
  maxChars = DEFAULT_MAX_DOC_CHARS,
): boolean {
  let remaining = maxChars;
  let truncated = false;

  function prune(node: Node): void {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (truncated) {
        node.removeChild(child);
        continue;
      }
      if (child.nodeType === 3) {
        const text = child.nodeValue ?? '';
        if (text.length <= remaining) {
          remaining -= text.length;
        } else {
          const slice = text
            .slice(0, remaining)
            .replace(/\s+\S*$/, '')
            .trimEnd();
          child.nodeValue = `${slice || text.slice(0, remaining)}…`;
          remaining = 0;
          truncated = true;
        }
      } else if (child.nodeType === 1) {
        prune(child);
      }
    }
  }

  prune(fragment);
  return truncated;
}

export interface MessageBatcher {
  send(message: string): void;
  close(): void;
}

export function createMessageBatcher(
  sendBatch: (messages: string[]) => Promise<void>,
  onError: (error: unknown) => void = () => {},
): MessageBatcher {
  let queue: string[] = [];
  let scheduled = false;
  let sending = false;
  let closed = false;

  async function flush(): Promise<void> {
    if (sending || closed) return;
    sending = true;
    try {
      while (!closed && queue.length > 0) {
        const batch = queue;
        queue = [];
        await sendBatch(batch);
      }
    } catch (error) {
      if (!closed) onError(error);
    } finally {
      sending = false;
      if (!closed && queue.length > 0 && !scheduled) {
        scheduled = true;
        queueMicrotask(() => {
          scheduled = false;
          void flush();
        });
      }
    }
  }

  return {
    send(message) {
      if (closed) return;
      queue.push(message);
      if (!sending && !scheduled) {
        scheduled = true;
        queueMicrotask(() => {
          scheduled = false;
          void flush();
        });
      }
    },
    close() {
      closed = true;
      queue = [];
    },
  };
}

function selectedLineNumbers(state: EditorState): number[] {
  const lines = new Set<number>();
  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from).number;
    const endPos =
      !range.empty &&
      range.to > range.from &&
      state.doc.lineAt(range.to).from === range.to
        ? range.to - 1
        : range.to;
    const endLine = state.doc.lineAt(endPos).number;
    for (let number = startLine; number <= endLine; number += 1) {
      lines.add(number);
    }
  }
  return Array.from(lines).sort((a, b) => a - b);
}

export interface CommandTarget {
  state: EditorState;
  dispatch(tr: Transaction): void;
}

export function indentWithSpaces({ state, dispatch }: CommandTarget): boolean {
  if (state.readOnly) return true;
  const tabSize = state.tabSize || EDITOR_TAB_SIZE;
  const hasSelection = state.selection.ranges.some((range) => !range.empty);

  if (hasSelection) {
    const changes: ChangeSpec[] = selectedLineNumbers(state).map((number) => ({
      from: state.doc.line(number).from,
      insert: EDITOR_INDENT_UNIT,
    }));
    const tr = state.update({
      changes,
      selection: state.selection.map(state.changes(changes), 1),
      scrollIntoView: true,
      userEvent: 'input.indent',
    });
    dispatch(tr);
    return true;
  }

  const tr = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.from);
    const col = countColumn(
      line.text.slice(0, range.from - line.from),
      tabSize,
    );
    const spaces = tabSize - (col % tabSize);
    const insert = ' '.repeat(spaces);
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.cursor(range.from + spaces),
    };
  });
  dispatch(
    state.update(tr, {
      scrollIntoView: true,
      userEvent: 'input.indent',
    }),
  );
  return true;
}

export function outdentWithSpaces({ state, dispatch }: CommandTarget): boolean {
  if (state.readOnly) return true;
  const tabSize = state.tabSize || EDITOR_TAB_SIZE;
  const changes: ChangeSpec[] = [];

  for (const number of selectedLineNumbers(state)) {
    const line = state.doc.line(number);
    const leading = /^[ \t]*/.exec(line.text)?.[0] ?? '';
    if (!leading) continue;
    const col = countColumn(leading, tabSize);
    const targetCol =
      col % tabSize === 0 ? Math.max(0, col - tabSize) : col - (col % tabSize);
    const replacement = ' '.repeat(targetCol);
    let keep = 0;
    while (
      keep < leading.length &&
      keep < replacement.length &&
      leading.charCodeAt(keep) === replacement.charCodeAt(keep)
    ) {
      keep += 1;
    }
    changes.push({
      from: line.from + keep,
      to: line.from + leading.length,
      insert: replacement.slice(keep),
    });
  }

  if (changes.length > 0) {
    dispatch(
      state.update({
        changes,
        scrollIntoView: true,
        userEvent: 'delete.dedent',
      }),
    );
  }
  return true;
}
