import { useCallback, useEffect, useRef, useState } from 'react';
import type { HomeState, PatchHomeStateRequest } from '@smart-home/shared';
import {
  beginOptimisticMutation,
  createOptimisticHomeState,
  fetchHomeState,
  projectHomeState,
  patchHomeState,
  receiveServerState,
  reconcileServerSnapshot,
  resolveOptimisticMutation,
  rollbackOptimisticMutation,
  subscribeHomeState,
  type OptimisticHomeState,
} from './client';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface UseHomeStateResult {
  state: HomeState | null;
  connection: ConnectionStatus;
  error: string | null;
  updateState: (patch: PatchHomeStateRequest) => Promise<void>;
  dismissError: () => void;
}

export function useHomeState(): UseHomeStateResult {
  const [store, setStore] = useState<OptimisticHomeState>(() =>
    createOptimisticHomeState(),
  );
  const [connection, setConnection] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef(true);
  const needsResyncRef = useRef(false);
  const nextMutationIdRef = useRef(1);
  const patchQueueRef = useRef<Promise<void>>(Promise.resolve());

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
        setStore((prev) =>
          shouldReconcile
            ? reconcileServerSnapshot(prev, nextState)
            : receiveServerState(prev, nextState),
        );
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
  }, []);

  const updateState = useCallback((patch: PatchHomeStateRequest) => {
    const mutationId = nextMutationIdRef.current++;
    setError(null);
    setStore((prev) => beginOptimisticMutation(prev, patch, mutationId).store);

    const run = patchQueueRef.current.then(async () => {
      try {
        const updated = await patchHomeState(patch);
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

  const dismissError = useCallback(() => {
    setError(null);
  }, []);

  return {
    state: projectHomeState(store),
    connection,
    error,
    updateState,
    dismissError,
  };
}
