import {
  DEFAULT_MAX_TELEMETRY_SAMPLES,
  computePowerSnapshot,
  type AcPatch,
  type BlindPatch,
  type Device,
  type DevicePatch,
  type DimmableLightPatch,
  type DoorSensorPatch,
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

function applyOptimisticPatch(device: Device, patch: DevicePatch): Device {
  if (device.type === 'light_dimmable') {
    const p = patch as DimmableLightPatch;
    return {
      ...device,
      ...(p.on !== undefined ? { on: p.on } : {}),
      ...(p.brightness !== undefined ? { brightness: p.brightness } : {}),
    };
  }
  if (device.type === 'ac') {
    const p = patch as AcPatch;
    return {
      ...device,
      ...(p.on !== undefined ? { on: p.on } : {}),
      ...(p.targetTempC !== undefined ? { targetTempC: p.targetTempC } : {}),
    };
  }
  if (device.type === 'blind') {
    const p = patch as BlindPatch;
    return {
      ...device,
      ...(p.state !== undefined ? { state: p.state } : {}),
    };
  }
  const p = patch as DoorSensorPatch;
  return {
    ...device,
    ...(p.state !== undefined ? { state: p.state } : {}),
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
      i === idx ? applyOptimisticPatch(device, mutation.patch) : device,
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

export async function fetchHomeState(): Promise<HomeState> {
  const signal = timeoutSignal();
  const res = await fetch('/api/home', signal ? { signal } : undefined);
  if (!res.ok) {
    throw new Error(`Failed to fetch home state (${res.status})`);
  }
  return (await res.json()) as HomeState;
}

export async function patchDeviceState(
  deviceId: string,
  patch: DevicePatch,
): Promise<HomeState> {
  const signal = timeoutSignal();
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
    ...(signal ? { signal } : {}),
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
  const signal = timeoutSignal();
  const res = await fetch(
    `/api/history?roomId=${encodeURIComponent(roomId)}`,
    signal ? { signal } : undefined,
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch history (${res.status})`);
  }
  return (await res.json()) as HistoryResponse;
}

export async function patchSimState(patch: SimPatch): Promise<HomeState> {
  const signal = timeoutSignal();
  const res = await fetch('/api/sim', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    let message = `Simulation update failed (${res.status})`;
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

export async function applyScene(sceneId: SceneId): Promise<HomeState> {
  const signal = timeoutSignal();
  const res = await fetch(`/api/scenes/${encodeURIComponent(sceneId)}/apply`, {
    method: 'POST',
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    let message = `Scene apply failed (${res.status})`;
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

export async function patchRuleState(
  ruleId: RuleId,
  patch: RulePatch,
): Promise<HomeState> {
  const signal = timeoutSignal();
  const res = await fetch(`/api/rules/${encodeURIComponent(ruleId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    let message = `Rule update failed (${res.status})`;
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
