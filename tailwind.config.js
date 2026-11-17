/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "media",
  content: ["./index.html", "./popup.html", "./src/**/*.{ts,tsx}"],
  theme: { extend: {
    fontFamily: { system: ["-apple-system", "BlinkMacSystemFont", "SF Pro Text", "SF Pro Display", "Inter", "sans-serif"] },
    colors: { apple: { blue: "#007AFF" } },
    boxShadow: { material: "0 5px 18px rgb(0 0 0 / .06), 0 1px 2px rgb(0 0 0 / .04)" }
  }},
  plugins: []
};
