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

## Overview

**Creative North Star: "The Quiet Standard"**

Raven is the category-standard reader, played straight: three panes, Reeder's reading pane, Linear's density, Notion's type. Nothing is a quirk. Chrome is neutral, small and labelled, and it steps back so the article is the loudest thing on screen. The dark theme is midnight black rather than dark grey, built from three near-black pane tones a single step apart and separated by one-pixel hairlines. The light theme is white panes on a soft grey sidebar.

Density is desktop-native: 30px sidebar rows, 32px controls (36px form fields), 52px toolbars, 12 to 15px UI type. Against that density the reading pane opens up to 18px text on a 68ch measure with generous leading. Colour is one neutral scale and one blue; the blue marks what is new, what is selected, what is primary and what has focus, and little else. Motion is state change only: short, settling on an exponential ease-out, and gone under reduced motion.

**Key Characteristics:**

- Three resizable panes, tonal steps between them, 1px hairlines; no shadows on surfaces.
- One blue accent, rationed to unread, selection, primary action, links and focus.
- Inter for everything, tight UI steps (12/13/14/15px), 18px reading text on 68ch.
- 6px corners on every control; 8px on containers.
- Labelled toolbar actions: icon plus word, not icon riddles; lucide icons on a 1.75 stroke.
- Tabular numerals wherever a number counts.

## Colors

One neutral ladder per theme and one blue, which splits into three strengths in dark so each job stays legible. Every hue beyond the blue is a status colour and appears only to report state.

### Primary

- **Signal Blue** (`accent`, both themes): the fill behind white labels, so it holds about 4.6:1 in dark as in light. Primary buttons, checked switches and checkboxes, the border of a chosen option card (theme, sync service), the resize handle on hover (at 60%) and drag, the border of an OPML drop zone while a file is dragged over it, the fill of the import progress bar and, while that import runs, the 6px status dot in the sidebar foot, and the text caret. Text selection is the blue at 28%. In light it is also the unread dot, the focus ring and the article-body link colour.
- **Bright Signal** (`signal-dark`, dark only): the unread dot and the focus ring, where the blue must read as a small mark on near-black rather than carry a label.
- **Link Blue** (`link-dark`, dark only; `accent` in light): links inside article bodies, a lighter step so running text in links stays readable on Reader Black. Underlines sit at 45% of the link colour and go full on hover.

### Neutral (dark: midnight)

- **Reader Black** (`reader-dark`): the reading pane and Settings content, the darkest surface, because the article sits there.
- **List Black** (`list-dark`): the article list, one step up.
- **Sidebar Black** (`sidebar-dark`): the sidebar and Settings navigation, the lightest pane.
- **Hairline** (`hairline-dark`): every pane divider, toolbar underline, row rule (at 70%) and container border.
- **Popover** (`popover-dark`): menus, popovers, the only surfaces that float.
- **Hover / Muted / Active** (`hover-dark`, `muted-dark`, `active-dark`): row hover, filled inputs, segmented-control and progress-bar tracks, and the active sidebar and Settings navigation item.
- **Selected Tint** (`selected-dark`): a blue-cast black behind the open article's row, selected table rows, the bulk-action bar and an OPML drop zone while a file is dragged over it.
- **Ink / Sidebar Ink / Muted Ink** (`text-dark`, `sidebar-text-dark`, `text-muted-dark`): titles and read-state titles, sidebar labels, metadata and secondary copy. Article body text is Ink at 92%.

### Neutral (light)

- **White Panes** (`reader-light`, `list-light`) on a **Soft Grey Sidebar** (`sidebar-light`) with `hairline-light` dividers; `muted-light`, `active-light`, `selected-light` and the three inks play the same roles as their dark twins.

### Status

- **Amber** (`warning-dark` / `warning-light`): a failing feed. The alert-circle icon in the sidebar, the "Can't reach" status in the feeds table, the quiet notice under the reader byline, the full-article fetch error, and the icon in the import summary's failure box.
- **Green** (`success-dark` / `success-light`): a 6px dot beside "OK" in the feeds table. Nowhere else, except diff additions in code (see Syntax).
- **Red** (`destructive-dark` / `destructive-light`): destructive menu items, confirm buttons and field errors, and the hover of a muted ghost button that starts a removal (Remove account…). Also diff deletions in code (see Syntax).

### Syntax

Five tokens colour code in article bodies (`--syntax-keyword`, `--syntax-string`, `--syntax-number`, `--syntax-title`, `--syntax-comment`), each with a light and a midnight value, on the code ground (Muted).

- **Keyword** violet (`#6b4fb8` / `#b79cf2`), **String** rust (`#8a4a2a` / `#e0a27a`), **Number** teal (`#1f6f78` / `#6cc4cc`), **Title** orchid (`#8a4b8f` / `#d69be0`): low-chroma, and none is Signal Blue or an amber, green or red at its token value.
- **Comment** (`#63666d` / `#8b9099`): the Muted Ink step, which also carries punctuation and operators.
- Diff additions and deletions use green and red, the one place they colour code, because there they report state. They have their own code-only steps, `--diff-addition` (`#1f7a45` / `#3fb96b`) and `--diff-deletion` (`#c4262c` / `#f05252`), because the light status values fall short of 4.5:1 on the code ground; they still read as green and red, never the accent blue.
- `syntaxTokens.test.ts` reads these values and asserts 4.5:1 on the code ground in both themes.

### Named Rules

**The One Blue Rule.** The blue marks new, selected, primary, linked and focused. It never decorates: no blue headings, icons, decorative borders or section fills. A pressed toggle is a state of the chrome, not a selection, and stays neutral.

**The Midnight Ladder Rule.** In dark, panes get darker toward the article: sidebar, then list, then reader. Panes are separated by tone and a hairline, never by shadow or a mid-grey.

**The Status Is Not Brand Rule.** Amber, green and red only report state. They are never used for emphasis or decoration.

**The Quiet Syntax Rule.** Code colour is five tokens, not a theme: four low-chroma hues and a comment step that is Muted Ink. Comments and punctuation are ink, not hue; none of the five is Signal Blue or a status colour; each holds 4.5:1 on the code ground in both themes; no bold, italics or tints per token.

### Forced colours

Under Windows contrast themes (`forced-colors: active`) the palette gives way to system colours, and state is kept visible with those alone. Selected and current rows take a 1px Highlight outline; keyboard focus a 2px Highlight outline; the unread dot is CanvasText; a switch has a ButtonText border and turns Highlight when on; a pressed toggle button has a Highlight border and ring, its label staying ButtonText.

## Typography

**Body Font:** Inter Variable (with ui-sans-serif, system-ui, -apple-system, Segoe UI)
**Code Font:** ui-monospace stack (SF Mono, JetBrains Mono, Menlo, Cascadia Mono, Consolas)

**Character:** One family doing every job, with stylistic sets `cv11`, `ss01` and `ss03` on globally. Hierarchy comes from weight and a 1px size step, not from a second face.

### Hierarchy

- **Headline** (600, 1.75em of the reading size, about 31.5px at 18px, line-height 1.18, -0.022em, balanced): the article title in the reader.
- **Page Title** (600, 20px, -0.015em): Settings section headers.
- **Title** (600, 15px, -0.01em): the list header, the wordmark and the account switcher's name that replaces it, dialog titles.
- **Reading** (400, 18px default and user-adjustable, line-height 1.7, 68ch measure when the reader's width is Fixed and the full pane when it is Fluid, auto hyphens): article bodies. Body h2 is 1.3em and h3 1.12em, both at weight 620; blockquotes are italic muted ink behind a 2px hairline rule. Between blocks the gap is 1.05em; figures, images on their own, code, tables and embeds get 1.6em above and below, wherever they sit in the body, and a figcaption sits 0.5em under its image at 0.8em in muted ink.
- **Body** (14px): sidebar and Settings navigation items, article-row titles, Settings descriptions, button labels, form fields in dialogs and Settings, radio labels, the drop-zone prompt and the import summary (both at 500).
- **Body Small** (13px, line-height 1.45): row summaries, toolbar labels, table cells, search and filter fields, dialog descriptions, import tree rows and folder headers (folder name at 600).
- **Label** (500 or 400, 12px): sidebar group labels ("Folders", "Unfiled"), counts, row metadata, table headers, captions, hostnames, size and progress notes, field errors.

### Named Rules

**The One-Pixel Step Rule.** UI type lives on 12, 13, 14 and 15px. A new UI string takes one of these four sizes; the only larger sizes are the 20px Settings header and the reader's own scale.

**The Counting Numerals Rule.** Every count, time, duration and size readout uses tabular numerals so columns and badges don't jitter as they change.

**The Weight Means Unread Rule.** An unread row title is 600 in Ink; a read title drops to 400 in Muted Ink; the open, read row sits at 500 in Ink.

**The Native Script Rule.** Inter sets Latin, Cyrillic and Greek in every language. Japanese, Chinese and Arabic use the platform's own face for that script, chosen by `lang`, never a Chinese face for Japanese. Arabic is never letter-spaced.

### Script Stacks

Inter Variable stays first in every stack, so Western digits and Latin words inside a Japanese, Chinese or Arabic sentence are still Inter. A `:lang()` rule in `main.css` then adds the script's face before the default tail (`ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif`):

- **ja:** Hiragino Sans, Hiragino Kaku Gothic ProN, Yu Gothic UI, Meiryo UI, Noto Sans CJK JP, Noto Sans JP.
- **zh-CN:** PingFang SC, Microsoft YaHei UI, Noto Sans CJK SC, Noto Sans SC.
- **zh-TW:** PingFang TC, Microsoft JhengHei UI, Noto Sans CJK TC, Noto Sans TC.
- **ar:** SF Arabic, Geeza Pro, Segoe UI, Noto Sans Arabic, Noto Naskh Arabic.

No fonts are bundled. macOS ships the macOS faces above and Windows ships its own (Yu Gothic UI, Meiryo UI, Microsoft YaHei UI, Microsoft JhengHei UI, Segoe UI), each listed after the macOS face so the platform that has one uses it; on Linux the Noto faces come with the distribution's language support (see `src/shared/i18n/TRANSLATING.md`). Headline, page-title and title tracking is zeroed for `ja`, `zh-*` and `ar`, on the element's own language, so the reading column (`lang="en"`) keeps it. Translated text takes no `text-transform` and no italics (Turkish İ, German ß). The four UI sizes and the 400/500/600 weights stay in every script; if Arabic at 13px reads tight, only line-height may change, never size. The article body keeps `lang="en"`, so the interface language never changes its hyphenation.

## Layout

Three resizable horizontal panes fill the window: sidebar (default about 18%, 12 to 32%), article list (about 400px at 1440 wide, 20 to 50%), reader (the rest, at least 30%). Pane sizes persist. Dividers are 1px hairlines with an 8px hit area that turn blue at 60% on hover and full blue while dragging.

The reader centres a column of 68ch plus 40px gutters each side, with 36px above and 96px below. That is the Fixed width, the default; with Fluid, chosen in the Aa popover and saved like any setting, the column fills the reading pane less the same 40px gutters, with no cap. The article, the Summary block inside it, the Listen player's row and the Catch-up briefing all follow it.

Focus, a toggle at the start of the reader toolbar, hides the sidebar, the article list and both dividers so the reader fills the window; pressing it again or Esc brings them back at their saved widths. The panes go and return in one frame, with no slide or fade, and the reading column switches widths the same way, keeping the block at the top of the view where it was. Focus is session state: it starts off at every launch and turns itself off whenever the reading pane stops showing an article. In dark Focus the window is the `reader-dark` ground edge to edge; with one pane there is no ladder to step. Settings centres an 800px column with the same 40px gutters, beside a fixed sidebar-toned navigation.

Rhythm is a 4px base: rows at 30px (sidebar), 48px (table and import preview), 56px (the Accounts list), and 12px vertical padding with 14px sides (article rows); buttons, search and filter fields, small select triggers and the account switcher at 32px; form fields and full-width selects in dialogs and Settings forms at 36px; compact buttons at 28px (icon squares, and the text buttons inside the bulk bar); toolbars at 52px. Settings groups are separated by a hairline and 24px of padding. Where the window's own buttons need room, a window-button band sits above the sidebar and Settings navigation (see Window Controls).

### Window Controls

The window's own buttons are the platform's, never drawn by Raven. A **window-button band** is the strip of empty, draggable space a pane keeps clear so they don't sit on content.

- **macOS:** the traffic lights sit top-left at 18px, 18px (`hiddenInset`) and end at 78px on macOS 26 and later. In left to right a 38px band above the sidebar and the Settings navigation clears them; in Focus, when the reader is the only pane, its toolbar takes a 96px start inset instead (kept in OS full screen too). In right to left the lights stay physically top-left, over the reader, so its toolbar takes a 96px end inset and the sidebar has no band.
- **Windows:** the caption buttons (minimise, maximise, close) sit physically top-right in a title bar overlay (`titleBarStyle: 'hidden'` with `titleBarOverlay`), 51px high: the 52px toolbar less its 1px bottom hairline, so the hairline runs on under them. In left to right they sit over the reader toolbar or the article, whose end padding grows by the buttons' width; in right to left that corner is the sidebar, which takes a band of the buttons' height, and in Focus, with the sidebar hidden, the reader toolbar takes the buttons' width as its start inset. Both sizes are read from the overlay (`env(titlebar-area-x)`, `env(titlebar-area-width)` and `env(titlebar-area-height)`), not hard-coded, so scaling and a different button width are followed.
- **Colour:** on Windows the buttons take the colour of whatever header is beneath them, sampled at the top-right pixel (a translucent layer such as a dialog scrim is composited over the first opaque ancestor beneath it), so they never sit as a bright block over a dark header or a scrim. They are repainted when that changes: theme, direction, view, Settings section, Catch up, Focus, and a dialog opening or closing. The first frame uses `#1b1b1f` symbols on `#ffffff` in light and `#f4f5f6` on `#08090a` in dark.
- **Settings on Windows (left to right):** a solid, opaque 38px strip (at least; it grows to the buttons' height) sits above the scroller, so content and the scrollbar never run under the buttons.
- **Linux:** the system's own frame; no band, no inset.

Decided 2026-12-19: panes stay opaque on Windows. No Mica or acrylic.

### Right to left

Arabic sets `<html lang="ar" dir="rtl">`, and a reka-ui `ConfigProvider` and vue-sonner take the same direction. The panes mirror: the sidebar sits at the right edge, the article list in the middle and the reader at the left, and Settings navigation moves to the right. Pane widths persist per pane, not per side, so a direction change keeps them, and a divider drags the way the pointer moves. On macOS the traffic lights stay physically top-left, so in RTL the leftmost pane is the reader: its toolbar keeps the traffic-light area clear and the sidebar drops its inset. In left to right the same happens in Focus, when the reader is the only pane: its toolbar's start edge takes the same 96px inset (kept in OS full screen too, where macOS hides the lights). Linux window controls belong to the window manager.

Mirrored: the layout, direction-bearing icons (back arrows, disclosure and submenu chevrons, open-in-new), sliders, switches, the import progress bar, unread dots and counts (they follow the row's start and end), menu and submenu placement, and arrow-key movement. Not mirrored: media playback controls and scrubbers, the play glyph, the Raven mark and wordmark, the search glyph, check marks and clocks. Always left to right, even in Arabic: URLs, host names, file names, cron expressions, proxy host and port, and the Add Feed address field (`dir="ltr"`). Feed-supplied text (feed, folder and account names, row titles and summaries, the article title and body, the search field) carries `dir="auto"` in every language. The dev-only pseudo-locales `en-XA` (long, bracketed) and `ar-XB` (English laid out right to left) check expansion and mirroring without reading the language.

### Named Rules

**The Mirror Rule.** In right-to-left, layout and direction-bearing icons mirror; time (media playback and scrubbers), brand marks and addresses don't.

**The Labels Breathe Rule.** Single-line chrome (sidebar and Settings navigation rows, the account switcher, the list header title, table headers, select triggers) truncates with an ellipsis at its logical end and shows a tooltip only when it is actually cut. Buttons and segmented controls size to their label and never truncate; a row of them that runs out of room wraps. Descriptions, notices, errors, empty states and toasts wrap. No fixed pixel width wraps translated text; German and Russian run 30 to 40% longer than English.

## Elevation & Depth

Flat by construction. Panes, rows, tables and notices have no shadow; depth comes from the tonal ladder and 1px hairlines. Shadows exist only on things that float above the panes (menus, popovers, dialogs, tooltips, toasts) and on the pressed segment of the Unread/All switch. The shadcn primitives still carry their stock `shadow-xs` (`0 1px 2px rgb(0 0 0 / 0.05)`) on outline buttons, form fields, checkboxes and radios; it is inherited, near-invisible on midnight, and not a pattern for new surfaces.

### Shadow Vocabulary

- **Segment lift** (`box-shadow: 0 1px 2px rgb(0 0 0 / 0.12)`): the active segment of a segmented control, in light mode.
- **Floating** (Tailwind `shadow-md` / `shadow-lg`): popovers and menus, then dialogs, over an 80% black scrim. Toasts take the toast library's own float.
- **Media badge** (`box-shadow: 0 8px 24px rgb(0 0 0 / 0.35)`): the round play button floating over a video poster in the reader.

### Named Rules

**The Floating-Only Shadow Rule.** If it does not overlay another pane, it does not cast a shadow.

## Shapes

Gently rounded and consistent: 6px on every control, row highlight, input, thumbnail and notice; 8px on containers (the feeds table, the import folder tree, the import failure box, the OPML drop zone, dialogs, code blocks, article images); 4px on inline code, checkboxes and small icon-button hit areas; full circles for the unread dot, status dots, media badges, switches, radios, pills and the 6px progress bar. Lines are 1px. The only thicker line is the 2px blockquote rule, and the only dashed line is the OPML drop zone's border, which says "drop here" without an illustration.

## Components

### Buttons

Quiet and labelled. Built on the shadcn-vue button with lucide icons at 16px.

- **Shape:** 6px corners; 32px tall in the app (`sm`, 12px sides, 10px beside an icon); 28px for compact buttons, square for icons and as text buttons inside the bulk bar. A ghost button at the end of a line of text sits flush with it by pulling its own side padding back (-12px), so its label, not its hit area, aligns with the column edge (Stop checking).
- **Primary:** Signal Blue fill, white label, 13 to 14px medium. One per region (Add feed, Add folder, Import N feeds, the dialog's confirm).
- **Outline:** in light, a hairline border on the pane background; in dark, an Input Edge border on Input Edge at 30%. The companion to a primary (New folder, Cancel), and the lone action where nothing is primary (Choose file…, Export N feeds…, Show failing feeds, Open in reader, Open Local).
- **Ghost:** muted-ink label and icon with no fill; Active fill and Ink on hover (Active at 50% in dark). The default for toolbars and row actions, and for Cancel beside a Settings primary. A ghost that starts a removal (Remove account…) keeps the muted label and turns red only on hover.
- **Unavailable here:** an action that exists but can't run in the open account (Add feed in a sync account) stays in place with `aria-disabled`, 50% opacity and no hover fill, and its tooltip says why ("You can add feeds to {name} after its next sync."). Actions that make no sense there at all (New folder) are hidden instead.
- **Focus:** buttons, fields, checkboxes and radios take a blue border and a 3px ring of the focus blue at 50%; everything else takes the global 2px focus-blue outline offset 2px.
- **Disabled:** 50% opacity, no pointer events.
- **Pressed toggle:** Selected Tint fill with an Ink label (Bionic, Full article). Favourite, an icon-only toggle, shows pressed by filling its star and taking Ink.
- **Icons:** lucide, set app-wide to a 1.75 stroke through `LUCIDE_CONTEXT`, so every icon shares one slightly finer line.
- **Destructive:** red fill on the confirm step only; inside menus, red text.

### Article Row (signature)

The list's unit, a full-width button.

- **Anatomy:** an 8px unread dot column, then a title (14px, two lines max), an optional two-line summary (13px), and a meta line (12px): feed icon at 14px, feed name, time and reading length or media duration, joined by middle dots in tabular numerals; a filled star when favourited. The time is relative ("15h ago", "1 day ago") under a week and a short date ("12 Nov") after, with the exact date and 24-hour time in its native tooltip. An optional 56 by 44 thumbnail sits right with 6px corners and a round play or headphones badge for media.
- **Display options:** Summary, Thumbnail, Feed and Reading time toggle live from a popover of switches under the list header and persist.
- **States:** hover takes the Hover tone; the open article takes the Selected Tint; read changes the title weight and ink. A 70% hairline separates rows.
- **Context menu:** right-click opens a 224px popover menu: Mark as read or unread, Add to or Remove from favourites, a separator, Open in browser, Copy link, each with its 16px icon.

### Sidebar Navigation

30px rows, 14px labels, 16px muted icons, right-aligned 12px tabular counts. The active item takes the Active tone and Ink. Folders carry a chevron that rotates 90 degrees and a hover-revealed options button that replaces the count. Every count in the sidebar is an unread count, Favourites included. A failing feed dims its name to Muted Ink and shows a 14px amber alert icon with a tooltip giving the error; its unread count stays, just after the icon. The foot holds a 12px muted status line behind a 6px dot (Muted Ink at 50%), speaking for the open account: in Local, "Updated 5 min ago" after a run, "Sample library · not refreshed yet" or "Your library · not refreshed yet" before the first one, or "… · manual refresh" when the reader chose manual only; in a sync account, "{name} · sync not connected"; with the saved refresh schedule in its native tooltip. While feeds refresh the line reads "Refreshing feeds · X of Y" in tabular numerals. After a run, feeds that couldn't be checked follow the line as "· 2 feeds couldn't be checked", an underlined text button that opens Settings › Feeds & folders filtered to them. While an OPML import runs, the line becomes a button with the hover tone, its dot Signal Blue, reading "Importing feeds · X of Y" in tabular numerals ("Importing into Local · X of Y" when a sync account is open, because imports always land in Local); clicking it returns to Settings › Import & export, so the import can be left running while reading. Progress milestones are spoken through a polite live region beside it. Then Settings and the Refresh feeds button, a 28px ghost icon button that spins while a run is going and is disabled, with its reason in the tooltip, in a sync account. The status never claims a schedule that is not running.

In a sync account the sidebar keeps its shape but drops what can't work there: the Folders heading is hidden unless the account has folders, New folder shows only where the service keeps empty folders, and Add feed stays visible but unavailable until the account's feeds can be managed (see Buttons). A feed or folder with a change its service hasn't confirmed carries a Waiting Mark (see Waiting and Refused Changes).

### Sidebar Brand Row and Account Switcher

A 44px row under the window-button band (on macOS in left to right, and on Windows in right to left), 14px in from the left, with a 28px ghost icon Add feed (17px plus) at the far right. While Local is the only account it is Raven's own mark at 22px and "Raven" in Title type. Once any sync account exists the same spot becomes the account switcher: a 32px button with 6px sides pulled back so the mark keeps its place, the account's 22px mark, its name in the same 15px/600 Title type (truncating), and a 14px muted up-down chevron; it takes the Hover tone on hover and while its menu is open, and is labelled "{name} account. Switch account". The menu is a 288px popover of radio items, so a screen reader hears which account is open as checked: each row is an 18px mark, the name at 13px over a 12px muted subtitle ("On this computer" for Local, "user · host" or the host for a sync account), a 12px tabular muted unread count with a screen-reader-only "unread", and a 14px Ink check in a fixed right-hand slot on the open account. A separator, then "Add account…" (plus) and "Manage accounts…" (sliders), both opening Settings › Accounts. The account switcher is the one place where the brand row changes; it never grows past the wordmark's size.

### Account Mark

The picture of an account, wherever accounts are listed: 22px in the switcher, 18px in its menu, 28px in the Accounts list, 16px in selects. Local wears Raven's own mark. A sync account is a Feed Icon letter tile, 4px corners and its initial in white, coloured from the account's own id, so two accounts of one service stay apart. It never loads a favicon: until sync is connected Raven does not contact an account's server for anything, and the mark keeps that promise.

### Settings Navigation

The Settings sidebar keeps the sidebar's tone, rows and type: a 38px window-button band (macOS, and Settings on Windows), a 30px muted "Back to reading" row with a left arrow, a 12px muted "Settings" label, then 30px items, each a 16px muted lucide icon and a 14px label: Feeds & folders (Rss), Rules (ListFilter), Import & export (ArrowDownUp), Accounts (CircleUserRound), Refresh schedule (Clock), Appearance (Palette), AI (Sparkles), Proxy (Network). The current item takes the Active tone, Ink and 500; the others sit in Sidebar Ink at 85%. Escape returns to reading when no dialog or menu is open.

### List Header

A 15px title with an "N unread" count, a segmented Unread/All switch (the shared segmented control: 24px segments in a muted track), the display-options button, the Catch up button and mark-all-read, then a filled 32px search field that turns to the pane background with a blue-tinted border on focus. Catch up is a 28px ghost Newspaper icon before Mark all as read, shown only when AI is ready and the source has unread articles.

### Reader Toolbar

A 52px bar with a hairline beneath. Left: Focus, Aa and Bionic. Focus is a 32px icon-only ghost toggle (`Maximize2` when off, `Minimize2` when on, neither mirrored) with the Selected Tint when pressed, the constant name Focus and a tooltip that says what it will do: Hide sidebar and list, or Show sidebar and list. It is never called full screen, which belongs to the View menu. Aa, named Text and width, opens a popover with the text size (slider, step buttons and reset) and, under a hairline, Width: a 13px label on the start side and a Fixed | Fluid segmented control on the end side, named by that visible label (`aria-labelledby`). The row wraps rather than truncates in a long language, and the control applies live. Right: Favourite as an icon, a 16px hairline separator, then Full article, Summarise, Listen, Share (menu: copy link, email link, and on macOS More…) and Open in browser, each an icon plus word in a 13px ghost button. Icon-only buttons carry tooltips.

The bar fits its own width by measuring, never by breakpoints, so any language's label length is handled. It tries three tiers in order and keeps the first whose content fits: (1) the layout above; (2) Full article, Summarise, Listen, Share and Open in browser drop their words and become 32px icon-only ghost buttons like Favourite, each keeping its accessible name and gaining a bottom tooltip; (3) Full article, Summarise, Listen and Open in browser move into a 32px ellipsis "More actions" button where Open in browser was (Full article keeps its loading and done icons, and is absent for podcasts and video; Summarise and Listen become checkbox items beside it), while Share stays as an icon. Focus, Aa, Bionic, Favourite and the separator never move. Buttons never truncate or wrap; the bar re-measures when its pane resizes, the language changes or the article changes.

Summarise sits right after Full article, an icon plus a word in a 13px ghost button, because both change what the reading pane shows. It is a pressed toggle like Full article, pressed while the summary is on screen, and shows a spinning icon while it works. It is absent when AI isn't ready, for podcasts and video, and for short text with no page to fetch.

Listen sits right after Summarise, an icon (`AudioLines`, not `Headphones`, which marks podcasts) plus a word in the same 13px ghost button. It is a pressed toggle with the Selected Tint, pressed while the Listen player is open for the article, and shows a spinning icon while the first audio is prepared. It is absent when AI isn't ready, for podcasts and video, and when the article has no text to read. When the chosen provider can't speak it stays in place, disabled, with a tooltip that names Gemini.

### Catch-up (reader)

The briefing that Catch up builds in the reading pane: a document set in the reader column, with topics as body headings, points on the reading scale, and citation chips as its only chrome.

- **Toolbar:** the 52px bar and hairline of the Reader Toolbar, with 13px ghost buttons at the end edge, each an icon plus a word. Stop (Square) while the briefing is running; Copy and Catch up again (RotateCw) once it is done, stopped or failed. Copy is absent while there is no text. In a narrow pane the buttons drop their words and keep their names and tooltips; they never truncate.
- **Document:** a headline "Catch-up: {source}", then a 12px muted tabular meta line joined by middle dots (article count, model, time, and "Stopped" when stopped). A line appears when not every unread article was sent, and another when newer unread articles have arrived. Topics are body h2s, and each point is a list item whose chips sit on a row of their own beneath its text, with more room below the row than above it, so a row reads as its point's.
- **Chips:** 22px tall, 12px medium, on the Muted ground with a hairline, 6px corners, a 14px feed icon and the title, cut at its logical end only when the row can't hold it. An unread article's title is 500 in Ink; once read it drops to 400 in Muted Ink, so progress through the briefing reads at chip scale. Hover takes the Active tone, because the Hover tone is the chip’s own Muted ground in light; focus takes the standard ring. No chip is blue. More than six collapse to a "+n" chip that reveals the rest in place. A chip for an article no longer in the library is disabled.
- **Not covered:** after the topics, a hairline, then a 13px "Not covered" heading with a tabular count and one row per sent article that no point cites: a 14px feed icon, the title at 14px weighted by read state, and a 12px tabular time. The group is absent when every article is cited.
- **Mark covered as read:** an outline small button at the end, "Mark {n} covered as read", that marks only the covered articles still unread. The existing toast offers Undo, the page stays put and the chips dim. It is absent when nothing qualifies.
- **Back to catch-up:** an article opened from a chip or a Not covered row shows a 13px link above its headline, with a 14px left arrow that mirrors in right-to-left text. It returns to the briefing at its previous scroll position.
- **States:** loading is a muted 13px line, "Reading {n} articles…". Streaming adds a thin caret that reduced motion removes. Stopped keeps the partial text and labels it Stopped. An error sits in a hairline box with 8px corners in the full-article error voice, above which any partial text stays; it offers one recovery action, "Open AI settings" or "Try again" (when Ollama on this computer can't be reached, fails or times out it offers both, "Try again" first). "No citations" and "nothing unread" each say so in one plain line. The stream itself is not announced; a single polite "Catch-up ready" status line is.

### Summary (reader)

The summary that Summarise writes above the article: a hairline box in the article column that reads as Raven's, not the author's, with a label line, a lead and a few points.

- **Place and box:** at the head of the article column, after the byline and the failing-feed notice and before the lead image or media. A hairline box with 8px corners and 16px padding, no fill and no shadow.
- **Label line:** 12px muted tabular text joined by middle dots: "Summary · {model} · from full article" (or "from feed text"), then "first part only" when the article was cut to fit, then "Stopped" when stopped. The model name is left to right. At the end edge of the same line sit 12px ghost text buttons: Stop while it works; Copy and Summarise again once it is done, stopped or failed. Copy is absent while there is no text.
- **Text:** the lead (one or two sentences) at the reading size in 500 weight, then the points as a list at 400 with the article body's markers and spacing. The block takes the reader's text size and leaves Bionic off. The model’s text carries `dir="auto"` and the `lang` of its output language; the label line, actions and errors follow the interface.
- **States:** fetching shows a muted 13px "Fetching the full article…" line; loading, "Reading the article…". Streaming adds a thin caret that reduced motion removes, and a half-written last line shows as plain text until it completes. Stopped keeps the partial text and labels it Stopped. Done is saved. Truncated adds a closing muted line. Too short says so in one plain line. An error shows any partial text, then the full-article error voice (amber alert icon, 13px muted) and one recovery action, "Open AI settings" or "Try again" (when Ollama on this computer can't be reached, fails or times out it offers both, "Try again" first).
- **Announcing:** the stream itself is not announced; a single polite "Summary ready" status line is. The block is a region named Summary, and every action is a button with a visible focus ring.
- **No AI colour:** no sparkle, no fill and no blue. The model's name in the label is how the reader knows whose words these are (The One Blue Rule).

### Listen player (reader)

The transport that Listen opens at the bottom of the reading pane: a 52px bar under the article scroller, so the article sits between two hairline bars and the controls stay reachable while the reader scrolls. It is the reader's own ground, not a new surface.

- **Place and surface:** a sibling of the scroller, so changing the article doesn't rebuild it. The reader's own ground (`reader-dark` / `reader-light`) with a 1px hairline on top: no fill, no card, no shadow. Its content sits in the article's column (68ch when Fixed, the full pane when Fluid) with the same 40px gutters, so the controls line up with the text above. Closing it gives the height back and nothing else moves.
- **Row:** one row, in this order: back 15 seconds (28px ghost icon), play and pause (the region's one primary: a 36px round Signal Blue fill with a white glyph), forward 15 seconds, then a 12px muted tabular label, the elapsed time, the speed (the 12px cycling button of the podcast player) and close (28px ghost icon with a tooltip, at the end edge).
- **Label:** "Voiced by {provider} · {model}" in 12px Muted Ink, cut at its logical end with a tooltip only when cut. The provider and model are left to right and never translated; the rest follows the interface. Truncated text adds "· first part only", the Summary's wording.
- **Scrubber:** a thin track on the bar's top hairline with an 8px hit area, the idiom the pane dividers use: the track in the Active tone, the played part in Ink, never blue. It is a focusable, labelled slider with the standard ring, and is inert until audio has arrived.
- **Numerals:** every time readout is tabular. The total length shows only once every piece of audio has arrived; until then, the elapsed time alone.
- **Fit:** measured, never by breakpoint, like the toolbar. Tier 1 is the row above; tier 2 drops the label to a second 12px line; tier 3 also drops the back and forward buttons and keeps the elapsed time. Controls never truncate or wrap.
- **States:** preparing opens the bar at once, with a spinner in the play button, "Preparing audio…" in the label and an inert scrubber, and no entrance animation. Buffering mid-article returns to the same spinner and label with the time frozen, and the audio that has arrived stays playable. Playing and paused swap the glyph, and each name includes the article's title. Done turns the button to Play, which restarts from the top; the bar stays until closed. Truncated adds a muted closing line when playback ends. An error adds a second 13px line in the full-article error voice (amber alert icon, translated message) with one text action, "Try again" or "Open AI settings"; audio already received keeps its controls.
- **Right to left:** the bar mirrors (close moves to the other edge), while the transport, scrubber and times stay left to right in one group, as the podcast player's do.
- **Announcing:** the bar is a region named Listen. Playback is not announced; a single polite "Audio ready" status line is, and an error is an alert. Focus stays on the Listen button when the bar opens and returns to it when it closes.
- **No AI colour:** no sparkle and no blue beyond the one primary. Reduced motion changes nothing, because the spinner is the only motion.

### Failing-Feed Notice

Under the reader byline, a quiet 13px line in Muted Ink with no box: a 16px amber alert icon, "Last refresh failed." and the feed's error, then a medium Ink underlined "Check feed settings" that opens the Feeds settings. It reports; it does not alarm. The full-article fetch error uses the same voice inside a hairline box with 8px corners.

### Update Line (sidebar foot)

One row at the top of the sidebar foot, above the refresh status line, and only when there is something to do: "Version 2.1.0 is ready · Restart to update" when an update has downloaded, or "Version 2.1.0 is available · Download" on a .deb or snap install, which can't update itself. It is the status line's own anatomy, 12px Muted Ink with a 6px leading dot, except that the dot is Primary, because under The One Blue Rule blue marks something new. The action is a medium Ink underlined text button, the Failing-Feed Notice's voice; Restart to update is disabled while an OPML import runs. Nothing shows while checking, downloading or after a failed check: those live in Settings › About. No box, badge, toast or motion. It wraps on a narrow sidebar rather than truncating, and a polite live region says each new version once.

### Settings Header and Connection Notice

A 20px title with a 14px muted description capped at 60ch and actions aligned right; below it a 12px notice in a 6px hairline box on half-strength Muted, with a 14px info icon: "Everything here is saved. Sync and the proxy aren't connected yet, so finding and adding feeds connects directly, without your proxy settings." It states what is saved and what is not wired, plainly, once per section. Groups below are 14px semibold titles with 13px muted descriptions, separated by hairlines.

### Bulk Table (Feeds and folders)

A hairline box with 8px corners. Once sync accounts exist, the section header gains a 160px small account select (16px mark and name in the trigger; mark, name and 12px muted subtitle in each option) that switches the open account, and the table starts fresh on each switch. In a sync account whose feeds can't be managed the header's New folder and Add feed are hidden, and one muted 13px line says why. A 32px filter field (15px search icon inset, hairline Input Edge border that turns blue on focus) and a 176px small folder select sit above it; the select offers All folders, each folder, Unfiled and "Can't reach", which shows only failing feeds and is what the import summary's "Show failing feeds" opens pre-selected. Header row is 36px in 12px muted medium; body rows are 48px with checkbox, feed icon at 18px with name and hostname, folder, a right-aligned tabular unread count, status (green dot "OK" or amber "Can't reach"), and a row menu. Selecting rows reveals a 40px bulk bar in the Selected Tint with a tabular "N selected" and 28px ghost buttons: Move to…, Export…, a red Delete…, and a square clear at the far end.

### Waiting and Refused Changes

A change to a sync account's feeds or folders shows as done at once. Until the service confirms it, it is marked, quietly: waiting is not a warning.

- **Waiting Mark:** a 14px Muted Ink clock after the name in the sidebar, beside the count, with the status in words as its label and tooltip ("Waiting to be sent", "Will be renamed").
- **Status cell:** in Settings › Feeds & folders the same clock, the status in 13px Muted Ink, a middle dot and an underlined Ink "Undo", in place of the usual status. A feed that will be added or unsubscribed is dimmed and can't be selected. Once the change was sent, Undo stays in place with `aria-disabled` and its tooltip says why. The focus goes to the next Undo, or to the filter field after the last. "Waiting" in the folder select filters both lists to these rows.
- **Sidebar foot:** one clause and one underlined button, "· 2 changes waiting · Show". A refusal takes its place: "· 1 change couldn't be made · Show". The dot before each part holds on to the words before it, so no line begins with one.
- **Refused box:** a hairline box with 8px corners above the filter, headed by a 16px amber alert icon and the count, with a ghost "Discard all" at the end. Each refusal is a 13px line naming the change, a 12px muted reason, a 28px outline "Try again" and a ghost "Discard". Five show, then "and N more". It stays until each is handled.
- **Answers:** one toast per change, when the service answers or when Raven knows it has to wait; the title says what happened, the 13px line why. A waiting change's toast carries Undo.

### Inputs / Fields

6px corners and an `input` hairline border (on Input Edge at 30% in dark). Two heights: 32px with 13px text for search, filter and the Add feed address, where the field sits in a toolbar or beside a 32px button; 36px with 14px text for form fields and full-width selects in dialogs and Settings forms, under 13px labels. Focus is a blue border plus the 3px half-strength ring (the hand-rolled filter field shifts only its border). Invalid fields take a red border and a 12px red message beneath, announced as an alert.

### Checkboxes and Radios

16px. Checkboxes have 4px corners and an Input Edge border; checked takes the Signal Blue fill and border with a white 14px check, and indeterminate (a folder partly chosen) takes the same fill with a white 14px minus. Radios are full circles with an Input Edge border and a blue dot. Labels are 14px (13px in nested lists), with a 12px tabular muted count after the label where one helps.

### Dialogs

Centered, 400 to 460px wide (folder 400, confirmation 420, Add feed 440, Edit feed 460; the rule editor alone is 560, for a condition's three controls on one line), 8px corners, over an 80% black scrim. A 15px title and 13px description, form fields with 13px labels, and a footer of small Cancel (outline) and confirm (primary or destructive) buttons. Destructive confirmations say exactly what happens to the data.

### Rules (Settings) and the Rule Editor

- **List:** one hairline box with 8px corners and hairline rows, no table header. A rule is a sentence, "**Hide** when the title has “grid”", in 14px with only the action at 500; with a name, the name takes that line (14px, 500) and the sentence drops to 13px Muted Ink. Below, a 12px muted line joined by a middle dot: where it applies, then an underlined Ink "N hidden" that opens the articles, or "New articles only". Then the switch and a 28px row menu. A rule that is off goes to Muted Ink, not to lower opacity.
- **Gone feeds:** a 14px amber alert icon, "Its feeds are gone." in amber 12px and an underlined Ink "Choose where it applies" take the place of that line, and the switch is disabled.
- **Editor:** a 560px dialog where only the form scrolls. What to do, When, Applies to, then the optional name; each condition is two selects and a field that wraps under them when the language needs the room. The match select and the remove buttons appear from the second condition on.
- **Preview:** under the form, over a hairline, always in sight: a 13px medium tabular "Matches 3 of 40 articles from the last 7 days", then up to five 12px titles with their feed in Muted Ink. The space for five is always held (two in a window under 700px high), so nothing moves while typing. More than half adds an amber icon and one sentence beside the count; it never blocks saving.
- **Feed picker:** a 320px popover with a filter, then a checkbox tree by account and folder. A folder's box shows a minus when only some of its feeds are chosen.
- **Hidden articles:** the list header with a 28px ghost back arrow before the title, and without the Unread/All switch, Catch up and Mark all as read.

### Add Feed Dialog (two steps)

The 440px dialog runs address, then choose, and the steps cross-fade in place.

- **Address:** a 13px description, then a field with a 16px muted search icon inset left beside a primary "Find feeds" button. Errors sit beneath as a 12px red message with an optional 12px Muted Ink recovery line ("Paste the feed's own address instead…"), announced as an alert; typing clears them.
- **Finding:** the button reads "Finding…" with a spinner, and below it a skeleton drawn as the result list itself: three hairline rows of pulsing Muted bars in the bordered 8px box, then a 12px muted "Checking {host} for feeds…" with a ghost Cancel. The skeleton shows the shape of the answer, not a generic spinner.
- **Choose:** the description becomes the site's 16px feed icon and a tabular "N feeds found on host". Results are a bordered 8px list (up to 320px, scrolling) of hairline rows (70%), 10px by 12px, with hover tone: a checkbox, a 14px medium title, a 12px muted short URL, a 12px tabular meta line joined by middle dots ("Atom · 10 items · Updated 2h ago") and a 12px muted "Latest:" line with the title at 80% Ink. A feed already followed shows a neutral **Following** pill (12px medium Muted Ink on Muted, full round, 2px by 8px), a checked, disabled box, and the row at 70% opacity.
- **Single result:** the checkbox gives way to a 16px muted type icon (Rss, Headphones for podcasts, PlaySquare for video), the title asks "Subscribe to this feed?" and the button reads "Subscribe".
- **Footer:** an "Add to" folder select (13px label, 208px small trigger), then a ghost muted "Different address" with a back arrow on the left and a small primary subscribe button on the right, its count in tabular numerals ("Subscribe to 2 feeds").

### Import & Export (Settings)

One Settings section, two groups, and an import that walks four states in place. The import lives in a store, so it keeps running when the reader goes back to reading. Import and export always work on Local, whichever account is open; once sync accounts exist the import group's description ends "Imported feeds are added to Local."

- **Idle:** a drop zone, 8px corners and a 1px dashed hairline border, 32px by 24px padding, centred: a 20px muted FileUp icon, "Drop an OPML file here" at 14px medium, an outline "Choose file…" and a 12px muted note ".opml or .xml, up to 5 MB". While a file is dragged over it the border turns Signal Blue and the ground takes the Selected Tint. A file that can't be read leaves a 12px red alert line beneath ("…isn't an OPML file. Export your subscriptions as OPML from your other reader and try again.").
- **Preview:** a 13px file line (16px muted file icon, the file name at 500, a muted tabular "· 7 feeds in 3 folders", and a 12px muted "Choose a different file" that underlines on hover), then a 12px tabular count line joined by middle dots ("6 new · 1 already following · 1 can't be imported · 2 duplicates merged"). Below it the folder tree: a hairline box with 8px corners, up to 420px tall and scrolling. Each folder opens with a sticky header on the pane background with a hairline beneath, 8px by 12px: a tri-state checkbox, the name at 13px semibold, a 12px muted "New folder" or "Existing folder", and a right-aligned 12px tabular "N feeds". Feed rows are 48px, indented to 40px with 12px on the right and 70% hairlines between them: a checkbox, an 18px Feed Icon, then a 13px title over a 12px muted host. A new feed's whole row is its label, so a click anywhere toggles it, with Muted at 50% on hover; its tile is the letter tile it will get once added. A feed already followed is shown as it already is: no checkbox (an empty 16px slot keeps the column), the library's own tile, the title in Muted Ink, no hover, and the neutral Following pill. A feed on the reader's own network is offered unticked and carries a neutral "Local network" pill whose tooltip says it is imported only if ticked. Entries that can't be imported wait in a collapsed disclosure, a 12px muted summary behind a 14px chevron that rotates 90 degrees, listing each title in Ink and its reason in Muted Ink. The footer is a small primary "Import N feeds" with a tabular count and a muted ghost Cancel.
- **Importing:** a 13px tabular "Checking X of Y", with "· N failed" in Muted Ink once anything fails, and a 32px muted ghost "Stop checking" set flush right; under it a 6px fully rounded progress bar, Muted track and Signal Blue fill, exposed as `role="progressbar"` with its value; then a 12px muted reassurance that the feeds are already in the library.
- **Done:** a `role="status"` summary at 14px medium, tabular ("Added 6 feeds · imported 427 articles"), a 12px muted note if checking was stopped early, and, when feeds failed, a hairline box with 8px corners and 10px by 12px padding: a 16px amber alert-circle icon with "N feeds couldn't be reached" at 13px, up to five 12px lines of title in Ink and error in Muted Ink ("and N more" after that), and an outline "Show failing feeds" that opens Feeds & folders filtered to "Can't reach". A muted ghost "Import another file" resets. If the import finishes while this section is out of sight, a toast reports it instead: "Imported N feeds", and when some failed, "N can't be reached" as its description with a "Show failing feeds" action.
- **Export:** a radio group, "Everything" with a 12px tabular feed count, or "Choose folders", which reveals an indented list of 13px folder checkboxes with counts (Unfiled included when it has feeds). An outline "Export N feeds…" with a download icon saves the file and confirms with a toast.

### Toasts

Bottom centre, four seconds, on the Popover tone with a hairline border and 6px corners, a 16px lucide status icon. A success names what happened ("Exported 15 feeds") with the saved path as the description and one action, "Show in Finder" on macOS and "Show in folder" elsewhere. Failures say what to do next ("Choose another folder and try again."). A failed save of the library uses one fixed toast id, so a repeat replaces the notice on screen rather than stacking a second; the variant for a library over the store's size limit stays until dismissed, because the reader is losing work and must not miss it.

### Accounts (Settings)

The Accounts section lists every account and describes one at a time. The header carries a small primary "Add account" (hidden while the add form is open).

- **List:** a hairline box with 8px corners and 70% hairlines between rows. Rows are 56px full-width buttons with 16px sides: a 28px Account Mark, the name at 14px medium over a 12px muted subtitle, and at the right either a 12px tabular feed count (Local, always first) or a neutral "Not connected yet" pill (sync accounts). The row being described takes the Selected Tint through `aria-pressed`; others take the Hover tone on hover.
- **Details:** a Settings group below the list, titled with the account's name, its description saying plainly what is stored and what isn't connected. Inside, at most 520px wide: for a sync account a 36px Name field that saves on commit (Enter or blur), with Escape reverting and an empty name falling back to the service's; then a two-column definition list at 13px, muted 128px terms beside Ink values (Stored, Feeds, Unread for Local; Service, Server, the sign-in and where the secret is kept for a sync account), counts tabular. Then an outline "Open in reader" with a trailing arrow and, for sync accounts, a muted ghost "Remove account…" with a trash icon, which confirms in a destructive dialog that says exactly what is forgotten and that nothing changes on the server.
- **Add form:** opt-in, shown only when asked for (from the header or the switcher's "Add account…"), in place of the details. Three service option cards in a row (8px corners, hairline border, the chosen one with a Signal Blue border on the Selected Tint, each a radio, the service name at 14px medium and a 12px muted blurb), then 36px fields under 13px labels, with a "Name (optional)" last whose 12px muted helper explains when a name helps. An unnamed account takes the service's name, numbered when that name is already showing ("Miniflux 2"). Small primary "Add account" and ghost Cancel. Success is a toast naming the account, with "Its credentials are encrypted in your system keychain."

### AI (Settings)

Settings › AI is built from the same parts as the other sections: a Settings Header whose notice line is its own ("AI requests follow your proxy settings, except to Ollama on this computer."), then groups separated by a hairline. Nothing here is decorative, and no part of it uses a second accent: the One Blue Rule holds, and a failure is Destructive text, never a coloured banner.

- **Switch row:** "Use AI features" at 14px medium with a Switch at the end edge, and under it the four disclosure lines at 13px muted: what is sent, where it goes, when, and the free-tier caveat. They sit above the switch's effect and stay visible once it is on, so the reader sees what is sent before and after turning it on. Off, nothing else on the page appears.
- **Provider:** six radio cards in the Accounts card pattern (8px corners, hairline border, the Primary hairline on the checked one), each a name at 14px medium over a 12px muted blurb. A provider with a saved key carries a small "Key saved" pill (the Active tone, 11px). Provider names are product names and are never translated.
- **API key:** one row. With no key, a 36px password field (always `dir="ltr"`, monospace 13px, never echoed back), a compact "Save key" button that reads "Checking…" while the key is tried, and a primary-coloured text link with an external-link icon to the provider's key page. A rejected or unreachable key is a 12px Destructive line under the field in `role="alert"`, with Try again when the cause is the network. With a key, a check icon and "Saved in your system keychain" at the start edge and two compact outline buttons at the end, "Replace key…" and "Remove key…"; removing asks first in a confirm dialog. If the keychain is unusable the field is replaced by the one error line.
- **Server:** takes the API key group's place when Ollama is chosen. One row: a 36px address field (always `dir="ltr"`, monospace 13px, holding the saved address) and a compact "Connect" button that reads "Connecting…" while it asks, with a primary-coloured "Get Ollama" link below. Under the field, one line at a time: a 12px Destructive line in `role="alert"` for an address that isn't on this computer or a server that can't be used, or a check icon and "Connected" at 13px muted. The Model group follows once a list or a saved model exists; a 12px muted line under Test connection says the first run can take a few minutes.
- **Model:** a combobox and a 36px icon button to refresh the list. The field shows the chosen model's name; the list opens in a popover on the Popover tone with each model as a 13px name over its 12px muted id (`dir="ltr"`), its context size in tabular numerals, and the "Suggested" pill on the suggestion. It filters as you type by name or id, and its empty states say what is true: loading, no text models for this key, no match for what was typed. A chosen model the provider no longer offers is named in a Destructive line under the field. Below it a compact outline "Test connection" shows its answer inline at 13px: a check icon, the model and the time in seconds on success, or the error's message in Destructive.
- **Language of AI writing:** a small select, "Your interface language ({language})" with the language in its own name, or "Each article's own language".

### About (Settings)

The last Settings section, with an Info icon. A Settings Header whose notice says what a check sends ("Checking asks GitHub for the latest release. Nothing about you or your library is sent."), then the identity block: the Raven mark at 40px, "Raven Reader" at 15px semibold and "Version 2.0.0" at 13px Muted Ink in tabular numerals, selectable for bug reports. Below a hairline the Updates group: a 14px Ink status sentence in a polite live region, a 13px muted second line, a muted Release notes text button, and at most one action at the end edge. Up to date, never checked and a failed check offer an outline Check for updates (Try again after a failure; disabled with a spinner while checking); a downloaded update offers the primary Restart to update; a .deb or snap install offers the primary Download from GitHub; downloading offers nothing and shows a 6px Muted track with a Primary fill from the start edge and the percent in tabular numerals. A failed check carries a 16px amber alert icon (The Status Is Not Brand Rule: a failed check isn't data loss, so no red) and the translated error with what to do next. Below a second hairline, flush with the status sentence, the switch row "Check for updates automatically", whose hint promises background downloads only on an install that can update itself.

### Language Picker

The first group in Settings › Appearance, above Theme: the group title "Language", a 12px muted description ("Menus, buttons and messages. Articles stay in the language they were written in."), and a 36px Select no wider than 320px. The first item is "System (Deutsch)": "System" in the current language with the resolved language's endonym in brackets, then a separator. After it come the 15 endonyms in one fixed order for every interface language (Latin-script alphabetically, then Cyrillic, Arabic, Japanese, Simplified and Traditional Chinese), so a reader who has switched to a language they can't read can still find their own. Each item shows the endonym at 14px in Ink and, after it, the name in the current language at 12px in Muted Ink, hidden when the two are the same. Every endonym carries its own `lang` (and `dir`), so 日本語 renders in a Japanese face and screen readers pronounce each correctly. The selected item takes the Select's own check; the trigger shows the endonym only. Choosing applies at once, with no confirm and no toast. In development builds a "Development" group lists the two pseudo-locales; a packaged build never does.

### Not-Connected States

A sync account that hasn't connected says so by name, once, in each pane that would otherwise be empty. The article list centres a 24px muted cloud-off icon, "{name} isn't connected yet" at 14px medium, a 13px muted line capped at 288px saying the account's feeds from its host appear here once sync is connected, and an outline "Open Local". The reader pane shows Raven's 48px mark (80% opacity, lightly desaturated) over "Nothing to read in {name} yet" at 15px medium, the same stance as its usual "Pick an article to start reading". The list's version keeps the shape of the list's other empty states: a 24px muted icon, a 14px medium line, a 13px muted explanation and at most one outline action.

### Feed Icon

A square with 4px corners at the size the context asks for (14px in meta lines, 16px in dialogs, 18px in tables and the import preview). The same letter tile is a sync account's Account Mark, without the favicon. It shows the feed's initial, white semibold at 58% of the size, on the feed's colour until the favicon has loaded, then fades the image in over 150ms; if the image fails it stays on the letter tile. A failing or paused feed's icon drops to 60% opacity and greyscale.

### Article Images

Paragraphs, lists and quotations in the article body are 1.05em apart, however many wrappers a page or feed puts around them.

Images in the article body take 8px corners and the Muted ground while they load, so a loading image holds a quiet tone rather than a hole. The lead image is skipped when the body already contains it, at any size; an article never shows the same picture twice. A picture is never enlarged: one narrower than the column shows whole, at its own size.

Full article answers under the byline, never after the text, in a hairline box with 8px corners and 13px muted text. A failure has the amber alert icon, Try again and Open in browser. A page with no more text than the feed is not a failure: it has a muted info icon and Open in browser. When the reader has scrolled past it, the pane goes to the notice.

### Code Block

The existing box (Muted ground, hairline, 8px corners) with a strip inside its top edge: the language name in 12px medium Muted Ink at the start, and a 28px ghost icon button (16px copy icon, 6px corners, Active tone on hover) at the end. The button is hidden until the block is hovered or holds focus, but it stays in the tab order, and it shows when focused. Code never wraps: long lines scroll sideways, and the scrolling `pre` is keyboard-focusable with a visible 2px ring. Code is always left to right, in every interface language, and keeps the 0.82em monospace of the body. Colour comes from the syntax tokens.

### Article Table

Tables that hold data, in article bodies: a hairline box with 8px corners, hairlines between rows and none between columns, a Muted header row in semibold Ink, cells at 0.84em aligned to the top and the start with tabular numerals. The author's own column alignment and merged cells are kept; the author's colours are not. A caption sits inside the box above the header in Muted Ink. A table wider than the column scrolls sideways inside its box, which is then keyboard-focusable with a visible 2px ring. Tables used for page layout get none of this.

### Motion

State changes only. The default transition is 160ms on an exponential ease-out, `cubic-bezier(0.16, 1, 0.3, 1)`, set through `@theme` (`--default-transition-duration`, `--default-transition-timing-function`), so every transition utility settles fast and lands softly. Hover, selection, chevron and star transitions pin 150ms; the unread dot fades in over 200ms and out over 300ms when an article opens; all on the same curve. Menus and popovers use the primitives' fade and 95% zoom. Dialog steps cross-fade (160ms in, 100ms out) rather than slide; favicons fade in over 150ms once loaded; loading skeletons pulse in Muted. The import progress fill moves its width over 200ms; the drop zone's dragged-over tint and the disclosure chevron take the 160ms default. A global reduced-motion rule cuts every transition and animation to 0.01ms, except the busy spinner (`animate-spin`), which keeps its 1s turn because it is the loading signal. Panes and rows have no entrance animation.

## Do's and Don'ts

### Do:

- **Do** keep the blue to unread dots, selection tint and chosen-option borders, primary buttons, body links, focus rings, an active drop target and progress fills; use `signal-dark` for marks and `link-dark` for body links in dark.
- **Do** separate panes with tone plus a 1px hairline (`hairline-dark` / `hairline-light`).
- **Do** set UI text at 12, 13, 14 or 15px, and reading text at 18px on 68ch (or the full pane in Fluid) with 1.7 leading.
- **Do** label toolbar actions with an icon plus a word; give icon-only buttons a tooltip and an aria-label.
- **Do** use lucide icons at 16px in controls (14 to 15px in dense headers and meta lines), on the app-wide 1.75 stroke; don't override it per icon.
- **Do** use tabular numerals for every count, time and size.
- **Do** keep state changes to 150 to 200ms on the default ease-out (160ms, `cubic-bezier(0.16, 1, 0.3, 1)`) and let reduced motion remove them.
- **Do** show pressed toggles as Selected Tint with an Ink label, not as blue text.
- **Do** name the open account wherever its state is reported (the sidebar foot, empty states, tooltips on unavailable actions), and say plainly what isn't connected.
- **Do** use the one neutral pill (12px medium Muted Ink on Muted, full round, 2px by 8px) for a quiet fact about a row: Following, Local network, Not connected yet.
- **Do** use logical utilities only (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`, `border-s`, `rounded-s`), and give a horizontal transform an `rtl:` counterpart.
- **Do** bidi-isolate interpolated names where direction can differ (a right-to-left interface, or right-to-left content in any interface); the translator does it, so don't concatenate fragments.
- **Do** mark every endonym, and any text in a language other than the interface's, with its own `lang`.

### Don't:

- **Don't** put shadows on panes, rows, cards or notices; only floating overlays cast one.
- **Don't** lighten the dark theme to grey; the reader stays at `reader-dark`.
- **Don't** use amber, green or red for anything but status.
- **Don't** put a white label on `signal-dark`; labelled fills use `accent`.
- **Don't** add a second typeface or a display size to the UI chrome.
- **Don't** add entrance choreography to panes, lists or rows.
- **Don't** animate the panes or the reading column when Focus or the width changes; both change in one frame.
- **Don't** load a favicon or anything else from a sync account's server before sync is connected; its mark is a letter tile.
- **Don't** use physical `left`/`right` utilities, or mirror media controls, brand marks and addresses.
- **Don't** put `text-transform`, italics or letter-spacing on translated strings.
- **Don't** truncate a button label, an error or a description to make a translation fit.
- **Don't** set Mica or acrylic; panes stay opaque.
