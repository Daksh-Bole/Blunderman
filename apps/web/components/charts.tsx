import type { WeaknessReport } from '@/lib/api';
import styles from './charts.module.css';

type Interval = { low: number; high: number };

/** Score as a bar from 0 to 100%, its 95% interval as a whisker, the player's overall score as a tick. */
export function ScoreBar({ score, interval, overall, flagged }: { score: number; interval: Interval; overall: number | null; flagged: boolean }) {
  const w = 160;
  const h = 18;
  const x = (v: number) => Math.max(0, Math.min(1, v)) * w;
  return (
    <svg className={styles.scoreBar} viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <rect x="0" y="6" width={w} height="6" fill="var(--field)" />
      <rect x="0" y="6" width={x(score)} height="6" fill={flagged ? 'var(--blunder)' : 'var(--black)'} />
      <line x1={x(interval.low)} x2={x(interval.high)} y1="9" y2="9" stroke="var(--muted)" strokeWidth="1.5" />
      <line x1={x(interval.low)} x2={x(interval.low)} y1="5" y2="13" stroke="var(--muted)" strokeWidth="1.5" />
      <line x1={x(interval.high)} x2={x(interval.high)} y1="5" y2="13" stroke="var(--muted)" strokeWidth="1.5" />
      {overall !== null && <line x1={x(overall)} x2={x(overall)} y1="0" y2={h} stroke="var(--focus)" strokeWidth="2" />}
    </svg>
  );
}

/** Blunder rate in each clock bucket, with 95% intervals, slowest bucket on the left. */
export function ClockChart({ buckets }: { buckets: WeaknessReport['timeTrouble']['buckets'] }) {
  const width = 640;
  const height = 240;
  const top = 16;
  const bottom = 58;
  const plotHeight = height - top - bottom;
  // A bucket with a handful of moves has a huge, meaningless interval, so it neither sets the scale nor gets a bar.
  const MIN_MOVES = 20;
  const shown = buckets.filter((b) => b.moves >= MIN_MOVES);
  const maxRate = Math.max(0.01, ...shown.map((b) => Math.min(b.interval?.high ?? 0, (b.blunderRate ?? 0) * 2.5)));
  const ceiling = Math.ceil((maxRate * 100) / 0.5) * 0.5 / 100;
  const y = (rate: number) => top + plotHeight * (1 - Math.min(rate, ceiling) / ceiling);
  const slot = width / buckets.length;
  const ticks = [0, ceiling / 2, ceiling];

  return (
    <figure className={styles.figure}>
      <svg viewBox={`0 0 ${width} ${height}`} className={styles.chart} role="img" aria-label="Blunder rate by time left on the clock">
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1="44" x2={width} y1={y(tick)} y2={y(tick)} stroke="var(--rule)" />
            <text x="38" y={y(tick) + 4} textAnchor="end" className={styles.tick}>
              {tick === 0 ? '0' : (tick * 100).toFixed(1)}%
            </text>
          </g>
        ))}
        {buckets.map((bucket, i) => {
          const cx = 44 + slot * i + (slot - 44 / buckets.length) / 2;
          const rate = bucket.blunderRate ?? 0;
          const barWidth = Math.min(64, slot * 0.45);
          // Red only where the blunder rate is clearly above the rate with plenty of time.
          const relaxedRate = buckets[0]?.blunderRate ?? null;
          const low = i > 0 && relaxedRate !== null && bucket.interval !== null && bucket.interval.low > relaxedRate;
          return (
            <g key={bucket.id}>
              {bucket.moves > 0 && bucket.moves < MIN_MOVES && (
                <text x={cx} y={y(0) - 10} textAnchor="middle" className={styles.tick}>
                  Too few moves
                </text>
              )}
              {bucket.moves >= MIN_MOVES && (
                <>
                  <rect x={cx - barWidth / 2} y={y(rate)} width={barWidth} height={y(0) - y(rate)} fill={low ? 'var(--blunder)' : 'var(--black)'} />
                  {bucket.interval && (
                    <g stroke="var(--muted)" strokeWidth="1.5">
                      <line x1={cx} x2={cx} y1={y(bucket.interval.high)} y2={y(bucket.interval.low)} />
                      <line x1={cx - 6} x2={cx + 6} y1={y(bucket.interval.high)} y2={y(bucket.interval.high)} />
                      <line x1={cx - 6} x2={cx + 6} y1={y(bucket.interval.low)} y2={y(bucket.interval.low)} />
                    </g>
                  )}
                </>
              )}
              <text x={cx} y={height - 34} textAnchor="middle" className={styles.axis}>
                {bucket.label}
              </text>
              <text x={cx} y={height - 16} textAnchor="middle" className={styles.tick}>
                {bucket.moves.toLocaleString('en-GB')} moves
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="hint">Share of your moves that were blunders, by the time you had left. The whiskers show the 95% range.</figcaption>
    </figure>
  );
}

/** Blunders per 100 moves in each phase of the game. */
export function PhaseChart({ phases, weakest }: { phases: WeaknessReport['phases']['phases']; weakest: string | null }) {
  const max = Math.max(1, ...phases.map((p) => p.blundersPer100 ?? 0));
  return (
    <div className={styles.phases}>
      {phases.map((phase) => (
        <div key={phase.phase} className={styles.phase}>
          <p className={styles.phaseName}>{phase.phase[0]!.toUpperCase() + phase.phase.slice(1)}</p>
          <div className={styles.phaseTrack} aria-hidden="true">
            <div
              className={styles.phaseBar}
              style={{
                width: `${((phase.blundersPer100 ?? 0) / max) * 100}%`,
                background: phase.phase === weakest ? 'var(--blunder)' : 'var(--black)',
              }}
            />
          </div>
          <p>
            <strong>{phase.blundersPer100 ?? '–'}</strong> blunders per 100 moves
          </p>
          <p className="hint">
            {phase.moves} moves, {phase.accuracy ?? '–'}% accuracy
          </p>
        </div>
      ))}
    </div>
  );
}
