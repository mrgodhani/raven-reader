<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleCheck, ExternalLink, Info, KeyRound } from '@lucide/vue'
import { PROVIDER_INFO } from '@shared/ai/providers'
import { suggestModel } from '@shared/ai/models'
import { AI_PROVIDERS, isAiProvider, type AiProvider } from '@shared/ai/types'
import { errorMessage } from '@shared/errors'
import { localeInfo, type LocaleCode } from '@shared/i18n/locales'
import { isPseudoCode } from '@shared/i18n/pseudo'
import type { MessageKey } from '@shared/i18n/translate'
import ConfirmDialog from '@/components/dialogs/ConfirmDialog.vue'
import { Button } from '@/components/ui/button'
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
import { useI18n } from '@/composables/useI18n'
import { bridge } from '@/lib/bridge/port'
import { useAiStore } from '@/stores/ai'
import AiModelPicker from './AiModelPicker.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'

const { t, format, uiLocale } = useI18n()
const ai = useAiStore()

const BLURBS: Record<AiProvider, MessageKey> = {
  anthropic: 'settings.ai.provider.blurb.anthropic',
  gemini: 'settings.ai.provider.blurb.gemini',
  openai: 'settings.ai.provider.blurb.openai',
  openrouter: 'settings.ai.provider.blurb.openrouter'
}

const provider = computed(() => ai.provider)
const info = computed(() => (provider.value ? PROVIDER_INFO[provider.value] : null))
const enabled = computed({
  get: () => ai.enabled,
  set: (on) => ai.setEnabled(on)
})

// The key being typed lives only in this component, and is cleared the moment it is sent.
const draft = ref('')
const replacing = ref(false)
const confirmRemove = ref(false)

const hasKey = computed(() => (provider.value ? ai.hasKey[provider.value] : false))
const showForm = computed(() => ai.keychainOk && (!hasKey.value || replacing.value))
const keyError = computed(() =>
  ai.keyAction.provider === provider.value ? ai.keyAction.error : null
)
const list = computed(() => (provider.value ? ai.lists[provider.value] : null))
const suggested = computed(() =>
  provider.value && list.value ? (suggestModel(provider.value, list.value.models) ?? null) : null
)

watch(provider, () => {
  draft.value = ''
  replacing.value = false
})

async function saveKey(): Promise<void> {
  if (!provider.value || !draft.value.trim() || ai.keyAction.pending) return
  const result = await ai.saveKey(provider.value, draft.value)
  if (result.ok) {
    draft.value = ''
    replacing.value = false
  }
}

function pickProvider(value: unknown): void {
  if (isAiProvider(value)) ai.chooseProvider(value)
}

async function remove(): Promise<void> {
  if (!provider.value) return
  await ai.removeKey(provider.value)
  replacing.value = false
}

function onPickerOpen(): void {
  if (provider.value && hasKey.value && list.value?.phase === 'idle') {
    void ai.loadModels(provider.value)
  }
}

const canTest = computed(() => hasKey.value && ai.model !== null && !ai.testAction.pending)
const testTime = computed(() =>
  ai.testAction.ms === null
    ? ''
    : format.value.number(ai.testAction.ms / 1000, {
        style: 'unit',
        unit: 'second',
        unitDisplay: 'short',
        maximumFractionDigits: 1
      })
)
const interfaceLanguage = computed(() =>
  isPseudoCode(uiLocale.value) ? 'English' : localeInfo(uiLocale.value as LocaleCode).endonym
)
</script>

<template>
  <div>
    <SettingsHeader
      :title="t('settings.ai.title')"
      :description="t('settings.ai.description')"
      :notice="t('settings.ai.notice')"
    />

    <p
      v-if="!ai.desktop"
      class="flex items-start gap-2 text-[13px] text-muted-foreground"
      data-state="desktop-only"
    >
      <Info class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      {{ t('settings.ai.desktopOnly') }}
    </p>

    <template v-else>
      <label class="flex items-start justify-between gap-4 rounded-md px-1 py-2">
        <span class="min-w-0">
          <span class="block text-[14px] font-medium">{{ t('settings.ai.enable.label') }}</span>
          <span class="mt-1 block text-[13px] leading-relaxed text-muted-foreground">{{
            t('settings.ai.enable.sent')
          }}</span>
          <span class="mt-1 block text-[13px] leading-relaxed text-muted-foreground">{{
            t('settings.ai.enable.where')
          }}</span>
          <span class="mt-1 block text-[13px] leading-relaxed text-muted-foreground">{{
            t('settings.ai.enable.when')
          }}</span>
          <span class="mt-1 block text-[13px] leading-relaxed text-muted-foreground">{{
            t('settings.ai.enable.caveat')
          }}</span>
        </span>
        <Switch
          v-model="enabled"
          data-action="ai-enabled"
          :aria-label="t('settings.ai.enable.label')"
        />
      </label>

      <template v-if="enabled">
        <SettingsGroup :title="t('settings.ai.provider.title')" class="mt-4">
          <RadioGroup
            :model-value="provider ?? undefined"
            class="grid gap-2"
            :aria-label="t('settings.ai.provider.title')"
            @update:model-value="pickProvider"
          >
            <label
              v-for="p in AI_PROVIDERS"
              :key="p"
              class="flex items-center gap-3 rounded-lg border border-border px-4 py-3 has-[[data-state=checked]]:border-primary/70"
            >
              <RadioGroupItem :value="p" :data-provider="p" />
              <span class="min-w-0 flex-1">
                <span class="block text-[14px] font-medium">{{ PROVIDER_INFO[p].name }}</span>
                <span class="block text-[12px] text-muted-foreground">{{ t(BLURBS[p]) }}</span>
              </span>
              <span
                v-if="ai.hasKey[p]"
                class="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11px] text-accent-foreground"
                >{{ t('settings.ai.provider.keySaved') }}</span
              >
            </label>
          </RadioGroup>
        </SettingsGroup>

        <template v-if="provider && info">
          <SettingsGroup :title="t('settings.ai.key.title')">
            <p
              v-if="!ai.keychainOk"
              class="text-[13px] text-destructive"
              role="alert"
              data-state="keychain-unavailable"
            >
              {{ t('errors.keychain-unavailable') }}
            </p>

            <div v-else-if="showForm" class="grid gap-2">
              <form class="flex items-center gap-2" @submit.prevent="saveKey">
                <Input
                  v-model="draft"
                  type="password"
                  dir="ltr"
                  autocomplete="off"
                  spellcheck="false"
                  class="font-mono text-[13px]"
                  data-action="key-input"
                  :aria-label="t('settings.ai.key.label', { provider: info.name })"
                  :aria-invalid="keyError ? true : undefined"
                  :disabled="ai.keyAction.pending"
                />
                <Button
                  type="submit"
                  size="sm"
                  data-action="save-key"
                  :disabled="!draft.trim() || ai.keyAction.pending"
                >
                  {{
                    ai.keyAction.pending ? t('settings.ai.key.checking') : t('settings.ai.key.save')
                  }}
                </Button>
                <Button
                  v-if="replacing"
                  type="button"
                  variant="ghost"
                  size="sm"
                  @click="((replacing = false), (draft = ''))"
                >
                  {{ t('dialogs.cancel') }}
                </Button>
              </form>
              <p
                v-if="keyError"
                class="text-[12px] text-destructive"
                role="alert"
                data-state="key-error"
              >
                <template v-if="keyError.code === 'ai-auth'">{{
                  t('settings.ai.key.rejected', { provider: info.name })
                }}</template>
                <template v-else>
                  {{ t(errorMessage(keyError)) }}
                  <button
                    type="button"
                    class="underline underline-offset-2"
                    data-action="retry-key"
                    @click="saveKey"
                  >
                    {{ t('reader.article.tryAgain') }}
                  </button>
                </template>
              </p>
              <button
                type="button"
                class="flex w-fit items-center gap-1.5 text-[13px] text-primary underline-offset-2 hover:underline"
                data-action="get-key"
                @click="bridge().shell.openExternal(info.keyPageUrl)"
              >
                <ExternalLink class="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
                {{ t('settings.ai.key.getKey', { provider: info.name }) }}
              </button>
            </div>

            <div v-else class="flex flex-wrap items-center gap-3" data-state="key-saved">
              <span class="flex items-center gap-2 text-[13px]">
                <CircleCheck class="size-4 text-muted-foreground" aria-hidden="true" />
                {{ t('settings.ai.key.saved') }}
              </span>
              <span class="ms-auto flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-action="replace-key"
                  @click="replacing = true"
                >
                  <KeyRound aria-hidden="true" />{{ t('settings.ai.key.replace') }}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-action="remove-key"
                  @click="confirmRemove = true"
                >
                  {{ t('settings.ai.key.remove') }}
                </Button>
              </span>
            </div>
          </SettingsGroup>

          <SettingsGroup v-if="hasKey" :title="t('settings.ai.model.title')">
            <div @click.capture="onPickerOpen" @focusin="onPickerOpen">
              <AiModelPicker
                :models="list?.models ?? []"
                :phase="list?.phase ?? 'idle'"
                :error="list?.error ?? null"
                :model-value="ai.model"
                :suggested="suggested"
                :gone="ai.modelGone"
                @update:model-value="ai.chooseModel"
                @refresh="ai.loadModels(provider, { force: true })"
              />
            </div>
            <div class="mt-3 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-action="test-connection"
                :disabled="!canTest"
                @click="ai.test()"
              >
                {{
                  ai.testAction.pending
                    ? t('settings.ai.test.testing')
                    : t('settings.ai.test.button')
                }}
              </Button>
              <p
                v-if="ai.testAction.ms !== null && ai.model"
                class="flex items-center gap-1.5 text-[13px] text-muted-foreground"
                role="status"
                data-state="test-ok"
              >
                <CircleCheck class="size-4" aria-hidden="true" />
                {{ t('settings.ai.test.ok', { model: ai.model, time: testTime }) }}
              </p>
              <p
                v-else-if="ai.testAction.error"
                class="text-[13px] text-destructive"
                role="alert"
                data-state="test-error"
              >
                {{ t(errorMessage(ai.testAction.error)) }}
              </p>
            </div>
          </SettingsGroup>
        </template>

        <SettingsGroup :title="t('settings.ai.language.title')">
          <Select
            :model-value="ai.outputLanguage"
            @update:model-value="
              (v) => ai.setOutputLanguage(v === 'article' ? 'article' : 'interface')
            "
          >
            <SelectTrigger
              size="sm"
              class="w-full max-w-sm"
              :aria-label="t('settings.ai.language.title')"
              ><SelectValue
            /></SelectTrigger>
            <SelectContent>
              <SelectItem value="interface">{{
                t('settings.ai.language.interface', { language: interfaceLanguage })
              }}</SelectItem>
              <SelectItem value="article">{{ t('settings.ai.language.article') }}</SelectItem>
            </SelectContent>
          </Select>
        </SettingsGroup>
      </template>

      <ConfirmDialog
        v-model:open="confirmRemove"
        destructive
        :title="t('settings.ai.key.removeTitle', { provider: info?.name ?? '' })"
        :description="t('settings.ai.key.removeBody', { provider: info?.name ?? '' })"
        :confirm-label="t('settings.ai.key.removeConfirm')"
        @confirm="remove"
      />
    </template>
  </div>
</template>
