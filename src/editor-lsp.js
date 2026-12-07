import { Channel, invoke } from '@tauri-apps/api/core';
import { completeAnyWord } from '@codemirror/autocomplete';
import { Compartment, EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import toolchains from '../catalog/toolchains.json' with { type: 'json' };
import {
  createMessageBatcher,
  truncateDomFragment,
  wrapLspCompletionSource,
} from './editor-ux.js';

const SANITIZE_CONFIG = {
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

const fallbackExtensions = [
  EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }]),
];

function sanitizeDocHtml(purifier, html) {
  const fragment = purifier.sanitize(html, SANITIZE_CONFIG);
  truncateDomFragment(fragment);
  const host = document.createElement('div');
  host.append(fragment);
  return host.innerHTML;
}

export function createLanguageTools({ reportStatus, openFile }) {
  const compartment = new Compartment();
  let active = null;
  let syncTimer;

  function disconnect(session) {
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

  function close() {
    clearTimeout(syncTimer);
    if (active) disconnect(active);
    active = null;
    reportStatus(null);
  }

  function unavailable(session) {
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

  async function start(session, profile) {
    const events = new Channel();
    let receiver;
    events.onmessage = ({ type, data }) => {
      if (session.closed) return;
      if (type === 'closed') unavailable(session);
      if (type === 'message') receiver?.(data);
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
    const connection = await invoke('start_language_server', {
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
        const session = { key, view, program, extension };
        active = session;
        reportStatus({ state: 'starting', program, extension });
        session.started = start(session, profile).catch(() =>
          unavailable(session),
        );
      }
      const session = active;
      session.view = view;
      await session.started;
      if (active === session && session.view === view && !session.closed) {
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
        if (active?.client?.serverCapabilities && !active.closed)
          active.client.sync();
      }, 150);
    },
    saved(name, text) {
      const { client, connection, closed } = active ?? {};
      const options = client?.serverCapabilities?.textDocumentSync?.save;
      if (!options || closed) return;
      const uri = new URL(encodeURIComponent(name), connection.sourceUri).href;
      if (!client.workspace.getFile(uri)) return;
      client.sync();
      client.notification('textDocument/didSave', {
        textDocument: { uri },
        ...(options.includeText ? { text } : {}),
      });
    },
  };
}
