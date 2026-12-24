import { useEffect, useRef, useState } from 'react';
import type { HomeState } from '@smart-home/shared';
import {
  fetchHomeState,
  mergeHomeState,
  subscribeHomeState,
} from '../api/client';
import { mountBedroomViewport, type BedroomViewport } from './bedroomViewport';
import './scene.css';

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export function SceneApp() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<BedroomViewport | null>(null);
  const stateRef = useRef<HomeState | null>(null);
  const [state, setState] = useState<HomeState | null>(null);
  const [connection, setConnection] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  stateRef.current = state;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    try {
      const viewport = mountBedroomViewport(container);
      viewportRef.current = viewport;
      if (stateRef.current) {
        viewport.applyState(stateRef.current);
      }
      return () => {
        viewportRef.current = null;
        viewport.dispose();
      };
    } catch (err: unknown) {
      setRenderError(
        err instanceof Error ? err.message : 'Unable to initialize WebGL renderer.',
      );
      return;
    }
  }, []);

  useEffect(() => {
    if (state) {
      viewportRef.current?.applyState(state);
    }
  }, [state]);

  useEffect(() => {
    let active = true;
    let sseConnected = false;

    fetchHomeState()
      .then((initial) => {
        if (!active) return;
        setState((prev) => mergeHomeState(prev, initial));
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
        setState((prev) => mergeHomeState(prev, nextState));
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

  const statusLabel =
    connection === 'connected'
      ? 'Live'
      : connection === 'connecting'
        ? 'Connecting...'
        : 'Disconnected — retrying...';

  return (
    <main className="scene-page">
      <div
        ref={mountRef}
        className="scene-viewport"
        role="img"
        aria-label="Live 3D bedroom diorama with room light, air conditioner, and window blind"
      />
      <header className="scene-overlay">
        <div className="scene-overlay__top">
          <div>
            <h1 className="scene-title">Bedroom Diorama</h1>
            <p className="scene-subtitle">
              Read-only live view · control devices from <code>/panel</code>
            </p>
          </div>
          <span
            className={`scene-status scene-status--${connection}`}
            role="status"
            aria-live="polite"
          >
            <span className="scene-status-dot" />
            {statusLabel}
          </span>
        </div>

        {error && (
          <div className="scene-error" role="alert">
            {error}
          </div>
        )}
        {renderError && (
          <div className="scene-error" role="alert">
            3D renderer unavailable: {renderError}
          </div>
        )}

        {state && (
          <ul className="scene-chips" aria-label="Live bedroom state">
            <li className={`scene-chip ${state.lightOn ? 'scene-chip--light-on' : ''}`}>
              <span className="scene-chip__label">Room Light</span>
              <strong>{state.lightOn ? 'On' : 'Off'}</strong>
            </li>
            <li className={`scene-chip ${state.acOn ? 'scene-chip--ac-on' : ''}`}>
              <span className="scene-chip__label">Air Conditioner</span>
              <strong>
                {state.acOn ? `On · ${state.acTargetTempC.toFixed(1)}°C` : 'Off'}
              </strong>
            </li>
            <li className={`scene-chip ${state.blindState === 'open' ? 'scene-chip--blind-open' : ''}`}>
              <span className="scene-chip__label">Window Blind</span>
              <strong>{state.blindState === 'open' ? 'Open' : 'Closed'}</strong>
            </li>
            <li className="scene-chip">
              <span className="scene-chip__label">Room</span>
              <strong>{state.roomTempC.toFixed(1)}°C</strong>
            </li>
          </ul>
        )}
      </header>
    </main>
  );
}
