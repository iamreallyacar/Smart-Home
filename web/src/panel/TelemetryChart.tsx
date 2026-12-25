import {
  formatSimClock,
  type TelemetrySample,
} from '@smart-home/shared';

export interface TelemetryChartProps {
  samples: TelemetrySample[];
}

const CHART_WIDTH = 640;
const CHART_HEIGHT = 170;
const PAD_LEFT = 42;
const PAD_RIGHT = 14;
const PAD_TOP = 14;
const PAD_BOTTOM = 28;

export function TelemetryChart({ samples }: TelemetryChartProps) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return (
      <p className="thermostat-note">
        Waiting for temperature telemetry samples...
      </p>
    );
  }

  const innerW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
  const innerH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const allTemps = samples.flatMap((s) => [s.roomTempC, s.outdoorTempC]);
  const rawMin = Math.min(...allTemps);
  const rawMax = Math.max(...allTemps);
  const minTemp = Math.floor(rawMin - 1);
  const maxTemp = Math.ceil(rawMax + 1);
  const tempSpan = Math.max(2, maxTemp - minTemp);

  const firstTs = samples[0]!.simTimestamp;
  const lastTs = samples[samples.length - 1]!.simTimestamp;
  const tsSpan = Math.max(1, lastTs - firstTs);

  const toX = (ts: number) =>
    samples.length === 1
      ? PAD_LEFT + innerW / 2
      : PAD_LEFT + ((ts - firstTs) / tsSpan) * innerW;

  const toY = (temp: number) =>
    PAD_TOP + (1 - (temp - minTemp) / tempSpan) * innerH;

  const roomPoints = samples
    .map((s) => `${toX(s.simTimestamp).toFixed(1)},${toY(s.roomTempC).toFixed(1)}`)
    .join(' ');

  const outdoorPoints = samples
    .map((s) => `${toX(s.simTimestamp).toFixed(1)},${toY(s.outdoorTempC).toFixed(1)}`)
    .join(' ');

  const latest = samples[samples.length - 1]!;
  const midTemp = minTemp + tempSpan / 2;

  return (
    <div className="chart-wrap">
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="telemetry-svg"
        role="img"
        aria-label="Room and outdoor temperature trend chart"
      >
        {/* Horizontal grid lines */}
        {[minTemp, midTemp, maxTemp].map((t) => {
          const y = toY(t);
          return (
            <g key={t}>
              <line
                x1={PAD_LEFT}
                y1={y}
                x2={CHART_WIDTH - PAD_RIGHT}
                y2={y}
                className="chart-grid-line"
              />
              <text
                x={PAD_LEFT - 6}
                y={y + 4}
                textAnchor="end"
                className="chart-axis-text"
              >
                {t.toFixed(0)}°
              </text>
            </g>
          );
        })}

        {/* X-axis labels */}
        <text
          x={PAD_LEFT}
          y={CHART_HEIGHT - 8}
          textAnchor="start"
          className="chart-axis-text"
        >
          {formatSimClock(firstTs)}
        </text>
        {samples.length > 1 && (
          <text
            x={CHART_WIDTH - PAD_RIGHT}
            y={CHART_HEIGHT - 8}
            textAnchor="end"
            className="chart-axis-text"
          >
            {formatSimClock(lastTs)}
          </text>
        )}

        {/* Outdoor temperature line */}
        {samples.length > 1 && (
          <polyline
            fill="none"
            points={outdoorPoints}
            className="chart-line chart-line--outdoor"
          />
        )}

        {/* Room temperature line */}
        {samples.length > 1 && (
          <polyline
            fill="none"
            points={roomPoints}
            className="chart-line chart-line--room"
          />
        )}

        {/* Latest data points */}
        <circle
          cx={toX(latest.simTimestamp)}
          cy={toY(latest.outdoorTempC)}
          r={3.5}
          className="chart-dot chart-dot--outdoor"
        />
        <circle
          cx={toX(latest.simTimestamp)}
          cy={toY(latest.roomTempC)}
          r={4}
          className="chart-dot chart-dot--room"
        />
      </svg>

      <div className="chart-legend">
        <span className="chart-legend__item">
          <span className="chart-swatch chart-swatch--room" />
          Room {latest.roomTempC.toFixed(1)}°C
        </span>
        <span className="chart-legend__item">
          <span className="chart-swatch chart-swatch--outdoor" />
          Outdoor {latest.outdoorTempC.toFixed(1)}°C
        </span>
        <span className="chart-legend__meta">
          {samples.length} sample{samples.length === 1 ? '' : 's'}
        </span>
      </div>
    </div>
  );
}
