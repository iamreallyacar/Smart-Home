import type { EnergyState, RoomState } from '@smart-home/shared';

export interface EnergyCardProps {
  energy: EnergyState;
  rooms: readonly RoomState[];
}

export function EnergyCard({ energy, rooms }: EnergyCardProps) {
  return (
    <section className="device-card" aria-label="Energy tracking">
      <div className="device-card__top">
        <div>
          <h2 className="device-card__label">Energy Usage</h2>
          <p className="device-card__meta">
            Deterministic live draw and simulated daily total
          </p>
        </div>
        <span className="device-badge">Day {energy.dayIndex + 1}</span>
      </div>
      <div className="energy-summary">
        <div className="energy-stat">
          <span className="energy-stat__value">
            {energy.totalWatts.toFixed(1)} W
          </span>
          <span className="energy-stat__label">Live home power</span>
        </div>
        <div className="energy-stat">
          <span className="energy-stat__value">
            {energy.dailyKwh.toFixed(3)} kWh
          </span>
          <span className="energy-stat__label">Simulated today</span>
        </div>
      </div>
      <div className="energy-rooms">
        {rooms.map((room) => (
          <span key={room.id} className="energy-room-pill">
            {room.name}: {(energy.roomWatts[room.id] ?? 0).toFixed(1)} W ·{' '}
            {(energy.roomDailyKwh[room.id] ?? 0).toFixed(3)} kWh
          </span>
        ))}
      </div>
    </section>
  );
}
