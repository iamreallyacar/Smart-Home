import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  LIGHT_MAX_BRIGHTNESS,
  LIGHT_MIN_BRIGHTNESS,
  computeDeviceWatts,
  type AcDevice,
  type BlindDevice,
  type DevicePatch,
  type DimmableLightDevice,
  type DoorSensorDevice,
  type RoomState,
} from '@smart-home/shared';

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
      blind.state === 'closed'
        ? 'blinds closed (high efficiency)'
        : 'blinds open (solar load)';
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

export interface RoomDeviceGridProps {
  activeRoom: RoomState;
  otherRoom: RoomState | undefined;
  light: DimmableLightDevice;
  ac: AcDevice;
  blind: BlindDevice;
  door: DoorSensorDevice | undefined;
  outdoorTempC: number;
  acOverrideMin: number | null;
  blindOverrideMin: number | null;
  onUpdateDevice: (deviceId: string, patch: DevicePatch) => Promise<void>;
}

export function RoomDeviceGrid({
  activeRoom,
  otherRoom,
  light,
  ac,
  blind,
  door,
  outdoorTempC,
  acOverrideMin,
  blindOverrideMin,
  onUpdateDevice,
}: RoomDeviceGridProps) {
  const lightWatts = computeDeviceWatts(light);
  const acWatts = computeDeviceWatts(ac);

  const adjustTargetTemp = (delta: number) => {
    const next = Math.min(
      AC_MAX_TEMP_C,
      Math.max(AC_MIN_TEMP_C, Math.round((ac.targetTempC + delta) * 2) / 2),
    );
    if (next !== ac.targetTempC) {
      void onUpdateDevice(ac.id, { targetTempC: next });
    }
  };

  return (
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
          onClick={() => void onUpdateDevice(light.id, { on: !light.on })}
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
              void onUpdateDevice(light.id, {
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
          onClick={() => void onUpdateDevice(ac.id, { on: !ac.on })}
        >
          {ac.on ? 'Turn AC Off' : 'Turn AC On'}
        </button>

        <div className="temp-controls">
          <div className="temp-controls__row">
            <span className="device-card__meta">Target Temperature</span>
            <span className="temp-value">{ac.targetTempC.toFixed(1)}°C</span>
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
              void onUpdateDevice(ac.id, {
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
            void onUpdateDevice(blind.id, {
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
            outdoorTempC,
            door,
            otherRoom,
          )}
        </p>
      </article>
    </section>
  );
}
