import type { Config } from 'tailwindcss';

/**
 * Cadence design tokens (spec section 2.1). Colors and radii live here and as
 * CSS variables in app/globals.css. There is deliberately no 9999px radius:
 * `rounded-full` resolves to 50% and is only for avatars and dots, never controls.
 */
const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#1A1530', 2: '#3C4150' },
        muted: '#6B7180',
        faint: '#8A8F9C',
        line: { DEFAULT: '#E2E5EC', 2: '#C9CDD6', soft: '#EEF0F3' },
        th: '#F6F7F9',
        side: '#F9FAFB',
        paper: '#FFFFFF',
        hover: '#F5F6F8',
        even: '#FCFCFD',
        link: '#1A73E8',
        drop: '#2F6FEB',
        danger: '#B42318',
        tip: '#1F2430',
        status: {
          'done-bg': '#D7F5A6',
          'done-bd': '#A8DC6B',
          'done-fg': '#254006',
          'due-bg': '#FDE6B8',
          'due-bd': '#E5BC6E',
          'due-fg': '#6B4200',
          'na-bg': '#ECEEF2',
          'na-bd': '#CFD5DF',
          'na-fg': '#475467',
          'redo-bg': '#FDE2DF',
          'redo-bd': '#EBA9A1',
          'redo-fg': '#7A1F14',
          'empty-bd': '#D5D8E0',
          'empty-fg': '#8A8F9C',
        },
      },
      fontFamily: {
        head: ['var(--font-montserrat)', 'var(--font-poppins)', 'Arial', 'sans-serif'],
        body: ['var(--font-poppins)', 'Arial', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        base: ['13px', { lineHeight: '1.45' }],
      },
      width: {
        side: '184px',
        lc: '168px',
        drawer: '452px',
        pilot: '420px',
      },
      height: {
        top: '64px',
      },
      boxShadow: {
        drawer: '-12px 0 30px rgba(26, 21, 48, 0.08)',
        modal: '0 18px 40px rgba(16, 20, 30, 0.18)',
        menu: '0 12px 28px rgba(26, 21, 48, 0.14)',
      },
      transitionDuration: {
        120: '120ms',
        180: '180ms',
      },
    },
    borderRadius: {
      none: '0',
      xs: '2px',
      sm: '4px',
      chip: '5px',
      ib: '5px',
      DEFAULT: '6px',
      control: '6px',
      card: '8px',
      modal: '8px',
      full: '50%',
    },
  },
  plugins: [],
};

export default config;
