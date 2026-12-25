import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  BEDROOM_ROOM_ID,
  type DevicePatch,
  type HomeState,
  type RuleId,
  type RulePatch,
  type SceneId,
  type SimPatch,
  type TelemetrySample,
} from '@smart-home/shared';
import {
  appendTelemetrySample,
  applyScene as postApplyScene,
  beginOptimisticMutation,
  createOptimisticHomeState,
  fetchHistory,
  fetchHomeState,
  patchDeviceState,
  patchRuleState,
  patchSimState,
  projectHomeState,
  receiveServerState,
  reconcileServerSnapshot,
  resolveOptimisticMutation,
  rollbackOptimisticMutation,
  subscribeHomeState,
  type OptimisticHomeState,
} from './client';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface HomeStateContextValue {
  state: HomeState | null;
  history: TelemetrySample[];
  connection: ConnectionStatus;
  error: string | null;
  activeRoomId: string;
  setActiveRoomId: (roomId: string) => void;
  updateDevice: (deviceId: string, patch: DevicePatch) => Promise<void>;
  updateSim: (patch: SimPatch) => Promise<void>;
  applyScene: (sceneId: SceneId) => Promise<void>;
  updateRule: (ruleId: RuleId, patch: RulePatch) => Promise<void>;
  dismissError: () => void;
}

const HomeStateContext = createContext<HomeStateContextValue | null>(null);

function readInitialRoomId(): string {
  if (typeof window === 'undefined') {
    return BEDROOM_ROOM_ID;
  }
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('room');
  return fromQuery && fromQuery.length > 0 ? fromQuery : BEDROOM_ROOM_ID;
}

function writeRoomIdToUrl(roomId: string): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomId);
  window.history.replaceState(null, '', url.toString());
}

export interface HomeStateProviderProps {
  children: ReactNode;
}

export function HomeStateProvider({ children }: HomeStateProviderProps) {
  const [store, setStore] = useState<OptimisticHomeState>(() =>
    createOptimisticHomeState(),
  );
  const [connection, setConnection] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [activeRoomId, setActiveRoomIdState] = useState<string>(readInitialRoomId);
  const [historyByRoom, setHistoryByRoom] = useState<Record<string, TelemetrySample[]>>({});

  const activeRef = useRef(true);
  const needsResyncRef = useRef(false);
  const nextMutationIdRef = useRef(1);
  const patchQueueRef = useRef<Promise<void>>(Promise.resolve());
  const loadedHistoryRoomsRef = useRef<Set<string>>(new Set());

  const appendSamplesFromState = useCallback((nextState: HomeState) => {
    setHistoryByRoom((prev) => {
      let changed = false;
      const next: Record<string, TelemetrySample[]> = { ...prev };
      for (const room of nextState.rooms) {
        const existing = prev[room.id] ?? [];
        const updated = appendTelemetrySample(existing, {
          roomId: room.id,
          simTimestamp: nextState.sim.simTimeMin,
          roomTempC: room.roomTempC,
          outdoorTempC: nextState.sim.outdoorTempC,
        });
        if (updated !== existing) {
          next[room.id] = updated;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const setActiveRoomId = useCallback((roomId: string) => {
    setActiveRoomIdState(roomId);
    writeRoomIdToUrl(roomId);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setActiveRoomIdState(readInitialRoomId());
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    activeRef.current = true;
    let sseConnected = false;

    fetchHomeState()
      .then((initial) => {
        if (!activeRef.current) return;
        setStore((prev) => receiveServerState(prev, initial));
        setError(null);
      })
      .catch((err: unknown) => {
        if (!activeRef.current || sseConnected) return;
        setConnection('disconnected');
        setError(
          err instanceof Error
            ? `Backend unavailable: ${err.message}`
            : 'Backend unavailable.',
        );
      });

    const unsubscribe = subscribeHomeState({
      onOpen: () => {
        if (!activeRef.current) return;
        sseConnected = true;
        setConnection('connected');
        setError(null);
      },
      onState: (nextState) => {
        if (!activeRef.current) return;
        sseConnected = true;
        const shouldReconcile = needsResyncRef.current;
        needsResyncRef.current = false;
        if (shouldReconcile) {
          loadedHistoryRoomsRef.current.clear();
        }
        setStore((prev) =>
          shouldReconcile
            ? reconcileServerSnapshot(prev, nextState)
            : receiveServerState(prev, nextState),
        );
        appendSamplesFromState(nextState);
        setConnection('connected');
      },
      onError: () => {
        if (!activeRef.current) return;
        sseConnected = false;
        needsResyncRef.current = true;
        setConnection('disconnected');
        setError('Lost live connection to backend. Retrying automatically...');
      },
    });

    return () => {
      activeRef.current = false;
      unsubscribe();
    };
  }, [appendSamplesFromState]);

  useEffect(() => {
    if (connection === 'disconnected') return;
    if (loadedHistoryRoomsRef.current.has(activeRoomId)) return;
    loadedHistoryRoomsRef.current.add(activeRoomId);

    fetchHistory(activeRoomId)
      .then((res) => {
        if (!activeRef.current) return;
        setHistoryByRoom((prev) => {
          const existing = Object.hasOwn(prev, res.roomId) ? prev[res.roomId]! : [];
          if (existing.length === 0) {
            return { ...prev, [res.roomId]: res.samples };
          }
          // Merge any samples received over SSE while history was loading
          let merged = res.samples;
          for (const sample of existing) {
            merged = appendTelemetrySample(merged, sample);
          }
          return { ...prev, [res.roomId]: merged };
        });
      })
      .catch(() => {
        // Allow retry if initial fetch failed before backend came online
        loadedHistoryRoomsRef.current.delete(activeRoomId);
      });
  }, [activeRoomId, connection]);

  const updateDevice = useCallback((deviceId: string, patch: DevicePatch) => {
    const mutationId = nextMutationIdRef.current++;
    setError(null);
    setStore(
      (prev) => beginOptimisticMutation(prev, deviceId, patch, mutationId).store,
    );

    const run = patchQueueRef.current.then(async () => {
      try {
        const updated = await patchDeviceState(deviceId, patch);
        if (!activeRef.current) return;
        const allowRevisionReset = needsResyncRef.current;
        needsResyncRef.current = false;
        setStore((prev) =>
          resolveOptimisticMutation(prev, mutationId, updated, {
            allowRevisionReset,
          }),
        );
      } catch (err: unknown) {
        if (!activeRef.current) return;
        setStore((prev) => rollbackOptimisticMutation(prev, mutationId));
        setError(
          err instanceof Error
            ? `${err.message} — reverted to last confirmed state.`
            : 'Failed to update device — reverted to last confirmed state.',
        );
      }
    });

    patchQueueRef.current = run;
    return run;
  }, []);

  const updateSim = useCallback((patch: SimPatch) => {
    setError(null);
    const run = patchQueueRef.current.then(async () => {
      try {
        const updated = await patchSimState(patch);
        if (!activeRef.current) return;
        const shouldReconcile = needsResyncRef.current;
        needsResyncRef.current = false;
        setStore((prev) =>
          shouldReconcile
            ? reconcileServerSnapshot(prev, updated)
            : receiveServerState(prev, updated),
        );
      } catch (err: unknown) {
        if (!activeRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to update simulation settings.',
        );
      }
    });

    patchQueueRef.current = run;
    return run;
  }, []);

  const applyScene = useCallback((sceneId: SceneId) => {
    setError(null);
    const run = patchQueueRef.current.then(async () => {
      try {
        const updated = await postApplyScene(sceneId);
        if (!activeRef.current) return;
        const shouldReconcile = needsResyncRef.current;
        needsResyncRef.current = false;
        setStore((prev) =>
          shouldReconcile
            ? reconcileServerSnapshot(prev, updated)
            : receiveServerState(prev, updated),
        );
      } catch (err: unknown) {
        if (!activeRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to apply scene.',
        );
      }
    });

    patchQueueRef.current = run;
    return run;
  }, []);

  const updateRule = useCallback((ruleId: RuleId, patch: RulePatch) => {
    setError(null);
    const run = patchQueueRef.current.then(async () => {
      try {
        const updated = await patchRuleState(ruleId, patch);
        if (!activeRef.current) return;
        const shouldReconcile = needsResyncRef.current;
        needsResyncRef.current = false;
        setStore((prev) =>
          shouldReconcile
            ? reconcileServerSnapshot(prev, updated)
            : receiveServerState(prev, updated),
        );
      } catch (err: unknown) {
        if (!activeRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to update automation rule.',
        );
      }
    });

    patchQueueRef.current = run;
    return run;
  }, []);

  const dismissError = useCallback(() => {
    setError(null);
  }, []);

  const projectedState = useMemo(() => projectHomeState(store), [store]);
  const history = useMemo(
    () => (Object.hasOwn(historyByRoom, activeRoomId) ? historyByRoom[activeRoomId]! : []),
    [historyByRoom, activeRoomId],
  );

  useEffect(() => {
    if (!projectedState || projectedState.rooms.length === 0) return;
    if (!projectedState.rooms.some((r) => r.id === activeRoomId)) {
      const fallbackId = projectedState.rooms[0]!.id;
      setActiveRoomIdState(fallbackId);
      writeRoomIdToUrl(fallbackId);
    }
  }, [projectedState, activeRoomId]);

  const value = useMemo<HomeStateContextValue>(
    () => ({
      state: projectedState,
      history,
      connection,
      error,
      activeRoomId,
      setActiveRoomId,
      updateDevice,
      updateSim,
      applyScene,
      updateRule,
      dismissError,
    }),
    [
      projectedState,
      history,
      connection,
      error,
      activeRoomId,
      setActiveRoomId,
      updateDevice,
      updateSim,
      applyScene,
      updateRule,
      dismissError,
    ],
  );

  return (
    <HomeStateContext.Provider value={value}>
      {children}
    </HomeStateContext.Provider>
  );
}

export function useHomeState(): HomeStateContextValue {
  const ctx = useContext(HomeStateContext);
  if (!ctx) {
    throw new Error('useHomeState must be used within a HomeStateProvider.');
  }
  return ctx;
}
