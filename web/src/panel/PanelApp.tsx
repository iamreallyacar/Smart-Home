import {
  CONNECTING_DOOR_ID,
  SIM_SPEEDS,
  findDeviceById,
  findRoomDevice,
  formatSimClock,
} from '@smart-home/shared';
import { useHomeState, useRoomHistory } from '../api/useHomeState';
import {
  ActivityLogCard,
  QuickScenesCard,
  SmartRulesCard,
} from './AutomationPanels';
import { EnergyCard } from './EnergyCard';
import { RoomDeviceGrid } from './RoomDeviceGrid';
import { TelemetryChart } from './TelemetryChart';
import './panel.css';

export interface PanelAppProps {
  embedded?: boolean;
}

export function PanelApp({ embedded = false }: PanelAppProps = {}) {
  const {
    state,
    connection,
    error,
    activeRoomId,
    setActiveRoomId,
    updateDevice,
    updateSim,
    applyScene,
    updateRule,
    dismissError,
  } = useHomeState();
  const history = useRoomHistory();

  const activeRoom =
    state?.rooms.find((r) => r.id === activeRoomId) ?? state?.rooms[0] ?? null;
  const otherRoom = state?.rooms.find((r) => r.id !== activeRoom?.id);

  const light =
    state && activeRoom
      ? findRoomDevice(state.devices, activeRoom.id, 'light_dimmable')
      : undefined;
  const ac =
    state && activeRoom
      ? findRoomDevice(state.devices, activeRoom.id, 'ac')
      : undefined;
  const blind =
    state && activeRoom
      ? findRoomDevice(state.devices, activeRoom.id, 'blind')
      : undefined;
  const door = state
    ? findDeviceById(state.devices, CONNECTING_DOOR_ID, 'door_sensor')
    : undefined;

  const getOverrideRemaining = (deviceId: string): number | null => {
    if (!state) return null;
    const found = state.overrides.find(
      (o) => o.deviceId === deviceId && o.untilSimTimeMin > state.sim.simTimeMin,
    );
    if (!found) return null;
    return Math.ceil(found.untilSimTimeMin - state.sim.simTimeMin);
  };

  const acOverrideMin = ac ? getOverrideRemaining(ac.id) : null;
  const blindOverrideMin = blind ? getOverrideRemaining(blind.id) : null;

  const statusLabel =
    connection === 'connected'
      ? 'Connected'
      : connection === 'connecting'
        ? 'Connecting...'
        : 'Disconnected — retrying...';

  return (
    <main className={`panel-page ${embedded ? 'panel-page--embedded' : ''}`}>
      <header className="panel-header">
        <div>
          <h1 className="panel-title">Smart Home Control Panel</h1>
          <p className="panel-subtitle">
            Live multi-room controls synced with the backend
          </p>
        </div>
        <span
          className={`status-pill status-pill--${connection}`}
          role="status"
          aria-live="polite"
        >
          <span className="status-dot" />
          {statusLabel}
        </span>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="error-dismiss"
            onClick={dismissError}
          >
            Dismiss
          </button>
        </div>
      )}

      {!state || !activeRoom || !light || !ac || !blind ? (
        <section className="device-card">
          <p className="thermostat-note">
            {connection === 'disconnected'
              ? 'Unable to reach the smart home backend. Make sure the server is running.'
              : 'Loading home devices...'}
          </p>
        </section>
      ) : (
        <div className="panel-sections">
          {/* Room Switcher */}
          {state.rooms.length > 1 && (
            <nav className="room-tabs" role="tablist" aria-label="Select room">
              {state.rooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  role="tab"
                  aria-selected={room.id === activeRoom.id}
                  className={`room-tab ${room.id === activeRoom.id ? 'room-tab--active' : ''}`}
                  onClick={() => setActiveRoomId(room.id)}
                >
                  <span className="room-tab__name">{room.name}</span>
                  <span className="room-tab__temp">
                    {room.roomTempC.toFixed(1)}°C
                  </span>
                </button>
              ))}
            </nav>
          )}

          {/* Simulation Clock & Speed */}
          <section className="device-card sim-card" aria-label="Simulation clock">
            <div className="sim-card__info">
              <div className="sim-clock">
                {formatSimClock(state.sim.simTimeMin)}
              </div>
              <p className="device-card__meta">
                Outdoor cycle: {state.sim.outdoorTempC.toFixed(1)}°C
              </p>
            </div>
            <div
              className="speed-group"
              role="group"
              aria-label="Simulation speed"
            >
              {SIM_SPEEDS.map((speed) => (
                <button
                  key={speed}
                  type="button"
                  className={`speed-btn ${state.sim.speed === speed ? 'speed-btn--active' : ''}`}
                  aria-pressed={state.sim.speed === speed}
                  onClick={() => void updateSim({ speed })}
                >
                  {speed}x
                </button>
              ))}
            </div>
          </section>

          <QuickScenesCard onApplyScene={applyScene} />

          <RoomDeviceGrid
            activeRoom={activeRoom}
            otherRoom={otherRoom}
            light={light}
            ac={ac}
            blind={blind}
            door={door}
            outdoorTempC={state.sim.outdoorTempC}
            acOverrideMin={acOverrideMin}
            blindOverrideMin={blindOverrideMin}
            onUpdateDevice={updateDevice}
          />

          {/* Shared Connecting Door */}
          {door && otherRoom && (
            <section className="device-card door-card" aria-label="Connecting door">
              <div className="door-card__info">
                <div className="door-card__title-row">
                  <h2 className="device-card__label">{door.label}</h2>
                  <span
                    className={`device-badge ${door.state === 'open' ? 'device-badge--warm' : ''}`}
                  >
                    {door.state === 'open' ? 'Open' : 'Closed'}
                  </span>
                </div>
                <p className="device-card__meta">
                  {door.state === 'open'
                    ? `Heat bleed active between ${activeRoom.name} (${activeRoom.roomTempC.toFixed(1)}°C) and ${otherRoom.name} (${otherRoom.roomTempC.toFixed(1)}°C) · ΔT ${Math.abs(activeRoom.roomTempC - otherRoom.roomTempC).toFixed(1)}°C`
                    : `Rooms thermally isolated (${activeRoom.name} ${activeRoom.roomTempC.toFixed(1)}°C · ${otherRoom.name} ${otherRoom.roomTempC.toFixed(1)}°C)`}
                </p>
              </div>
              <button
                type="button"
                className={`toggle-btn door-toggle-btn ${door.state === 'open' ? 'toggle-btn--on' : ''}`}
                onClick={() =>
                  void updateDevice(door.id, {
                    state: door.state === 'open' ? 'closed' : 'open',
                  })
                }
              >
                {door.state === 'open' ? 'Close Door' : 'Open Door'}
              </button>
            </section>
          )}

          {/* Temperature Telemetry Trend Chart */}
          <section className="device-card" aria-label="Temperature trend">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">
                  {activeRoom.name} Temperature Trend
                </h2>
                <p className="device-card__meta">
                  Bounded history synced live over SSE
                </p>
              </div>
              <span className="device-badge">Telemetry</span>
            </div>
            <TelemetryChart samples={history} />
          </section>

          <EnergyCard energy={state.energy} rooms={state.rooms} />

          <SmartRulesCard
            rules={state.rules}
            overrides={state.overrides}
            simTimeMin={state.sim.simTimeMin}
            onUpdateRule={updateRule}
          />

          <ActivityLogCard activityLog={state.activityLog} />
        </div>
      )}
    </main>
  );
}
