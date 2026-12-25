import { useEffect, useRef, useState } from 'react';
import {
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  formatSimClock,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
  type HomeState,
} from '@smart-home/shared';
import { useHomeState } from '../api/useHomeState';
import type { BedroomSceneState, InteractiveDevice } from './bedroomScene';
import { mountBedroomViewport, type BedroomViewport } from './bedroomViewport';
import './scene.css';

export interface SceneAppProps {
  embedded?: boolean;
}

function toBedroomSceneState(state: HomeState): BedroomSceneState | null {
  const light = state.devices.find(
    (d): d is DimmableLightDevice =>
      d.id === BEDROOM_LIGHT_ID && d.type === 'light_dimmable',
  );
  const ac = state.devices.find(
    (d): d is AcDevice => d.id === BEDROOM_AC_ID && d.type === 'ac',
  );
  const blind = state.devices.find(
    (d): d is BlindDevice => d.id === BEDROOM_BLIND_ID && d.type === 'blind',
  );
  if (!light || !ac || !blind) return null;
  return {
    lightOn: light.on,
    lightBrightness: light.brightness,
    acOn: ac.on,
    blindState: blind.state,
    simTimeMin: state.sim.simTimeMin,
  };
}

export function SceneApp({ embedded = false }: SceneAppProps = {}) {
  const { state, connection, error, updateDevice, dismissError } = useHomeState();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<BedroomViewport | null>(null);
  const stateRef = useRef<HomeState | null>(null);
  const updateDeviceRef = useRef(updateDevice);
  const hasSnappedRef = useRef(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  stateRef.current = state;
  updateDeviceRef.current = updateDevice;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const handleDeviceClick = (device: InteractiveDevice) => {
      const current = stateRef.current;
      if (!current) return;
      if (device === 'light') {
        const light = current.devices.find(
          (d): d is DimmableLightDevice =>
            d.id === BEDROOM_LIGHT_ID && d.type === 'light_dimmable',
        );
        if (light) {
          void updateDeviceRef.current(light.id, { on: !light.on });
        }
      } else if (device === 'ac') {
        const ac = current.devices.find(
          (d): d is AcDevice => d.id === BEDROOM_AC_ID && d.type === 'ac',
        );
        if (ac) {
          void updateDeviceRef.current(ac.id, { on: !ac.on });
        }
      } else if (device === 'blind') {
        const blind = current.devices.find(
          (d): d is BlindDevice =>
            d.id === BEDROOM_BLIND_ID && d.type === 'blind',
        );
        if (blind) {
          void updateDeviceRef.current(blind.id, {
            state: blind.state === 'open' ? 'closed' : 'open',
          });
        }
      }
    };

    try {
      const viewport = mountBedroomViewport(container, {
        onDeviceClick: handleDeviceClick,
      });
      viewportRef.current = viewport;
      const initialSceneState = stateRef.current
        ? toBedroomSceneState(stateRef.current)
        : null;
      if (initialSceneState) {
        viewport.applyState(initialSceneState);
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
    const sceneState = toBedroomSceneState(state);
    if (!sceneState) return;
    if (!hasSnappedRef.current) {
      viewportRef.current.applyState(sceneState);
      hasSnappedRef.current = true;
    } else {
      viewportRef.current.setTargetState(sceneState);
    }
  }, [state]);

  const bedroom = state?.rooms.find((r) => r.id === BEDROOM_ROOM_ID) ?? null;
  const light = state?.devices.find(
    (d): d is DimmableLightDevice =>
      d.id === BEDROOM_LIGHT_ID && d.type === 'light_dimmable',
  );
  const ac = state?.devices.find(
    (d): d is AcDevice => d.id === BEDROOM_AC_ID && d.type === 'ac',
  );
  const blind = state?.devices.find(
    (d): d is BlindDevice => d.id === BEDROOM_BLIND_ID && d.type === 'blind',
  );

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

        {state && bedroom && light && ac && blind && (
          <ul className="scene-chips" aria-label="Live bedroom state">
            <li className={`scene-chip ${light.on ? 'scene-chip--light-on' : ''}`}>
              <span className="scene-chip__label">{light.label}</span>
              <strong>{light.on ? `On · ${light.brightness}%` : 'Off'}</strong>
            </li>
            <li className={`scene-chip ${ac.on ? 'scene-chip--ac-on' : ''}`}>
              <span className="scene-chip__label">{ac.label}</span>
              <strong>
                {ac.on ? `On · ${ac.targetTempC.toFixed(1)}°C` : 'Off'}
              </strong>
            </li>
            <li className={`scene-chip ${blind.state === 'open' ? 'scene-chip--blind-open' : ''}`}>
              <span className="scene-chip__label">{blind.label}</span>
              <strong>{blind.state === 'open' ? 'Open' : 'Closed'}</strong>
            </li>
            <li className="scene-chip">
              <span className="scene-chip__label">Room</span>
              <strong>{bedroom.roomTempC.toFixed(1)}°C</strong>
            </li>
            <li className="scene-chip">
              <span className="scene-chip__label">Clock</span>
              <strong>
                {formatSimClock(state.sim.simTimeMin)} · {state.sim.outdoorTempC.toFixed(1)}°C out
              </strong>
            </li>
          </ul>
        )}
      </header>
    </main>
  );
}
