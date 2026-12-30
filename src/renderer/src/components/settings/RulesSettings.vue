<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { AlertCircle, MoreHorizontal, Pencil, Plus, Trash2 } from '@lucide/vue'
import { MAX_RULES, type RuleRow } from '@shared/rules'
import ConfirmDialog from '@/components/dialogs/ConfirmDialog.vue'
import RuleDialog from '@/components/dialogs/RuleDialog.vue'
import Trans from '@/components/i18n/Trans.vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { useI18n } from '@/composables/useI18n'
import { useReturnFocus } from '@/composables/useReturnFocus'
import { DESCRIBE_KEYS, conditionsText, ruleLabel } from '@/lib/ruleText'
import { useLibraryStore } from '@/stores/library'
import { useRulesStore } from '@/stores/rules'
import { useUiStore } from '@/stores/ui'
import SettingsHeader from './SettingsHeader.vue'

const rules = useRulesStore()
const library = useLibraryStore()
const ui = useUiStore()
const { t, format } = useI18n()

// Refreshes and removed feeds change what rules hide, and which feeds they name.
watch(
  () => library.articlesVersion,
  () => void rules.load(),
  { immediate: true }
)

const isFull = computed(() => rules.rows.length >= MAX_RULES)
const label = ({ rule }: RuleRow): string => ruleLabel(rule, t, format.value.list)
const isGone = ({ rule }: RuleRow): boolean => rule.feedIds?.length === 0

function where({ rule }: RuleRow): string {
  if (rule.feedIds === null) return t('settings.rules.everyFeed')
  const only = rule.feedIds.length === 1 ? library.feedsById.get(rule.feedIds[0]) : undefined
  return only?.title ?? t('dialogs.addFeed.feedCount', { count: rule.feedIds.length })
}

const list = ref<HTMLElement | null>(null)
const page = ref<HTMLElement | null>(null)
const focusNew = (): void =>
  void nextTick(() => page.value?.querySelector<HTMLElement>('[data-action="new-rule"]')?.focus())
const focus = useReturnFocus(focusNew)

const isEditing = ref(false)
const editing = shallowRef<RuleRow | null>(null)
function edit(row: RuleRow | null): void {
  focus.opens()
  editing.value = row
  isEditing.value = true
}

const deleting = shallowRef<RuleRow | null>(null)
function askDelete(row: RuleRow): void {
  focus.opens()
  deleting.value = row
}
const deleteDescription = computed(() => {
  const row = deleting.value
  if (!row) return ''
  if (row.rule.action !== 'hide') return t('settings.rules.deleteKeeps')
  return row.hidden
    ? t('settings.rules.deleteHides', { count: row.hidden })
    : t('settings.rules.deleteNothing')
})
async function remove(): Promise<void> {
  const row = deleting.value
  if (!row) return
  const place = rules.rows.indexOf(row)
  focus.goTo(() => {}) // the row's menu goes with it, so the focus is put below
  await rules.remove(row.rule.id)
  await nextTick()
  const menus = list.value?.querySelectorAll<HTMLElement>('[data-rule-menu]')
  if (menus?.length) menus[Math.min(place, menus.length - 1)].focus()
  else focusNew()
}
</script>

<template>
  <div ref="page">
    <SettingsHeader
      :title="t('settings.nav.rules')"
      :description="t('settings.rules.description')"
      :notice="isFull ? t('settings.rules.full', { max: MAX_RULES }) : t('settings.rules.notice')"
    >
      <Button
        v-if="rules.rows.length"
        size="sm"
        data-action="new-rule"
        :disabled="isFull"
        @click="edit(null)"
      >
        <Plus /> {{ t('settings.rules.new') }}
      </Button>
    </SettingsHeader>

    <div
      v-if="rules.loaded && !rules.rows.length"
      class="rounded-lg border border-border px-6 py-10 text-center"
    >
      <p class="text-[14px] font-medium">{{ t('settings.rules.emptyTitle') }}</p>
      <p
        class="mx-auto mt-1 max-w-[46ch] text-[13px] leading-relaxed text-pretty text-muted-foreground"
      >
        {{ t('settings.rules.emptyBody') }}
      </p>
      <Button size="sm" class="mt-4" data-action="new-rule" @click="edit(null)">
        <Plus /> {{ t('settings.rules.new') }}
      </Button>
    </div>

    <ul
      v-else-if="rules.rows.length"
      ref="list"
      class="overflow-hidden rounded-lg border border-border"
    >
      <li
        v-for="row in rules.rows"
        :key="row.rule.id"
        :data-rule="row.rule.id"
        class="flex items-center gap-3 border-b border-border/70 px-3 py-2.5 last:border-0"
      >
        <div class="min-w-0 flex-1">
          <p
            v-if="row.rule.name"
            class="text-[14px] font-medium [overflow-wrap:anywhere]"
            :class="row.rule.enabled ? '' : 'text-muted-foreground'"
          >
            <bdi>{{ row.rule.name }}</bdi>
          </p>
          <p
            class="leading-relaxed [overflow-wrap:anywhere]"
            :class="[
              row.rule.name ? 'text-[13px]' : 'text-[14px]',
              row.rule.name || !row.rule.enabled ? 'text-muted-foreground' : ''
            ]"
          >
            <Trans
              :k="DESCRIBE_KEYS[row.rule.action]"
              :params="{ conditions: conditionsText(row.rule, t, format.list) }"
            >
              <template #action="{ text }">
                <span class="font-medium" :class="row.rule.enabled ? 'text-foreground' : ''">{{
                  text
                }}</span>
              </template>
            </Trans>
          </p>
          <p
            v-if="isGone(row)"
            class="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-warning"
          >
            <AlertCircle class="size-3.5 shrink-0" aria-hidden="true" />
            <span>{{ t('settings.rules.gone') }}</span>
            <button
              type="button"
              class="rounded-sm text-foreground underline underline-offset-2"
              data-action="choose-where"
              @click="edit(row)"
            >
              {{ t('settings.rules.chooseWhere') }}
            </button>
          </p>
          <p
            v-else
            class="mt-0.5 flex flex-wrap gap-x-1.5 text-[12px] text-muted-foreground tabular-nums"
          >
            <span dir="auto">{{ where(row) }}</span>
            <template v-if="row.rule.action !== 'hide'">
              <span aria-hidden="true">·</span>
              <span>{{ t('settings.rules.newOnly') }}</span>
            </template>
            <template v-else-if="row.rule.enabled">
              <span aria-hidden="true">·</span>
              <button
                v-if="row.hidden"
                type="button"
                class="rounded-sm text-foreground underline underline-offset-2"
                data-action="show-hidden"
                @click="ui.showHidden(row.rule.id)"
              >
                {{ t('settings.rules.hidden', { count: row.hidden }) }}
              </button>
              <span v-else>{{ t('settings.rules.hidden', { count: 0 }) }}</span>
            </template>
          </p>
        </div>
        <Switch
          :model-value="row.rule.enabled"
          :disabled="isGone(row)"
          :aria-label="label(row)"
          @update:model-value="(on) => void rules.setEnabled(row.rule.id, on)"
        />
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button
              variant="ghost"
              size="icon-sm"
              class="size-7 text-muted-foreground"
              data-rule-menu
              :aria-label="t('settings.rules.options', { rule: label(row) })"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem data-action="edit-rule" @select="edit(row)">
              <Pencil /> {{ t('settings.rules.edit') }}
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              data-action="delete-rule"
              @select="askDelete(row)"
            >
              <Trash2 /> {{ t('settings.rules.delete') }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    </ul>

    <RuleDialog
      v-model:open="isEditing"
      :rule="editing?.rule ?? null"
      @close-auto-focus="focus.onClose"
    />
    <ConfirmDialog
      :open="Boolean(deleting)"
      :title="t('settings.rules.deleteTitle')"
      :description="deleteDescription"
      :confirm-label="t('settings.rules.deleteConfirm')"
      destructive
      @update:open="(v) => !v && (deleting = null)"
      @confirm="remove"
      @close-auto-focus="focus.onClose"
    />
  </div>
</template>
