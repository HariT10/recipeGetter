export const colors = {
  canvas: '#FAF9F6',
  primary: '#285943',
  secondary: '#E4EEE6',
  accent: '#E98B48',
  surface: '#FFFFFF',
  ink: '#222222',
  muted: '#56635B',
  divider: '#DDE3DC',
  outline: '#89998F',
  danger: '#A43129',
} as const;

export const spacing = {
  tiny: 4,
  small: 8,
  compact: 12,
  medium: 16,
  page: 16,
  large: 18,
  section: 32,
  roomy: 48,
} as const;

export const radius = { control: 12, card: 16, pill: 100 } as const;
export const sizes = { thumbnail: 58, touch: 48, button: 54, icon: 22, maxWidth: 680 } as const;

export const typography = {
  heading: { fontSize: 27, fontWeight: '700', letterSpacing: -0.8 },
  title: { fontSize: 21, fontWeight: '700', letterSpacing: -0.3 },
  card: { fontSize: 17, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 25 },
  input: { fontSize: 17 },
  label: { fontSize: 16, fontWeight: '600' },
  note: { fontSize: 14, lineHeight: 20 },
  chip: { fontSize: 15, fontWeight: '600' },
  tab: { fontSize: 12, fontWeight: '600' },
} as const;

export const cardShadow = {
  shadowColor: colors.ink, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.045,
  shadowRadius: 5, elevation: 1,
};

export function categoryColor(category?: string) {
  switch (category) {
    case 'Base': return '#FFF1CC';
    case 'Meat Dish': return '#FDE2DC';
    case 'Veggie Dish': return colors.secondary;
    case 'Accompaniments': return '#EDE6FA';
    default: return colors.canvas;
  }
}
