const tag = {
  display: 'inline-block',
  fontSize: 12,
  fontWeight: 600,
  padding: '2px 8px',
  borderRadius: 999,
  whiteSpace: 'nowrap',
} as const;

export function ConflictTag({
  count,
  testId,
  title,
}: {
  count: number;
  testId?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      style={{ ...tag, background: '#FDEBD9', color: '#7A3A00' }}
      data-testid={testId}
    >
      ⚠ {count} {count === 1 ? 'conflict' : 'conflicts'}
    </span>
  );
}

const BAND = {
  green: { bg: '#DFF6DD', fg: '#0E700E', label: 'Green' },
  yellow: { bg: '#FFF4CE', fg: '#7A5A00', label: 'Yellow' },
  red: { bg: '#FDE7E9', fg: '#A4262C', label: 'Red' },
  na: { bg: '#EDEBE9', fg: '#605E5C', label: 'No source' },
} as const;

/** Green, yellow, red, or grey for "no source". Colour is never the only signal: the label is always shown. */
export function BandChip({
  band,
  score,
  testId,
}: {
  band: keyof typeof BAND;
  score?: number;
  testId?: string;
}) {
  const b = BAND[band];
  return (
    <span style={{ ...tag, background: b.bg, color: b.fg }} data-testid={testId}>
      {b.label}
      {score !== undefined && band !== 'na' ? ` ${Math.round(score * 100)}%` : ''}
    </span>
  );
}
