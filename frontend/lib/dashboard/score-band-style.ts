import { scoreBandLabel } from '@/lib/dashboard/team-lead-metrics';

/**
 * Filled score badges. Excellent is a soft emerald, slightly deeper than Good's
 * pale green, with dark text. Border colours show only where a border width already exists.
 */
export const SCORE_BAND_BADGE_CLASS = {
  Excellent: 'bg-emerald-200 text-emerald-800 border-emerald-300',
  Good: 'bg-green-100 text-green-800 border-green-300',
  Fair: 'bg-yellow-100 text-yellow-800 border-yellow-300',
  Poor: 'bg-red-100 text-red-800 border-red-300',
} as const;

export const MISSING_SCORE_CLASS = 'bg-gray-100 text-gray-600 border-gray-300';

/** Foreground only, for a score drawn on an existing non-score background. */
const SCORE_BAND_TEXT_CLASS = {
  Excellent: 'text-emerald-800',
  Good: 'text-green-800',
  Fair: 'text-yellow-800',
  Poor: 'text-red-800',
} as const;

function bandName(score: number): keyof typeof SCORE_BAND_BADGE_CLASS | null {
  const band = scoreBandLabel(score);
  if (band === 'Excellent' || band === 'Good' || band === 'Fair' || band === 'Poor') return band;
  return null;
}

export function scoreBandBadgeClass(score: number): string {
  const band = bandName(score);
  return band ? SCORE_BAND_BADGE_CLASS[band] : MISSING_SCORE_CLASS;
}

export function scoreBandTextClass(score: number): string {
  const band = bandName(score);
  return band ? SCORE_BAND_TEXT_CLASS[band] : 'text-gray-600';
}
