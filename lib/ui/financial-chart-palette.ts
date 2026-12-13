// Stable series accents from the original SIG Activa Preview and existing OI/EXP chart.
// Do not use these positions for signs: position-based colors identify series/categories.
export type ChartTheme = 'light' | 'dark';

const categorical = {
  light: ['#2563eb', '#059669', '#7c3aed', '#d97706', '#0d9488', '#4f46e5'],
  dark: ['#60a5fa', '#34d399', '#a78bfa', '#fbbf24', '#2dd4bf', '#818cf8'],
} as const;

const signed = {
  light: { negative: '#dc2626', positive: '#059669', neutral: '#64748b' },
  dark: { negative: '#f87171', positive: '#34d399', neutral: '#94a3b8' },
} as const;

export function chartSeriesColors(theme: ChartTheme = 'light'): readonly string[] {
  return categorical[theme];
}

export function signedChartColor(value: number | null | undefined, theme: ChartTheme = 'light'): string {
  if (value == null || !Number.isFinite(value) || value === 0) return signed[theme].neutral;
  return value < 0 ? signed[theme].negative : signed[theme].positive;
}
