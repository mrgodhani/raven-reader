<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { INTERVAL_OPTIONS, describeInterval, describeSchedule, validateCron } from '@/lib/cron'
import { useSettingsStore } from '@/stores/settings'
import SettingsHeader from './SettingsHeader.vue'

const settings = useSettingsStore()
const refresh = computed(() => settings.state.refresh)

const interval = computed({
  get: () => String(refresh.value.intervalMinutes),
  set: (v) => (refresh.value.intervalMinutes = Number(v))
})

// The cron field only commits once it is valid, so a half-typed expression never becomes the schedule.
const cronDraft = ref(refresh.value.cron)
const cronCheck = computed(() => validateCron(cronDraft.value))
watch(cronDraft, (value) => {
  if (validateCron(value).ok) refresh.value.cron = value.trim()
})

const examples = [
  { expr: '*/15 * * * *', label: 'Every 15 minutes' },
  { expr: '0 7 * * *', label: 'Every day at 07:00' },
  { expr: '0 7,13,19 * * 1-5', label: 'Weekdays at 07:00, 13:00 and 19:00' }
]
</script>

<template>
  <div>
    <SettingsHeader
      title="Refresh schedule"
      description="How often Raven checks your feeds and sync account for new articles while the app is open."
    />

    <RadioGroup v-model="refresh.mode" class="grid gap-2" aria-label="Refresh schedule">
      <label
        class="flex items-center gap-3 rounded-lg border border-border px-4 py-3 has-[[data-state=checked]]:border-primary/70"
      >
        <RadioGroupItem value="interval" />
        <span class="text-[14px] font-medium">On an interval</span>
        <Select v-model="interval" :disabled="refresh.mode !== 'interval'">
          <SelectTrigger size="sm" class="ml-auto w-48" aria-label="Interval"
            ><SelectValue
          /></SelectTrigger>
          <SelectContent>
            <SelectItem v-for="m in INTERVAL_OPTIONS" :key="m" :value="String(m)">{{
              describeInterval(m)
            }}</SelectItem>
          </SelectContent>
        </Select>
      </label>

      <div
        class="rounded-lg border border-border px-4 py-3 has-[[data-state=checked]]:border-primary/70"
      >
        <label class="flex items-center gap-3">
          <RadioGroupItem value="cron" />
          <span class="text-[14px] font-medium">Custom schedule</span>
          <span class="text-[12px] text-muted-foreground">cron syntax</span>
        </label>
        <div v-if="refresh.mode === 'cron'" class="mt-3 grid gap-2 pl-7">
          <Input
            v-model="cronDraft"
            spellcheck="false"
            aria-label="Cron expression"
            class="font-mono text-[13px]"
            :aria-invalid="!cronCheck.ok"
            aria-describedby="cron-help"
          />
          <p v-if="!cronCheck.ok" id="cron-help" class="text-[12px] text-destructive" role="alert">
            {{ cronCheck.error }}
          </p>
          <p v-else id="cron-help" class="text-[12px] text-muted-foreground">
            Fields: minute, hour, day of month, month, weekday.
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
        <span class="text-[14px] font-medium">Manually</span>
        <span class="text-[12px] text-muted-foreground">Only when you press refresh</span>
      </label>
    </RadioGroup>

    <p class="mt-5 text-[13px] text-muted-foreground">
      Current schedule:
      <span class="font-medium text-foreground">{{ describeSchedule(refresh) }}</span>
    </p>
  </div>
</template>
