import { useEffect, useRef, useState } from 'react';
import type { HomeState } from '@smart-home/shared';
import { useHomeState } from '../api/useHomeState';
import type { InteractiveDevice } from './bedroomScene';
import { mountBedroomViewport, type BedroomViewport } from './bedroomViewport';
import './scene.css';

export interface SceneAppProps {
  embedded?: boolean;
}

export function SceneApp({ embedded = false }: SceneAppProps = {}) {
  const { state, connection, error, updateState, dismissError } = useHomeState();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<BedroomViewport | null>(null);
  const stateRef = useRef<HomeState | null>(null);
  const updateStateRef = useRef(updateState);
  const hasSnappedRef = useRef(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  stateRef.current = state;
  updateStateRef.current = updateState;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const handleDeviceClick = (device: InteractiveDevice) => {
      const current = stateRef.current;
      if (!current) return;
      if (device === 'light') {
        void updateStateRef.current({ lightOn: !current.lightOn });
      } else if (device === 'ac') {
        void updateStateRef.current({ acOn: !current.acOn });
      } else if (device === 'blind') {
        void updateStateRef.current({
          blindState: current.blindState === 'open' ? 'closed' : 'open',
        });
      }
    };

    try {
      const viewport = mountBedroomViewport(container, {
        onDeviceClick: handleDeviceClick,
      });
      viewportRef.current = viewport;
      if (stateRef.current) {
        viewport.applyState(stateRef.current);
        hasSnappedRef.current = true;
      }
      return () => {
        hasSnappedRef.current = false;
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
    if (!state || !viewportRef.current) return;
    if (!hasSnappedRef.current) {
      viewportRef.current.applyState(state);
      hasSnappedRef.current = true;
    } else {
      viewportRef.current.setTargetState(state);
    }
  }, [state]);

  const statusLabel =
    connection === 'connected'
      ? 'Live'
      : connection === 'connecting'
        ? 'Connecting...'
        : 'Disconnected — retrying...';

  return (
    <main className={`scene-page ${embedded ? 'scene-page--embedded' : ''}`}>
      <div
        ref={mountRef}
        className="scene-viewport"
        role="img"
        aria-label="Interactive 3D bedroom diorama with clickable room light, air conditioner, and window blind"
      />
      <header className="scene-overlay">
        <div className="scene-overlay__top">
          <div>
            <h1 className="scene-title">Bedroom Diorama</h1>
            <p className="scene-subtitle">
              Click the light, AC, or blind in 3D to toggle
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
            <span>{error}</span>
            <button
              type="button"
              className="scene-error-dismiss"
              onClick={dismissError}
            >
              Dismiss
            </button>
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
