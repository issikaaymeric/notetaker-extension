const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "media",
  content: ["./index.html", "./popup.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)"],
        serif: ["var(--font-serif)"],
        mono: ["var(--font-mono)"]
      },
      fontSize: {
        meta: ["11.5px", { lineHeight: "1.4" }],
        ui: ["13px", { lineHeight: "1.45" }],
        read: ["15px", { lineHeight: "1.7" }]
      },
      colors: {
        paper: token("paper"),
        wash: token("wash"),
        ink: { DEFAULT: token("ink"), 2: token("ink-2"), 3: token("ink-3") },
        rule: { DEFAULT: token("rule"), strong: token("rule-strong") },
        live: token("live"),
        verdict: {
          supported: token("v-supported"),
          contradicted: token("v-contradicted"),
          mixed: token("v-mixed"),
          unverified: token("v-unverified")
        }
      }
    }
  },
  plugins: []
};
