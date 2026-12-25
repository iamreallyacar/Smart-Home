import type { HomeState, PatchHomeStateRequest } from '@smart-home/shared';

export function mergeHomeState(
  current: HomeState | null,
  incoming: HomeState,
): HomeState {
  if (current && incoming.revision < current.revision) {
    return current;
  }
  return incoming;
}

export interface PendingMutation {
  id: number;
  patch: PatchHomeStateRequest;
}

export interface OptimisticHomeState {
  confirmed: HomeState | null;
  pending: PendingMutation[];
  nextMutationId: number;
}

export function createOptimisticHomeState(
  initial: HomeState | null = null,
): OptimisticHomeState {
  return {
    confirmed: initial,
    pending: [],
    nextMutationId: 1,
  };
}

export function projectHomeState(store: OptimisticHomeState): HomeState | null {
  if (!store.confirmed) {
    return null;
  }
  let projected: HomeState = store.confirmed;
  for (const mutation of store.pending) {
    projected = {
      ...projected,
      ...mutation.patch,
    };
  }
  return projected;
}

export function receiveServerState(
  store: OptimisticHomeState,
  incoming: HomeState,
): OptimisticHomeState {
  return {
    ...store,
    confirmed: mergeHomeState(store.confirmed, incoming),
  };
}

export function reconcileServerSnapshot(
  store: OptimisticHomeState,
  incoming: HomeState,
): OptimisticHomeState {
  return {
    ...store,
    confirmed: incoming,
  };
}

export function beginOptimisticMutation(
  store: OptimisticHomeState,
  patch: PatchHomeStateRequest,
  explicitId?: number,
): { store: OptimisticHomeState; id: number } {
  const id = explicitId ?? store.nextMutationId;
  return {
    id,
    store: {
      ...store,
      pending: [...store.pending, { id, patch }],
      nextMutationId: Math.max(store.nextMutationId, id + 1),
    },
  };
}

export function resolveOptimisticMutation(
  store: OptimisticHomeState,
  id: number,
  incoming: HomeState,
  options?: { allowRevisionReset?: boolean },
): OptimisticHomeState {
  return {
    ...store,
    confirmed: options?.allowRevisionReset
      ? incoming
      : mergeHomeState(store.confirmed, incoming),
    pending: store.pending.filter((m) => m.id !== id),
  };
}

export function rollbackOptimisticMutation(
  store: OptimisticHomeState,
  id: number,
): OptimisticHomeState {
  return {
    ...store,
    pending: store.pending.filter((m) => m.id !== id),
  };
}

export async function fetchHomeState(): Promise<HomeState> {
  const res = await fetch('/api/state');
  if (!res.ok) {
    throw new Error(`Failed to fetch state (${res.status})`);
  }
  return (await res.json()) as HomeState;
}

export async function patchHomeState(
  patch: PatchHomeStateRequest,
): Promise<HomeState> {
  const res = await fetch('/api/state', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    let message = `Update failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) {
        message = body.error;
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(message);
  }
  return (await res.json()) as HomeState;
}

export interface HomeStateStreamHandlers {
  onState: (state: HomeState) => void;
  onOpen?: () => void;
  onError?: () => void;
}

export function subscribeHomeState(
  handlers: HomeStateStreamHandlers,
): () => void {
  const source = new EventSource('/api/events');

  source.onopen = () => {
    handlers.onOpen?.();
  };

  source.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data) as HomeState;
      handlers.onState(parsed);
    } catch {
      // ignore malformed frames
    }
  };

  source.onerror = () => {
    handlers.onError?.();
  };

  return () => {
    source.close();
  };
}
