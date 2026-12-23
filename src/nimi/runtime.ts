import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiAppSessionSnapshot,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiScopeChangeReason,
  type NimiShellElement,
} from '@nimiplatform/app-shell';

export { isNimiConnectionRequiredResult, NIMI_CONNECTION_REQUIRED_REASON_CODE };
export type {
  NimiRequireRuntimeBlockedResult,
  NimiRequireRuntimeOptions,
  NimiRequireRuntimeResult,
};

export type RequireRuntimeFn = (
  options?: NimiRequireRuntimeOptions,
) => Promise<NimiRequireRuntimeResult>;

export type SessionResetReason = 'revoked' | 'signed-out' | 'account-switched';

let customRequireRuntime: RequireRuntimeFn | null = null;
let accountEpoch = 0;
let activeViewKey: string | null = null;
const activeCancelHandlers = new Set<() => void>();

export function setRequireRuntimeOverride(fn: RequireRuntimeFn | null): void {
  customRequireRuntime = fn;
}

export function getAccountEpoch(): number {
  return accountEpoch;
}

export function getActiveViewKey(): string | null {
  return activeViewKey;
}

export function resetLifecycleStateForTests(): void {
  accountEpoch = 0;
  activeViewKey = null;
  activeCancelHandlers.clear();
  customRequireRuntime = null;
}

export async function guardNimiRuntime(
  options: NimiRequireRuntimeOptions,
): Promise<NimiRequireRuntimeResult> {
  const fn = customRequireRuntime ?? requireNimiRuntime;
  return fn(options);
}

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
      // Best-effort abort.
    }
  }
  return handlers.length;
}

export interface PassiveLifecycleObserverOptions {
  readonly onTransientDisconnect?: () => void;
  readonly onSessionReset?: (reason: SessionResetReason, nextEpoch: number) => void;
  readonly resolveShell?: () => Promise<NimiShellElement | null>;
}

/**
 * Canonical App Shell 0.28.0 session observer:
 * - `snapshot.revoked` (boolean) is the sole revocation signal.
 * - `snapshot.view?.viewKey` is the sole persistent view identity (`snapshot.view === null` is NOT revocation).
 * - Same-view transient disconnect preserves `accountEpoch`, active study queue, and unsent AI drafts.
 * - True revocation/sign-out/account-switch aborts in-flight AI work and clears private AI tutor history ONLY,
 *   never touching the user's persisted Anki SQLite collection (`collection.anki2`).
 */
export function applySessionSnapshotTransition(
  snapshot: Pick<NimiAppSessionSnapshot, 'revoked' | 'view' | 'identity'>,
  options: Pick<PassiveLifecycleObserverOptions, 'onSessionReset'> = {},
): SessionResetReason | null {
  if (snapshot.revoked) {
    accountEpoch += 1;
    activeViewKey = null;
    abortAllActiveNimiOperations();
    options.onSessionReset?.('revoked', accountEpoch);
    return 'revoked';
  }

  const nextViewKey = snapshot.view?.viewKey ?? null;

  if (snapshot.identity.status === 'signed-out') {
    if (activeViewKey !== null) {
      accountEpoch += 1;
      activeViewKey = null;
      abortAllActiveNimiOperations();
      options.onSessionReset?.('signed-out', accountEpoch);
      return 'signed-out';
    }
    return null;
  }

  if (nextViewKey !== null) {
    if (activeViewKey !== null && activeViewKey !== nextViewKey) {
      accountEpoch += 1;
      activeViewKey = nextViewKey;
      abortAllActiveNimiOperations();
      options.onSessionReset?.('account-switched', accountEpoch);
      return 'account-switched';
    }
    activeViewKey = nextViewKey;
  }

  return null;
}

export function startPassiveNimiLifecycleObserver(
  options: PassiveLifecycleObserverOptions = {},
): () => void {
  let disposed = false;
  let attachedShell: NimiShellElement | null = null;

  const handleStateChange = (event: Event) => {
    const detail = (event as CustomEvent<{ readonly snapshot?: NimiAppSessionSnapshot }>).detail;
    if (!detail?.snapshot) return;
    applySessionSnapshotTransition(detail.snapshot, options);
  };

  const handleScopeChange = (event: Event) => {
    const detail = (
      event as CustomEvent<{
        readonly scope?: unknown;
        readonly viewKey?: string | null;
        readonly retained?: boolean;
        readonly reason?: NimiScopeChangeReason;
      }>
    ).detail;
    if (!detail) return;

    if (detail.reason === 'revoked' || detail.reason === 'signed-out') {
      accountEpoch += 1;
      activeViewKey = null;
      abortAllActiveNimiOperations();
      options.onSessionReset?.(detail.reason, accountEpoch);
      return;
    }

    const detailViewKey = detail.viewKey ?? null;
    if (detailViewKey !== null) {
      if (activeViewKey !== null && activeViewKey !== detailViewKey) {
        accountEpoch += 1;
        activeViewKey = detailViewKey;
        abortAllActiveNimiOperations();
        options.onSessionReset?.('account-switched', accountEpoch);
        return;
      }
      activeViewKey = detailViewKey;
    }

    if (!detail.scope) {
      abortAllActiveNimiOperations();
      if (detail.retained || detail.reason === 'transient-disconnect') {
        options.onTransientDisconnect?.();
      }
    }
  };

  const handleRevoked = () => {
    accountEpoch += 1;
    activeViewKey = null;
    abortAllActiveNimiOperations();
    options.onSessionReset?.('revoked', accountEpoch);
  };

  const attach = (shell: NimiShellElement) => {
    if (disposed) return;
    attachedShell = shell;
    if (shell.snapshot) {
      applySessionSnapshotTransition(shell.snapshot, options);
    }
    shell.addEventListener('nimi:state-change', handleStateChange);
    shell.addEventListener('nimi:scope-change', handleScopeChange);
    shell.addEventListener('nimi:revoked', handleRevoked);
  };

  const immediate = getNimiShell();
  if (immediate) {
    attach(immediate);
  } else {
    const resolver =
      options.resolveShell ??
      (() => waitForNimiShell({ timeoutMs: 3000 }).catch(() => null));
    void resolver().then((shell) => {
      if (!disposed && shell) attach(shell);
    });
  }

  return () => {
    disposed = true;
    if (attachedShell) {
      attachedShell.removeEventListener('nimi:state-change', handleStateChange);
      attachedShell.removeEventListener('nimi:scope-change', handleScopeChange);
      attachedShell.removeEventListener('nimi:revoked', handleRevoked);
      attachedShell = null;
    }
  };
}
