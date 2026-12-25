import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  BUILT_IN_SCENES,
  CONNECTING_DOOR_ID,
  LIGHT_MAX_BRIGHTNESS,
  LIGHT_MIN_BRIGHTNESS,
  SIM_SPEEDS,
  computeDeviceWatts,
  formatSimClock,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
  type DoorSensorDevice,
  type RoomState,
} from '@smart-home/shared';
import { useHomeState } from '../api/useHomeState';
import { TelemetryChart } from './TelemetryChart';
import './panel.css';

export interface PanelAppProps {
  embedded?: boolean;
}

function describeThermostat(
  roomTempC: number,
  ac: AcDevice,
  blind: BlindDevice,
  outdoorTempC: number,
  door: DoorSensorDevice | undefined,
  otherRoom: RoomState | undefined,
): string {
  const doorNote =
    door?.state === 'open' && otherRoom
      ? ` · door open (${otherRoom.name} ${otherRoom.roomTempC.toFixed(1)}°C)`
      : '';
  if (ac.on) {
    const efficiencyNote =
      blind.state === 'closed' ? 'blinds closed (high efficiency)' : 'blinds open (solar load)';
    if (roomTempC > ac.targetTempC) {
      return `Cooling toward ${ac.targetTempC.toFixed(1)}°C · ${efficiencyNote}${doorNote}`;
    }
    if (roomTempC < ac.targetTempC) {
      return `Heating toward ${ac.targetTempC.toFixed(1)}°C · ${efficiencyNote}${doorNote}`;
    }
    return `Holding at ${ac.targetTempC.toFixed(1)}°C · ${efficiencyNote}${doorNote}`;
  }
  const blindNote = blind.state === 'open' ? ' + solar gain' : '';
  return `AC off — drifting toward ${outdoorTempC.toFixed(1)}°C outdoor${blindNote}${doorNote}`;
}

export function PanelApp({ embedded = false }: PanelAppProps = {}) {
  const {
    state,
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
  } = useHomeState();

  const activeRoom =
    state?.rooms.find((r) => r.id === activeRoomId) ?? state?.rooms[0] ?? null;
  const otherRoom = state?.rooms.find((r) => r.id !== activeRoom?.id);

  const light = activeRoom
    ? state?.devices.find(
        (d): d is DimmableLightDevice =>
          d.roomId === activeRoom.id && d.type === 'light_dimmable',
      )
    : undefined;
  const ac = activeRoom
    ? state?.devices.find(
        (d): d is AcDevice => d.roomId === activeRoom.id && d.type === 'ac',
      )
    : undefined;
  const blind = activeRoom
    ? state?.devices.find(
        (d): d is BlindDevice =>
          d.roomId === activeRoom.id && d.type === 'blind',
      )
    : undefined;
  const door = state?.devices.find(
    (d): d is DoorSensorDevice =>
      d.id === CONNECTING_DOOR_ID && d.type === 'door_sensor',
  );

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
  const lightWatts = light ? computeDeviceWatts(light) : 0;
  const acWatts = ac ? computeDeviceWatts(ac) : 0;

  const adjustTargetTemp = (delta: number) => {
    if (!ac) return;
    const next = Math.min(
      AC_MAX_TEMP_C,
      Math.max(AC_MIN_TEMP_C, Math.round((ac.targetTempC + delta) * 2) / 2),
    );
    if (next !== ac.targetTempC) {
      void updateDevice(ac.id, { targetTempC: next });
    }
  };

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
              <div className="sim-clock">{formatSimClock(state.sim.simTimeMin)}</div>
              <p className="device-card__meta">
                Outdoor cycle: {state.sim.outdoorTempC.toFixed(1)}°C
              </p>
            </div>
            <div className="speed-group" role="group" aria-label="Simulation speed">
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

          {/* Quick Scenes */}
          <section className="device-card" aria-label="Quick scenes">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">Quick Scenes</h2>
                <p className="device-card__meta">
                  Apply all room devices atomically in one transaction
                </p>
              </div>
              <span className="device-badge">Atomic</span>
            </div>
            <div className="scene-grid">
              {BUILT_IN_SCENES.map((scene) => (
                <button
                  key={scene.id}
                  type="button"
                  className="scene-btn"
                  onClick={() => void applyScene(scene.id)}
                >
                  <span className="scene-btn__name">{scene.name}</span>
                  <span className="scene-btn__desc">{scene.description}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="device-grid" aria-label={`${activeRoom.name} devices`}>
          {/* Room Light (Dimmable) */}
          <article className="device-card">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">{light.label}</h2>
                <p className="device-card__meta">
                  Main ceiling fixture · {lightWatts.toFixed(1)} W
                </p>
              </div>
              <span
                className={`device-badge ${light.on ? 'device-badge--warm' : ''}`}
              >
                {light.on ? `On · ${light.brightness}%` : 'Off'}
              </span>
            </div>
            <button
              type="button"
              className={`toggle-btn ${light.on ? 'toggle-btn--on' : ''}`}
              onClick={() => void updateDevice(light.id, { on: !light.on })}
            >
              {light.on ? 'Turn Light Off' : 'Turn Light On'}
            </button>
            <div className="temp-controls">
              <div className="temp-controls__row">
                <span className="device-card__meta">Brightness</span>
                <span className="temp-value">{light.brightness}%</span>
              </div>
              <input
                type="range"
                className="temp-slider"
                aria-label={`${light.label} brightness`}
                min={LIGHT_MIN_BRIGHTNESS}
                max={LIGHT_MAX_BRIGHTNESS}
                step={1}
                value={light.brightness}
                onChange={(e) =>
                  void updateDevice(light.id, {
                    brightness: Number(e.target.value),
                  })
                }
              />
            </div>
          </article>

          {/* Air Conditioner */}
          <article className="device-card">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">{ac.label}</h2>
                <p className="device-card__meta">
                  Target {AC_MIN_TEMP_C}°C–{AC_MAX_TEMP_C}°C · {acWatts.toFixed(0)} W
                </p>
              </div>
              <div className="device-badges">
                {acOverrideMin !== null && (
                  <span
                    className="device-badge device-badge--override"
                    title="Automation paused due to manual override"
                  >
                    Override · {acOverrideMin}m
                  </span>
                )}
                <span
                  className={`device-badge ${ac.on ? 'device-badge--active' : ''}`}
                >
                  {ac.on ? 'On' : 'Off'}
                </span>
              </div>
            </div>

            <button
              type="button"
              className={`toggle-btn ${ac.on ? 'toggle-btn--on' : ''}`}
              onClick={() => void updateDevice(ac.id, { on: !ac.on })}
            >
              {ac.on ? 'Turn AC Off' : 'Turn AC On'}
            </button>

            <div className="temp-controls">
              <div className="temp-controls__row">
                <span className="device-card__meta">Target Temperature</span>
                <span className="temp-value">
                  {ac.targetTempC.toFixed(1)}°C
                </span>
                <div className="step-buttons">
                  <button
                    type="button"
                    className="step-btn"
                    aria-label="Decrease target temperature"
                    disabled={ac.targetTempC <= AC_MIN_TEMP_C}
                    onClick={() => adjustTargetTemp(-0.5)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="step-btn"
                    aria-label="Increase target temperature"
                    disabled={ac.targetTempC >= AC_MAX_TEMP_C}
                    onClick={() => adjustTargetTemp(0.5)}
                  >
                    +
                  </button>
                </div>
              </div>
              <input
                type="range"
                className="temp-slider"
                aria-label={`${ac.label} target temperature`}
                min={AC_MIN_TEMP_C}
                max={AC_MAX_TEMP_C}
                step={0.5}
                value={ac.targetTempC}
                onChange={(e) =>
                  void updateDevice(ac.id, {
                    targetTempC: Number(e.target.value),
                  })
                }
              />
            </div>
          </article>

          {/* Blind */}
          <article className="device-card">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">{blind.label}</h2>
                <p className="device-card__meta">Binary open / closed</p>
              </div>
              <div className="device-badges">
                {blindOverrideMin !== null && (
                  <span
                    className="device-badge device-badge--override"
                    title="Automation paused due to manual override"
                  >
                    Override · {blindOverrideMin}m
                  </span>
                )}
                <span
                  className={`device-badge ${blind.state === 'open' ? 'device-badge--active' : ''}`}
                >
                  {blind.state === 'open' ? 'Open' : 'Closed'}
                </span>
              </div>
            </div>
            <button
              type="button"
              className={`toggle-btn ${blind.state === 'open' ? 'toggle-btn--on' : ''}`}
              onClick={() =>
                void updateDevice(blind.id, {
                  state: blind.state === 'open' ? 'closed' : 'open',
                })
              }
            >
              {blind.state === 'open' ? 'Close Blind' : 'Open Blind'}
            </button>
          </article>

          {/* Thermostat (Read-only Sensor) */}
          <article className="device-card">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">{activeRoom.name} Thermostat</h2>
                <p className="device-card__meta">Read-only live sensor</p>
              </div>
              <span className="device-badge">Live</span>
            </div>
            <div className="thermostat-reading" aria-live="polite">
              {activeRoom.roomTempC.toFixed(1)}°C
            </div>
            <p className="thermostat-note">
              {describeThermostat(
                activeRoom.roomTempC,
                ac,
                blind,
                state.sim.outdoorTempC,
                door,
                otherRoom,
              )}
            </p>
          </article>
          </section>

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

          {/* Live Energy & Daily Usage */}
          <section className="device-card" aria-label="Energy tracking">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">Energy Usage</h2>
                <p className="device-card__meta">
                  Deterministic live draw and simulated daily total
                </p>
              </div>
              <span className="device-badge">Day {state.energy.dayIndex + 1}</span>
            </div>
            <div className="energy-summary">
              <div className="energy-stat">
                <span className="energy-stat__value">
                  {state.energy.totalWatts.toFixed(1)} W
                </span>
                <span className="energy-stat__label">Live home power</span>
              </div>
              <div className="energy-stat">
                <span className="energy-stat__value">
                  {state.energy.dailyKwh.toFixed(3)} kWh
                </span>
                <span className="energy-stat__label">Simulated today</span>
              </div>
            </div>
            <div className="energy-rooms">
              {state.rooms.map((room) => (
                <span key={room.id} className="energy-room-pill">
                  {room.name}: {(state.energy.roomWatts[room.id] ?? 0).toFixed(1)} W ·{' '}
                  {(state.energy.roomDailyKwh[room.id] ?? 0).toFixed(3)} kWh
                </span>
              ))}
            </div>
          </section>

          {/* Built-in Hysteresis Automation Rules */}
          <section className="device-card" aria-label="Automation rules">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">Smart Rules</h2>
                <p className="device-card__meta">
                  Built-in hysteresis automations with manual-override cooldown
                </p>
              </div>
              <span className="device-badge">Hysteresis</span>
            </div>
            <div className="rules-list">
              {state.rules.map((rule) => {
                const activeRuleOverrides = state.overrides.filter(
                  (o) =>
                    o.ruleId === rule.id &&
                    o.untilSimTimeMin > state.sim.simTimeMin,
                );
                return (
                  <div key={rule.id} className="rule-row">
                    <div className="rule-row__info">
                      <div className="rule-row__title">
                        <span>{rule.name}</span>
                        {activeRuleOverrides.length > 0 && (
                          <span className="device-badge device-badge--override">
                            Override active
                          </span>
                        )}
                      </div>
                      <span className="device-card__meta">{rule.description}</span>
                    </div>
                    <button
                      type="button"
                      className={`toggle-btn rule-toggle-btn ${rule.enabled ? 'toggle-btn--on' : ''}`}
                      aria-pressed={rule.enabled}
                      onClick={() =>
                        void updateRule(rule.id, { enabled: !rule.enabled })
                      }
                    >
                      {rule.enabled ? 'Enabled' : 'Enable'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Activity Log */}
          <section className="device-card" aria-label="Activity log">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">Activity Log</h2>
                <p className="device-card__meta">
                  Rolling history of scenes, rules, and automation actions
                </p>
              </div>
              <span className="device-badge">
                {state.activityLog.length} events
              </span>
            </div>
            {state.activityLog.length === 0 ? (
              <p className="device-card__meta">
                No recent scene or automation events yet.
              </p>
            ) : (
              <ul className="activity-list">
                {state.activityLog.map((entry) => (
                  <li key={entry.id} className="activity-item">
                    <span className="activity-item__time">
                      {formatSimClock(entry.simTimeMin)}
                    </span>
                    <span
                      className={`activity-item__source activity-item__source--${entry.source}`}
                    >
                      {entry.source}
                    </span>
                    <span className="activity-item__text">{entry.summary}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
