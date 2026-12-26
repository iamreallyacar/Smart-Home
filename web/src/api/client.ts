import {
  DEFAULT_MAX_TELEMETRY_SAMPLES,
  applyDevicePatch,
  computePowerSnapshot,
  type DevicePatch,
  type HistoryResponse,
  type HomeState,
  type RuleId,
  type RulePatch,
  type SceneId,
  type SimPatch,
  type TelemetrySample,
} from '@smart-home/shared';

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
  deviceId: string;
  patch: DevicePatch;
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
  if (store.pending.length === 0) {
    return store.confirmed;
  }
  let devices = store.confirmed.devices;
  for (const mutation of store.pending) {
    const idx = devices.findIndex((d) => d.id === mutation.deviceId);
    if (idx === -1) continue;
    devices = devices.map((device, i) =>
      i === idx ? applyDevicePatch(device, mutation.patch) : device,
    );
  }
  const { totalWatts, roomWatts } = computePowerSnapshot(
    store.confirmed.rooms,
    devices,
  );
  return {
    ...store.confirmed,
    devices,
    energy: {
      ...store.confirmed.energy,
      totalWatts,
      roomWatts,
    },
  };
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
  deviceId: string,
  patch: DevicePatch,
  explicitId?: number,
): { store: OptimisticHomeState; id: number } {
  const id = explicitId ?? store.nextMutationId;
  return {
    id,
    store: {
      ...store,
      pending: [...store.pending, { id, deviceId, patch }],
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

const FETCH_TIMEOUT_MS = 15_000;

function timeoutSignal(): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(FETCH_TIMEOUT_MS)
    : undefined;
}

async function requestJson<T>(
  url: string,
  init: RequestInit | undefined,
  fallbackErrorPrefix: string,
): Promise<T> {
  const signal = timeoutSignal();
  const res = await fetch(url, {
    ...init,
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    let message = `${fallbackErrorPrefix} (${res.status})`;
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
  return (await res.json()) as T;
}

export async function fetchHomeState(): Promise<HomeState> {
  return requestJson<HomeState>('/api/home', undefined, 'Failed to fetch home state');
}

export async function patchDeviceState(
  deviceId: string,
  patch: DevicePatch,
): Promise<HomeState> {
  return requestJson<HomeState>(
    `/api/devices/${encodeURIComponent(deviceId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
    'Update failed',
  );
}

export function appendTelemetrySample(
  existing: TelemetrySample[],
  sample: TelemetrySample,
  maxSamples: number = DEFAULT_MAX_TELEMETRY_SAMPLES,
): TelemetrySample[] {
  const last = existing[existing.length - 1];
  if (last && last.simTimestamp === sample.simTimestamp) {
    if (
      last.roomTempC === sample.roomTempC &&
      last.outdoorTempC === sample.outdoorTempC
    ) {
      return existing;
    }
    const next = existing.slice(0, -1);
    next.push(sample);
    return next;
  }
  if (last && sample.simTimestamp < last.simTimestamp) {
    return existing;
  }
  const next = [...existing, sample];
  if (next.length > maxSamples) {
    return next.slice(next.length - maxSamples);
  }
  return next;
}

export async function fetchHistory(roomId: string): Promise<HistoryResponse> {
  return requestJson<HistoryResponse>(
    `/api/history?roomId=${encodeURIComponent(roomId)}`,
    undefined,
    'Failed to fetch history',
  );
}

export async function patchSimState(patch: SimPatch): Promise<HomeState> {
  return requestJson<HomeState>(
    '/api/sim',
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
    'Simulation update failed',
  );
}

export async function applyScene(sceneId: SceneId): Promise<HomeState> {
  return requestJson<HomeState>(
    `/api/scenes/${encodeURIComponent(sceneId)}/apply`,
    { method: 'POST' },
    'Scene apply failed',
  );
}

export async function patchRuleState(
  ruleId: RuleId,
  patch: RulePatch,
): Promise<HomeState> {
  return requestJson<HomeState>(
    `/api/rules/${encodeURIComponent(ruleId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    },
    'Rule update failed',
  );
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
      console.warn('[sse] Ignoring malformed event frame.');
    }
  };

  source.onerror = () => {
    handlers.onError?.();
  };

  return () => {
    source.close();
  };
}
