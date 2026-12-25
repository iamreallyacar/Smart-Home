import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  DEFAULT_AMBIENT_TEMP_C,
  type HomeState,
} from '@smart-home/shared';
import { useHomeState } from '../api/useHomeState';
import './panel.css';

export interface PanelAppProps {
  embedded?: boolean;
}

function describeThermostat(state: HomeState): string {
  if (state.acOn) {
    if (state.roomTempC > state.acTargetTempC) {
      return `Cooling toward ${state.acTargetTempC.toFixed(1)}°C`;
    }
    if (state.roomTempC < state.acTargetTempC) {
      return `Heating toward ${state.acTargetTempC.toFixed(1)}°C`;
    }
    return `Holding at ${state.acTargetTempC.toFixed(1)}°C`;
  }
  if (state.roomTempC !== DEFAULT_AMBIENT_TEMP_C) {
    return `AC off — drifting toward ${DEFAULT_AMBIENT_TEMP_C.toFixed(1)}°C ambient`;
  }
  return `AC off — at ${DEFAULT_AMBIENT_TEMP_C.toFixed(1)}°C ambient`;
}

export function PanelApp({ embedded = false }: PanelAppProps = {}) {
  const { state, connection, error, updateState, dismissError } = useHomeState();

  const adjustTargetTemp = (delta: number) => {
    if (!state) return;
    const next = Math.min(
      AC_MAX_TEMP_C,
      Math.max(AC_MIN_TEMP_C, Math.round((state.acTargetTempC + delta) * 2) / 2),
    );
    if (next !== state.acTargetTempC) {
      void updateState({ acTargetTempC: next });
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

      {!state ? (
        <section className="device-card">
          <p className="thermostat-note">
            {connection === 'disconnected'
              ? 'Unable to reach the smart home backend. Make sure the server is running.'
              : 'Loading bedroom devices...'}
          </p>
        </section>
      ) : (
        <section className="device-grid" aria-label="Bedroom devices">
          {/* Room Light */}
          <article className="device-card">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">Room Light</h2>
                <p className="device-card__meta">Main ceiling fixture</p>
              </div>
              <span
                className={`device-badge ${state.lightOn ? 'device-badge--warm' : ''}`}
              >
                {state.lightOn ? 'On' : 'Off'}
              </span>
            </div>
            <button
              type="button"
              className={`toggle-btn ${state.lightOn ? 'toggle-btn--on' : ''}`}
              onClick={() => void updateState({ lightOn: !state.lightOn })}
            >
              {state.lightOn ? 'Turn Light Off' : 'Turn Light On'}
            </button>
          </article>

          {/* Air Conditioner */}
          <article className="device-card">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">Air Conditioner</h2>
                <p className="device-card__meta">
                  Target range {AC_MIN_TEMP_C}°C–{AC_MAX_TEMP_C}°C
                </p>
              </div>
              <span
                className={`device-badge ${state.acOn ? 'device-badge--active' : ''}`}
              >
                {state.acOn ? 'On' : 'Off'}
              </span>
            </div>

            <button
              type="button"
              className={`toggle-btn ${state.acOn ? 'toggle-btn--on' : ''}`}
              onClick={() => void updateState({ acOn: !state.acOn })}
            >
              {state.acOn ? 'Turn AC Off' : 'Turn AC On'}
            </button>

            <div className="temp-controls">
              <div className="temp-controls__row">
                <span className="device-card__meta">Target Temperature</span>
                <span className="temp-value">
                  {state.acTargetTempC.toFixed(1)}°C
                </span>
                <div className="step-buttons">
                  <button
                    type="button"
                    className="step-btn"
                    aria-label="Decrease target temperature"
                    disabled={state.acTargetTempC <= AC_MIN_TEMP_C}
                    onClick={() => adjustTargetTemp(-0.5)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="step-btn"
                    aria-label="Increase target temperature"
                    disabled={state.acTargetTempC >= AC_MAX_TEMP_C}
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
                value={state.acTargetTempC}
                onChange={(e) =>
                  void updateState({ acTargetTempC: Number(e.target.value) })
                }
              />
            </div>
          </article>

          {/* Blind */}
          <article className="device-card">
            <div className="device-card__top">
              <div>
                <h2 className="device-card__label">Window Blind</h2>
                <p className="device-card__meta">Binary open / closed</p>
              </div>
              <span
                className={`device-badge ${state.blindState === 'open' ? 'device-badge--active' : ''}`}
              >
                {state.blindState === 'open' ? 'Open' : 'Closed'}
              </span>
            </div>
            <button
              type="button"
              className={`toggle-btn ${state.blindState === 'open' ? 'toggle-btn--on' : ''}`}
              onClick={() =>
                void updateState({
                  blindState: state.blindState === 'open' ? 'closed' : 'open',
                })
              }
            >
              {state.blindState === 'open' ? 'Close Blind' : 'Open Blind'}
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
              {state.roomTempC.toFixed(1)}°C
            </div>
            <p className="thermostat-note">{describeThermostat(state)}</p>
          </article>
        </section>
      )}
    </main>
  );
}
