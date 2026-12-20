---
name: Raven Reader
description: A calm three-pane RSS reader. The category standard, played straight.
colors:
  accent: "#2f6feb"
  signal-dark: "#4c8dff"
  link-dark: "#6ea3ff"
  on-accent: "#ffffff"
  reader-dark: "#08090a"
  list-dark: "#0b0c0d"
  sidebar-dark: "#0f1011"
  popover-dark: "#141517"
  hover-dark: "#151618"
  muted-dark: "#17181a"
  active-dark: "#1b1c1f"
  hairline-dark: "#1f2023"
  input-dark: "#2a2b2f"
  selected-dark: "#111a29"
  text-dark: "#f4f5f6"
  sidebar-text-dark: "#e6e7e9"
  text-muted-dark: "#8b9099"
  reader-light: "#ffffff"
  list-light: "#fcfcfd"
  sidebar-light: "#f6f6f7"
  muted-light: "#f1f1f3"
  active-light: "#ececef"
  hairline-light: "#e6e6e9"
  input-light: "#dcdce0"
  selected-light: "#e8effd"
  text-light: "#1b1b1f"
  sidebar-text-light: "#26272b"
  text-muted-light: "#63666d"
  warning-dark: "#e0a23a"
  warning-light: "#a16207"
  success-dark: "#3fb96b"
  success-light: "#2c9a5a"
  destructive-dark: "#f05252"
  destructive-light: "#d93036"
  syntax-keyword-light: "#6b4fb8"
  syntax-keyword-dark: "#b79cf2"
  syntax-string-light: "#8a4a2a"
  syntax-string-dark: "#e0a27a"
  syntax-number-light: "#1f6f78"
  syntax-number-dark: "#6cc4cc"
  syntax-title-light: "#8a4b8f"
  syntax-title-dark: "#d69be0"
  syntax-comment-light: "#63666d"
  syntax-comment-dark: "#8b9099"
  diff-addition-light: "#1f7a45"
  diff-addition-dark: "#3fb96b"
  diff-deletion-light: "#c4262c"
  diff-deletion-dark: "#f05252"
typography:
  headline:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.75em"
    fontWeight: 600
    lineHeight: 1.18
    letterSpacing: "-0.022em"
  page-title:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    letterSpacing: "-0.01em"
  reading:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.7
  body:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.35
    fontFeature: "'cv11', 'ss01', 'ss03'"
  body-sm:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    fontFeature: "'tnum'"
  code:
    fontFamily: "ui-monospace, SF Mono, JetBrains Mono, Menlo, Cascadia Mono, Consolas, monospace"
    fontSize: "0.86em"
rounded:
  xs: "4px"
  md: "6px"
  lg: "8px"
  full: "999px"
spacing:
  hair: "1px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  row: "14px"
  lg: "16px"
  xl: "24px"
  page: "40px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 12px"
  button-outline:
    backgroundColor: "{colors.reader-light}"
    textColor: "{colors.text-light}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 12px"
  segmented:
    backgroundColor: "{colors.muted-light}"
    textColor: "{colors.text-muted-light}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "24px"
  settings-notice:
    textColor: "{colors.text-muted-light}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  button-ghost:
    textColor: "{colors.text-muted-dark}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 10px"
  button-ghost-hover:
    backgroundColor: "{colors.active-dark}"
    textColor: "{colors.text-dark}"
  button-toggle-pressed:
    backgroundColor: "{colors.selected-dark}"
    textColor: "{colors.text-dark}"
  input-search:
    backgroundColor: "{colors.muted-dark}"
    textColor: "{colors.text-dark}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 32px"
  article-row:
    backgroundColor: "{colors.list-dark}"
    textColor: "{colors.text-dark}"
    typography: "{typography.body}"
    padding: "12px 14px"
  article-row-hover:
    backgroundColor: "{colors.hover-dark}"
  article-row-selected:
    backgroundColor: "{colors.selected-dark}"
  sidebar-item:
    textColor: "{colors.sidebar-text-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "30px"
    padding: "0 8px"
  sidebar-item-active:
    backgroundColor: "{colors.active-dark}"
    textColor: "{colors.text-dark}"
  reader-toolbar:
    height: "52px"
    padding: "0 12px"
  dialog:
    backgroundColor: "{colors.reader-dark}"
    rounded: "{rounded.lg}"
    width: "440px"
  feed-option-row:
    textColor: "{colors.text-dark}"
    typography: "{typography.body}"
    padding: "10px 12px"
  pill-following:
    backgroundColor: "{colors.muted-dark}"
    textColor: "{colors.text-muted-dark}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "2px 8px"
  button-compact:
    textColor: "{colors.text-muted-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "28px"
    padding: "0 10px"
  input-field:
    textColor: "{colors.text-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 12px"
  drop-zone:
    textColor: "{colors.text-dark}"
    rounded: "{rounded.lg}"
    padding: "32px 24px"
  drop-zone-active:
    backgroundColor: "{colors.selected-dark}"
  import-group-header:
    backgroundColor: "{colors.reader-dark}"
    textColor: "{colors.text-dark}"
    typography: "{typography.body-sm}"
    padding: "8px 12px"
  import-feed-row:
    textColor: "{colors.text-dark}"
    typography: "{typography.body-sm}"
    height: "48px"
    padding: "0 12px 0 40px"
  import-feed-row-hover:
    backgroundColor: "{colors.muted-dark}"
  account-switcher:
    textColor: "{colors.text-dark}"
    typography: "{typography.title}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 6px"
  account-switcher-open:
    backgroundColor: "{colors.hover-dark}"
  account-row:
    textColor: "{colors.text-dark}"
    typography: "{typography.body}"
    height: "56px"
    padding: "0 16px"
  account-row-hover:
    backgroundColor: "{colors.hover-dark}"
  account-row-selected:
    backgroundColor: "{colors.selected-dark}"
  progress-bar:
    backgroundColor: "{colors.muted-dark}"
    rounded: "{rounded.full}"
    height: "6px"
  progress-bar-fill:
    backgroundColor: "{colors.accent}"
    rounded: "{rounded.full}"
  toast:
    backgroundColor: "{colors.popover-dark}"
    textColor: "{colors.text-dark}"
    rounded: "{rounded.md}"
---

# Design System: Raven Reader

<!-- impeccable:design-map -->
Name: Raven Reader
Colors: primary: accent #2f6feb; neutral: reader-dark #08090a; status: warning-dark #e0a23a; syntax: syntax-keyword-light #6b4fb8; primary: signal-dark #4c8dff; primary: link-dark #6ea3ff (+42 more in the sidecar)
Fonts: Inter Variable (headline, page-title, title, reading, body, body-sm, label); ui-monospace (code)
Spacing: hair 1px, xs 4px, sm 8px, md 12px, row 14px, lg 16px, xl 24px, page 40px
Radius: xs 4px, md 6px, lg 8px, full 999px
North Star: "The Quiet Standard"
Rules:
- The One Blue Rule. The blue marks new, selected, primary, linked and focused.
- The Midnight Ladder Rule. In dark, panes get darker toward the article: sidebar, then list, then reader.
- The Status Is Not Brand Rule. Amber, green and red only report state.
- The Quiet Syntax Rule. Code colour is five tokens, not a theme: four low-chroma hues and a comment step that is Muted Ink.
- The One-Pixel Step Rule. UI type lives on 12, 13, 14 and 15px.
- The Counting Numerals Rule. Every count, time, duration and size readout uses tabular numerals so columns and badges don't jitter as they change.
- The Weight Means Unread Rule. An unread row title is 600 in Ink; a read title drops to 400 in Muted Ink; the open, read row sits at 500 in Ink.
- The Native Script Rule. Inter sets Latin, Cyrillic and Greek in every language.
- (+3 more)
Elevation:
- Segment lift: 0 1px 2px rgb(0 0 0 / 0.12)
- Media badge: 0 8px 24px rgb(0 0 0 / 0.35)
- (+1 more)
Window controls: the window's own buttons are never drawn by Raven. macOS keeps a 38px band above the sidebar (80px start inset in Focus); Windows' 51px caption buttons sit top-right, painted in the colour of the header beneath and repainted when it changes, with the inset read from the overlay (`env(titlebar-area-*)`); in right to left Windows puts the band over the sidebar and macOS an 80px end inset; Settings gets a solid 38px strip on Windows; Linux keeps the system frame.
Don't:
- Don't put shadows on panes, rows, cards or notices; only floating overlays cast one.
- Don't lighten the dark theme to grey; the reader stays at `reader-dark`.
- Don't use amber, green or red for anything but status.
- Don't put a white label on `signal-dark`; labelled fills use `accent`.
- Don't add a second typeface or a display size to the UI chrome.
- Don't add entrance choreography to panes, lists or rows.
- Don't animate the panes or the reading column when Focus or the width changes; both change in one frame.
- Don't load a favicon or anything else from a sync account's server before sync is connected; its mark is a letter tile.
- Don't use physical `left`/`right` utilities, or mirror media controls, brand marks and addresses.
- Don't put `text-transform`, italics or letter-spacing on translated strings.
- Don't truncate a button label, an error or a description to make a translation fit.
- Don't set Mica or acrylic; panes stay opaque.
Map: src/shared/i18n/TRANSLATING.md
Full: .impeccable/design-full.md (read a section when you need its detail)
