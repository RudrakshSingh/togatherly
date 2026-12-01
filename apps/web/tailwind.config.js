/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ivory: "#FAF8F5",
        cream: "#FAF8F5",
        rose: {
          soft: "#F5E9EE",
          muted: "#D98FA8",
        },
        lavender: {
          DEFAULT: "#A99BCB",
          soft: "#EFEBF8",
        },
        plum: {
          DEFAULT: "#7C5E78",
          dark: "#5D4559",
          light: "#A99BCB",
        },
        sage: {
          DEFAULT: "#B7CDBD",
          soft: "#E7F0EA",
          dark: "#496B55",
        },
        ink: {
          DEFAULT: "#302831",
          muted: "#918792",
        },
      },
      fontFamily: {
        sans: ['"DM Sans"', '"Inter"', "system-ui", "-apple-system", "sans-serif"],
      },
      boxShadow: {
        soft: "0 2px 14px -2px rgba(48, 40, 49, 0.05), 0 1px 3px rgba(48, 40, 49, 0.03)",
        card: "0 12px 32px -10px rgba(48, 40, 49, 0.12)",
        float: "0 16px 36px -8px rgba(48, 40, 49, 0.18)",
      },
      borderRadius: {
        "2xl": "1rem",
        "3xl": "1.375rem",
      },
    },
  },
  plugins: [],
};
