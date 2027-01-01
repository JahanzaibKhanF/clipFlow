/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      // Simple view: the list and the prompt box stand beside the preview instead of below it. Wide screens, and
      // phones held sideways. (A tablet held upright stays as it is when its keyboard opens.)
      screens: { beside: { raw: "(min-width: 900px) and (orientation: landscape), (min-width: 640px) and (max-height: 480px)" } },
      colors: {
        // Studio surfaces & ink now resolve through CSS variables (defined
        // in globals.css for :root/.light) so the light/dark toggle can
        // flip every component using these tokens app-wide, without
        // touching each component individually. The `rgb(var(...) /
        // <alpha-value>)` form is required for opacity modifiers like
        // `bg-studio-raised/50` to keep working with CSS-variable colors.
        studio: {
          void: "rgb(var(--studio-void) / <alpha-value>)",
          base: "rgb(var(--studio-base) / <alpha-value>)",
          surface: "rgb(var(--studio-surface) / <alpha-value>)",
          raised: "rgb(var(--studio-raised) / <alpha-value>)",
          hover: "rgb(var(--studio-hover) / <alpha-value>)",
          border: "rgb(var(--studio-border) / <alpha-value>)",
          borderLight: "rgb(var(--studio-border-light) / <alpha-value>)",
        },
        ink: {
          primary: "rgb(var(--ink-primary) / <alpha-value>)",
          secondary: "rgb(var(--ink-secondary) / <alpha-value>)",
          muted: "rgb(var(--ink-muted) / <alpha-value>)",
          faint: "rgb(var(--ink-faint) / <alpha-value>)",
        },
        // The one accent, marigold: `bg-signal text-signal-ink`. As words or as a
        // line it follows the theme (see textColor and borderColor below).
        signal: {
          DEFAULT: "rgb(var(--signal) / <alpha-value>)",
          hover: "rgb(var(--signal-hover) / <alpha-value>)",
          ink: "rgb(var(--signal-ink) / <alpha-value>)",
        },
        chip: {
          DEFAULT: "rgb(var(--chip) / <alpha-value>)",
          quiet: "rgb(var(--chip-quiet) / <alpha-value>)",
          ink: "rgb(var(--chip-ink) / <alpha-value>)",
        },
        // Semantic
        danger: "#D92D4A",
        success: "#1FA874",
        warning: "rgb(var(--signal) / <alpha-value>)",
      },
      textColor: {
        signal: { DEFAULT: "rgb(var(--signal-text) / <alpha-value>)", hover: "rgb(var(--signal-text) / <alpha-value>)" },
        danger: "rgb(var(--danger-text) / <alpha-value>)",
        success: "rgb(var(--success-text) / <alpha-value>)",
        warning: "rgb(var(--warning-text) / <alpha-value>)",
      },
      borderColor: { signal: { DEFAULT: "rgb(var(--signal-line) / <alpha-value>)", hover: "rgb(var(--signal-line) / <alpha-value>)" } },
      ringColor: { signal: "rgb(var(--signal-line) / <alpha-value>)" },
      outlineColor: { signal: "rgb(var(--signal-line) / <alpha-value>)" },
      accentColor: { signal: "rgb(var(--signal-line) / <alpha-value>)" },
      fontFamily: {
        display: ["var(--font-display)", "Space Grotesk", "system-ui", "sans-serif"],
        body: ["var(--font-body)", "Inter", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "JetBrains Mono", "ui-monospace", "monospace"],
      },
      fontSize: {
        // ── UI type scale: nothing below 13px, main text 15px. The small
        // steps keep their names, so components did not have to change.
        micro: ["0.8125rem", { lineHeight: "1rem" }],
        "3xs": ["0.8125rem", { lineHeight: "1rem" }],
        mini: ["0.8125rem", { lineHeight: "1.1rem" }],
        meta: ["0.8125rem", { lineHeight: "1.2rem" }],
        "2xs": ["0.8125rem", { lineHeight: "1.1rem" }],
        label: ["0.8125rem", { lineHeight: "1.1rem" }],
        xs: ["0.8125rem", { lineHeight: "1.1rem" }],
        sm: ["0.9375rem", { lineHeight: "1.35rem" }],
        title: ["0.9375rem", { lineHeight: "1.3rem" }],
      },
      borderRadius: {
        // md 6 / lg 8 / xl 10 / 2xl 14 / 3xl 24 — the only radii the UI
        // should use. Arbitrary `rounded-[9px]` / `rounded-[5px]` values
        // scattered through components should collapse onto these.
        xl: "0.625rem",
        "2xl": "0.875rem",
        "3xl": "1.5rem",
      },
      boxShadow: {
        panel: "0 12px 32px -16px rgba(0,0,0,0.45)",
        pop: "0 16px 40px -12px rgba(0,0,0,0.5)",
        ring: "0 0 0 1px rgba(255,255,255,0.06)",
      },
      backgroundImage: {
        grain: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.035'/%3E%3C/svg%3E\")",
      },
      keyframes: {
        "tally-pulse": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.35" },
        },
        "fade-in": {
          "0%": { opacity: "0", transform: "translateY(4px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "scan-line": {
          "0%": { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(100%)" },
        },
        "rise-in": {
          "0%": { opacity: "0", transform: "translateY(10px) scale(0.98)" },
          "100%": { opacity: "1", transform: "translateY(0) scale(1)" },
        },
      },
      animation: {
        "tally-pulse": "tally-pulse 1.4s ease-in-out infinite",
        "fade-in": "fade-in 0.18s ease-out",
        "scan-line": "scan-line 1.8s linear infinite",
        "rise-in": "rise-in 0.22s cubic-bezier(0.16,1,0.3,1)",
      },
    },
  },
  plugins: [],
};
