import { useCallback, useEffect, useState } from 'react';
import type { HomeState, PatchHomeStateRequest } from '@smart-home/shared';
import {
  beginOptimisticMutation,
  createOptimisticHomeState,
  fetchHomeState,
  projectHomeState,
  patchHomeState,
  receiveServerState,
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
  hasPendingMutations: boolean;
  updateState: (patch: PatchHomeStateRequest) => Promise<void>;
  dismissError: () => void;
}

export function useHomeState(): UseHomeStateResult {
  const [store, setStore] = useState<OptimisticHomeState>(() =>
    createOptimisticHomeState(),
  );
  const [connection, setConnection] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let sseConnected = false;

    fetchHomeState()
      .then((initial) => {
        if (!active) return;
        setStore((prev) => receiveServerState(prev, initial));
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active || sseConnected) return;
        setConnection('disconnected');
        setError(
          err instanceof Error
            ? `Backend unavailable: ${err.message}`
            : 'Backend unavailable.',
        );
      });

    const unsubscribe = subscribeHomeState({
      onOpen: () => {
        if (!active) return;
        sseConnected = true;
        setConnection('connected');
        setError(null);
      },
      onState: (nextState) => {
        if (!active) return;
        sseConnected = true;
        setStore((prev) => receiveServerState(prev, nextState));
        setConnection('connected');
      },
      onError: () => {
        if (!active) return;
        sseConnected = false;
        setConnection('disconnected');
        setError('Lost live connection to backend. Retrying automatically...');
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const updateState = useCallback(async (patch: PatchHomeStateRequest) => {
    let mutationId = -1;
    setError(null);
    setStore((prev) => {
      const started = beginOptimisticMutation(prev, patch);
      mutationId = started.id;
      return started.store;
    });

    try {
      const updated = await patchHomeState(patch);
      setStore((prev) => resolveOptimisticMutation(prev, mutationId, updated));
    } catch (err: unknown) {
      setStore((prev) => rollbackOptimisticMutation(prev, mutationId));
      setError(
        err instanceof Error
          ? `${err.message} — reverted to last confirmed state.`
          : 'Failed to update device — reverted to last confirmed state.',
      );
    }
  }, []);

  const dismissError = useCallback(() => {
    setError(null);
  }, []);

  return {
    state: projectHomeState(store),
    connection,
    error,
    hasPendingMutations: store.pending.length > 0,
    updateState,
    dismissError,
  };
}
