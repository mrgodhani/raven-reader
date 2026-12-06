<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Trans from '@/components/i18n/Trans.vue'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { INTERVAL_OPTIONS, describeInterval, describeSchedule, validateCron } from '@/lib/cron'
import { useI18n } from '@/composables/useI18n'
import { useSettingsStore } from '@/stores/settings'
import SettingsHeader from './SettingsHeader.vue'

const { t } = useI18n()
const settings = useSettingsStore()
const refresh = computed(() => settings.state.refresh)

const interval = computed({
  get: () => String(refresh.value.intervalMinutes),
  set: (v) => (refresh.value.intervalMinutes = Number(v))
})

// The cron field only commits once it is valid, so a half-typed expression never becomes the schedule.
const cronDraft = ref(refresh.value.cron)
const cronCheck = computed(() => validateCron(cronDraft.value, t))
watch(cronDraft, (value) => {
  if (validateCron(value).ok) refresh.value.cron = value.trim()
})

const examples = computed(() => [
  { expr: '*/15 * * * *', label: describeInterval(15, t) },
  { expr: '0 7 * * *', label: t('settings.refresh.exampleDaily') },
  { expr: '0 7,13,19 * * 1-5', label: t('settings.refresh.exampleWeekdays') }
])
</script>

<template>
  <div>
    <SettingsHeader
      :title="t('settings.nav.refresh')"
      :description="t('settings.refresh.description')"
    />

    <RadioGroup v-model="refresh.mode" class="grid gap-2" :aria-label="t('settings.nav.refresh')">
      <label
        class="flex items-center gap-3 rounded-lg border border-border px-4 py-3 has-[[data-state=checked]]:border-primary/70"
      >
        <RadioGroupItem value="interval" />
        <span class="text-[14px] font-medium">{{ t('settings.refresh.onInterval') }}</span>
        <Select v-model="interval" :disabled="refresh.mode !== 'interval'">
          <SelectTrigger size="sm" class="ms-auto w-48" :aria-label="t('settings.refresh.interval')"
            ><SelectValue
          /></SelectTrigger>
          <SelectContent>
            <SelectItem v-for="m in INTERVAL_OPTIONS" :key="m" :value="String(m)">{{
              describeInterval(m, t)
            }}</SelectItem>
          </SelectContent>
        </Select>
      </label>

      <div
        class="rounded-lg border border-border px-4 py-3 has-[[data-state=checked]]:border-primary/70"
      >
        <label class="flex items-center gap-3">
          <RadioGroupItem value="cron" />
          <span class="text-[14px] font-medium">{{ t('settings.refresh.custom') }}</span>
          <span class="text-[12px] text-muted-foreground">{{
            t('settings.refresh.cronSyntax')
          }}</span>
        </label>
        <div v-if="refresh.mode === 'cron'" class="mt-3 grid gap-2 ps-7">
          <Input
            v-model="cronDraft"
            spellcheck="false"
            dir="ltr"
            :aria-label="t('settings.refresh.cronLabel')"
            class="font-mono text-[13px]"
            :aria-invalid="!cronCheck.ok"
            aria-describedby="cron-help"
          />
          <p v-if="!cronCheck.ok" id="cron-help" class="text-[12px] text-destructive" role="alert">
            {{ cronCheck.error }}
          </p>
          <p v-else id="cron-help" class="text-[12px] text-muted-foreground">
            {{ t('settings.refresh.cronFields') }}
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="ex in examples"
              :key="ex.expr"
              type="button"
              class="rounded-md border border-border px-2 py-1 text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
              @click="cronDraft = ex.expr"
            >
              {{ ex.label }}
            </button>
          </div>
        </div>
      </div>

      <label
        class="flex items-center gap-3 rounded-lg border border-border px-4 py-3 has-[[data-state=checked]]:border-primary/70"
      >
        <RadioGroupItem value="manual" />
        <span class="text-[14px] font-medium">{{ t('settings.refresh.manually') }}</span>
        <span class="text-[12px] text-muted-foreground">{{
          t('settings.refresh.manuallyHint')
        }}</span>
      </label>
    </RadioGroup>

    <label class="mt-4 flex items-center justify-between gap-4 rounded-md px-1 py-2">
      <span>
        <span class="block text-[14px] font-medium">{{ t('settings.refresh.keepRunning') }}</span>
        <span class="block text-[12px] text-muted-foreground">{{
          t('settings.refresh.keepRunningHint')
        }}</span>
      </span>
      <Switch
        v-model="refresh.keepRunning"
        data-action="keep-running"
        :disabled="refresh.mode === 'manual'"
        :aria-label="t('settings.refresh.keepRunning')"
      />
    </label>

    <p class="mt-5 text-[13px] text-muted-foreground">
      <Trans k="settings.refresh.current" :params="{ schedule: describeSchedule(refresh, t) }">
        <template #value="{ text }"
          ><span class="font-medium text-foreground">{{ text }}</span></template
        >
      </Trans>
    </p>
  </div>
</template>
