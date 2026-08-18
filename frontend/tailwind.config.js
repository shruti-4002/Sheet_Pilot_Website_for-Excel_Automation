/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        excel: {
          green: "#107C41",
          greenDark: "#0C5E31",
          greenLight: "#E6F4EC",
          blue: "#185ABD",
          blueLight: "#EFF6FF",
          ribbon: "#F3F4F6",
          border: "#D1D5DB",
          zebra: "#F9FAFB",
          ink: "#111827",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};
