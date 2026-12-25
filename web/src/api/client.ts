import type {
  AcPatch,
  BlindPatch,
  Device,
  DevicePatch,
  DimmableLightPatch,
  DoorSensorPatch,
  HomeState,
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
  return {
    ...store.confirmed,
    devices,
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

export async function fetchHomeState(): Promise<HomeState> {
  const res = await fetch('/api/home');
  if (!res.ok) {
    throw new Error(`Failed to fetch home state (${res.status})`);
  }
  return (await res.json()) as HomeState;
}

export async function patchDeviceState(
  deviceId: string,
  patch: DevicePatch,
): Promise<HomeState> {
  const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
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
