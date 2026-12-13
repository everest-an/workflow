/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          // WorkFlow — monochrome scale (no hue, black-first UI)
          50:  '#fafafa',
          100: '#f4f4f5',
          200: '#e4e4e7',
          300: '#d4d4d8',
          400: '#a1a1aa',
          500: '#52525b', // primary action surface (white text)
          600: '#3f3f46',
          700: '#27272a',
          800: '#18181b',
          900: '#111113',
          950: '#09090b',
        },
        ocean: {
          300: '#d4d4d8',
          400: '#a1a1aa',
          500: '#71717a',
          600: '#52525b',
        },
      },
      transitionTimingFunction: {
        // Apple-inspired spring physics — slight overshoot gives tactile "snap"
        spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
        // Smooth deceleration — used for dismissals / outgoing elements
        out: 'cubic-bezier(0, 0, 0.2, 1)',
      },
      animation: {
        'fade-in': 'fadeIn 0.3s ease-in-out',
        'slide-up': 'slideUp 0.3s ease-out',
        'pulse-soft': 'pulseSoft 2s ease-in-out infinite',
        // Nav active pill springs into place
        'nav-pill': 'navPillIn 0.26s cubic-bezier(0.34, 1.56, 0.64, 1) forwards',
        // Page content fades up on mount
        'page-enter': 'pageEnter 0.22s cubic-bezier(0, 0, 0.2, 1) forwards',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.7' },
        },
        navPillIn: {
          '0%':   { opacity: '0', transform: 'scale(0.84)' },
          '65%':  { opacity: '1', transform: 'scale(1.04)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        pageEnter: {
          '0%':   { opacity: '0', transform: 'translateY(7px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
};
