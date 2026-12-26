import {
  BUILT_IN_SCENES,
  formatSimClock,
  type ActivityLogEntry,
  type AutomationRule,
  type DeviceOverride,
  type RuleId,
  type RulePatch,
  type SceneId,
} from '@smart-home/shared';

export function QuickScenesCard({
  onApplyScene,
}: {
  onApplyScene: (sceneId: SceneId) => Promise<void>;
}) {
  return (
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
            onClick={() => void onApplyScene(scene.id)}
          >
            <span className="scene-btn__name">{scene.name}</span>
            <span className="scene-btn__desc">{scene.description}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function SmartRulesCard({
  rules,
  overrides,
  simTimeMin,
  onUpdateRule,
}: {
  rules: readonly AutomationRule[];
  overrides: readonly DeviceOverride[];
  simTimeMin: number;
  onUpdateRule: (ruleId: RuleId, patch: RulePatch) => Promise<void>;
}) {
  return (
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
        {rules.map((rule) => {
          const activeRuleOverrides = overrides.filter(
            (o) => o.ruleId === rule.id && o.untilSimTimeMin > simTimeMin,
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
                  void onUpdateRule(rule.id, { enabled: !rule.enabled })
                }
              >
                {rule.enabled ? 'Enabled' : 'Enable'}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ActivityLogCard({
  activityLog,
}: {
  activityLog: readonly ActivityLogEntry[];
}) {
  return (
    <section className="device-card" aria-label="Activity log">
      <div className="device-card__top">
        <div>
          <h2 className="device-card__label">Activity Log</h2>
          <p className="device-card__meta">
            Rolling history of scenes, rules, and automation actions
          </p>
        </div>
        <span className="device-badge">{activityLog.length} events</span>
      </div>
      {activityLog.length === 0 ? (
        <p className="device-card__meta">
          No recent scene or automation events yet.
        </p>
      ) : (
        <ul className="activity-list">
          {activityLog.map((entry) => (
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
  );
}
