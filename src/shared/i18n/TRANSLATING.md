# Translating Raven

For people who draft or review Raven’s interface translations. English is the source. The other 14 languages are drafts until a native speaker has reviewed them (see Status). The app itself shows no draft marker.

Entries marked † are choices to be confirmed by a native reviewer.

## 1. Rules

### The files

- English is the source: `src/shared/i18n/catalogs/en.json`. Each language has one file next to it, named for its code (`de.json`, `pt-BR.json`, `zh-TW.json`).
- A language file has exactly the keys `en.json` has: none missing, none extra. Translate values, never keys (error keys such as `too-many-redirects` are codes).
- A plural message is an object keyed by CLDR category. Each language gives exactly the categories it uses (section 6), no more and no fewer, even categories that whole-number counts never reach (Polish and Russian `other`).
- Keep every `{placeholder}` exactly as in English: same name, same spelling, untranslated. You may move it within the sentence. The app fills it in, formats numbers and isolates names whose direction can differ.
- `{count}` may be left out only in a plural form that matches exactly one number in that language, and only where the language normally drops the numeral (Arabic `zero`, `one` and `two`). Keep it everywhere else. Russian `one` also covers 21, 31 and 101, and French and Portuguese `one` covers 0 as well as 1, so those forms keep it.
- Keep every `{#tag}…{/tag}` pair: same name, same number of pairs, opened and closed. Translate the text between them. Pairs don’t nest.
- No HTML, no Markdown, no bidi control characters, no zero-width characters. The translator adds bidi isolation itself, and a test fails on raw bidi controls anywhere in `src/`.
- Typographic punctuation only: no straight `'` or `"` in any value (section 5).
- Follow the English punctuation pattern: a sentence ends with its full stop (`。` in Japanese and Chinese). A label, button or title has none.

### What is never translated

- The brand: **Raven** and **Raven Reader**, in Latin script in every language, including Arabic, Japanese and Chinese sentences.
- Technical tokens: OPML, RSS, Atom, JSON Feed, HTTP, URL, cron expressions and file extensions (`.opml`, `.xml`).
- Product and service names: YouTube, Apple Podcasts, Miniflux, FreshRSS, Feedbin, Ollama, Ollama Cloud, macOS, Linux. Apple’s Finder keeps its name, except in zh-CN, where macOS calls it 访达 (“Show in Finder” → 在访达中显示).
- Feed content, and the names of feeds, folders and accounts. They arrive through placeholders.

### Values that may match the English

The catalog test fails when a value is identical to the English, unless its key or its English value is in `ALLOW_IDENTICAL` in `catalogs.test.ts`. Add it there with a one-line reason. Expected cases from the glossary, where the word is a label on its own:

- “Proxy”: ca, de, es, fr, it, nl, pl, pt-BR, tr
- “Podcast”: de, fr, it, nl, pl, pt-BR, tr, zh-TW
- “Video”: de, es, it, nl, tr
- “Feed”: de, es, it, nl, pt-BR
- “Local” (the account name): ca, es, fr, pt-BR
- “Accounts”: nl
- “Import” and “Export” as section nouns: de
- “Focus” (the reader toolbar toggle): nl

### How to add or change a string

1. **English first.** Add the key to `en.json`, nested by area (`shell.sidebar.addFeed`). Follow the copy rules in `CLAUDE.md` and the design system (`.impeccable/design-full.md`): plain, specific sentences, typographic apostrophes, nothing that claims to work before it’s wired. An English plural has `one` and `other`, and both contain `{count}`. A sentence with an element inside (a link, bold text) uses a `{#name}…{/name}` pair, rendered by `<Trans>`. Never split it into fragments.
2. **All 14 in the same change.** Draft each language with this file’s glossary, register and typography. If you change the English of an existing key, re-draft all 14 in the same change, because a stale translation says the old thing.
3. **Then the tests.** Run `npx vitest run src/shared/i18n`, then `npm run typecheck`, `npm run lint` and `npm test`.
4. If you add drafted strings to a language that has been reviewed, update its Status row (see section 2). Drafts must never pass as reviewed.

### When a check fails

A missing key, or a string where English has a plural (or the reverse), fails `npm run typecheck` with a long type dump. It’s hard to read. Run `npx vitest run src/shared/i18n/catalogs.test.ts` instead: it names the language, the key and the plural category. It also catches what typecheck can’t: extra keys, wrong plural categories, changed placeholders or tags, straight quotes, HTML and values copied from English.

To read your strings in place, run `npm run dev:web` and open `http://localhost:5174/?lang=<code>` (for example `?lang=de&theme=dark`). `?lang=en-XA` shows padded pseudo-English, so you can see which labels have room to grow.

## 2. Status

| Code  | Language                       | Drafted by                                                                                                                                                                                    | Reviewed by | Status                     |
| ----- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------- |
| ca    | Català (Catalan)               | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| de    | Deutsch (German)               | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| es    | Español (Spanish)              | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| fr    | Français (French)              | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| it    | Italiano (Italian)             | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| nl    | Nederlands (Dutch)             | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| pl    | Polski (Polish)                | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| pt-BR | Português (Brasil)             | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| tr    | Türkçe (Turkish)               | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| ru    | Русский (Russian)              | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| ar    | العربية (Arabic)               | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| ja    | 日本語 (Japanese)              | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| zh-CN | 简体中文 (Simplified Chinese)  | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |
| zh-TW | 繁體中文 (Traditional Chinese) | Claude, 2026-11-29, 2026-12-01, 2026-12-02, 2026-12-04, 2026-12-05, 2026-12-06, 2026-12-12, 2026-12-13, 2026-12-15, 2026-12-19, 2026-12-20, 2026-12-22, 2026-12-24, 2026-12-25 and 2026-12-30 | None yet    | Draft, needs native review |

A reviewer records their name and the date under “Reviewed by” and sets the status to “Reviewed”. If drafted strings are added to that language later, the status becomes “Reviewed <date>, later strings are drafts” until someone reviews them.

## 3. Glossary

Use these terms everywhere a concept appears. A wrong term should be changed here first, then in every string that uses it. The reference was the old app’s translations (`public/locales/*/translation.json` in this repository’s history, at the `v1-final` tag, MIT): its term is kept wherever it’s idiomatic.

- Verbs are shown in the form a button or menu item uses in that language (section 4). Where a row has two forms, the second is the noun (“Import & export” as a section name).
- Terms are in lower case except where the language’s grammar capitalises them (German nouns). In use, labels start with a capital (sentence case).
- The old app’s “category” is Raven’s **folder**. Don’t carry its category terms over.
- “Source” is anything in the sidebar whose articles the list shows: a feed, a folder, or a view such as All articles.

### Romance languages

| English                         | ca                                       | es                                        | fr                                        | it                                            | pt-BR                                           |
| ------------------------------- | ---------------------------------------- | ----------------------------------------- | ----------------------------------------- | --------------------------------------------- | ----------------------------------------------- |
| feed                            | canal                                    | feed                                      | flux                                      | feed (plural i feed)                          | feed                                            |
| folder                          | carpeta                                  | carpeta                                   | dossier                                   | cartella                                      | pasta                                           |
| article                         | article                                  | artículo                                  | article                                   | articolo                                      | artigo                                          |
| unread                          | sense llegir                             | sin leer                                  | non lu                                    | non letto                                     | não lido                                        |
| Favourites (the view)           | favorits                                 | favoritos                                 | favoris                                   | preferiti                                     | favoritos                                       |
| add to / remove from favourites | afegir a favorits / treure de favorits † | agregar a favoritos / quitar de favoritos | ajouter aux favoris / retirer des favoris | aggiungi ai preferiti / rimuovi dai preferiti | adicionar aos favoritos / remover dos favoritos |
| subscribe (button)              | subscriure’s †                           | suscribirse                               | s’abonner                                 | iscriviti †                                   | inscrever-se                                    |
| account                         | compte                                   | cuenta                                    | compte                                    | account                                       | conta                                           |
| sync                            | sincronització                           | sincronización                            | synchronisation                           | sincronizzazione                              | sincronização                                   |
| refresh                         | actualitzar / actualització              | actualizar / actualización                | actualiser / actualisation                | aggiorna / aggiornamento                      | atualizar / atualização                         |
| import                          | importar / importació                    | importar / importación                    | importer / importation                    | importa / importazione                        | importar / importação                           |
| export                          | exportar / exportació                    | exportar / exportación                    | exporter / exportation                    | esporta / esportazione                        | exportar / exportação                           |
| podcast                         | pòdcast                                  | pódcast †                                 | podcast                                   | podcast                                       | podcast                                         |
| episode                         | episodi                                  | episodio                                  | épisode                                   | episodio †                                    | episódio                                        |
| video                           | vídeo                                    | video †                                   | vidéo                                     | video                                         | vídeo                                           |
| reading pane                    | panell de lectura †                      | panel de lectura                          | volet de lecture                          | riquadro di lettura                           | painel de leitura                               |
| full article                    | article complet                          | artículo completo                         | article complet                           | articolo completo                             | artigo completo                                 |
| bionic reading                  | lectura biònica                          | lectura biónica                           | lecture bionique                          | lettura bionica                               | leitura biônica                                 |
| settings                        | configuració                             | ajustes                                   | paramètres                                | impostazioni                                  | configurações                                   |
| search                          | cerca                                    | buscar                                    | rechercher                                | cerca                                         | buscar                                          |
| mark as read / unread           | marcar com a llegit / com a no llegit    | marcar como leído / como no leído         | marquer comme lu / comme non lu           | segna come letto / come non letto             | marcar como lido / como não lido                |
| mark all as read                | marcar-ho tot com a llegit               | marcar todo como leído                    | tout marquer comme lu                     | segna tutti come letti                        | marcar todos como lidos                         |
| catch-up (button / noun)        | posa’m al dia / repàs                    | ponerme al día / puesta al día            | rattraper / rattrapage                    | aggiornami / aggiornamento                    | atualizar / atualização                         |
| library                         | biblioteca                               | biblioteca                                | bibliothèque                              | libreria †                                    | biblioteca                                      |
| source                          | font                                     | fuente                                    | source                                    | fonte                                         | fonte                                           |
| proxy                           | proxy                                    | proxy                                     | proxy                                     | proxy                                         | proxy                                           |
| theme                           | tema                                     | tema                                      | thème                                     | tema                                          | tema                                            |
| light / dark / system           | clar / fosc / sistema                    | claro / oscuro / sistema                  | clair / sombre / système                  | chiaro / scuro / sistema                      | claro / escuro / sistema                        |
| appearance                      | aparença                                 | apariencia                                | apparence                                 | aspetto                                       | aparência                                       |
| language                        | idioma                                   | idioma                                    | langue                                    | lingua                                        | idioma                                          |
| Local (the account)             | Local                                    | Local                                     | Local                                     | Locale                                        | Local                                           |
| Unfiled                         | sense carpeta                            | sin carpeta                               | sans dossier                              | senza cartella                                | sem pasta                                       |
| site                            | lloc web                                 | sitio                                     | site                                      | sito                                          | site                                            |
| address                         | adreça                                   | dirección                                 | adresse                                   | indirizzo                                     | endereço                                        |
| local network                   | xarxa local                              | red local                                 | réseau local                              | rete locale                                   | rede local                                      |
| desktop app                     | aplicació d’escriptori                   | aplicación de escritorio                  | application de bureau                     | app desktop                                   | aplicativo para desktop                         |

### Germanic, Slavic and Turkish

| English                         | de                                                | nl                                                    | pl                                            | ru                                           | tr                                                 |
| ------------------------------- | ------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------- | -------------------------------------------- | -------------------------------------------------- |
| feed                            | Feed (der)                                        | feed                                                  | kanał                                         | лента                                        | besleme                                            |
| folder                          | Ordner                                            | map                                                   | folder                                        | папка                                        | klasör                                             |
| article                         | Artikel                                           | artikel                                               | artykuł                                       | статья                                       | makale                                             |
| unread                          | ungelesen                                         | ongelezen                                             | nieprzeczytany                                | непрочитанный                                | okunmamış                                          |
| Favourites (the view)           | Favoriten                                         | favorieten                                            | ulubione                                      | избранное                                    | favoriler                                          |
| add to / remove from favourites | zu Favoriten hinzufügen / aus Favoriten entfernen | aan favorieten toevoegen / uit favorieten verwijderen | dodaj do ulubionych / usuń z ulubionych       | добавить в избранное / убрать из избранного  | favorilere ekle / favorilerden çıkar               |
| subscribe (button)              | abonnieren                                        | abonneren                                             | subskrybuj                                    | подписаться                                  | abone ol                                           |
| account                         | Konto                                             | account                                               | konto                                         | учётная запись                               | hesap                                              |
| sync                            | Synchronisierung                                  | synchronisatie                                        | synchronizacja                                | синхронизация                                | eşzamanlama †                                      |
| refresh                         | aktualisieren / Aktualisierung                    | vernieuwen / vernieuwing †                            | odśwież / odświeżanie                         | обновить / обновление                        | yenile / yenileme                                  |
| import                          | importieren / Import                              | importeren / import                                   | importuj / import                             | импортировать / импорт                       | içe aktar / içe aktarma                            |
| export                          | exportieren / Export                              | exporteren / export                                   | eksportuj / eksport                           | экспортировать / экспорт                     | dışa aktar / dışa aktarma                          |
| podcast                         | Podcast                                           | podcast                                               | podcast                                       | подкаст                                      | podcast (podcast’ler) †                            |
| episode                         | Folge                                             | aflevering                                            | odcinek                                       | выпуск                                       | bölüm                                              |
| video                           | Video                                             | video                                                 | wideo                                         | видео                                        | video                                              |
| reading pane                    | Lesebereich                                       | leesvenster                                           | okienko odczytu                               | область чтения                               | okuma bölmesi                                      |
| full article                    | vollständiger Artikel                             | volledig artikel                                      | pełny artykuł                                 | полная статья                                | tam makale                                         |
| bionic reading                  | bionisches Lesen †                                | bionisch lezen †                                      | czytanie bioniczne †                          | бионическое чтение                           | biyonik okuma                                      |
| settings                        | Einstellungen                                     | instellingen                                          | ustawienia                                    | настройки                                    | ayarlar                                            |
| search                          | suchen / Suche                                    | zoeken                                                | szukaj                                        | поиск                                        | ara                                                |
| mark as read / unread           | als gelesen markieren / als ungelesen markieren   | als gelezen markeren / als ongelezen markeren         | oznacz jako przeczytane / jako nieprzeczytane | отметить как прочитанное / как непрочитанное | okundu olarak işaretle / okunmamış olarak işaretle |
| mark all as read                | alle als gelesen markieren                        | alles als gelezen markeren                            | oznacz wszystkie jako przeczytane             | отметить все как прочитанные                 | tümünü okundu olarak işaretle                      |
| catch-up (button / noun)        | Überblick / Überblick                             | bijpraten / update                                    | podsumuj / podsumowanie                       | обзор / обзор                                | toparla / toparlama                                |
| library                         | Bibliothek                                        | bibliotheek                                           | biblioteka                                    | библиотека                                   | kitaplık †                                         |
| source                          | Quelle                                            | bron                                                  | źródło                                        | источник                                     | kaynak                                             |
| proxy                           | Proxy                                             | proxy                                                 | proxy                                         | прокси                                       | proxy                                              |
| theme                           | Design †                                          | thema                                                 | motyw                                         | тема                                         | tema                                               |
| light / dark / system           | hell / dunkel / System                            | licht / donker / systeem                              | jasny / ciemny / systemowy                    | светлая / тёмная / системная †               | açık / koyu / sistem                               |
| appearance                      | Darstellung                                       | weergave †                                            | wygląd                                        | оформление                                   | görünüm                                            |
| language                        | Sprache                                           | taal                                                  | język                                         | язык                                         | dil                                                |
| Local (the account)             | Lokal †                                           | Lokaal                                                | Lokalne †                                     | Локальная †                                  | Yerel                                              |
| Unfiled                         | ohne Ordner                                       | zonder map                                            | bez folderu                                   | без папки                                    | klasörsüz †                                        |
| site                            | Website                                           | website                                               | witryna                                       | сайт                                         | site                                               |
| address                         | Adresse                                           | adres                                                 | adres                                         | адрес                                        | adres                                              |
| local network                   | lokales Netzwerk                                  | lokaal netwerk                                        | sieć lokalna                                  | локальная сеть                               | yerel ağ                                           |
| desktop app                     | Desktop-App                                       | desktopapp                                            | aplikacja na komputer                         | настольное приложение                        | masaüstü uygulaması                                |

### Arabic, Japanese and Chinese

| English                         | ar                                   | ja                                    | zh-CN                  | zh-TW                     |
| ------------------------------- | ------------------------------------ | ------------------------------------- | ---------------------- | ------------------------- |
| feed                            | خلاصة (الجمع: خلاصات)                | フィード                              | 订阅源                 | 訂閱源 †                  |
| folder                          | مجلد                                 | フォルダ                              | 文件夹                 | 資料夾                    |
| article                         | مقالة                                | 記事                                  | 文章                   | 文章                      |
| unread                          | غير مقروءة                           | 未読                                  | 未读                   | 未讀                      |
| Favourites (the view)           | المفضلة                              | お気に入り                            | 收藏                   | 收藏 †                    |
| add to / remove from favourites | إضافة إلى المفضلة / إزالة من المفضلة | お気に入りに追加 / お気に入りから削除 | 收藏 / 取消收藏        | 收藏 / 取消收藏           |
| subscribe (button)              | اشتراك                               | 購読する                              | 订阅                   | 訂閱                      |
| account                         | حساب                                 | アカウント                            | 账户                   | 帳號                      |
| sync                            | مزامنة                               | 同期                                  | 同步                   | 同步                      |
| refresh                         | تحديث                                | 更新                                  | 刷新                   | 重新整理                  |
| import                          | استيراد                              | インポート                            | 导入                   | 匯入                      |
| export                          | تصدير                                | エクスポート                          | 导出                   | 匯出                      |
| podcast                         | بودكاست                              | ポッドキャスト                        | 播客                   | Podcast                   |
| episode                         | حلقة                                 | エピソード                            | 单集                   | 單集                      |
| video                           | فيديو                                | 動画 †                                | 视频                   | 影片                      |
| reading pane                    | جزء القراءة †                        | 閲覧ウィンドウ                        | 阅读窗格               | 讀取窗格                  |
| full article                    | المقالة كاملة                        | 全文                                  | 全文                   | 全文                      |
| bionic reading                  | القراءة البيونية †                   | バイオニックリーディング †            | 仿生阅读               | 仿生閱讀                  |
| settings                        | الإعدادات                            | 設定                                  | 设置                   | 設定                      |
| search                          | بحث                                  | 検索                                  | 搜索                   | 搜尋                      |
| mark as read / unread           | تعليم كمقروءة / كغير مقروءة          | 既読にする / 未読にする               | 标为已读 / 标为未读    | 標示為已讀 / 標示為未讀 † |
| mark all as read                | تعليم الكل كمقروء                    | すべてを既読にする                    | 全部标为已读           | 全部標示為已讀 †          |
| catch-up (button / noun)        | موجز / موجز                          | まとめ読み / まとめ読み               | 回顾                   | 回顧                      |
| library                         | المكتبة                              | ライブラリ                            | 资料库                 | 資料庫 †                  |
| source                          | مصدر                                 | ソース †                              | 来源                   | 來源                      |
| proxy                           | الوكيل                               | プロキシ                              | 代理                   | 代理伺服器                |
| theme                           | السمة                                | テーマ                                | 主题                   | 主題                      |
| light / dark / system           | فاتح / داكن / النظام                 | ライト / ダーク / システム            | 浅色 / 深色 / 跟随系统 | 淺色 / 深色 / 跟隨系統    |
| appearance                      | المظهر                               | 外観                                  | 外观                   | 外觀                      |
| language                        | اللغة                                | 言語                                  | 语言                   | 語言                      |
| Local (the account)             | محلي                                 | ローカル                              | 本地                   | 本機                      |
| Unfiled                         | غير مصنّفة †                          | 未分類                                | 未分类                 | 未分類                    |
| site                            | الموقع                               | サイト                                | 网站                   | 網站                      |
| address                         | العنوان                              | アドレス                              | 地址                   | 位址 (web address: 網址)  |
| local network                   | الشبكة المحلية                       | ローカルネットワーク                  | 本地网络               | 區域網路                  |
| desktop app                     | تطبيق سطح المكتب                     | デスクトップアプリ                    | 桌面应用               | 桌面應用程式              |

### Changes from the old app

The old app’s straight apostrophes become ’ everywhere, and its Title Case labels (pl, pt-BR, tr) become sentence case. Beyond that:

- **ca:** feed “font” → “canal” (“font” now means a source; “canal” is Softcatalà’s term for a feed). Settings “Configuracions” → “configuració” (the singular is the usual form). Refresh “refrescar” → “actualitzar” (a calque replaced by the standard verb). Search “buscar” → “cerca” (both are Catalan; software uses cercar). Subscribe “subscriure” → “subscriure’s” (pronominal in this sense). Mark all as read “Marcar tot com a llegit” → “Marcar-ho tot com a llegit” (with _tot_ as the direct object, Catalan needs the pronoun _ho_).
- **de:** appearance “Aussehen” → “Darstellung” (the term GNOME and Chrome use for this section). Mark all as read: the old app had both “Alles …” and “Alle als gelesen markieren”; the glossary keeps “Alle” (all articles).
- **es:** feed “fuente” → “feed” (“fuente” now means a source). Register usted → tú (section 4).
- **fr:** refresh “rafraîchir” → “actualiser” (the term Apple and Microsoft use). Search “Recherchez” → “Rechercher” (a field or button takes the infinitive, not a _vous_ imperative). Edit “éditer” → “modifier” (_éditer_ means to publish). Language “Langues” → “Langue”.
- **it:** feed “fonte” → “feed” (“fonte” now means a source). Subscribe “sottoscrivi” → “iscriviti” (_sottoscrivere_ means to sign or underwrite). Search “Ricerca” → “Cerca” (a field or button takes the verb). Remove from favourites “Segna come sfavorevole” (“mark as unfavourable”) → “Rimuovi dai preferiti”.
- **nl:** refresh “verversen” → “vernieuwen” (the more neutral term). Appearance “Vormgeving” → “Weergave” (the term macOS uses †). Mark all as read “Alles markeren als gelezen” → “Alles als gelezen markeren” (an infinitive phrase puts the verb last).
- **pl:** full article “Pełna treść” → “pełny artykuł”. Terms otherwise kept.
- **pt-BR:** language “Linguagem” → “Idioma” (_linguagem_ means language as a faculty, or a programming language). Refresh “Recarregar” → “Atualizar” (_recarregar_ means reload).
- **tr:** feed: the old “besleme” is kept, and the Task 5 drafts that used “akış” are re-aligned (_akış_ reads as a social “news feed”). Sync “senkronize” and “eşitleme” (both used) → one term, “eşzamanlama”. Remove from favourites “Beğenmiyorum olarak işaretle” (“mark as I don’t like”) → “Favorilerden çıkar”.
- **ru:** terms kept. Mark all as read: of the old app’s two forms, “Отметить все как прочитанные” (all articles) is kept.
- **ar:** mark all as read “جعل الكل مقروء” → “تعليم الكل كمقروء” (_جعل_ means “make”, and the adjective lacked agreement). Subscribe “إشترك” → “اشتراك” (buttons take the verbal noun, and the old form wrote a hamza on a connecting alif). Mark as read or favourite: “جعل مقروءة” and “جعل مفضلة” → “تعليم كمقروءة” and “إضافة إلى المفضلة”. Headings take the article: “إعدادات” → “الإعدادات”, “لغة” → “اللغة”.
- **ja:** full article “すべてのコンテンツ” (“all content”) → “全文”.
- **zh-CN:** feed “信息流” → “订阅源” (_信息流_ is a social or news stream; RSS readers say 订阅源). Mark all as read “标记全部阅读” → “全部标为已读”. Favourites “收藏夹” and “标记为喜欢” (“mark as liked”) → “收藏” and “取消收藏”. Full article “全部内容” → “全文”.
- **zh-TW:** feed “摘要” → “訂閱源” (_摘要_ means summary, and Raven shows article summaries). Favourites “收藏夾” and “標記為喜歡” → “收藏” and “取消收藏”. Mark as read: the old app mixed 標記 and 標示; the glossary keeps 標示 (the usual Taiwan form) for both.

### Drafts that don’t follow this glossary yet (2026-11-29)

Re-draft these when the language is next touched:

| Language | Key                      | Now                                          | Should be                                                                        |
| -------- | ------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------- |
| tr       | `errors.no-feed-address` | Akış adresi yok.                             | Besleme adresi yok.                                                              |
| tr       | `errors.not-a-feed`      | Bu adres bir akış değil.                     | Bu adres bir besleme değil.                                                      |
| tr       | `errors.save-failed`     | Raven bu akış için bulduklarını kaydedemedi. | Raven bu besleme için bulduklarını kaydedemedi.                                  |
| ca       | `list.markAllRead`       | Marcar tot com a llegit                      | Marcar-ho tot com a llegit                                                       |
| zh-TW    | `list.markAllRead`       | 全部標記為已讀                               | 全部標示為已讀                                                                   |
| zh-TW    | `errors.private-network` | … 你本機網路上的位址。                       | … 你區域網路上的位址。 (本機 means this computer; 區域網路 is the local network) |
| ar       | `list.unreadCount` `one` | {count} مقالة غير مقروءة                     | مقالة واحدة غير مقروءة                                                           |
| ar       | `list.unreadCount` `two` | {count} مقالتان غير مقروءتين                 | مقالتان غير مقروءتين                                                             |

The two Arabic forms need the catalog test to accept a form without `{count}` (section 1). Until it does, they stay as they are.

## 4. Register

How each language addresses the reader, and the verb form its buttons and menu items use. A language uses one form throughout. A button is never phrased as a sentence addressed to the reader.

| Language | Addressing the reader                                                                                                       | Buttons and menu items                                                              | Reason                                                                                                                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ca       | Impersonal first. When the reader must be addressed, _vós_ (voleu, trieu) †                                                 | Infinitive: Importar, Marcar-ho tot com a llegit †                                  | The old app mixed _tu_ and _vós_ and used infinitive buttons. Softcatalà (GNOME, LibreOffice, Firefox) uses the imperative (Importa, Desa). If a reviewer prefers that, change every button together.         |
| de       | _Sie_, with Sie, Ihr and Ihnen capitalised                                                                                  | Infinitive: Alle als gelesen markieren, Abbrechen                                   | The old app used _Sie_. Infinitive buttons are the German desktop convention.                                                                                                                                 |
| es       | _tú_                                                                                                                        | Infinitive: Marcar todo como leído, Importar                                        | The old app used _usted_. _Tú_ matches Apple’s Spanish and the other Romance languages here, and suits plain copy. Confirmed by the product owner, 2026-11-29 (departs from spec §12’s “follow the old app”). |
| fr       | _vous_                                                                                                                      | Infinitive: Tout marquer comme lu, Importer                                         | The old app used _vous_; standard for French software.                                                                                                                                                        |
| it       | _tu_                                                                                                                        | Imperative (_tu_): Segna tutti come letti, Importa, Annulla                         | The old app used _tu_. Italian commands use the imperative.                                                                                                                                                   |
| nl       | _je_ (_jij_ or _jouw_ only for emphasis)                                                                                    | Infinitive, verb last: Alles als gelezen markeren, Importeren                       | The old app used _je_ and infinitives.                                                                                                                                                                        |
| pl       | Informal _ty_, capitalised when written (Ty, Twój, Ciebie). Prefer impersonal forms (Dodano, Usunięto)                      | Imperative: Oznacz wszystkie jako przeczytane, Importuj, Anuluj                     | The old app capitalised _Twoją_, as most Polish software does.                                                                                                                                                |
| pt-BR    | _você_                                                                                                                      | Infinitive: Marcar todos como lidos, Importar                                       | Brazilian norm; the old app used _você_.                                                                                                                                                                      |
| tr       | _siz_                                                                                                                       | Bare imperative stem: Tümünü okundu olarak işaretle, İçe aktar, İptal               | The old app used _siz_ in sentences. Bare-stem commands are the Turkish desktop convention.                                                                                                                   |
| ru       | _вы_, lower case                                                                                                            | Infinitive: Отметить все как прочитанные, Импортировать                             | The old app used _вы_. Capital _Вы_ belongs in letters to one person, not interfaces.                                                                                                                         |
| ar       | Modern Standard Arabic. Impersonal or passive first; the second person masculine singular when the reader must be addressed | Verbal noun (masdar): تحديث، استيراد، إلغاء                                         | The usual Arabic software convention.                                                                                                                                                                         |
| ja       | です・ます in sentences; no あなた (leave the subject out)                                                                  | Noun or dictionary form: 検索, インポート, 既読にする. Never です・ます in a button | Standard Japanese software style.                                                                                                                                                                             |
| zh-CN    | 你, or no subject. Don’t mix in 您                                                                                          | Verb or verb and object: 导入, 全部标为已读, 取消                                   | Current mainland software style.                                                                                                                                                                              |
| zh-TW    | 你, or no subject †                                                                                                         | Verb or verb and object: 匯入, 全部標示為已讀, 取消                                 | Matches zh-CN. Many Taiwanese apps use 您: a reviewer may switch, for the whole language at once.                                                                                                             |

**Earlier drafts follow this; re-align if you change it.** The Task 5 error drafts use: German _Sie_, French _vous_, Russian _вы_, Turkish _siz_; informal Spanish, Italian, Portuguese and Dutch; Polish capitalised _Twój_; Chinese 你; Catalan impersonal. The decisions above keep every one of these, so no existing key needs re-drafting for register. Spanish departs from the old app (_usted_) but not from the drafts.

The same instruction in each register, for a toast that tells the reader what to do next (“Choose another folder and try again.”):

| Language | Example                                                      |
| -------- | ------------------------------------------------------------ |
| ca       | Trieu una altra carpeta i torneu-ho a provar.                |
| de       | Wählen Sie einen anderen Ordner und versuchen Sie es erneut. |
| es       | Elige otra carpeta y vuelve a intentarlo.                    |
| fr       | Choisissez un autre dossier et réessayez.                    |
| it       | Scegli un’altra cartella e riprova.                          |
| nl       | Kies een andere map en probeer het opnieuw.                  |
| pl       | Wybierz inny folder i spróbuj ponownie.                      |
| pt-BR    | Escolha outra pasta e tente novamente.                       |
| tr       | Başka bir klasör seçip yeniden deneyin.                      |
| ru       | Выберите другую папку и повторите попытку.                   |
| ar       | اختر مجلدًا آخر وحاول مرة أخرى.                               |
| ja       | 別のフォルダを選んで、もう一度お試しください。               |
| zh-CN    | 请选择其他文件夹，然后重试。                                 |
| zh-TW    | 請選擇其他資料夾，然後再試一次。                             |

## 5. Typography

`CLAUDE.md`’s typographic-apostrophe rule applies to every language. The catalog test fails on a straight `'` or `"` in any value.

| Language | Quotes | Quotes inside quotes | Apostrophe                                            | Also                                                                                                                                                                   |
| -------- | ------ | -------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| en       | “…”    | ‘…’                  | ’                                                     |                                                                                                                                                                        |
| ca       | «…»    | “…”                  | ’ (l’article, d’OPML)                                 | Punt volat in _l·l_ is U+00B7 (Cancel·lar), never a full stop. No spaces inside « ».                                                                                   |
| de       | „…“    | ‚…‘                  | ’ (rare: geht’s)                                      | Hyphen in compounds with abbreviations or English words: OPML-Datei, RSS-Feed, Feed-Adresse.                                                                           |
| es       | “…”    | ‘…’                  | not used                                              | Opening ¿ and ¡ always. The RAE prefers «…»; we use “…” for the interface.                                                                                             |
| fr       | « … »  | “…”                  | ’                                                     | Spaces in the table below.                                                                                                                                             |
| it       | “…”    | ‘…’                  | ’ (l’indirizzo, un’altra)                             | The accented capital is È, never E’.                                                                                                                                   |
| nl       | “…”    | ‘…’                  | ’ (menu’s, foto’s)                                    |                                                                                                                                                                        |
| pl       | „…”    | «…»                  | not used                                              | The closing quote is ” (U+201D), unlike German.                                                                                                                        |
| pt-BR    | “…”    | ‘…’                  | not used                                              |                                                                                                                                                                        |
| tr       | “…”    | ‘…’                  | ’ before a suffix on a name or abbreviation (URL’ler) | Dotted İ i and dotless I ı are different letters.                                                                                                                      |
| ru       | «…»    | „…“                  | not used                                              | Spaced em dash for a dash ( — ). Write ё (всё, ещё, сохранённые).                                                                                                      |
| ar       | «…»    | avoid nesting        | not used                                              | Arabic comma ، semicolon ؛ question mark ؟. « » mirror correctly in right-to-left text; “ ” don’t. No tatweel (ـ) for spacing. Diacritics only to disambiguate (تعذّر). |
| ja       | 「…」  | 『…』                | not used                                              | Full-width 、。（）！？：. ・ between katakana words.                                                                                                                  |
| zh-CN    | “…”    | ‘…’                  | not used                                              | Full-width ，。、：；！？（）.                                                                                                                                         |
| zh-TW    | 「…」  | 『…』                | not used                                              | Full-width ，。、：；！？（）.                                                                                                                                         |

**French spaces.** Write them in the JSON as escapes, so a reviewer can see them:

| Where                             | Character                               | Example in the JSON       |
| --------------------------------- | --------------------------------------- | ------------------------- |
| Before `:`                        | no-break space U+00A0 (`\u00a0`)        | `Fichier\u00a0: {name}`   |
| Before `;`, `!` and `?`           | narrow no-break space U+202F (`\u202f`) | `Supprimer {name}\u202f?` |
| Inside « » (after « and before ») | narrow no-break space U+202F (`\u202f`) | `«\u202f{name}\u202f»`    |

**Every language.**

- Ellipsis is the single character … (U+2026), never three full stops. A menu item or button that opens a dialog ends in … in every language, as in English (“Rename…”).
- The meta-line separator “ · ” (U+00B7 with a space on each side) stays exactly as in English. “&” in an English label may become the language’s word for “and”. Use the word in Arabic, Japanese and Chinese.
- Sentence case for labels, buttons and titles in Latin and Cyrillic scripts: capitalise the first word and proper nouns only, plus every noun in German. No Title Case and no ALL CAPS. The interface applies no `text-transform` either, because of Turkish İ and ı and German ß.
- Never format numbers, dates, times, durations, sizes, percentages or lists by hand. They reach the sentence through placeholders, already formatted for the reader’s locale (Arabic-Indic digits in ar-EG, Western digits in ar-AE). Don’t type a digit, a thousands separator or a date into a message, and don’t join a list with commas yourself.
- Don’t add quotes around a name the English leaves bare, except where the language needs them to mark where the name ends: 「{name}」 in ja and zh-TW, “{name}” in zh-CN, and in ru and pl after a generic noun (папка «{name}», folder „{name}”).

**Japanese and Chinese spacing.** No space before or after full-width punctuation. A half-width space separates Han or kana from Latin words and from placeholders that hold Latin text, as the drafts do (“Raven が”, “HTTP {status} が”, “Raven 无法”). In zh-CN and zh-TW, numbers get the same space (“{count} 篇未读”). In Japanese, a number joined to its counter takes none (“未読{count}件”). †

**Fonts, for reviewers on Linux.** Raven bundles no fonts. macOS ships every face the interface uses. On Linux, install your distribution’s Noto packages before judging Japanese, Chinese or Arabic screenshots: for example `fonts-noto-cjk` and `fonts-noto-core` on Debian and Ubuntu, `google-noto-sans-cjk-fonts` and `google-noto-sans-arabic-fonts` on Fedora, `noto-fonts-cjk` and `noto-fonts` on Arch. Names vary by release.

## 6. Per-language notes

### Plural categories

From `Intl.PluralRules` (Node 24, CLDR 48). Raven counts whole items, but every category the language lists must be present.

| Language         | Categories                                   | Numbers in each                                                                                                                                                                         |
| ---------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ca, es, it       | `one`, `many`, `other`                       | one: 1. many: exact millions (1 000 000, 2 000 000). other: 0, 2 to 999 999, fractions                                                                                                  |
| fr, pt-BR        | `one`, `many`, `other`                       | one: 0 and 1 (and 1.5). many: exact millions. other: 2 to 999 999                                                                                                                       |
| de, nl, tr       | `one`, `other`                               | one: 1. other: everything else                                                                                                                                                          |
| pl               | `one`, `few`, `many`, `other`                | one: 1 only. few: ending in 2 to 4, except 12 to 14 (2, 3, 22, 102). many: 0, 5 to 21, 25 to 31… (ending in 0, 1 or 5 to 9, or in 12 to 14; 21 and 101 are many). other: fractions only |
| ru               | `one`, `few`, `many`, `other`                | one: ending in 1, except 11 (1, 21, 101). few: ending in 2 to 4, except 12 to 14. many: 0, 5 to 20, 25 to 30, 11 to 14, 100. other: fractions only                                      |
| ar               | `zero`, `one`, `two`, `few`, `many`, `other` | zero: 0. one: 1. two: 2. few: 3 to 10, 103 to 110. many: 11 to 99, 111 to 199. other: 100 to 102, 200 to 202, 1000, fractions                                                           |
| ja, zh-CN, zh-TW | `other`                                      | everything                                                                                                                                                                              |

Test a plural with 0, 1, 2, 3, 5, 11, 21, 22, 100 and 101.

### Length

Rough guides; the screenshots decide. Short labels grow the most, often by half again or double.

| Language                  | Compared with English                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| de, ru, pl, nl            | +30 to 40%                                                                                      |
| fr, es, it, pt-BR, ca, tr | +20 to 30%                                                                                      |
| ar                        | about +20% in characters †                                                                      |
| ja, zh-CN, zh-TW          | fewer characters, but each is about twice as wide as a Latin letter; usually similar or shorter |

Sidebar rows, Settings navigation, the account switcher, list headers and select triggers truncate with an ellipsis and a tooltip. Buttons, errors and descriptions never truncate: a button grows, and a row of buttons wraps. So when a button label runs long, choose shorter wording rather than relying on the layout.

### By language

**Catalan (ca)**

- Elision depends on the next word (l’, d’), and a placeholder’s first letter is unknown. Don’t put _el_, _la_, _de_ or _que_ directly before a name: anchor it with a noun (“del canal {name}”).
- Raven takes no article and masculine agreement (“Raven no ha pogut…”).
- `many` is for exact millions, where the noun takes _de_: “{count} d’articles”.

**German (de)**

- Capitalise nouns, and Sie, Ihr and Ihnen. Hyphenate compounds with abbreviations (OPML-Datei, HTTP-Status) and with English words where it helps reading (Feed-Adresse). Avoid stacking more than two nouns in a label; long compounds don’t break in a narrow sidebar.
- Articles and adjectives take case endings, so anchor a name with a noun (“Optionen für Ordner {name}”, not a declined article before `{name}`).
- “Lokal” alone also means a pub. In sentences, refer to the Local account as `das lokale Konto` or `Konto „Lokal“`. †
- Raven takes no article (“Raven konnte …”). Avoid pronouns that refer back to it.

**Spanish (es)**

- Neutral vocabulary that works in Spain and Latin America: _archivo_ (not _fichero_), _equipo_ for computer (not _ordenador_ or _computadora_), _agregar_ (the old app’s choice; _añadir_ in Spain), _ajustes_. Video is written _video_ (the Americas; Spain writes _vídeo_, and the RAE accepts both). †
- `many` is for exact millions: “{count} de artículos”.
- Raven takes no article (“Raven no pudo…”). _Feed_ is masculine (el feed, los feeds).

**French (fr)**

- `one` covers 0 and 1: “0 article non lu” is correct, so the `one` form must read with 0. `many` is for exact millions: “{count} d’articles”.
- Elision (de or d’, le or l’) depends on the next word; anchor names with a noun (“le dossier {name}”). Past participles agree with what they describe, so anchor a name with a noun before agreeing (“Dossier {name} supprimé”).
- Raven is masculine (“ce qu’il a trouvé”). _Flux_ doesn’t change in the plural.

**Italian (it)**

- English loanwords don’t change in the plural: i feed, i podcast, gli account.
- Elision (l’, un’) depends on the next word; anchor names with a noun.
- Raven is masculine (“Raven non è riuscito”). `many` is for exact millions: “{count} di articoli”.
- Apple’s Italian Podcasts says _puntata_ for episode; the glossary uses _episodio_. †

**Dutch (nl)**

- Write compounds as one word (feedadres, webadres, desktopapp). Use a hyphen with abbreviations (OPML-bestand, RSS-feed, HTTP-code).
- Plurals of words ending in a vowel take ’s (menu’s).
- Raven is neuter (“wat het vond”).

**Polish (pl)**

- Counted nouns: 1 artykuł, 2 to 4 artykuły (few), 5 artykułów (many), 1,5 artykułu (other). 22 is few but 21 is many, unlike Russian.
- Verbs and adjectives agree with the counted noun and the number. The impersonal forms (Dodano, Usunięto, Zaimportowano) avoid that, and avoid the reader’s gender too. Prefer them in toasts.
- Names don’t decline. Anchor them with a noun in the right case: `z kanału „{name}”`, `do konta „Lokalne”`. †
- Raven is masculine (“Raven nie zdołał”).

**Brazilian Portuguese (pt-BR)**

- Brazilian, not European, usage: _arquivo_ (not _ficheiro_), _tela_ (not _ecrã_), _baixar_ (not _transferir_), _salvar_ (not _guardar_), _aplicativo_ (not _aplicação_), _configurações_ (not _definições_), _você_ (not _tu_).
- `one` covers 0 and 1, so the `one` form must read with 0. `many` is for exact millions: “{count} de artigos”.
- Raven takes the masculine article: “o Raven”, “do Raven”.

**Turkish (tr)**

- A noun after a number stays singular (“5 makale”), so `one` and `other` are usually the same text. That is correct, not an oversight.
- Suffixes follow the last vowel of the word they attach to, which a placeholder doesn’t reveal. Never attach a suffix to `{name}` or `{count}`. Let a noun after the placeholder take it (“{name} klasörünü”), or make the placeholder the unsuffixed subject (“{name} silindi”).
- Suffixes on names and abbreviations take an apostrophe ’ (URL’ler). Suffixes on _podcast_ follow its pronunciation (podcast’ler). †
- Commands take the bare stem; sentences take _siz_ (“… seçin”, “… emin misiniz?”).

**Russian (ru)**

- Counted nouns: 1 or 21 статья (one), 2 to 4 статьи (few), 5 статей (many), 1,5 статьи (other). Always keep `{count}` in `one`, because it covers 21 and 101 too.
- Past-tense verbs and short participles agree with the noun and the number in each form (“Добавлена {count} лента”, “Добавлены {count} ленты”, “Добавлено {count} лент”). Or use a colon to avoid it: “Добавлено лент: {count}”.
- Names don’t decline and their gender is unknown. Anchor them with a noun and agree with the noun: “Папка «{name}» удалена”.
- Raven is masculine (“Raven не смог”).

**Arabic (ar)**

- Counted nouns: 1 takes the singular, usually without the numeral (مقالة واحدة); 2 takes the dual without the numeral (مقالتان); 3 to 10 take the plural (٣ مقالات); 11 to 99 take the singular accusative (١١ مقالةً); 100 and above take the singular genitive (١٠٠ مقالة). The adjective agrees with the noun in each form (مقالتان غير مقروءتين).
- Verbs agree in gender with their subject. For a name or a count of unknown gender, use the passive with تم and a verbal noun (تم حذف {name}) or anchor it with a noun (المجلد {name}).
- Raven takes masculine agreement (لا يجلب Raven), as an application (تطبيق).
- Latin words (Raven, HTTP, OPML) and placeholders stay in the sentence as they are. The app isolates the placeholders. Check in a right-to-left screenshot that nothing next to a Latin word or a number has jumped to the wrong side.

**Japanese (ja)**

- No plural: counters carry the count (未読{count}件).
- Put names in 「」 so their ends are clear: 「{name}」を削除しますか？
- Particles after a placeholder are safe; Japanese has no harmony to break.
- Long katakana loanwords (バイオニックリーディング) can overflow a button; prefer a shorter form there and check the screenshot. Use full-width katakana only, never half-width.
- Folder is フォルダ (as macOS writes it), throughout.

**Simplified Chinese (zh-CN)**

- No plural: use the right measure word (篇 for articles, 个 for feeds and folders).
- Mainland vocabulary: 设置, 文件, 网络, 视频, 默认, 链接, 菜单, 窗口, 服务器.
- Put names in “”: 已删除“{name}”.

**Traditional Chinese (zh-TW)**

- No plural: use the right measure word (篇 for articles, 個 for feeds and folders).
- Taiwan vocabulary, not mainland: 設定 (not 設置), 資料夾 (not 文件夾), 檔案 (not 文件), 匯入 and 匯出 (not 導入 and 導出), 重新整理 (not 刷新), 搜尋 (not 搜索), 網路 (not 網絡), 影片 (not 視頻), 預設 (not 默認), 連結 (not 鏈接), 訊息 (not 信息), 選單 (not 菜單), 視窗 (not 窗口), 伺服器 (not 服務器), 程式 (not 程序).
- Put names in 「」: 已刪除「{name}」.

## 7. Review checklist for native reviewers

- Read every string where it appears: `npm run dev:web`, then `http://localhost:5174/?lang=<code>`. Cover the reader, the list header, every Settings section, Add feed (both steps), the OPML import, the confirmation dialogs and a toast.
- The meaning matches the English: nothing added, nothing left out, and no claim the English doesn’t make. Copy never says something works that isn’t wired yet.
- Glossary terms are used consistently. If a term is wrong, change its glossary row first, then every string that uses it, in the same change.
- One register and one button form throughout, as recorded in section 4.
- Plurals read correctly for 0, 1, 2, 3, 5, 11, 21, 22, 100 and 101.
- Sentences with a name still read with a short name, a long name, a Latin name and an Arabic name. Nothing depends on the name’s gender, first letter or last vowel.
- Typography follows section 5: quotes, apostrophes, French spaces, full-width punctuation, sentence case.
- At 960×580 with the sidebar at its minimum, no button is clipped and no label wraps where it shouldn’t. A label that only fits by truncating needs shorter wording.
- Raven, product names and technical tokens are unchanged.
- Record your name and the date in the Status table and set the status. Note any glossary changes in “Changes from the old app” or the glossary row itself.
