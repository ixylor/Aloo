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

## v0 direction: text first (current)
Speed, latency and size are the product. The site is mostly text, native controls and one
accent colour. Every byte must earn its place.

- **Font:** the device's own (`system-ui, "Segoe UI", Roboto, sans-serif`). No web fonts.
- **No icons, no images.** Only the logo: the text `all` + two CSS circles (solid marigold dot,
  ink ring). The favicon SVG is the only graphic file.
- **Native HTML first:** `<search>`, `<progress>`, `<details>`, `<dialog>`, `<select>`,
  labels, fieldsets. Tint native controls with `accent-color`.
- **Modern CSS instead of JS:** `color-scheme: light dark` + `light-dark()` (free dark mode),
  `:has()` for states, native nesting + `@layer`, container queries, `field-sizing: content`,
  `text-wrap: balance/pretty`, `@view-transition { navigation: auto }` (progressive),
  anchor positioning for the search results list (progressive; falls back to normal flow).
- **Budgets:** homepage ≤ 15 KB gzipped total (HTML+CSS+JS), CSS ≤ 4 KB, homepage JS ≤ 4 KB,
  tool page before a file is added ≤ 25 KB. Measured by tests and by
  `benchmarks/web/compare.mjs` against similar sites.

## Layout v0 (see the "Text-first v0" page of the design canvas)
- One centred column, max 760px, left-aligned text.
- Header: logo left, "All tools" right.
- **Your tools** row (`<nav aria-label="Your tools">`) under the header: the user's most-used
  tools as small pill links, most used first; the top one highlighted (#FFF3D6), the current
  tool filled ink. Counted in localStorage `alloo:usage` ({id: {n, t}}); max 6; hidden when
  empty. A tiny inline script renders it; nothing else runs on load.
- Home: h1 "What do you need to do?", the search box (1.5px ink border, 14px radius, "+ File"
  button and ink "Go" button), "Your files stay on this device. Nothing is uploaded.", results
  as a plain list (name bold + "— one line"), then Popular (plain list), then All tools by
  category (h2 + links), footer.
- Tool page: category link, h1, one-line description, dashed drop area, options in a fieldset,
  result section (native progress, green result box with a Download pill, red box for honest
  failures), Related tools as text links, privacy + limits line.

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

## Icons and images (phase 1: none)
- No icon set and no images yet. Keep pages tiny and fast. Tool rows are text only: name + one
  line, with an 8px CSS colour dot for the category (category dot colours: images #FFB020,
  pdf #4A63E7, files #555A6E, security #12805C, text #8A4FD8, everyday #E0553D).
- The only drawn graphics: the logo (inline SVG) and the oo loader. The '+' and arrow buttons in
  the composer use plain text glyphs (+, ↑) — no icon library.
- No share-card image yet.

## Motion (the motif)
- Loader: the logo at work — the solid dot and the ring swap (CSS keyframes, 1.6s); static
  under prefers-reduced-motion. Progress bar: 8px pill, ink fill on #F0F1F4.
- Done: two leaf rings + "3.8 MB → 48 KB" in the success panel.

## Shape and space
Radii: composer 28px, panels 20–24px, inputs 12px, tiles 10–12px, buttons and chips 999px.
Spacing: 4 8 12 16 24 32 48 64. Touch targets ≥ 44px. One soft shadow only, on the composer:
`0 6px 24px rgba(26,27,75,.08)`. No gradients, no glass. Focus: 3px marigold outline, 2px offset.

## Layout (chat-style, see design canvas)
- **Sidebar** (264px, `--mist`, collapses to a top bar + menu button under 900px): logo,
  "New task" (→ home), categories with icons, "Recently used" (localStorage), a one-line
  privacy note at the bottom.
- **Home main**: vertically centred column (max 760px): h1 "What do you need to do?" → the
  **composer**: one rounded box with a search input (placeholder "Search tools, or drop a file
  here"), a round "+" button (Add a file → hidden file input), "Files stay on your device", and a
  round ink arrow button that opens the top result. Typing shows a results list under the box
  (icon tile + name + one line; arrow keys + Enter). Dropping/adding a file shows a file card in
  the composer ("IMG_2041.jpg · JPG photo · 3.8 MB · 4032 × 3024") and lists the tools that fit
  that file ("What you can do with this photo"). Choosing a tool hands the file over (IndexedDB key
  `alloo:handoff`, deleted after pickup) so the tool starts with it. Under the composer: six
  suggestion chips with icons. Drop anywhere on the page works (full-page drop overlay).
  Below the fold: all tools by category (plain lists) and the footer.
- **Tool page**: same sidebar; centred column (max 860px): category link, h1, one-line
  description; the input area styled like the composer (drop zone + options); the result as a
  panel below (before/after, sizes, success panel with Download pill); per-file list for
  batches; "Often used next" (region labelled "Related tools"); privacy + limits note.

## Voice
Plain words. Say what happens. Errors say what went wrong and what to try.
"Make photo smaller", not "optimize". "Your files stay on this device", not "client-side".
