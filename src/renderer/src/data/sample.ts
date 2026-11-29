// SAMPLE LIBRARY. Fictional publications on reserved .example domains, with authored copy.
// Photos are real (Unsplash License, credited per article); the two Blender films are real
// Creative Commons videos from Blender's official YouTube channel. Replace once fetching lands.
import type { Article, ArticleState, Feed, Folder, LibraryState } from '@shared/types'

const folders: Folder[] = [
  { id: 'folder-design', name: 'Design' },
  { id: 'folder-science', name: 'Science' },
  { id: 'folder-listen', name: 'Listen & Watch' },
  { id: 'folder-tech', name: 'Technology' }
]

const feeds: Feed[] = [
  {
    id: 'margins',
    title: 'Margins & Measures',
    url: 'https://marginsandmeasures.example/feed',
    siteUrl: 'https://marginsandmeasures.example',
    folderId: 'folder-design',
    color: '#B4462E',
    kind: 'article',
    status: 'ok'
  },
  {
    id: 'grid',
    title: 'Grid Theory',
    url: 'https://gridtheory.example/rss',
    siteUrl: 'https://gridtheory.example',
    folderId: 'folder-design',
    color: '#2F5D8A',
    kind: 'article',
    status: 'ok'
  },
  {
    id: 'studio',
    title: 'Small Studio Journal',
    url: 'https://smallstudio.example/feed.xml',
    siteUrl: 'https://smallstudio.example',
    folderId: 'folder-design',
    color: '#7A6A3A',
    kind: 'article',
    status: 'ok'
  },
  {
    id: 'field',
    title: 'Field Station',
    url: 'https://fieldstation.example/atom.xml',
    siteUrl: 'https://fieldstation.example',
    folderId: 'folder-science',
    color: '#3F6E4E',
    kind: 'article',
    status: 'ok'
  },
  {
    id: 'deeptime',
    title: 'Deep Time Weekly',
    url: 'https://deeptime.example/feed',
    siteUrl: 'https://deeptime.example',
    folderId: 'folder-science',
    color: '#4A4F7A',
    kind: 'article',
    status: 'ok'
  },
  {
    id: 'signal',
    title: 'Signal Path',
    url: 'https://signalpath.example/podcast.xml',
    siteUrl: 'https://signalpath.example',
    folderId: 'folder-listen',
    color: '#8A3A6A',
    kind: 'podcast',
    status: 'ok'
  },
  {
    id: 'blender',
    title: 'Blender',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCSMOQeBJ2RAnuFungnQOxLg',
    siteUrl: 'https://www.youtube.com/@BlenderOfficial',
    folderId: 'folder-listen',
    color: '#E87D0D',
    kind: 'video',
    status: 'ok'
  },
  {
    id: 'kernel',
    title: 'Kernel Notes',
    url: 'https://kernelnotes.example/index.xml',
    siteUrl: 'https://kernelnotes.example',
    folderId: 'folder-tech',
    color: '#3A3F4A',
    kind: 'article',
    status: 'ok'
  },
  {
    id: 'packet',
    title: 'Packet & Pixel',
    url: 'https://packetandpixel.example/feed',
    siteUrl: 'https://packetandpixel.example',
    folderId: 'folder-tech',
    color: '#2E7D7A',
    kind: 'article',
    status: 'error',
    lastError: 'Couldn’t reach packetandpixel.example: the server timed out after 30 seconds.'
  }
]

const credit = (name: string): string => `Photo: ${name} / Unsplash`
const p = (...paras: string[]): string =>
  paras.map((t) => (t.startsWith('<') ? t : `<p>${t}</p>`)).join('')

type Seed = Omit<Article, 'publishedAt'> & { ageHours?: number; publishedAt?: string }

const items: Seed[] = [
  {
    id: 'margins-quiet-return',
    feedId: 'margins',
    ageHours: 1.3,
    author: 'Ines Okafor',
    title: 'The quiet return of the personal website',
    url: 'https://marginsandmeasures.example/2026/quiet-return',
    summary:
      'For a decade the personal website was something you apologised for. This autumn, the people I follow started writing at home again.',
    thumbnail: 'sample:photos/180.webp',
    thumbnailCredit: credit('Galymzhan Abdugalimov'),
    contentHtml: p(
      'For a decade the personal website was something you apologised for. It was the thing you meant to update, the domain you renewed out of guilt, the about page that still listed a job you left in 2017. This autumn, something shifted: the people I follow started writing at home again.',
      'None of them announced it. A feed reappeared in my reader, then another, each one a little plainer than the platforms they had left behind. No hero images, no newsletter pop-ups, no cookie banner the size of a parking ticket. Just a title, a date and a few hundred careful words.',
      '<h2>What changed</h2>',
      'Part of it is fatigue. When every platform asks you to perform for an algorithm, a page that simply sits there, unranked and unhurried, starts to feel like a luxury. Part of it is tooling: a static site now takes an afternoon, and feeds never went away. They just stopped being fashionable.',
      '<blockquote>A website is the only place on the internet where you get to decide what the margins are.</blockquote>',
      'The most interesting change is in the writing itself. Without a feed ranking every post against every other, people write for the reader who chose to subscribe. Posts get longer, then shorter, then stranger. Someone I follow now publishes a single paragraph every Sunday morning, and it is the best thing I read all week.',
      'If you have a site gathering dust, this is your sign. Fix the about page. Write one thing. Somebody will read it in a quiet app like this one, at a desk, with a cup of something warm.'
    )
  },
  {
    id: 'grid-hate-grids',
    feedId: 'grid',
    ageHours: 1.9,
    author: 'Tomás Lindqvist',
    title: 'A grid system for people who hate grid systems',
    url: 'https://gridtheory.example/posts/grids-for-grid-haters',
    summary:
      'Twelve columns are a habit, not a law. A looser system that still lines up when you need it to.',
    contentHtml: p(
      'Twelve columns are a habit, not a law. Here is a looser system that still lines up when you need it to, and gets out of the way when you don’t.'
    ),
    fullContentHtml: p(
      'Twelve columns are a habit, not a law. Here is a looser system that still lines up when you need it to, and gets out of the way when you don’t.',
      'Start with the content’s natural measure, not the viewport. A paragraph wants roughly sixty-five characters; a caption wants half that. Those two numbers already give you a rhythm: a full measure and a half measure. Most layouts need nothing else.',
      'Then pick one spacing unit and refuse to invent another. Four pixels, eight pixels, it does not matter. What matters is that every gap on the page is a multiple of it, so the eye reads the page as one system even when nothing sits in a column.',
      'Finally, allow exactly one exception per page. A photograph that bleeds, a pull quote that hangs into the margin. The exception only works because everything else held the line.'
    )
  },
  {
    id: 'signal-112',
    feedId: 'signal',
    ageHours: 2.6,
    author: 'Signal Path',
    title: 'Ep. 112: Rebuilding a synth from a schematic',
    url: 'https://signalpath.example/episodes/112',
    summary:
      'We trace a 1970s monosynth from a photocopied schematic to the first note. Sample episode: plays a 30-second tone.',
    thumbnail: 'sample:photos/145.webp',
    thumbnailCredit: credit('Lucas Boesche'),
    media: {
      kind: 'audio',
      src: 'sample:audio/sample-tone.wav',
      type: 'audio/wav',
      durationSec: 30
    },
    contentHtml: p(
      'This week we trace a 1970s monosynth from a photocopied schematic to its first note: sourcing parts that stopped being made decades ago, calibrating oscillators by ear, and the moment a capacitor the size of a fingernail decides whether the whole thing works.',
      '<h2>In this episode</h2>',
      '<ul><li>Reading a schematic when half of it is coffee stain</li><li>Why vintage oscillators drift, and why people love it</li><li>A listener question about pedal power supplies</li></ul>',
      'Sample episode: the player above plays a 30-second tone so you can try playback controls offline.'
    )
  },
  {
    id: 'margins-timetable',
    feedId: 'margins',
    ageHours: 3.1,
    author: 'Ines Okafor',
    title: 'What we learned redrawing a 1920s railway timetable',
    url: 'https://marginsandmeasures.example/2026/railway-timetable',
    summary:
      'Column rhythm, rules and the long life of tabular type, from a 1926 timetable we rebuilt by hand.',
    thumbnail: 'sample:photos/197.webp',
    thumbnailCredit: credit('Kholodnitskiy Maksim'),
    contentHtml: p(
      'A railway timetable is a table that has to survive being read on a moving platform by someone who is late. We spent a month redrawing one from 1926 to understand how it managed that.',
      'The answer is mostly restraint. One typeface, three weights, rules only where a reader’s eye would otherwise slip a row. Figures are all the same width, so the minutes line up in columns without any visible grid at all.',
      'The lesson for screens is unglamorous: tabular figures, generous row height, and the courage to leave a column empty rather than fill it with a dash.'
    )
  },
  {
    id: 'field-storm-front',
    feedId: 'field',
    ageHours: 4.6,
    author: 'Ruth Abernathy',
    title: 'A storm front, logged minute by minute',
    url: 'https://fieldstation.example/notes/storm-front',
    summary:
      'Pressure fell nine hectopascals in three hours. What the instruments saw before anyone on the beach did.',
    thumbnail: 'sample:photos/350.webp',
    thumbnailCredit: credit('Forrest Cavale'),
    contentHtml: p(
      'At 14:10 the barometer at the station began to fall, slowly at first. By 17:00 pressure had dropped nine hectopascals, the wind had backed from west to south, and the first squall line was visible from the cliff path.',
      'Nobody on the beach noticed until 16:40, when the light went flat and the gulls left. The instruments had been saying it for two and a half hours. That gap, between what the record shows and what a person feels, is why we keep logging every minute.'
    )
  },
  {
    id: 'studio-desk',
    feedId: 'studio',
    ageHours: 22,
    author: 'Mara Ellison',
    title: 'Studio diary: a desk that finally works',
    url: 'https://smallstudio.example/diary/desk',
    summary:
      'Three desks, two backs and one very patient carpenter later, the studio has a desk we no longer fight.',
    thumbnail: 'sample:photos/201.webp',
    thumbnailCredit: credit('Craig Garner'),
    contentHtml: p(
      'Three desks, two sore backs and one very patient carpenter later, the studio finally has a desk we don’t fight with. The secret was boring: measure the elbows, not the room.',
      'It is seventy-two centimetres high, deeper than any catalogue desk, and has nothing on it that we did not use this week. Everything else lives in a drawer we have agreed never to open in public.'
    )
  },
  {
    id: 'kernel-sqlite',
    feedId: 'kernel',
    ageHours: 26,
    author: 'Dev Raman',
    title: 'Tuning SQLite for a million rows on a laptop',
    url: 'https://kernelnotes.example/sqlite-million-rows',
    summary:
      'WAL mode, one index and a transaction per batch took our import from four minutes to six seconds.',
    contentHtml: p(
      'Our feed reader test fixture has a million articles in it, and importing them took four minutes. Three changes brought that down to six seconds.',
      'First, write-ahead logging, so readers stop blocking the writer:',
      '<pre><code>PRAGMA journal_mode = WAL;\nPRAGMA synchronous = NORMAL;</code></pre>',
      'Second, one transaction per batch of a thousand rows instead of one per row. Third, create the index on <code>published_at</code> after the import, not before. None of this is new, which is rather the point.'
    )
  },
  {
    id: 'deeptime-ice',
    feedId: 'deeptime',
    ageHours: 30,
    author: 'Henrike Vos',
    title: 'What ice cores tell us about 800,000 years of air',
    url: 'https://deeptime.example/2026/ice-cores',
    summary:
      'Tiny bubbles trapped in Antarctic ice are the longest continuous record of the atmosphere we have.',
    thumbnail: 'sample:photos/393.webp',
    thumbnailCredit: credit('Alex Talmon'),
    contentHtml: p(
      'Tiny bubbles trapped in Antarctic ice are the longest continuous record of the atmosphere we have. Here is how researchers read them.'
    ),
    fullContentHtml: p(
      'Tiny bubbles trapped in Antarctic ice are the longest continuous record of the atmosphere we have. Here is how researchers read them.',
      'Snow that falls on the high plateau never melts. Year after year it is buried and compressed until, about a hundred metres down, it becomes ice and seals off small pockets of the air above it.',
      'Drill three kilometres down and you reach air from roughly 800,000 years ago. Crush a sample in a vacuum, measure what escapes, and you have a reading of carbon dioxide from a world before people.',
      'The record shows eight ice-age cycles, each with carbon dioxide swinging between about 180 and 300 parts per million. Today’s reading sits well outside that range.'
    )
  },
  {
    id: 'margins-hyphenation',
    feedId: 'margins',
    ageHours: 34,
    author: 'Ines Okafor',
    title: 'Hyphenation is a feature, not a bug',
    url: 'https://marginsandmeasures.example/2026/hyphenation',
    summary: 'On ragged edges, soft hyphens and why browsers finally got it right.',
    contentHtml: p(
      'For years the advice was simple: never justify text on the web, and never hyphenate. Both rules came from browsers that did each badly.',
      'That has quietly changed. Modern engines hyphenate with real dictionaries, and a gently hyphenated ragged edge is calmer to read than one with ragged holes in it. Turn it on for long-form text, keep it off for headings, and let the paragraph breathe.'
    )
  },
  {
    id: 'field-fog',
    feedId: 'field',
    ageHours: 50,
    author: 'Ruth Abernathy',
    title: 'Why the fog on this coast arrives at four',
    url: 'https://fieldstation.example/notes/four-oclock-fog',
    summary:
      'A sea breeze, a cold current and a very punctual afternoon. The physics behind the station’s favourite visitor.',
    thumbnail: 'sample:photos/334.webp',
    thumbnailCredit: credit('Kimberly Richards'),
    contentHtml: p(
      'Every summer afternoon, at roughly four o’clock, a bank of fog rolls in off the water and swallows the station. Visitors think it is mood. It is mostly a cold current.',
      'As the land warms, it pulls a breeze in from the sea. That air has crossed water several degrees colder than the shore, so it arrives already close to saturation. A small push inland is all it takes.'
    )
  },
  {
    id: 'grid-bridge',
    feedId: 'grid',
    ageHours: 54,
    author: 'Tomás Lindqvist',
    title: 'What a suspension bridge can teach a layout',
    url: 'https://gridtheory.example/posts/suspension-bridge',
    summary:
      'Every cable carries a share of the load. Good layouts work the same way: no element holds the page up alone.',
    thumbnail: 'sample:photos/354.webp',
    thumbnailCredit: credit('Piotr Kwiatkowski'),
    contentHtml: p(
      'Look up from the walkway of a suspension bridge and you see the whole structure at once: towers, main cables and hundreds of thin suspenders, each carrying a small share of the deck.',
      'Good layouts behave the same way. No single element holds the page up. Remove one and the rest still stand, because the load was shared from the start.'
    )
  },
  {
    id: 'studio-tea',
    feedId: 'studio',
    ageHours: 70,
    author: 'Mara Ellison',
    title: 'In defence of the studio tea break',
    url: 'https://smallstudio.example/diary/tea-break',
    summary: 'Ten minutes, no screens, one pot. The most productive meeting we have.',
    thumbnail: 'sample:photos/365.webp',
    thumbnailCredit: credit('Carli Jean'),
    contentHtml: p(
      'At half past three the studio stops. Ten minutes, no screens, one pot. It is the only meeting we have never cancelled and the one where most problems actually get solved.'
    )
  },
  {
    id: 'kernel-offline',
    feedId: 'kernel',
    ageHours: 75,
    author: 'Dev Raman',
    title: 'Your feed reader should work on a plane',
    url: 'https://kernelnotes.example/offline-first-readers',
    summary:
      'Local-first isn’t a feature. It’s the difference between a reader and a web page with a login.',
    thumbnail: 'sample:photos/366.webp',
    thumbnailCredit: credit('Rayi Christian Wicaksono'),
    contentHtml: p(
      'If your reader can’t open an article at thirty thousand feet, it isn’t a reader. It is a web page with a login.',
      'Local-first means the articles, your read state and your favourites live on your machine, and sync is a courtesy rather than a requirement. Everything else is detail.'
    )
  },
  {
    id: 'margins-typewriter',
    feedId: 'margins',
    ageHours: 96,
    author: 'Ines Okafor',
    title: 'Why I still draft on a typewriter',
    url: 'https://marginsandmeasures.example/2026/typewriter',
    summary:
      'No undo, no tabs, no notifications. The first draft gets written because it can’t be edited.',
    thumbnail: 'sample:photos/403.webp',
    thumbnailCredit: credit('Sergey Zolkin'),
    contentHtml: p(
      'No undo, no tabs, no notifications. On a typewriter the first draft gets written because it cannot be edited, only continued.',
      'I type badly and quickly, then retype the good parts into a computer. The second pass is where the writing happens, but the first pass is where it starts.'
    )
  },
  {
    id: 'signal-111',
    feedId: 'signal',
    ageHours: 120,
    author: 'Signal Path',
    title: 'Ep. 111: The sound of an empty concert hall',
    url: 'https://signalpath.example/episodes/111',
    summary:
      'An acoustician walks us through a hall with no audience. Sample episode: plays a 30-second tone.',
    thumbnail: 'sample:photos/158.webp',
    thumbnailCredit: credit('Daniel Robert'),
    media: {
      kind: 'audio',
      src: 'sample:audio/sample-tone.wav',
      type: 'audio/wav',
      durationSec: 30
    },
    contentHtml: p(
      'An acoustician walks us through a concert hall with nobody in it, clapping, and explains why an empty room sounds so different from a full one.',
      'Sample episode: the player plays a 30-second tone.'
    )
  },
  {
    id: 'deeptime-cliff',
    feedId: 'deeptime',
    ageHours: 140,
    author: 'Henrike Vos',
    title: 'Reading a cliff like a book',
    url: 'https://deeptime.example/2026/reading-cliffs',
    summary: 'Each band in a sea cliff is a chapter. Here’s how to read one from the bottom up.',
    thumbnail: 'sample:photos/136.webp',
    thumbnailCredit: credit('Marcin Czerwinski'),
    contentHtml: p(
      'Each band in a sea cliff is a chapter, and like any book it is read from the beginning, which here means the bottom.',
      'Coarse layers mean fast water, fine layers mean calm. A sudden change in colour often marks a change in climate. Stand back far enough and the whole cliff becomes a timeline.'
    )
  },
  {
    id: 'field-rain-gauge',
    feedId: 'field',
    ageHours: 170,
    author: 'Ruth Abernathy',
    title: 'How a rain gauge actually works',
    url: 'https://fieldstation.example/notes/rain-gauge',
    summary:
      'A funnel, a seesaw and a magnet. The station’s simplest instrument is also its most argued about.',
    thumbnail: 'sample:photos/159.webp',
    thumbnailCredit: credit('Shyamanta Baruah'),
    contentHtml: p(
      'Our rain gauge is a funnel feeding a tiny seesaw. Each time one side fills with 0.2 millimetres of water it tips, a magnet passes a sensor, and the logger counts a click.',
      'It is the simplest instrument at the station and the one visitors argue with most, usually while standing in the rain.'
    )
  },
  {
    id: 'grid-twelve',
    feedId: 'grid',
    ageHours: 200,
    author: 'Tomás Lindqvist',
    title: 'The twelve-column habit, and how to break it',
    url: 'https://gridtheory.example/posts/twelve-column-habit',
    summary: 'Why the twelve-column grid stuck, and three layouts that work better without it.',
    contentHtml: p(
      'Twelve divides by two, three, four and six, which made it the default. Defaults are rarely decisions. Here are three layouts that work better without it.'
    )
  },
  {
    id: 'studio-print-run',
    feedId: 'studio',
    ageHours: 240,
    author: 'Mara Ellison',
    title: 'Pricing a first print run without guessing',
    url: 'https://smallstudio.example/diary/first-print-run',
    summary: 'Paper, ink, press time and the hidden cost nobody puts in the quote.',
    contentHtml: p(
      'Paper, ink and press time are on the quote. Packing, postage and the copies you give away are not. Price for those first.'
    )
  },
  {
    id: 'packet-cache',
    feedId: 'packet',
    ageHours: 300,
    author: 'Packet & Pixel',
    title: 'Cache headers, explained with a fridge',
    url: 'https://packetandpixel.example/cache-headers-fridge',
    summary:
      'Max-age is the best-before date. ETag is the receipt. A gentle guide to HTTP caching.',
    contentHtml: p(
      'Max-age is the best-before date. ETag is the receipt you keep to prove what you bought. Once you see caching as a fridge, the headers stop being mysterious.'
    )
  },
  {
    id: 'blender-big-buck-bunny',
    feedId: 'blender',
    publishedAt: '2014-11-10T14:05:55.000Z',
    author: 'Blender',
    title: 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film',
    url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    summary:
      'Blender Foundation’s open movie from 2008: a large, gentle rabbit takes on three bullying rodents. Released under a Creative Commons licence.',
    thumbnail: 'sample:video/aqz-KE-bpKQ.webp',
    thumbnailCredit: 'Poster: Blender Foundation (CC BY)',
    media: { kind: 'video', provider: 'youtube', videoId: 'aqz-KE-bpKQ', durationSec: 635 },
    contentHtml: p(
      'Blender Foundation’s open movie from 2008: a large, gentle rabbit takes on three bullying rodents. The film and its production files are released under a Creative Commons licence.'
    )
  },
  {
    id: 'blender-sintel',
    feedId: 'blender',
    publishedAt: '2010-09-30T13:28:21.000Z',
    author: 'Blender',
    title: 'Sintel - Open Movie by Blender Foundation',
    url: 'https://www.youtube.com/watch?v=eRsGyueVLvQ',
    summary:
      'A young woman searches for the baby dragon she once rescued. Blender Foundation’s third open movie, released under a Creative Commons licence.',
    thumbnail: 'sample:video/eRsGyueVLvQ.webp',
    thumbnailCredit: 'Poster: Blender Foundation (CC BY)',
    media: { kind: 'video', provider: 'youtube', videoId: 'eRsGyueVLvQ', durationSec: 888 },
    contentHtml: p(
      'A young woman searches for the baby dragon she once rescued. Sintel is Blender Foundation’s third open movie, released under a Creative Commons licence.'
    )
  }
]

const initialStates: Record<string, ArticleState> = {
  'studio-tea': { read: true, favourite: false },
  'kernel-offline': { read: true, favourite: false },
  'margins-typewriter': { read: true, favourite: true },
  'deeptime-cliff': { read: true, favourite: true },
  'field-rain-gauge': { read: true, favourite: false },
  'grid-twelve': { read: true, favourite: false },
  'studio-print-run': { read: true, favourite: false },
  'blender-sintel': { read: true, favourite: false }
}

/** Builds the first-launch library with article dates relative to `now`. */
export function createSampleLibrary(now: Date = new Date()): LibraryState {
  const articles: Article[] = items.map(({ ageHours, publishedAt, ...rest }) => ({
    ...rest,
    publishedAt: publishedAt ?? new Date(now.getTime() - (ageHours ?? 0) * 3_600_000).toISOString()
  }))
  return {
    version: 1,
    seeded: true,
    folders: structuredClone(folders),
    feeds: structuredClone(feeds),
    articles,
    states: structuredClone(initialStates)
  }
}
