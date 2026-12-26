/** Colors of the site's own dialogs, per host color scheme. */
interface DialogPalette {
  overlay: string;
  surface: string;
  control: string;
  border: string;
  text: string;
  heading: string;
  label: string;
  muted: string;
  secondary: string;
  primary: string;
  primaryBorder: string;
  danger: string;
}

export const DIALOG_PALETTES: Record<'light' | 'dark', DialogPalette> = {
  light: {
    overlay: 'rgba(0, 0, 0, 0.5)',
    surface: '#FFFDF7',
    control: '#ffffff',
    border: '#c9b98a',
    text: '#4a3c1f',
    heading: '#2d2310',
    label: '#5a4a2a',
    muted: '#6f6044',
    secondary: '#E8DFC6',
    primary: '#8B6914',
    primaryBorder: '#7a5c10',
    danger: '#c53030',
  },
  dark: {
    overlay: 'rgba(2, 6, 23, 0.72)',
    surface: '#111827',
    control: '#0f172a',
    border: '#475569',
    text: '#e5e7eb',
    heading: '#f8fafc',
    label: '#cbd5e1',
    muted: '#94a3b8',
    secondary: '#1e293b',
    primary: '#8B6914',
    primaryBorder: '#d1a73b',
    danger: '#fca5a5',
  },
};
