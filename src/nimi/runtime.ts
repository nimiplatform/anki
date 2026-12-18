import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiShellElement,
} from '@nimiplatform/app-shell';

export {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
};
export type {
  NimiRequireRuntimeBlockedResult,
  NimiRequireRuntimeOptions,
  NimiRequireRuntimeResult,
  NimiShellElement,
};

export type RequireRuntimeFn = (
  options?: NimiRequireRuntimeOptions,
) => Promise<NimiRequireRuntimeResult>;

const activeCancelHandlers = new Set<() => void>();

export function registerActiveNimiOperation(cancel: () => void): () => void {
  activeCancelHandlers.add(cancel);
  return () => {
    activeCancelHandlers.delete(cancel);
  };
}

export function abortAllActiveNimiOperations(): number {
  const handlers = [...activeCancelHandlers];
  activeCancelHandlers.clear();
  for (const cancel of handlers) {
    try {
      cancel();
    } catch {
      // Best-effort abort during disconnect or teardown.
    }
  }
  return handlers.length;
}

export interface PassiveNimiLifecycleCallbacks {
  readonly onAbortInFlightWork?: () => void;
  readonly onTransientDisconnect?: () => void;
  readonly onAccountSessionCleared?: () => void;
  readonly shell?: NimiShellElement | null;
}

/**
 * Passively attaches lifecycle listeners to the sibling `<nimi-shell>`.
 * - NEVER invokes `requireNimiRuntime` on startup.
 * - Retains all local decks, flashcards, and review logs across
 *   `nimi:scope-change({ scope: null, retained: true })` (transient disconnect)
 *   and manual disconnects, only aborting in-flight AI turns.
 */
export function attachPassiveNimiLifecycle(
  callbacks: PassiveNimiLifecycleCallbacks = {},
): () => void {
  let disposed = false;
  let boundShell: NimiShellElement | null = null;

  const onScopeChange = (event: Event) => {
    const detail = (
      event as CustomEvent<{
        scope?: unknown | null;
        retained?: boolean;
        reason?: string;
      }>
    ).detail;

    if (!detail || detail.scope === null || detail.scope === undefined) {
      abortAllActiveNimiOperations();
      callbacks.onAbortInFlightWork?.();
      if (
        detail?.retained === false &&
        (detail.reason === 'signed-out' || detail.reason === 'revoked')
      ) {
        callbacks.onAccountSessionCleared?.();
      } else {
        callbacks.onTransientDisconnect?.();
      }
    }
  };

  const onDisconnected = (event: Event) => {
    const detail = (
      event as CustomEvent<{ retained?: boolean; manual?: boolean }>
    ).detail;
    abortAllActiveNimiOperations();
    callbacks.onAbortInFlightWork?.();
    if (detail?.retained === false && detail?.manual === true) {
      callbacks.onAccountSessionCleared?.();
    }
  };

  const onRevoked = () => {
    abortAllActiveNimiOperations();
    callbacks.onAbortInFlightWork?.();
    callbacks.onAccountSessionCleared?.();
  };

  const bind = (shell: NimiShellElement) => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
  };

  const immediate = callbacks.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 8_000 })
      .then((shell) => bind(shell))
      .catch(() => {
        // Standalone offline or test environment without custom element upgrade.
      });
  }

  return () => {
    disposed = true;
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
