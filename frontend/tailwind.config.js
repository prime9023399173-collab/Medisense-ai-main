/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#f0f7ff',
          100: '#e0effe',
          200: '#badcfd',
          300: '#7dc0fb',
          400: '#38a0f6',
          500: '#0e85e6',
          600: '#0269c4',
          700: '#03549f',
          800: '#074883',
          900: '#0c3d6d',
        },
      },
      boxShadow: {
        card: '0 1px 3px rgba(15, 23, 42, 0.04), 0 4px 16px rgba(14, 133, 230, 0.05)',
        soft: '0 10px 30px -10px rgba(2, 105, 196, 0.16)',
      },
    },
  },
  plugins: [],
};
