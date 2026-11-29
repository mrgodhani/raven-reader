---
version: 1
slug: "src-renderer-src-app-vue"
primary_target: "src/renderer/src/App.vue"
related_targets: ["src/renderer/index.html"]
---

# Raven Reader app shell (main window + Settings page)

Scope: the whole Electron renderer, which is the three-pane reading window plus the full-page Settings view. Mode: Operate (sidebar, list, settings), with the reading pane in Read mode.

Audience and job: heavy feed readers triaging hundreds of items a day, then settling into one article. Task frequency: all day, short sessions. Key states: empty library, empty folder, empty search, unread and read rows, favourite, full-article loading and failure, podcast and video items, failing feed, unsaved and saved settings.

Constraints: the user's pins are Inter (Notion/Linear-like), midnight-black dark mode, minimalist, Slack-style resizable three panes, one continuous newest-first list, a labelled reader toolbar (Full article, Share, Open in browser, Aa size, Bionic, Favourite), Settings reached from the sidebar foot, configurable list rows, and every setting persisted. Tailwind + shadcn-vue. Sample data only in this phase.

## Direction contract

THESIS: The category standard, played straight. A calm three-pane reader with Reeder's reading pane, Linear's density and Notion's type. It refuses every quirk and every piece of chrome that competes with the article.

OWN-WORLD: Dark is midnight black: reader #08090A, list #0B0C0D, sidebar #0F1011, 1px hairlines #1F2023, text #F7F8F8 / #8A8F98. Light is white panes on a #F7F7F8 sidebar with #E6E6E9 hairlines. Colour comes from one neutral scale and one blue accent (#4C8DFF dark, #2F6FEB light), used only for unread dots, selection tint, primary actions and focus rings. Inter for everything, at 12/13/14/15px UI steps, with 18px reading text on a 68ch measure. 6px radius, lucide icons at 16px and 1.75 stroke, tabular numerals for counts.

STORY: The reader opens the app and sees at once what's new and where. They scan one newest-first list and open an article, which marks it read. They read without distraction, change the size or turn on Bionic, then favourite it, share it, fetch the full text or open the original. In Settings they manage feeds and folders in bulk, add sync accounts, set the refresh schedule, proxy and appearance, and every choice is still there next launch.

FIRST VIEWPORT: Three resizable panes at 1440×900. Sidebar about 18% (resizable, remembered): logo with an add-feed button; All articles, Today and Favourites. Every sidebar count is an unread count. The source is named “All articles” rather than the sketch’s “Unread” because the list header’s Unread/All switch owns that filter, and the list header shows “N unread” to confirm what the counts mean (amended after the finish review); folders that expand to feeds with favicons and counts; the foot holds sync status and the Settings button. List 400px: title, unread count, Unread/All switch, display-options popover and mark-all-read, then search, then rows with a blue unread dot, a 600-weight title, a two-line summary, feed icon and name · time · read time, and a 56×44 thumbnail on the right. Reader fills the rest: toolbar with Aa and Bionic on the left, and Favourite | Full article · Share · Open in browser on the right, over the article on a 68ch measure. The primary action is opening an article from the list.

FORM: The category standard, the canon card. It is not on the ordered list: the user took it in round 3 (bolder hand) after rejecting two full hands. seed:fd214618a12bd9eb. Signature interaction: the display options apply live, so toggling Summary, Thumbnail, Feed or Reading time reflows the list in place and persists. Motion grammar: 150–200ms ease-out state changes only. The unread dot fades and the count ticks down when an article opens. There is no entrance choreography, and reduced motion removes all transitions.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- Real favicon fetching, feed fetching, service sync, scheduler and proxy wiring belong to the next phase. This build ships the UI on persisted sample data.
- Which AI features ship is undecided, so the build shows no AI UI.
