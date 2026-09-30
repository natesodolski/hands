export const colors = {
  background: '#F5F8F6',
  surface: '#FFFFFF',
  surfaceSoft: '#EDF5F2',
  primary: '#205E63',
  primaryPressed: '#17484D',
  primarySoft: '#DCECE9',
  sage: '#E8F0E9',
  text: '#203236',
  muted: '#516368',
  border: '#C9D8D4',
  error: '#9B302C',
  errorSoft: '#FFF0ED',
  success: '#2C6651',
  successSoft: '#E7F3EC',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 40,
} as const;

export const radius = { sm: 10, md: 16, lg: 22 } as const;

export const type = {
  hero: { fontSize: 30, lineHeight: 38, fontWeight: '700' as const },
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700' as const },
  heading: { fontSize: 19, lineHeight: 27, fontWeight: '700' as const },
  body: { fontSize: 16, lineHeight: 24 },
  label: { fontSize: 15, lineHeight: 22, fontWeight: '600' as const },
  small: { fontSize: 14, lineHeight: 21 },
} as const;
