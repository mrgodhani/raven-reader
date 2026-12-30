<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { AlertCircle, Plus, X } from '@lucide/vue'
import type { MessageKey } from '@shared/i18n/translate'
import {
  MAX_CONDITIONS,
  MAX_RULE_NAME,
  MAX_RULE_VALUE,
  RULE_ACTIONS,
  RULE_FIELDS,
  RULE_TESTS,
  parseRule,
  type Rule,
  type RuleAction,
  type RuleCondition,
  type RuleField,
  type RulePreview,
  type RuleTest
} from '@shared/rules'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useAccounts } from '@/composables/useAccounts'
import { useI18n } from '@/composables/useI18n'
import { useLibraryStore } from '@/stores/library'
import { PREVIEW_DAYS, useRulesStore } from '@/stores/rules'
import RuleFeedPicker from './RuleFeedPicker.vue'

const PREVIEW_DELAY_MS = 300

const ACTION_KEYS: Record<RuleAction, MessageKey> = {
  hide: 'settings.rules.editor.hide',
  read: 'settings.rules.editor.read',
  favourite: 'settings.rules.editor.favourite'
}
const FIELD_KEYS: Record<RuleField, MessageKey> = {
  title: 'settings.rules.editor.field.title',
  text: 'settings.rules.editor.field.text',
  author: 'settings.rules.editor.field.author'
}
const TEST_KEYS: Record<RuleTest, MessageKey> = {
  word: 'settings.rules.editor.test.word',
  contains: 'settings.rules.editor.test.contains',
  'not-word': 'settings.rules.editor.test.not-word'
}

const open = defineModel<boolean>('open', { default: false })
/** The rule to edit; without one the dialog makes a new rule. */
const props = defineProps<{ rule: Rule | null }>()
const emit = defineEmits<{
  /** Prevent it to put the focus somewhere other than where it was before the dialog. */
  closeAutoFocus: [event: Event]
}>()

const rules = useRulesStore()
const library = useLibraryStore()
const { hasSyncAccounts } = useAccounts()
const { t } = useI18n()

type Row = RuleCondition & { key: number }
let rowKey = 0
const emptyRow = (): Row => ({ key: rowKey++, field: 'title', test: 'word', value: '' })

const draft = reactive({
  id: '',
  createdAt: '',
  isEnabled: true,
  name: '',
  match: 'all' as Rule['match'],
  action: 'hide' as RuleAction,
  conditions: [] as Row[],
  where: 'every' as 'every' | 'chosen',
  feedIds: [] as string[]
})
/** Kept from when it opened, so the title doesn't change as it closes. */
const isNew = ref(true)
const isSaving = ref(false)
/** Problems are pointed out once saving was tried, not while the rule is being written. */
const wasTried = ref(false)

const isUsable = (condition: RuleCondition): boolean => {
  const { field, test, value } = condition
  return ruleWith([{ field, test, value }], null) !== null
}

function ruleWith(conditions: RuleCondition[], feedIds: string[] | null): Rule | null {
  return parseRule({
    id: draft.id,
    name: draft.name,
    enabled: true,
    match: draft.match,
    action: draft.action,
    conditions: conditions.map(({ field, test, value }) => ({ field, test, value })),
    feedIds,
    createdAt: draft.createdAt
  })
}
const feedIds = computed(() => (draft.where === 'every' ? null : [...draft.feedIds]))
const isMissingFeeds = computed(() => feedIds.value?.length === 0)
/** The rule as written so far: a condition still empty is left out. */
const written = computed(() => ruleWith(draft.conditions.filter(isUsable), feedIds.value))

// ---- Preview ----

const preview = ref<RulePreview | null>(null)
const hasFailed = ref(false)
let turn = 0
let timer: ReturnType<typeof setTimeout> | undefined

async function check(rule: Rule, mine: number): Promise<void> {
  try {
    const found = await rules.preview(rule)
    if (mine !== turn) return
    preview.value = found
    hasFailed.value = false
  } catch (error) {
    console.error(error)
    if (mine !== turn) return
    preview.value = null
    hasFailed.value = true
  }
}

/** Answers for an earlier version of the rule are dropped; the last one shown stays meanwhile. */
function restart(delay: number): void {
  clearTimeout(timer)
  const mine = ++turn
  const rule = open.value ? written.value : null
  if (!rule) {
    preview.value = null
    hasFailed.value = false
    return
  }
  timer = setTimeout(() => void check(rule, mine), delay)
}

// What it matches doesn't depend on the name or the action.
const matching = computed(
  () =>
    written.value &&
    JSON.stringify([written.value.match, written.value.conditions, written.value.feedIds])
)
watch(matching, () => restart(PREVIEW_DELAY_MS))

const previewText = computed(() => {
  if (!written.value)
    return t(
      isMissingFeeds.value && draft.conditions.some(isUsable)
        ? 'settings.rules.editor.feedsMissing'
        : 'settings.rules.preview.idle'
    )
  if (hasFailed.value) return t('settings.rules.preview.failed')
  if (!preview.value) return t('settings.rules.preview.counting')
  const { matched, total } = preview.value
  const days = PREVIEW_DAYS
  if (total === 0) return t('settings.rules.preview.nothing', { days })
  if (matched === 0) return t('settings.rules.preview.none', { days })
  return t('settings.rules.preview.matches', { matched, count: total, days })
})
const isOverHalf = computed(
  () => preview.value !== null && preview.value.matched * 2 > preview.value.total
)

// ---- Editing ----

watch(open, (isOpen) => {
  if (isOpen) {
    const { rule } = props
    isNew.value = rule === null
    isSaving.value = false
    wasTried.value = false
    Object.assign(draft, {
      id: rule?.id ?? crypto.randomUUID(),
      createdAt: rule?.createdAt ?? new Date().toISOString(),
      // One that went off because its feeds went comes back on once it has feeds again.
      isEnabled: rule === null || rule.enabled || rule.feedIds?.length === 0,
      name: rule?.name ?? '',
      match: rule?.match ?? 'all',
      action: rule?.action ?? 'hide',
      conditions: rule?.conditions.map((c) => ({ ...c, key: rowKey++ })) ?? [emptyRow()],
      where: rule && rule.feedIds !== null ? 'chosen' : 'every',
      feedIds: [...(rule?.feedIds ?? [])]
    })
    preview.value = null
  }
  restart(0)
})

const form = ref<HTMLFormElement | null>(null)
const focusValue = (place: number): void =>
  void nextTick(() =>
    form.value?.querySelectorAll<HTMLElement>('[data-condition-value]')[place]?.focus()
  )

/** A new rule starts where its first word goes. */
function onOpenFocus(event: Event): void {
  if (!isNew.value) return
  event.preventDefault()
  focusValue(0)
}

function add(): void {
  draft.conditions.push(emptyRow())
  focusValue(draft.conditions.length - 1)
}

function remove(place: number): void {
  draft.conditions.splice(place, 1)
  focusValue(Math.min(place, draft.conditions.length - 1))
}

async function onSubmit(): Promise<void> {
  if (isSaving.value) return
  wasTried.value = true
  const wrong = draft.conditions.findIndex((c) => !isUsable(c))
  if (wrong >= 0) return focusValue(wrong)
  if (isMissingFeeds.value) {
    form.value?.querySelector<HTMLElement>('[data-pick-feeds]')?.focus()
    return
  }
  const rule = ruleWith(draft.conditions, feedIds.value)
  if (!rule) return
  isSaving.value = true
  const isSaved = await rules.save({ ...rule, enabled: draft.isEnabled })
  isSaving.value = false
  if (isSaved) open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-[560px]"
      @open-auto-focus="onOpenFocus"
      @close-auto-focus="(event) => emit('closeAutoFocus', event)"
    >
      <DialogHeader>
        <DialogTitle class="text-[15px]">{{
          t(isNew ? 'settings.rules.new' : 'settings.rules.editor.editTitle')
        }}</DialogTitle>
        <DialogDescription class="text-[13px]">{{
          t('settings.rules.editor.lead')
        }}</DialogDescription>
      </DialogHeader>
      <form ref="form" class="flex min-h-0 flex-col" novalidate @submit.prevent="onSubmit">
        <!-- Only the form scrolls: the preview and the buttons stay in sight under it. -->
        <div class="-mx-6 grid min-h-0 flex-1 gap-5 overflow-y-auto px-6 pt-1 pb-5">
          <div class="grid gap-2">
            <Label for="rule-action" class="text-[13px]">{{
              t('settings.rules.editor.action')
            }}</Label>
            <Select v-model="draft.action">
              <SelectTrigger id="rule-action" aria-describedby="rule-action-help">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="a in RULE_ACTIONS" :key="a" :value="a">{{
                  t(ACTION_KEYS[a])
                }}</SelectItem>
              </SelectContent>
            </Select>
            <p
              id="rule-action-help"
              class="text-[12px] leading-relaxed text-pretty text-muted-foreground"
            >
              {{
                t(
                  draft.action === 'hide'
                    ? 'settings.rules.editor.hideHelp'
                    : 'settings.rules.editor.newHelp'
                )
              }}
              <template v-if="hasSyncAccounts">
                {{
                  t(
                    draft.action === 'hide'
                      ? 'settings.rules.editor.syncHide'
                      : 'settings.rules.editor.syncSend'
                  )
                }}
              </template>
            </p>
          </div>

          <fieldset class="grid min-w-0 gap-2">
            <legend class="mb-3 text-[13px] leading-none font-medium">
              {{ t('settings.rules.editor.when') }}
            </legend>
            <Select v-if="draft.conditions.length > 1" v-model="draft.match">
              <SelectTrigger
                size="sm"
                class="mb-1 text-[13px]"
                data-rule-match
                :aria-label="t('settings.rules.editor.matchLabel')"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{{ t('settings.rules.editor.match.all') }}</SelectItem>
                <SelectItem value="any">{{ t('settings.rules.editor.match.any') }}</SelectItem>
              </SelectContent>
            </Select>
            <div
              v-for="(c, i) in draft.conditions"
              :key="c.key"
              class="flex items-start gap-2"
              data-condition
            >
              <div class="flex min-w-0 flex-1 flex-wrap gap-2">
                <Select v-model="c.field">
                  <SelectTrigger :aria-label="t('settings.rules.editor.fieldLabel')">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem v-for="f in RULE_FIELDS" :key="f" :value="f">{{
                      t(FIELD_KEYS[f])
                    }}</SelectItem>
                  </SelectContent>
                </Select>
                <Select v-model="c.test">
                  <SelectTrigger :aria-label="t('settings.rules.editor.testLabel')">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem v-for="test in RULE_TESTS" :key="test" :value="test">{{
                      t(TEST_KEYS[test])
                    }}</SelectItem>
                  </SelectContent>
                </Select>
                <div class="min-w-40 flex-1">
                  <Input
                    v-model="c.value"
                    dir="auto"
                    data-condition-value
                    :maxlength="MAX_RULE_VALUE"
                    :placeholder="t('settings.rules.editor.valueLabel')"
                    :aria-label="t('settings.rules.editor.valueLabel')"
                    :aria-invalid="wasTried && !isUsable(c)"
                    :aria-describedby="wasTried && !isUsable(c) ? `rule-value-${c.key}` : undefined"
                  />
                  <p
                    v-if="wasTried && !isUsable(c)"
                    :id="`rule-value-${c.key}`"
                    class="mt-1.5 text-[12px] text-destructive"
                    role="alert"
                  >
                    {{ t('settings.rules.editor.valueMissing') }}
                  </p>
                </div>
              </div>
              <Button
                v-if="draft.conditions.length > 1"
                type="button"
                variant="ghost"
                size="icon"
                class="shrink-0 text-muted-foreground"
                data-action="remove-condition"
                :aria-label="t('settings.rules.editor.removeCondition')"
                @click="remove(i)"
              >
                <X />
              </Button>
            </div>
            <Button
              v-if="draft.conditions.length < MAX_CONDITIONS"
              type="button"
              variant="ghost"
              size="sm"
              class="-ms-2.5 justify-self-start text-muted-foreground"
              data-action="add-condition"
              @click="add"
            >
              <Plus /> {{ t('settings.rules.editor.addCondition') }}
            </Button>
          </fieldset>

          <div class="grid gap-2">
            <Label for="rule-where" class="text-[13px]">{{
              t('settings.rules.editor.where')
            }}</Label>
            <div class="flex flex-wrap gap-2">
              <Select v-model="draft.where">
                <SelectTrigger id="rule-where"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="every">{{ t('settings.rules.everyFeed') }}</SelectItem>
                  <SelectItem value="chosen">{{
                    t('settings.rules.editor.chosenFeeds')
                  }}</SelectItem>
                </SelectContent>
              </Select>
              <RuleFeedPicker
                v-if="draft.where === 'chosen'"
                v-model="draft.feedIds"
                :invalid="wasTried && isMissingFeeds"
                :describedby="wasTried && isMissingFeeds ? 'rule-feeds-error' : undefined"
              />
            </div>
            <p
              v-if="wasTried && isMissingFeeds"
              id="rule-feeds-error"
              class="text-[12px] text-destructive"
              role="alert"
            >
              {{ t('settings.rules.editor.feedsMissing') }}
            </p>
          </div>

          <div class="grid gap-2">
            <Label for="rule-name" class="text-[13px]">{{ t('settings.rules.editor.name') }}</Label>
            <Input id="rule-name" v-model="draft.name" dir="auto" :maxlength="MAX_RULE_NAME" />
          </div>
        </div>

        <section
          class="-mx-6 shrink-0 border-t border-border px-6 pt-4"
          :aria-label="t('settings.rules.preview.label')"
          data-rule-preview
        >
          <div class="min-h-5 text-[13px] tabular-nums" role="status">
            <span :class="preview?.matched ? 'font-medium' : 'text-muted-foreground'">{{
              previewText
            }}</span>
            <span v-if="isOverHalf" class="ms-2 text-warning" data-over-half>
              <AlertCircle class="inline size-3.5 align-[-2px]" aria-hidden="true" />
              {{ t('settings.rules.preview.half') }}
            </span>
          </div>
          <!-- As tall as five titles whatever it finds, so nothing moves while the rule is written;
               two in a short window, which the form needs more. -->
          <ul
            class="mt-1.5 h-30 overflow-hidden text-[12px] leading-6 [@media(max-height:700px)]:h-12"
          >
            <li v-for="s in preview?.samples" :key="s.id" class="flex gap-3">
              <span class="min-w-0 flex-1 truncate"
                ><bdi>{{ s.title }}</bdi></span
              >
              <span dir="auto" class="max-w-[40%] shrink-0 truncate text-muted-foreground">{{
                library.feedsById.get(s.feedId)?.title
              }}</span>
            </li>
          </ul>
        </section>

        <DialogFooter class="shrink-0 pt-4">
          <Button type="button" variant="outline" size="sm" @click="open = false">{{
            t('dialogs.cancel')
          }}</Button>
          <Button type="submit" size="sm" :disabled="isSaving">{{
            t(isNew ? 'settings.rules.editor.create' : 'dialogs.editFeed.save')
          }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
