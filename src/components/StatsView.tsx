import { useMemo } from 'react';
import { computeRetentionAnalytics } from '@/core/analytics';
import type { Flashcard, FsrsConfig, ReviewLog } from '@/core/types';

export interface StatsViewProps {
  readonly cards: readonly Flashcard[];
  readonly reviewLogs: readonly ReviewLog[];
  readonly fsrsConfig: FsrsConfig;
  readonly onUpdateDesiredRetention: (desiredRetention: number) => void;
}

const HEATMAP_FILLS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'rgba(148, 163, 184, 0.18)',
  1: '#bae6fd',
  2: '#38bdf8',
  3: '#0ea5e9',
  4: '#2563eb',
};

export function StatsView({
  cards,
  reviewLogs,
  fsrsConfig,
  onUpdateDesiredRetention,
}: StatsViewProps) {
  const stats = useMemo(
    () => computeRetentionAnalytics(cards, reviewLogs),
    [cards, reviewLogs],
  );

  const maxFutureDue = Math.max(1, ...stats.futureDue.map((b) => b.total));
  const maxIntervalCount = Math.max(1, ...stats.intervalDistribution.map((b) => b.count));

  const totalRatings =
    stats.ratingCounts[1] +
    stats.ratingCounts[2] +
    stats.ratingCounts[3] +
    stats.ratingCounts[4];

  const ringRadius = 42;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringDashOffset =
    ringCirc * (1 - Math.min(100, Math.max(0, stats.trueRetentionPct)) / 100);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      {/* Header + FSRS Desired Retention Slider */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold tracking-tight">Retention Analytics &amp; FSRS Telemetry</h1>
          <p className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
            Computed locally from your FSRS card states and review logs.
          </p>
        </div>

        <div className="anki-surface-flat flex items-center gap-3 rounded-xl px-4 py-2.5">
          <label htmlFor="fsrs-retention-slider" className="text-xs font-semibold">
            Target Retention
          </label>
          <input
            id="fsrs-retention-slider"
            type="range"
            min={0.8}
            max={0.97}
            step={0.01}
            value={fsrsConfig.desiredRetention}
            onChange={(e) => onUpdateDesiredRetention(Number(e.target.value))}
            className="h-1.5 w-28 accent-sky-500"
          />
          <span className="w-10 text-right font-mono text-xs font-bold text-sky-600 dark:text-sky-400">
            {Math.round(fsrsConfig.desiredRetention * 100)}%
          </span>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'True Retention', value: `${stats.trueRetentionPct.toFixed(1)}%`, accent: true },
          { label: 'Total Reviews', value: String(stats.totalReviews) },
          { label: 'Streak', value: `${stats.currentStreakDays}d` },
          { label: 'Avg Stability', value: `${stats.avgStabilityDays.toFixed(1)}d` },
          { label: 'Avg Difficulty', value: `${stats.avgDifficulty.toFixed(1)} / 10` },
          { label: 'Mature Cards', value: String(stats.matureCards) },
        ].map((kpi) => (
          <div key={kpi.label} className="anki-surface-flat rounded-xl p-3.5">
            <div className="text-[11px] font-medium" style={{ color: 'var(--anki-text-soft)' }}>
              {kpi.label}
            </div>
            <div
              className={`mt-1 text-xl font-bold tabular-nums ${
                kpi.accent ? 'text-sky-600 dark:text-sky-400' : ''
              }`}
            >
              {kpi.value}
            </div>
          </div>
        ))}
      </section>

      {/* Review Heatmap SVG */}
      <section className="anki-surface rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">Review Heatmap (Last 16 Weeks)</h2>
            <p className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
              Current streak: {stats.currentStreakDays} days · Longest streak: {stats.longestStreakDays} days
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--anki-text-soft)' }}>
            <span>Less</span>
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span
                key={lvl}
                className="inline-block h-3 w-3 rounded-[3px]"
                style={{ backgroundColor: HEATMAP_FILLS[lvl] }}
              />
            ))}
            <span>More</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <svg
            viewBox="0 0 340 132"
            className="h-auto w-full max-w-2xl"
            role="img"
            aria-label="16-week review activity heatmap"
          >
            {stats.heatmap.map((cell) => {
              const x = 14 + cell.weekIndex * 20;
              const y = 8 + cell.dayOfWeek * 17;
              return (
                <rect
                  key={cell.dateKey}
                  x={x}
                  y={y}
                  width={14}
                  height={14}
                  rx={3}
                  fill={HEATMAP_FILLS[cell.level]}
                >
                  <title>{`${cell.dateKey}: ${cell.count} reviews`}</title>
                </rect>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Forecast + True Retention & Interval Distribution */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Future Due Forecast Bar Chart SVG */}
        <section className="anki-surface rounded-2xl p-5 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold">Future Due Forecast (14 Days)</h2>
              <p className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
                Scheduled Review &amp; Learning workload
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px]">
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" />
                Review
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />
                Learning
              </span>
            </div>
          </div>

          <svg
            viewBox="0 0 420 175"
            className="h-auto w-full"
            role="img"
            aria-label="14-day future due forecast bar chart"
          >
            {[0, 0.5, 1].map((t) => {
              const y = 140 - t * 116;
              return (
                <line
                  key={t}
                  x1={24}
                  y1={y}
                  x2={410}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity={0.1}
                  strokeDasharray="3 3"
                />
              );
            })}

            {stats.futureDue.map((bucket, idx) => {
              const x = 28 + idx * 27;
              const reviewH = (bucket.reviewCount / maxFutureDue) * 116;
              const learnH = (bucket.learningCount / maxFutureDue) * 116;
              const reviewY = 140 - reviewH;
              const learnY = reviewY - learnH;
              return (
                <g key={bucket.label}>
                  {bucket.reviewCount > 0 && (
                    <rect
                      x={x}
                      y={reviewY}
                      width={18}
                      height={reviewH}
                      rx={3}
                      fill="#0ea5e9"
                    >
                      <title>{`${bucket.label}: ${bucket.reviewCount} review due`}</title>
                    </rect>
                  )}
                  {bucket.learningCount > 0 && (
                    <rect
                      x={x}
                      y={learnY}
                      width={18}
                      height={learnH}
                      rx={3}
                      fill="#fbbf24"
                    >
                      <title>{`${bucket.label}: ${bucket.learningCount} learning due`}</title>
                    </rect>
                  )}
                  {idx % 2 === 0 && (
                    <text
                      x={x + 9}
                      y={158}
                      textAnchor="middle"
                      fontSize={9}
                      fill="currentColor"
                      opacity={0.65}
                    >
                      {bucket.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </section>

        {/* True Retention Ring & Answer Rating Breakdown */}
        <section className="anki-surface rounded-2xl p-5 lg:col-span-5">
          <h2 className="text-sm font-bold">True Retention &amp; Answer Buttons</h2>
          <p className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
            Pass rate on graduated Review cards
          </p>

          <div className="mt-4 flex items-center gap-5">
            <svg viewBox="0 0 110 110" className="h-28 w-28 shrink-0" role="img" aria-label="True retention percentage ring">
              <circle
                cx={55}
                cy={55}
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeOpacity={0.12}
                strokeWidth={10}
              />
              <circle
                cx={55}
                cy={55}
                r={ringRadius}
                fill="none"
                stroke="#0ea5e9"
                strokeWidth={10}
                strokeLinecap="round"
                strokeDasharray={ringCirc}
                strokeDashoffset={ringDashOffset}
                transform="rotate(-90 55 55)"
              />
              <text
                x={55}
                y={58}
                textAnchor="middle"
                fontSize={16}
                fontWeight={700}
                fill="currentColor"
              >
                {stats.trueRetentionPct.toFixed(0)}%
              </text>
            </svg>

            <div className="flex-1 space-y-2 text-xs">
              {(
                [
                  { rating: 1 as const, label: 'Again', color: '#f43f5e' },
                  { rating: 2 as const, label: 'Hard', color: '#f59e0b' },
                  { rating: 3 as const, label: 'Good', color: '#10b981' },
                  { rating: 4 as const, label: 'Easy', color: '#0ea5e9' },
                ] as const
              ).map((row) => {
                const count = stats.ratingCounts[row.rating];
                const pct = totalRatings > 0 ? Math.round((count / totalRatings) * 100) : 0;
                return (
                  <div key={row.label} className="space-y-0.5">
                    <div className="flex justify-between font-medium">
                      <span>{row.label}</span>
                      <span className="tabular-nums opacity-75">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-500/15">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: row.color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* Interval Distribution SVG */}
      <section className="anki-surface rounded-2xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold">Interval Distribution</h2>
            <p className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
              Active cards grouped by current FSRS scheduled interval
            </p>
          </div>
          <span className="text-xs" style={{ color: 'var(--anki-text-soft)' }}>
            Avg Retrievability: <strong>{stats.avgRetrievabilityPct.toFixed(1)}%</strong>
          </span>
        </div>

        <svg
          viewBox="0 0 560 155"
          className="h-auto w-full"
          role="img"
          aria-label="Interval distribution bar chart"
        >
          {stats.intervalDistribution.map((bucket, idx) => {
            const barWidth = 54;
            const gap = 22;
            const x = 24 + idx * (barWidth + gap);
            const h = (bucket.count / maxIntervalCount) * 102;
            const y = 122 - h;
            return (
              <g key={bucket.label}>
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={Math.max(bucket.count > 0 ? 4 : 0, h)}
                  rx={6}
                  fill={idx <= 1 ? '#38bdf8' : '#2563eb'}
                  fillOpacity={idx <= 1 ? 0.85 : 0.9}
                />
                <text
                  x={x + barWidth / 2}
                  y={y - 6}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill="currentColor"
                >
                  {bucket.count}
                </text>
                <text
                  x={x + barWidth / 2}
                  y={142}
                  textAnchor="middle"
                  fontSize={11}
                  fill="currentColor"
                  opacity={0.7}
                >
                  {bucket.label}
                </text>
              </g>
            );
          })}
        </svg>
      </section>
    </div>
  );
}
