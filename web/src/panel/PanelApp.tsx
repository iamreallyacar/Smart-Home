import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  LIGHT_MAX_BRIGHTNESS,
  LIGHT_MIN_BRIGHTNESS,
  SIM_SPEEDS,
  formatSimClock,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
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
): string {
  if (ac.on) {
    const efficiencyNote =
      blind.state === 'closed' ? 'blinds closed (high efficiency)' : 'blinds open (solar load)';
    if (roomTempC > ac.targetTempC) {
      return `Cooling toward ${ac.targetTempC.toFixed(1)}°C · ${efficiencyNote}`;
    }
    if (roomTempC < ac.targetTempC) {
      return `Heating toward ${ac.targetTempC.toFixed(1)}°C · ${efficiencyNote}`;
    }
    return `Holding at ${ac.targetTempC.toFixed(1)}°C · ${efficiencyNote}`;
  }
  const blindNote = blind.state === 'open' ? ' + solar gain' : '';
  return `AC off — drifting toward ${outdoorTempC.toFixed(1)}°C outdoor${blindNote}`;
}

export function PanelApp({ embedded = false }: PanelAppProps = {}) {
  const {
    state,
    history,
    connection,
    error,
    updateDevice,
    updateSim,
    dismissError,
  } = useHomeState();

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
          <h1 className="panel-title">Bedroom Control Panel</h1>
          <p className="panel-subtitle">
            Live smart home controls synced with the backend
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

      {!state || !bedroom || !light || !ac || !blind ? (
        <section className="device-card">
          <p className="thermostat-note">
            {connection === 'disconnected'
              ? 'Unable to reach the smart home backend. Make sure the server is running.'
              : 'Loading bedroom devices...'}
          </p>
        </section>
      ) : (
        <div className="panel-sections">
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

          <section className="device-grid" aria-label="Bedroom devices">
          {/* Room Light (Dimmable) */}
          <article className="device-card">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">{light.label}</h2>
                <p className="device-card__meta">Main ceiling fixture (dimmable)</p>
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
                aria-label="Room light brightness"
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
                  Target range {AC_MIN_TEMP_C}°C–{AC_MAX_TEMP_C}°C
                </p>
              </div>
              <span
                className={`device-badge ${ac.on ? 'device-badge--active' : ''}`}
              >
                {ac.on ? 'On' : 'Off'}
              </span>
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
                aria-label="AC target temperature"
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
              <span
                className={`device-badge ${blind.state === 'open' ? 'device-badge--active' : ''}`}
              >
                {blind.state === 'open' ? 'Open' : 'Closed'}
              </span>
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
                <h2 className="device-card__label">Room Thermostat</h2>
                <p className="device-card__meta">Read-only live sensor</p>
              </div>
              <span className="device-badge">Live</span>
            </div>
            <div className="thermostat-reading" aria-live="polite">
              {bedroom.roomTempC.toFixed(1)}°C
            </div>
            <p className="thermostat-note">
              {describeThermostat(
                bedroom.roomTempC,
                ac,
                blind,
                state.sim.outdoorTempC,
              )}
            </p>
          </article>
          </section>

          {/* Temperature Telemetry Trend Chart */}
          <section className="device-card" aria-label="Temperature trend">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">Temperature Trend</h2>
                <p className="device-card__meta">
                  Bounded history synced live over SSE
                </p>
              </div>
              <span className="device-badge">Telemetry</span>
            </div>
            <TelemetryChart samples={history} />
          </section>
        </div>
      )}
    </main>
  );
}
