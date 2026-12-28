# Alloo brand

**Name:** Alloo (wordmark lowercase `alloo`) · **Tagline:** All your tools. One place.
Hindi tagline (for a later Hindi UI): सभी टूल, एक जगह।

## Logo
- Wordmark: the text `all` in Anek Latin 800, `font-stretch: 92%`, letter-spacing -0.045em,
  followed by the "oo" glyph (`public/logo-oo.svg`): a solid marigold circle (your file going
  in) and a ring (the result coming out; ring = currentColor: ink on light, white on ink).
  Inline the SVG; the "oo" sits slightly below the cap line (see design canvas).
- App mark: `public/logo-mark.svg` (ink rounded square, marigold dot, white ring).
- Favicon: `public/favicon.svg` (thicker strokes for 16 px).
- Share card: 1200×630 PNG `public/og.png` (ink background, wordmark, "All your tools. One
  place.", one line under it). Render it once from HTML with Playwright in a script
  (`scripts/make-og.mjs`), commit the PNG.

## Design direction
Speed, latency and size are the product. The site is mostly text, native controls and one
accent colour. Every byte must earn its place.

- **Font:** the device's own (`system-ui, "Segoe UI", Roboto, sans-serif`). No web fonts.
- **Native HTML first:** `<search>`, `<progress>`, `<details>`, `<dialog>`, `<select>`,
  labels, fieldsets. Tint native controls with `accent-color`.
- **Modern CSS instead of JS:** `light-dark()` where a tool needs its own colour. Pages are light
  for everyone; a switch in the sidebar loads `dark.css`,
  `:has()` for states, native nesting + `@layer`, container queries, `field-sizing: content`,
  `text-wrap: balance/pretty`, `@view-transition { navigation: auto }`.
- **Budgets:** homepage ≤ 15 KB gzipped total (HTML+CSS+JS), CSS ≤ 4 KB, homepage JS ≤ 4 KB,
  tool page before a file is added ≤ 25 KB. Measured by tests and by
  `benchmarks/web/compare.mjs` against similar sites.

## Page frame
- A 272 px sidebar sits on a tinted background beside a rounded sheet. It holds New task,
  Pinned, Your tools, the tool kinds, and the privacy line. On phones, pins and most-used links
  sit below the top bar, and Menu opens the kinds.
- The homepage starts with a marigold panel: one search box and four shortcuts. Below it, every tool
  is a tile in the colour of its kind. An added file sits inside the box, and the tools found open
  out of it. The field has no border of its own; the box shows when it is in use.
- Photos and previews sit on a neutral surface, never on a colour.
- Every tool has its own Lucide icon, named by the tool's id in `components/tool-icons.svg`. A new
  tool needs one there.
- The potato is the site's own drawing (`components/potato.svg` and `Potato.astro`, one shape in two
  moods). It is the zero in 404 and stands beside a real failure, after the reason and the button.
- Every page has the same footer.
  Pins and tool counts stay in this browser and are removed by Clear saved data.

## Later (full brand, deferred)
## Font
**Anek Latin** (Ek Type, OFL-1.1), self-hosted from `@fontsource-variable/anek-latin`, latin
subset only, `font-display: swap`, preload the woff2 on every page. One family for everything.
Fallback stack: `"Anek Latin", system-ui, "Segoe UI", Roboto, sans-serif`.
- Home h1 clamp(30px, 4vw, 42px) 700 -0.025em · Tool h1 40px (32px mobile) 700
- h2 18–22px 700 · body 16–18px / 1.5 · small 13–15px in `--slate`
Sentence case everywhere. No all-caps labels.

## Colour tokens
| Token | Hex | Use |
|---|---|---|
| `--ink` | #1A1B4B | text, primary buttons (pill, white text, marigold icon), app mark |
| `--marigold` | #FFB020 | accent: the solid dot, focus ring, highlights. Never text on white |
| `--white` | #FFFFFF | page background |
| `--mist` | #F7F7F8 | sidebar, chips hover, quiet surfaces, file cards |
| `--line` | #E4E6EC | borders (inputs #DDE0E8) |
| `--slate` | #555A6E | secondary text |
| `--leaf` | #12805C | success; panel bg #EAF6F0, text #0E6B4C |
| `--danger` | #B3261E | errors; panel bg #FDECEA |

## Motion (the motif)
- Loader: the logo at work — the solid dot and the ring swap (CSS keyframes, 1.6s); static
  under prefers-reduced-motion. Progress bar: 8px pill, ink fill on #F0F1F4.
- Done: two leaf rings + "3.8 MB → 48 KB" in the success panel.

## Shape and space
Radii: composer 28px, panels 20–24px, inputs 12px, tiles 10–12px, buttons and chips 999px.
Spacing: 4 8 12 16 24 32 48 64. Touch targets ≥ 44px. One soft shadow only, on the composer:
`0 6px 24px rgba(26,27,75,.08)`. No gradients, no glass. Focus: 3px marigold outline, 2px offset.

## Voice
Plain words. Say what happens. Errors say what went wrong and what to try.
"Make photo smaller", not "optimize". "Your files stay on this device", not "client-side".
