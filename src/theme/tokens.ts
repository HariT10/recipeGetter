export const colors = {
  canvas: '#FCFAF5',
  surface: '#FFFFFF',
  ink: '#20382D',
  muted: '#58665E',
  accent: '#196447',
  accentSoft: '#E3F0E4',
  divider: '#DFE5DD',
} as const;

export const spacing = {
  small: 8,
  medium: 16,
  large: 24,
} as const;

export const typography = {
  heading: { fontSize: 32, fontWeight: '700' },
  body: { fontSize: 17, lineHeight: 25 },
  tab: { fontSize: 12, fontWeight: '600' },
} as const;
