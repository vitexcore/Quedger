/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          // Scale anchored to the Quedger logo green (#2d8a3e)
          50:  '#f0fdf4',
          100: '#dcfce7',
          200: '#bbf7d0',
          300: '#6ee37b',
          400: '#34d058',
          500: '#2d8a3e',
          600: '#226b30',
          700: '#1a5225',
          800: '#143d1c',
          900: '#0d2a13',
          950: '#071507',
        },
        surface: {
          DEFAULT: '#ffffff',
          subtle:  '#f8fafc',
          raised:  '#f1f5f9',
        },
        border: {
          DEFAULT: '#e2e8f0',
          strong:  '#cbd5e1',
        },
        status: {
          pending:   '#f59e0b',
          confirmed: '#10b981',
          failed:    '#ef4444',
          cancelled: '#6b7280',
          expired:   '#94a3b8',
        },
        // Sidebar-specific tokens — light sidebar per Figma redesign
        nav: {
          bg:          '#ffffff',
          'bg-dark':   '#0f172a',
          text:        '#475569',
          'text-dark': '#94a3b8',
          'active-bg': '#f0fdf4',
          'active-bg-dark': '#14301e',
          'active-text': '#226b30',
          'active-text-dark': '#34d058',
          'hover-bg':  '#f8fafc',
          'hover-bg-dark': '#1e293b',
          border:      '#e2e8f0',
          'border-dark': '#1e293b',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.625rem', { lineHeight: '1rem' }],
      },
      spacing: {
        // Consistent control heights
        'ctrl-sm': '2rem',    // 32px — compact controls
        'ctrl-md': '2.25rem', // 36px — standard controls
        'ctrl-lg': '2.5rem',  // 40px — large controls
        // Sidebar dimensions
        'sidebar': '15rem',   // 240px fixed sidebar width
        'topbar':  '3.5rem',  // 56px topbar height
      },
      boxShadow: {
        card:       '0 1px 3px 0 rgb(0 0 0 / 0.07), 0 1px 2px -1px rgb(0 0 0 / 0.07)',
        'card-hover': '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
        sidebar:    '1px 0 0 0 #e2e8f0',
        'sidebar-dark': '1px 0 0 0 #1e293b',
      },
      borderRadius: {
        card: '0.75rem',
        ctrl: '0.5rem',   // 8px — inputs, buttons
      },
    },
  },
  plugins: [],
};
