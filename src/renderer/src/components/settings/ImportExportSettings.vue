<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { AlertCircle, ChevronRight, Download, FileText, FileUp } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { errorMessage } from '@shared/errors'
import type { Feed, OpenFileResult } from '@shared/types'
import { hostnameOf } from '@shared/url'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { isMac } from '@/composables/useApp'
import { useI18n } from '@/composables/useI18n'
import { openOpmlFile, readPickedFile, saveOpmlFile, showSavedFile } from '@/lib/backend'
import { LOCAL_ACCOUNT, scopeLibrary } from '@/lib/accounts'
import { colorFor } from '@/lib/library'
import { serializeOpml, type PlanEntry, type PlanGroup } from '@/lib/opml'
import { useLibraryStore } from '@/stores/library'
import { useOpmlImportStore } from '@/stores/opmlImport'
import { useUiStore } from '@/stores/ui'
import FeedIcon from '@/components/shell/FeedIcon.vue'
import { useAccounts } from '@/composables/useAccounts'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'

const UNFILED = '__unfiled'
const library = useLibraryStore()
const importer = useOpmlImportStore()
const ui = useUiStore()
const { t, format } = useI18n()

const dragging = ref(false)

function receive(result: OpenFileResult): void {
  if (result.ok) importer.load(result.name, result.text)
  else if (result.error === 'too-large')
    importer.fail('That file is over 5 MB, too big for an OPML export.')
  else if (result.error === 'unreadable') importer.fail('Raven couldn’t read that file.')
}

async function choose(): Promise<void> {
  receive(await openOpmlFile())
}

async function onDrop(event: DragEvent): Promise<void> {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) receive(await readPickedFile(file))
}

const plan = computed(() => importer.plan)
const newIn = (group: PlanGroup): PlanGroup['entries'] => group.entries.filter((e) => !e.following)
function groupState(group: PlanGroup): boolean | 'indeterminate' {
  const open = newIn(group)
  const picked = open.filter((e) => importer.chosen.has(e.url)).length
  return picked === 0 ? false : picked === open.length ? true : 'indeterminate'
}
function toggleGroup(group: PlanGroup): void {
  const select = groupState(group) !== true
  for (const entry of newIn(group)) {
    if (select) importer.chosen.add(entry.url)
    else importer.chosen.delete(entry.url)
  }
}
function toggleEntry(url: string): void {
  if (importer.chosen.has(url)) importer.chosen.delete(url)
  else importer.chosen.add(url)
}

const countLine = computed(() => {
  const c = plan.value?.counts
  if (!c) return ''
  return [
    `${c.new} new`,
    c.following ? `${c.following} already following` : '',
    c.invalid ? `${c.invalid} can’t be imported` : '',
    plan.value?.duplicates
      ? `${plan.value.duplicates} ${plan.value.duplicates === 1 ? 'duplicate' : 'duplicates'} merged`
      : ''
  ]
    .filter(Boolean)
    .join(' · ')
})

// A followed feed shows as it already looks in the library; a new one shows the letter tile it
// will get once added, so the preview matches the sidebar either way.
// Import and export work on Local, whichever account is open: sync isn't connected yet.
const local = computed(() => scopeLibrary(library.lib, LOCAL_ACCOUNT))
const unfiledCount = computed(() => local.value.feeds.filter((f) => f.folderId === null).length)
const { hasSyncAccounts } = useAccounts()
const followedByUrl = computed(() => new Map(local.value.feeds.map((f) => [f.url, f])))
const tileFor = (entry: PlanEntry): Pick<Feed, 'title' | 'color' | 'iconUrl' | 'status'> =>
  followedByUrl.value.get(entry.url) ?? {
    title: entry.title,
    color: colorFor(hostnameOf(entry.url)),
    status: 'ok'
  }

const percent = computed(() =>
  importer.progress.total ? Math.round((importer.progress.done / importer.progress.total) * 100) : 0
)

function showFailing(): void {
  ui.feedsFilter = 'failing'
  ui.openSettings('feeds')
}

// Export
const scope = ref<'all' | 'folders'>('all')
const exportFolders = reactive(new Set<string>())
const folderChoices = computed(() => [
  ...[...local.value.folders]
    .sort((a, b) => format.value.collator.compare(a.name, b.name))
    .map((f) => ({
      id: f.id,
      name: f.name,
      count: local.value.feeds.filter((feed) => feed.folderId === f.id).length
    })),
  ...(unfiledCount.value ? [{ id: UNFILED, name: 'Unfiled', count: unfiledCount.value }] : [])
])
const exportCount = computed(() =>
  scope.value === 'all'
    ? local.value.feeds.length
    : folderChoices.value.filter((f) => exportFolders.has(f.id)).reduce((n, f) => n + f.count, 0)
)

async function exportOpml(): Promise<void> {
  const folderIds =
    scope.value === 'folders'
      ? [...exportFolders].map((id) => (id === UNFILED ? null : id))
      : undefined
  const xml = serializeOpml(local.value, { folderIds })
  const today = new Date().toISOString().slice(0, 10)
  const result = await saveOpmlFile(xml, `Raven Reader subscriptions ${today}.opml`)
  if (result.ok) {
    const n = exportCount.value
    toast.success(`Exported ${n} ${n === 1 ? 'feed' : 'feeds'}`, {
      description: result.path,
      action: {
        label: isMac() ? 'Show in Finder' : 'Show in folder',
        onClick: () => void showSavedFile()
      }
    })
  } else if (result.error === 'unwritable') {
    toast.error('Couldn’t save the file', { description: 'Choose another folder and try again.' })
  }
}
</script>

<template>
  <div>
    <SettingsHeader
      title="Import & export"
      description="Move your subscriptions in from another reader, or take them with you, using OPML."
    />

    <SettingsGroup
      title="Import from OPML"
      :description="`Feedly, Inoreader, NetNewsWire, Miniflux and most readers export OPML. Folders are matched by name, and missing ones are created.${hasSyncAccounts ? ' Imported feeds are added to Local.' : ''}`"
    >
      <template v-if="importer.phase === 'idle'">
        <div
          class="flex flex-col items-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors"
          :class="dragging ? 'border-primary bg-selected' : 'border-border'"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <FileUp class="size-5 text-muted-foreground" aria-hidden="true" />
          <p class="mt-2 text-[14px] font-medium">Drop an OPML file here</p>
          <Button
            variant="outline"
            size="sm"
            class="mt-3"
            data-action="choose-opml"
            @click="choose"
          >
            Choose file…
          </Button>
          <p class="mt-3 text-[12px] text-muted-foreground">.opml or .xml, up to 5 MB</p>
        </div>
        <p v-if="importer.error" class="mt-3 text-[12px] text-destructive" role="alert">
          {{ importer.error }}
        </p>
      </template>

      <template v-else-if="importer.phase === 'preview' && plan">
        <div class="flex items-center gap-2 text-[13px]">
          <FileText class="size-4 text-muted-foreground" aria-hidden="true" />
          <span class="font-medium">{{ importer.fileName }}</span>
          <span class="text-muted-foreground tabular-nums">
            · {{ plan.counts.total }} {{ plan.counts.total === 1 ? 'feed' : 'feeds' }} in
            {{ plan.counts.folders }} {{ plan.counts.folders === 1 ? 'folder' : 'folders' }}
          </span>
          <button
            type="button"
            class="ml-auto text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            @click="choose"
          >
            Choose a different file
          </button>
        </div>
        <p class="mt-1 text-[12px] text-muted-foreground tabular-nums">{{ countLine }}</p>

        <ul
          class="mt-3 max-h-[420px] overflow-y-auto rounded-lg border border-border"
          aria-label="Feeds in the file"
        >
          <li v-for="group in plan.groups" :key="group.name ?? UNFILED">
            <div
              class="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background px-3 py-2"
            >
              <Checkbox
                :model-value="groupState(group)"
                :disabled="!newIn(group).length"
                :data-folder-toggle="group.name ?? 'unfiled'"
                :aria-label="`Import everything in ${group.name ?? 'No folder'}`"
                @update:model-value="toggleGroup(group)"
              />
              <span class="text-[13px] font-semibold">{{ group.name ?? 'No folder' }}</span>
              <span v-if="group.name" class="text-[12px] text-muted-foreground">
                {{ group.existingFolderId ? 'Existing folder' : 'New folder' }}
              </span>
              <span class="ml-auto text-[12px] text-muted-foreground tabular-nums">
                {{ group.entries.length }} {{ group.entries.length === 1 ? 'feed' : 'feeds' }}
              </span>
            </div>
            <ul>
              <li
                v-for="entry in group.entries"
                :key="entry.url"
                :data-feed-row="entry.url"
                class="border-b border-border/70 [li:last-child>ul>&:last-child]:border-b-0"
              >
                <component
                  :is="entry.following ? 'div' : 'label'"
                  class="flex h-12 items-center gap-3 pr-3 pl-10"
                  :class="entry.following ? '' : 'hover:bg-muted/50'"
                >
                  <Checkbox
                    v-if="!entry.following"
                    :model-value="importer.chosen.has(entry.url)"
                    :aria-label="`Import ${entry.title}`"
                    @update:model-value="toggleEntry(entry.url)"
                  />
                  <span v-else class="size-4 shrink-0" aria-hidden="true" />
                  <FeedIcon :feed="tileFor(entry)" :size="18" />
                  <span class="min-w-0 flex-1" data-feed-title>
                    <span
                      class="block truncate text-[13px]"
                      :class="entry.following ? 'text-muted-foreground' : ''"
                      >{{ entry.title }}</span
                    >
                    <span class="block truncate text-[12px] text-muted-foreground">{{
                      hostnameOf(entry.url)
                    }}</span>
                  </span>
                  <span
                    v-if="entry.following"
                    class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[12px] leading-none font-medium text-muted-foreground"
                  >
                    Following
                  </span>
                  <span
                    v-else-if="entry.localNetwork"
                    class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[12px] leading-none font-medium text-muted-foreground"
                    title="This address is on your own network. Raven imports it only if you tick it."
                  >
                    Local network
                  </span>
                </component>
              </li>
            </ul>
          </li>
        </ul>

        <details v-if="plan.invalid.length" class="group mt-3 text-[12px]">
          <summary
            class="flex cursor-default list-none items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <ChevronRight
              class="size-3.5 transition-transform group-open:rotate-90"
              aria-hidden="true"
            />
            {{ plan.invalid.length }} {{ plan.invalid.length === 1 ? 'entry' : 'entries' }} can’t be
            imported
          </summary>
          <ul class="mt-2 grid gap-1 pl-5 text-muted-foreground">
            <li v-for="(bad, i) in plan.invalid" :key="i">
              <span class="text-foreground">{{ bad.title }}</span>:
              {{ t(errorMessage(bad.reason)) }}
            </li>
          </ul>
        </details>

        <div class="mt-4 flex items-center gap-2">
          <Button
            size="sm"
            data-action="import"
            class="tabular-nums"
            :disabled="!importer.chosenCount"
            @click="importer.start()"
          >
            Import {{ importer.chosenCount }} {{ importer.chosenCount === 1 ? 'feed' : 'feeds' }}
          </Button>
          <Button variant="ghost" size="sm" class="text-muted-foreground" @click="importer.reset()">
            Cancel
          </Button>
        </div>
      </template>

      <template v-else-if="importer.phase === 'importing'">
        <div class="flex items-center justify-between text-[13px]">
          <span class="tabular-nums">
            Checking {{ importer.progress.done }} of {{ importer.progress.total }}
            <span v-if="importer.progress.failed" class="text-muted-foreground">
              · {{ importer.progress.failed }} failed
            </span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            class="-mr-3 text-muted-foreground"
            @click="importer.cancel()"
          >
            Stop checking
          </Button>
        </div>
        <div
          class="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Checking imported feeds"
          :aria-valuenow="importer.progress.done"
          aria-valuemin="0"
          :aria-valuemax="importer.progress.total"
        >
          <div
            class="h-full rounded-full bg-primary transition-[width] duration-200"
            :style="{ width: `${percent}%` }"
          />
        </div>
        <p class="mt-2 text-[12px] text-muted-foreground">
          The feeds are already in your library. You can keep reading while Raven checks them.
        </p>
      </template>

      <div
        v-else-if="importer.phase === 'done' && importer.summary"
        data-import-summary
        role="status"
      >
        <p class="text-[14px] font-medium tabular-nums">
          Added {{ importer.summary.added }} {{ importer.summary.added === 1 ? 'feed' : 'feeds' }} ·
          imported {{ importer.summary.articles }}
          {{ importer.summary.articles === 1 ? 'article' : 'articles' }}
        </p>
        <p v-if="importer.summary.cancelled" class="mt-1 text-[12px] text-muted-foreground">
          Checking stopped early. Every chosen feed was added; the unchecked ones stay empty until
          refresh is connected.
        </p>
        <div
          v-if="importer.summary.failures.length"
          class="mt-3 rounded-lg border border-border px-3 py-2.5"
        >
          <p class="flex items-center gap-2 text-[13px]">
            <AlertCircle class="size-4 text-warning" aria-hidden="true" />
            {{ importer.summary.failures.length }}
            {{ importer.summary.failures.length === 1 ? 'feed couldn’t' : 'feeds couldn’t' }} be
            reached
          </p>
          <ul class="mt-1.5 grid gap-0.5 pl-6 text-[12px] text-muted-foreground">
            <li v-for="f in importer.summary.failures.slice(0, 5)" :key="f.feedId" class="truncate">
              <span class="text-foreground">{{ f.title }}</span>: {{ t(errorMessage(f.error)) }}
            </li>
            <li v-if="importer.summary.failures.length > 5">
              and {{ importer.summary.failures.length - 5 }} more
            </li>
          </ul>
          <Button variant="outline" size="sm" class="mt-2.5 ml-6" @click="showFailing"
            >Show failing feeds</Button
          >
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="mt-3 -ml-2 text-muted-foreground"
          @click="importer.reset()"
        >
          Import another file
        </Button>
      </div>
    </SettingsGroup>

    <SettingsGroup
      title="Export to OPML"
      description="A standard OPML 2.0 file that any feed reader can import."
    >
      <RadioGroup v-model="scope" class="grid gap-2" aria-label="What to export">
        <label class="flex items-center gap-3 text-[14px]">
          <RadioGroupItem value="all" />
          Everything
          <span class="text-[12px] text-muted-foreground tabular-nums"
            >{{ local.feeds.length }} feeds</span
          >
        </label>
        <label class="flex items-center gap-3 text-[14px]">
          <RadioGroupItem value="folders" />
          Choose folders
        </label>
      </RadioGroup>
      <ul v-if="scope === 'folders'" class="mt-3 grid gap-1 pl-7">
        <li v-for="f in folderChoices" :key="f.id">
          <label class="flex items-center gap-3 text-[13px]">
            <Checkbox
              :model-value="exportFolders.has(f.id)"
              @update:model-value="
                exportFolders.has(f.id) ? exportFolders.delete(f.id) : exportFolders.add(f.id)
              "
            />
            {{ f.name }}
            <span class="text-[12px] text-muted-foreground tabular-nums">{{ f.count }}</span>
          </label>
        </li>
      </ul>
      <Button
        variant="outline"
        size="sm"
        class="mt-4 tabular-nums"
        data-action="export"
        :disabled="!exportCount"
        @click="exportOpml"
      >
        <Download /> Export {{ exportCount }} {{ exportCount === 1 ? 'feed' : 'feeds' }}…
      </Button>
    </SettingsGroup>
  </div>
</template>
