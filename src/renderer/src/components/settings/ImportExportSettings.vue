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
import { bridge } from '@/lib/bridge/port'
import { readPickedFile } from '@/lib/pickedFile'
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
// File extensions are passed as values, so a right-to-left sentence keeps each one as written (".opml"
// would otherwise lose its leading dot to the end of the run).
const FILE_EXTENSIONS = { opml: '.opml', xml: '.xml' }
const library = useLibraryStore()
const importer = useOpmlImportStore()
const ui = useUiStore()
const { t, format } = useI18n()

const dragging = ref(false)

function receive(result: OpenFileResult): void {
  if (result.ok) importer.load(result.name, result.text)
  else if (result.error === 'too-large') importer.fail({ key: 'settings.import.errors.tooLarge' })
  else if (result.error === 'unreadable')
    importer.fail({ key: 'settings.import.errors.unreadable' })
}

async function choose(): Promise<void> {
  receive(await bridge().opml.open())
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
  const parts = [
    t('settings.import.countNew', { count: c.new }),
    c.following ? t('settings.import.countFollowing', { count: c.following }) : '',
    c.invalid ? t('settings.import.countInvalid', { count: c.invalid }) : '',
    plan.value?.duplicates
      ? t('settings.import.countDuplicates', { count: plan.value.duplicates })
      : ''
  ]
  return parts.filter(Boolean).join(' · ')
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
  ...(unfiledCount.value
    ? [{ id: UNFILED, name: t('shell.sidebar.unfiled'), count: unfiledCount.value }]
    : [])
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
  const result = await bridge().opml.save(xml, t('files.exportName', { date: today }))
  if (result.ok) {
    toast.success(t('settings.export.exported', { count: exportCount.value }), {
      description: result.path,
      action: {
        label: t(isMac() ? 'settings.export.showInFinder' : 'settings.export.showInFolder'),
        onClick: () => void bridge().opml.showSaved()
      }
    })
  } else if (result.error === 'unwritable') {
    toast.error(t('settings.export.saveFailed'), {
      description: t('settings.export.saveFailedHint')
    })
  }
}
</script>

<template>
  <div>
    <SettingsHeader
      :title="t('settings.nav.import')"
      :description="t('settings.import.description')"
    />

    <SettingsGroup
      :title="t('settings.import.importTitle')"
      :description="
        t(
          hasSyncAccounts
            ? 'settings.import.importDescriptionSync'
            : 'settings.import.importDescription'
        )
      "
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
          <p class="mt-2 text-[14px] font-medium">{{ t('settings.import.drop') }}</p>
          <Button
            variant="outline"
            size="sm"
            class="mt-3"
            data-action="choose-opml"
            @click="choose"
          >
            {{ t('settings.import.chooseFile') }}
          </Button>
          <p class="mt-3 text-[12px] text-muted-foreground">
            {{ t('settings.import.fileHint', FILE_EXTENSIONS) }}
          </p>
        </div>
        <p v-if="importer.error" class="mt-3 text-[12px] text-destructive" role="alert">
          {{ t(importer.error.key, importer.error.params) }}
        </p>
      </template>

      <template v-else-if="importer.phase === 'preview' && plan">
        <div class="flex items-center gap-2 text-[13px]">
          <FileText class="size-4 text-muted-foreground" aria-hidden="true" />
          <span dir="ltr" class="font-medium">{{ importer.fileName }}</span>
          <span class="text-muted-foreground tabular-nums">
            ·
            {{
              t('settings.import.fileSummary', {
                feeds: t('dialogs.addFeed.feedCount', { count: plan.counts.total }),
                folders: t('settings.feeds.folderCount', { count: plan.counts.folders })
              })
            }}
          </span>
          <button
            type="button"
            class="ms-auto text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            @click="choose"
          >
            {{ t('settings.import.chooseDifferent') }}
          </button>
        </div>
        <p class="mt-1 text-[12px] text-muted-foreground tabular-nums">{{ countLine }}</p>

        <ul
          class="mt-3 max-h-[420px] overflow-y-auto rounded-lg border border-border"
          :aria-label="t('settings.import.feedsInFile')"
        >
          <li v-for="group in plan.groups" :key="group.name ?? UNFILED">
            <div
              class="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background px-3 py-2"
            >
              <Checkbox
                :model-value="groupState(group)"
                :disabled="!newIn(group).length"
                :data-folder-toggle="group.name ?? 'unfiled'"
                :aria-label="
                  t('settings.import.importGroup', {
                    name: group.name ?? t('settings.import.noFolder')
                  })
                "
                @update:model-value="toggleGroup(group)"
              />
              <span dir="auto" class="text-[13px] font-semibold">{{
                group.name ?? t('settings.import.noFolder')
              }}</span>
              <span v-if="group.name" class="text-[12px] text-muted-foreground">
                {{
                  group.existingFolderId
                    ? t('settings.import.existingFolder')
                    : t('shell.sidebar.newFolder')
                }}
              </span>
              <span class="ms-auto text-[12px] text-muted-foreground tabular-nums">
                {{ t('dialogs.addFeed.feedCount', { count: group.entries.length }) }}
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
                  class="flex h-12 items-center gap-3 pe-3 ps-10"
                  :class="entry.following ? '' : 'hover:bg-muted/50'"
                >
                  <Checkbox
                    v-if="!entry.following"
                    :model-value="importer.chosen.has(entry.url)"
                    :aria-label="t('settings.import.importEntry', { title: entry.title })"
                    @update:model-value="toggleEntry(entry.url)"
                  />
                  <span v-else class="size-4 shrink-0" aria-hidden="true" />
                  <FeedIcon :feed="tileFor(entry)" :size="18" />
                  <span class="min-w-0 flex-1" data-feed-title>
                    <span
                      dir="auto"
                      class="block truncate text-[13px]"
                      :class="entry.following ? 'text-muted-foreground' : ''"
                      >{{ entry.title }}</span
                    >
                    <span dir="ltr" class="block truncate text-[12px] text-muted-foreground">{{
                      hostnameOf(entry.url)
                    }}</span>
                  </span>
                  <span
                    v-if="entry.following"
                    class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[12px] leading-none font-medium text-muted-foreground"
                  >
                    {{ t('dialogs.addFeed.followingBadge') }}
                  </span>
                  <span
                    v-else-if="entry.localNetwork"
                    class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[12px] leading-none font-medium text-muted-foreground"
                    :title="t('settings.import.localNetworkTip')"
                  >
                    {{ t('settings.import.localNetwork') }}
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
              class="size-3.5 transition-transform group-open:rotate-90 rtl:-scale-x-100 rtl:group-open:scale-x-100"
              aria-hidden="true"
            />
            {{ t('settings.import.invalidSummary', { count: plan.invalid.length }) }}
          </summary>
          <ul class="mt-2 grid gap-1 ps-5 text-muted-foreground">
            <li v-for="(bad, i) in plan.invalid" :key="i">
              <span dir="auto" class="text-foreground">{{ bad.title }}</span>:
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
            {{ t('settings.import.importButton', { count: importer.chosenCount }) }}
          </Button>
          <Button variant="ghost" size="sm" class="text-muted-foreground" @click="importer.reset()">
            {{ t('dialogs.cancel') }}
          </Button>
        </div>
      </template>

      <template v-else-if="importer.phase === 'importing'">
        <div class="flex items-center justify-between text-[13px]">
          <span class="tabular-nums">
            {{
              t('settings.import.checking', {
                done: importer.progress.done,
                total: importer.progress.total
              })
            }}
            <span v-if="importer.progress.failed" class="text-muted-foreground">
              · {{ t('settings.import.failedCount', { count: importer.progress.failed }) }}
            </span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            class="-me-3 text-muted-foreground"
            @click="importer.cancel()"
          >
            {{ t('settings.import.stopChecking') }}
          </Button>
        </div>
        <div
          class="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          :aria-label="t('settings.import.progressLabel')"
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
          {{ t('settings.import.progressNote') }}
        </p>
      </template>

      <div
        v-else-if="importer.phase === 'done' && importer.summary"
        data-import-summary
        role="status"
      >
        <p class="text-[14px] font-medium tabular-nums">
          {{
            t('settings.import.addedSummary', {
              feeds: t('dialogs.addFeed.feedCount', { count: importer.summary.added }),
              articles: t('settings.import.articleCount', { count: importer.summary.articles })
            })
          }}
        </p>
        <p v-if="importer.summary.cancelled" class="mt-1 text-[12px] text-muted-foreground">
          {{ t('settings.import.stoppedEarly') }}
        </p>
        <div
          v-if="importer.summary.failures.length"
          class="mt-3 rounded-lg border border-border px-3 py-2.5"
        >
          <p class="flex items-center gap-2 text-[13px]">
            <AlertCircle class="size-4 text-warning" aria-hidden="true" />
            {{ t('settings.import.failuresTitle', { count: importer.summary.failures.length }) }}
          </p>
          <ul class="mt-1.5 grid gap-0.5 ps-6 text-[12px] text-muted-foreground">
            <li v-for="f in importer.summary.failures.slice(0, 5)" :key="f.feedId" class="truncate">
              <span dir="auto" class="text-foreground">{{ f.title }}</span>:
              {{ t(errorMessage(f.error)) }}
            </li>
            <li v-if="importer.summary.failures.length > 5">
              {{ t('settings.import.andMore', { count: importer.summary.failures.length - 5 }) }}
            </li>
          </ul>
          <Button variant="outline" size="sm" class="mt-2.5 ms-6" @click="showFailing">{{
            t('settings.import.showFailing')
          }}</Button>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="mt-3 -ms-2 text-muted-foreground"
          @click="importer.reset()"
        >
          {{ t('settings.import.importAnother') }}
        </Button>
      </div>
    </SettingsGroup>

    <SettingsGroup
      :title="t('settings.export.title')"
      :description="t('settings.export.description')"
    >
      <RadioGroup v-model="scope" class="grid gap-2" :aria-label="t('settings.export.groupLabel')">
        <label class="flex items-center gap-3 text-[14px]">
          <RadioGroupItem value="all" />
          {{ t('settings.export.everything') }}
          <span class="text-[12px] text-muted-foreground tabular-nums">{{
            t('dialogs.addFeed.feedCount', { count: local.feeds.length })
          }}</span>
        </label>
        <label class="flex items-center gap-3 text-[14px]">
          <RadioGroupItem value="folders" />
          {{ t('settings.export.chooseFolders') }}
        </label>
      </RadioGroup>
      <ul v-if="scope === 'folders'" class="mt-3 grid gap-1 ps-7">
        <li v-for="f in folderChoices" :key="f.id">
          <label class="flex items-center gap-3 text-[13px]">
            <Checkbox
              :model-value="exportFolders.has(f.id)"
              @update:model-value="
                exportFolders.has(f.id) ? exportFolders.delete(f.id) : exportFolders.add(f.id)
              "
            />
            <span dir="auto">{{ f.name }}</span>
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
        <Download /> {{ t('settings.export.exportButton', { count: exportCount }) }}
      </Button>
    </SettingsGroup>
  </div>
</template>
