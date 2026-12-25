import { useEffect, useRef, useState } from 'react';
import {
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  CONNECTING_DOOR_ID,
  LIVING_AC_ID,
  LIVING_BLIND_ID,
  LIVING_LIGHT_ID,
  LIVING_ROOM_ID,
  formatSimClock,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
  type DoorSensorDevice,
  type HomeState,
} from '@smart-home/shared';
import { useHomeState } from '../api/useHomeState';
import type { BedroomSceneState, InteractiveDevice } from './bedroomScene';
import { mountBedroomViewport, type BedroomViewport } from './bedroomViewport';
import './scene.css';

export interface SceneAppProps {
  embedded?: boolean;
}

function toSceneState(
  state: HomeState,
  activeRoomId: string,
): BedroomSceneState | null {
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

  const livingLight = state.devices.find(
    (d): d is DimmableLightDevice =>
      d.id === LIVING_LIGHT_ID && d.type === 'light_dimmable',
  );
  const livingAc = state.devices.find(
    (d): d is AcDevice => d.id === LIVING_AC_ID && d.type === 'ac',
  );
  const livingBlind = state.devices.find(
    (d): d is BlindDevice => d.id === LIVING_BLIND_ID && d.type === 'blind',
  );
  const door = state.devices.find(
    (d): d is DoorSensorDevice =>
      d.id === CONNECTING_DOOR_ID && d.type === 'door_sensor',
  );

  return {
    lightOn: light.on,
    lightBrightness: light.brightness,
    acOn: ac.on,
    blindState: blind.state,
    simTimeMin: state.sim.simTimeMin,
    livingLightOn: livingLight?.on ?? false,
    livingLightBrightness: livingLight?.brightness ?? 100,
    livingAcOn: livingAc?.on ?? false,
    livingBlindState: livingBlind?.state ?? 'open',
    doorState: door?.state ?? 'closed',
    activeRoomId,
  };
}

export function SceneApp({ embedded = false }: SceneAppProps = {}) {
  const {
    state,
    connection,
    error,
    activeRoomId,
    setActiveRoomId,
    updateDevice,
    dismissError,
  } = useHomeState();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<BedroomViewport | null>(null);
  const stateRef = useRef<HomeState | null>(null);
  const activeRoomIdRef = useRef(activeRoomId);
  const updateDeviceRef = useRef(updateDevice);
  const hasSnappedRef = useRef(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  stateRef.current = state;
  activeRoomIdRef.current = activeRoomId;
  updateDeviceRef.current = updateDevice;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const handleDeviceClick = (device: InteractiveDevice) => {
      const current = stateRef.current;
      if (!current) return;
      if (device === 'light' || device === 'living-light') {
        const targetId =
          device === 'light' ? BEDROOM_LIGHT_ID : LIVING_LIGHT_ID;
        const light = current.devices.find(
          (d): d is DimmableLightDevice =>
            d.id === targetId && d.type === 'light_dimmable',
        );
        if (light) {
          void updateDeviceRef.current(light.id, { on: !light.on });
        }
      } else if (device === 'ac' || device === 'living-ac') {
        const targetId = device === 'ac' ? BEDROOM_AC_ID : LIVING_AC_ID;
        const ac = current.devices.find(
          (d): d is AcDevice => d.id === targetId && d.type === 'ac',
        );
        if (ac) {
          void updateDeviceRef.current(ac.id, { on: !ac.on });
        }
      } else if (device === 'blind' || device === 'living-blind') {
        const targetId =
          device === 'blind' ? BEDROOM_BLIND_ID : LIVING_BLIND_ID;
        const blind = current.devices.find(
          (d): d is BlindDevice => d.id === targetId && d.type === 'blind',
        );
        if (blind) {
          void updateDeviceRef.current(blind.id, {
            state: blind.state === 'open' ? 'closed' : 'open',
          });
        }
      } else if (device === 'door') {
        const door = current.devices.find(
          (d): d is DoorSensorDevice =>
            d.id === CONNECTING_DOOR_ID && d.type === 'door_sensor',
        );
        if (door) {
          void updateDeviceRef.current(door.id, {
            state: door.state === 'open' ? 'closed' : 'open',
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
        ? toSceneState(stateRef.current, activeRoomIdRef.current)
        : null;
      if (initialSceneState) {
        viewport.applyState(initialSceneState);
        hasSnappedRef.current = true;
      } else {
        viewport.setActiveRoom(activeRoomIdRef.current, { immediate: true });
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
    const sceneState = toSceneState(state, activeRoomId);
    if (!sceneState) return;
    if (!hasSnappedRef.current) {
      viewportRef.current.applyState(sceneState);
      hasSnappedRef.current = true;
    } else {
      viewportRef.current.setTargetState(sceneState);
    }
  }, [state, activeRoomId]);

  const activeRoom =
    state?.rooms.find((r) => r.id === activeRoomId) ?? state?.rooms[0] ?? null;
  const isLiving = activeRoom?.id === LIVING_ROOM_ID;
  const light = state?.devices.find(
    (d): d is DimmableLightDevice =>
      d.id === (isLiving ? LIVING_LIGHT_ID : BEDROOM_LIGHT_ID) &&
      d.type === 'light_dimmable',
  );
  const ac = state?.devices.find(
    (d): d is AcDevice =>
      d.id === (isLiving ? LIVING_AC_ID : BEDROOM_AC_ID) && d.type === 'ac',
  );
  const blind = state?.devices.find(
    (d): d is BlindDevice =>
      d.id === (isLiving ? LIVING_BLIND_ID : BEDROOM_BLIND_ID) &&
      d.type === 'blind',
  );
  const door = state?.devices.find(
    (d): d is DoorSensorDevice =>
      d.id === CONNECTING_DOOR_ID && d.type === 'door_sensor',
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
        aria-label="Interactive 3D smart home diorama with Bedroom, Living Room, clickable devices, and connecting door"
      />
      <header className="scene-overlay">
        <div className="scene-overlay__top">
          <div>
            <h1 className="scene-title">
              {activeRoom ? `${activeRoom.name} Diorama` : 'Smart Home Diorama'}
            </h1>
            <p className="scene-subtitle">
              Click lights, AC, blinds, or the connecting door in 3D
            </p>
          </div>
          <div className="scene-overlay__actions">
            {state && state.rooms.length > 1 && (
              <div className="scene-room-switcher" role="tablist" aria-label="Rooms">
                {state.rooms.map((room) => (
                  <button
                    key={room.id}
                    type="button"
                    role="tab"
                    aria-selected={room.id === activeRoomId}
                    className={`scene-room-btn ${room.id === activeRoomId ? 'scene-room-btn--active' : ''}`}
                    onClick={() => setActiveRoomId(room.id)}
                  >
                    {room.name}
                  </button>
                ))}
              </div>
            )}
            <span
              className={`scene-status scene-status--${connection}`}
              role="status"
              aria-live="polite"
            >
              <span className="scene-status-dot" />
              {statusLabel}
            </span>
          </div>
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

        {state && activeRoom && light && ac && blind && (
          <ul className="scene-chips" aria-label={`Live ${activeRoom.name} state`}>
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
            {door && (
              <li className={`scene-chip ${door.state === 'open' ? 'scene-chip--door-open' : ''}`}>
                <span className="scene-chip__label">Door</span>
                <strong>{door.state === 'open' ? 'Open' : 'Closed'}</strong>
              </li>
            )}
            <li className="scene-chip">
              <span className="scene-chip__label">{activeRoom.name}</span>
              <strong>{activeRoom.roomTempC.toFixed(1)}°C</strong>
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
