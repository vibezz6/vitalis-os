'use client';

/** Zero-dependency custom inline SVG sparkline for workout progressive overload / volume trends. */
export function VolumeSparkline({
  values,
  width = 112,
  height = 28,
}: {
  values: readonly number[];
  width?: number;
  height?: number;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 3;

  const coords = values.map((v, idx) => {
    const x = pad + (idx / (values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return { x, y, v };
  });

  const polyline = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const prPoint = coords.reduce((best, cur) => (cur.v >= best.v ? cur : best), coords[0]);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
      role="img"
      aria-label={`Volume progression across ${values.length} sessions`}
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.65"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polyline}
      />
      <circle cx={prPoint.x} cy={prPoint.y} r="2.5" className="fill-recovery-green" />
    </svg>
  );
}
