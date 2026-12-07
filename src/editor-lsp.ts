import { Channel, invoke } from '@tauri-apps/api/core';
import { completeAnyWord } from '@codemirror/autocomplete';
import type { LSPClient } from '@codemirror/lsp-client';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import type { Config as DomPurifyConfig, DOMPurify } from 'dompurify';
import toolchainsJson from '../catalog/toolchains.json' with { type: 'json' };
import {
  createMessageBatcher,
  truncateDomFragment,
  wrapLspCompletionSource,
  type MessageBatcher,
} from './editor-ux.ts';
import type { LspStatus, ToolchainEntry } from './types.ts';

const toolchains = toolchainsJson as Record<string, ToolchainEntry>;

interface ServerConnection {
  id: string;
  rootUri: string;
  sourceUri: string;
}

type ServerEvent =
  { type: 'message'; data: string } | { type: 'closed'; data?: undefined };

interface LspSession {
  key: string;
  view: EditorView;
  program: string;
  extension: string | null;
  closed?: boolean;
  connection?: ServerConnection;
  client?: LSPClient;
  batcher?: MessageBatcher;
  started?: Promise<void>;
}

const SANITIZE_CONFIG: DomPurifyConfig & { RETURN_DOM_FRAGMENT: true } = {
  ALLOWED_TAGS: [
    'p',
    'pre',
    'code',
    'span',
    'br',
    'em',
    'strong',
    'ol',
    'ul',
    'li',
    'table',
    'thead',
    'tbody',
    'tr',
    'td',
    'th',
    'hr',
  ],
  ALLOWED_ATTR: ['class'],
  RETURN_DOM_FRAGMENT: true,
};

const fallbackExtensions: Extension[] = [
  EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }]),
];

function sanitizeDocHtml(purifier: DOMPurify, html: string): string {
  const fragment = purifier.sanitize(html, SANITIZE_CONFIG);
  if (!fragment) return '';
  truncateDomFragment(fragment);
  const host = document.createElement('div');
  host.append(fragment);
  return host.innerHTML;
}

export interface AttachLspTarget {
  profile: string;
  root: string;
  language: string;
  name: string;
  force?: boolean;
}

export interface LanguageTools {
  compartment: Compartment;
  fallbackExtensions: Extension[];
  close(): void;
  attach(view: EditorView, target: AttachLspTarget): Promise<void>;
  changed(): void;
  saved(name: string, text: string): void;
}

export function createLanguageTools({
  reportStatus,
  openFile,
}: {
  reportStatus: (status: LspStatus | null) => void;
  openFile: (name: string) => Promise<EditorView | null>;
}): LanguageTools {
  const compartment = new Compartment();
  let active: LspSession | null = null;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;

  function disconnect(session: LspSession): void {
    if (session.closed) return;
    session.closed = true;
    session.batcher?.close();
    session.client?.disconnect();
    if (session.connection) {
      void invoke('stop_language_server', { id: session.connection.id }).catch(
        () => {},
      );
    }
  }

  function close(): void {
    clearTimeout(syncTimer);
    if (active) disconnect(active);
    active = null;
    reportStatus(null);
  }

  function unavailable(session: LspSession): void {
    if (session.closed) return;
    disconnect(session);
    if (active === session) {
      clearTimeout(syncTimer);
      session.view.dispatch({
        effects: compartment.reconfigure(fallbackExtensions),
      });
      reportStatus({
        state: 'unavailable',
        program: session.program,
        extension: session.extension,
      });
    }
  }

  async function start(session: LspSession, profile: string): Promise<void> {
    const events = new Channel<ServerEvent>();
    let receiver: ((message: string) => void) | undefined;
    events.onmessage = (event) => {
      if (session.closed) return;
      if (event.type === 'closed') unavailable(session);
      if (event.type === 'message') receiver?.(event.data);
    };
    const [
      {
        LSPClient,
        serverCompletionSource,
        hoverTooltips,
        serverDiagnostics,
        signatureHelp,
        jumpToDefinitionKeymap,
      },
      { default: purifier },
    ] = await Promise.all([
      import('@codemirror/lsp-client'),
      import('dompurify'),
    ]);
    if (session.closed) return;
    const connection = await invoke<ServerConnection>('start_language_server', {
      profile,
      events,
    });
    if (session.closed) {
      await invoke('stop_language_server', { id: connection.id });
      return;
    }
    session.connection = connection;
    const completionSource = wrapLspCompletionSource(serverCompletionSource);
    const batcher = createMessageBatcher(
      async (messages) => {
        if (!session.closed) {
          await invoke('send_language_messages', {
            id: connection.id,
            messages,
          });
        }
      },
      () => unavailable(session),
    );
    session.batcher = batcher;
    const client = new LSPClient({
      rootUri: connection.rootUri,
      timeout: 8000,
      sanitizeHTML: (html) => sanitizeDocHtml(purifier, html),
      extensions: [
        EditorState.languageData.of(() => [{ autocomplete: completionSource }]),
        hoverTooltips({ hoverTime: 450 }),
        serverDiagnostics(),
        signatureHelp(),
        keymap.of(jumpToDefinitionKeymap),
      ],
    });
    session.client = client;
    client.workspace.displayFile = async (uri) => {
      if (session.closed || !uri.startsWith(connection.sourceUri)) return null;
      const name = decodeURIComponent(uri.slice(connection.sourceUri.length));
      const view = await openFile(name);
      return session.closed ? null : view;
    };
    client.connect({
      send(message) {
        batcher.send(message);
      },
      subscribe(handler) {
        receiver = handler;
      },
      unsubscribe() {
        receiver = undefined;
      },
    });
    await client.initializing;
    if (!session.closed)
      reportStatus({
        state: 'ready',
        program: session.program,
        extension: session.extension,
      });
  }

  return {
    compartment,
    fallbackExtensions,
    close,
    async attach(view, { profile, root, language, name, force = false }) {
      const toolchain = toolchains[language];
      const program = toolchain?.server?.[0];
      if (!program) {
        close();
        return;
      }
      const extension = toolchain.extension ?? null;
      const key = JSON.stringify([root, profile]);
      if (force || active?.key !== key || active.closed) {
        close();
        const session: LspSession = { key, view, program, extension };
        active = session;
        reportStatus({ state: 'starting', program, extension });
        session.started = start(session, profile).catch(() =>
          unavailable(session),
        );
      }
      const session = active;
      if (!session) return;
      session.view = view;
      await session.started;
      if (
        active === session &&
        session.view === view &&
        !session.closed &&
        session.connection &&
        session.client
      ) {
        const uri = new URL(
          encodeURIComponent(name),
          session.connection.sourceUri,
        ).href;
        view.dispatch({
          effects: compartment.reconfigure(
            session.client.plugin(uri, language),
          ),
        });
      }
    },
    changed() {
      if (!active || active.closed) return;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        if (active?.client?.serverCapabilities && !active.closed) {
          active.client.sync();
        }
      }, 150);
    },
    saved(name, text) {
      if (!active || active.closed || !active.client || !active.connection) {
        return;
      }
      const { client, connection } = active;
      const sync = client.serverCapabilities?.textDocumentSync;
      const saveOptions =
        typeof sync === 'object' && sync !== null ? sync.save : undefined;
      if (!saveOptions) return;
      const uri = new URL(encodeURIComponent(name), connection.sourceUri).href;
      if (!client.workspace.getFile(uri)) return;
      client.sync();
      const includeText =
        typeof saveOptions === 'object' && Boolean(saveOptions.includeText);
      client.notification('textDocument/didSave', {
        textDocument: { uri },
        ...(includeText ? { text } : {}),
      });
    },
  };
}
