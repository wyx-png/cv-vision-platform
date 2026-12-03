/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef7f5',
          100: '#d5ece7',
          200: '#aed9d0',
          300: '#7dbeb2',
          400: '#4f9e90',
          500: '#2f7d6b',
          600: '#256858',
          700: '#205548',
          800: '#1d453c',
          900: '#1a3a34',
        },
        paper: '#fbfaf6',
        ink: '#2e2a24',
      },
      borderRadius: {
        card: '9px',
      },
      boxShadow: {
        card: '0 1px 2px rgba(48,44,30,.045)',
        cardHover: '0 4px 14px rgba(48,44,30,.10)',
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
}
