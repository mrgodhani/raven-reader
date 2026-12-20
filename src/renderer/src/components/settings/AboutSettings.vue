<script setup lang="ts">
import { computed } from 'vue'
import { useIntervalFn, useNow } from '@vueuse/core'
import { AlertCircle, LoaderCircle } from '@lucide/vue'
import ravenMark from '@/assets/brand/raven-mark.svg'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useI18n } from '@/composables/useI18n'
import { formatAgo } from '@/lib/time'
import { useSettingsStore } from '@/stores/settings'
import { useUpdateStore } from '@/stores/update'
import { errorMessage } from '@shared/errors'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'

// The brand, in Latin script in every language.
const productName = 'Raven Reader'

const { t, format, locale } = useI18n()
const settings = useSettingsStore()
const update = useUpdateStore()
const status = computed(() => update.status)
// "Last checked 12 min ago" keeps up while Settings stays open.
const now = useNow({ scheduler: (tick) => useIntervalFn(tick, 60_000) })

const headline = computed(() => {
  const s = status.value
  switch (s.phase) {
    case 'disabled':
      if (s.kind === 'store') return t('settings.about.store')
      return s.reason === 'web' ? t('settings.about.disabledWeb') : t('settings.about.disabledDev')
    case 'idle':
      return s.lastCheckedAt ? t('settings.about.upToDate') : t('settings.about.neverChecked')
    case 'checking':
      return t('settings.about.checking')
    case 'downloading':
      return t('settings.about.downloading', { version: s.version })
    case 'ready':
      return t('settings.about.ready', { version: s.version })
    case 'available':
      return t('settings.about.available', { version: s.version })
    case 'error':
      return t('settings.about.failed')
  }
  return ''
})

const detail = computed(() => {
  const s = status.value
  switch (s.phase) {
    case 'idle':
      return s.lastCheckedAt
        ? t('settings.about.lastChecked', {
            ago: formatAgo(new Date(s.lastCheckedAt), now.value, locale.value, {
              t,
              format: format.value
            })
          })
        : ''
    case 'ready':
      return update.installBlocked
        ? t('settings.about.importRunning')
        : t('settings.about.readyHint')
    case 'available':
      return s.kind === 'snap'
        ? t('settings.about.availableSnap')
        : t('settings.about.availableDeb')
    case 'error':
      return t(errorMessage(s.error))
  }
  return ''
})

// A Microsoft Store install is updated by the Store: no check, no switch, no GitHub.
const isStore = computed(() => status.value.kind === 'store')
const percent = computed(() => (status.value.phase === 'downloading' ? status.value.percent : 0))
const percentLabel = computed(() => format.value.number(percent.value / 100, { style: 'percent' }))
const canCheck = computed(() => ['idle', 'checking', 'error'].includes(status.value.phase))
const hasAction = computed(
  () => canCheck.value || status.value.phase === 'ready' || status.value.phase === 'available'
)
const autoCheckHint = computed(() =>
  status.value.mode === 'notify'
    ? t('settings.about.autoCheckHintNotify')
    : t('settings.about.autoCheckHint')
)
</script>

<template>
  <div>
    <SettingsHeader
      :title="t('settings.nav.about')"
      :description="t('settings.about.description')"
      :notice="isStore ? null : t('settings.about.notice')"
    />

    <div class="flex items-center gap-3 pb-6">
      <img :src="ravenMark" alt="" class="size-10 shrink-0" draggable="false" />
      <div class="min-w-0">
        <p class="text-[15px] font-semibold tracking-[-0.01em]">{{ productName }}</p>
        <p v-if="status.current" class="text-[13px] text-muted-foreground tabular-nums select-text">
          {{ t('settings.about.version', { version: status.current }) }}
        </p>
      </div>
    </div>

    <SettingsGroup :title="t('settings.about.updates')">
      <div class="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div class="min-w-[min(100%,20rem)] flex-1">
          <p class="flex items-start gap-2 text-[14px]" role="status" aria-live="polite">
            <AlertCircle
              v-if="status.phase === 'error'"
              class="mt-0.5 size-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <span class="text-pretty">{{ headline }}</span>
          </p>
          <p
            v-if="detail"
            class="mt-0.5 text-[13px] leading-relaxed text-pretty text-muted-foreground"
          >
            {{ detail }}
          </p>
          <div v-if="status.phase === 'downloading'" class="mt-3 flex items-center gap-3">
            <div
              class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              :aria-label="t('settings.about.downloadProgress')"
              :aria-valuenow="percent"
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <div
                class="h-full rounded-full bg-primary transition-[width] duration-200"
                :style="{ width: `${percent}%` }"
              />
            </div>
            <span class="w-10 shrink-0 text-end text-[12px] text-muted-foreground tabular-nums">
              {{ percentLabel }}
            </span>
          </div>
          <button
            v-if="status.phase !== 'disabled'"
            type="button"
            data-action="release-notes"
            class="mt-2 rounded-sm text-[13px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
            @click="update.openReleasePage()"
          >
            {{ t('settings.about.releaseNotes') }}
          </button>
        </div>

        <div v-if="hasAction" class="flex shrink-0 items-center">
          <Button
            v-if="status.phase === 'ready'"
            size="sm"
            data-action="restart-to-update"
            :disabled="update.installBlocked"
            @click="update.install()"
          >
            {{ t('settings.about.restart') }}
          </Button>
          <Button
            v-else-if="status.phase === 'available'"
            size="sm"
            data-action="download-update"
            @click="update.openReleasePage()"
          >
            {{ t('settings.about.download') }}
          </Button>
          <Button
            v-else-if="canCheck"
            variant="outline"
            size="sm"
            data-action="check-updates"
            :disabled="status.phase === 'checking'"
            :aria-busy="status.phase === 'checking'"
            @click="update.check()"
          >
            <LoaderCircle
              v-if="status.phase === 'checking'"
              class="size-3.5 animate-spin"
              aria-hidden="true"
            />
            {{
              status.phase === 'error' ? t('settings.about.tryAgain') : t('settings.about.check')
            }}
          </Button>
        </div>
      </div>

      <label
        v-if="!isStore"
        class="mt-5 flex items-center justify-between gap-4 border-t border-border pt-4"
      >
        <span>
          <span class="block text-[14px] font-medium">{{ t('settings.about.autoCheck') }}</span>
          <span class="block text-[12px] leading-relaxed text-muted-foreground">{{
            autoCheckHint
          }}</span>
        </span>
        <Switch
          v-model="settings.state.updates.autoCheck"
          data-action="auto-check"
          :disabled="status.phase === 'disabled'"
          :aria-label="t('settings.about.autoCheck')"
        />
      </label>
    </SettingsGroup>
  </div>
</template>
