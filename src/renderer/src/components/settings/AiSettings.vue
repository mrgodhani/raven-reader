<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { CircleCheck, ExternalLink, Info, KeyRound } from '@lucide/vue'
import { PROVIDER_INFO } from '@shared/ai/providers'
import { NARRATION_SPEEDS, SPEECH_FACTS, canSpeak } from '@shared/ai/narration'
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
import AiServerGroup from './AiServerGroup.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'

const { t, format, uiLocale } = useI18n()
const ai = useAiStore()

const BLURBS: Record<AiProvider, MessageKey> = {
  anthropic: 'settings.ai.provider.blurb.anthropic',
  gemini: 'settings.ai.provider.blurb.gemini',
  openai: 'settings.ai.provider.blurb.openai',
  openrouter: 'settings.ai.provider.blurb.openrouter',
  ollama: 'settings.ai.provider.blurb.ollama',
  'ollama-cloud': 'settings.ai.provider.blurb.ollama-cloud'
}

const provider = computed(() => ai.provider)
const info = computed(() => (provider.value ? PROVIDER_INFO[provider.value] : null))
const hosted = computed(() => (info.value?.kind === 'hosted' ? info.value : null))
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
// With a key the picker can always ask; for Ollama it waits for Connect or a model saved before.
const showModels = computed(() =>
  ai.local ? list.value?.held === true || ai.model !== null : hasKey.value
)
// The server group shows the list's error, unless another address is being typed in it.
const serverHeard = ref(true)
const emptyText = computed(() => {
  if (!ai.local) return t('settings.ai.model.empty')
  return list.value?.cloudOnly
    ? t('settings.ai.model.emptyCloudOnly')
    : t('settings.ai.model.emptyLocal')
})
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
  if (provider.value && ai.reachable && list.value?.phase === 'idle') {
    void ai.loadModels(provider.value)
  }
}

const canTest = computed(() => ai.reachable && ai.model !== null && !ai.testAction.pending)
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
// Listen: the voice and speed belong to a provider that can speak; the cache is main's.
const speech = computed(() =>
  canSpeak(provider.value) ? (SPEECH_FACTS[provider.value] ?? null) : null
)
const voice = computed(() =>
  provider.value && speech.value
    ? (ai.narration.voice[provider.value] ?? speech.value.defaultVoice)
    : ''
)
const speedLabel = (rate: number): string =>
  t('reader.player.speedValue', { rate: format.value.number(rate) })
function pickVoice(value: unknown): void {
  if (provider.value && typeof value === 'string' && speech.value?.voices.includes(value))
    ai.setNarrationVoice(provider.value, value)
}
function pickSpeed(value: unknown): void {
  const rate = Number(value)
  const found = NARRATION_SPEEDS.find((s) => s === rate)
  if (found !== undefined) ai.setNarrationSpeed(found)
}

const cacheBytes = ref<number | null>(null)
async function loadCache(): Promise<void> {
  try {
    cacheBytes.value = (await bridge().narration.cacheInfo()).bytes
  } catch (error) {
    console.error('Could not read the narration cache size', error)
    cacheBytes.value = null
  }
}
async function clearCache(): Promise<void> {
  try {
    await bridge().narration.clearCache()
    toast.success(t('settings.ai.narration.cleared'))
  } catch (error) {
    console.error('Could not clear the narration cache', error)
  }
  await loadCache()
}
watch(
  () => speech.value !== null && enabled.value,
  (show) => {
    if (show) void loadCache()
  },
  { immediate: true }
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
                class="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[12px] text-accent-foreground"
                >{{ t('settings.ai.provider.keySaved') }}</span
              >
            </label>
          </RadioGroup>
        </SettingsGroup>

        <template v-if="provider && info">
          <AiServerGroup v-if="ai.local" @heard="serverHeard = $event" />
          <SettingsGroup v-if="hosted" :title="t('settings.ai.key.title')">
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
                @click="bridge().shell.openExternal(hosted.keyPageUrl)"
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

          <SettingsGroup v-if="showModels" :title="t('settings.ai.model.title')">
            <div @click.capture="onPickerOpen" @focusin="onPickerOpen">
              <AiModelPicker
                :models="list?.models ?? []"
                :phase="list?.phase ?? 'idle'"
                :error="list?.error ?? null"
                :error-shown="ai.local && serverHeard"
                :model-value="ai.model"
                :suggested="suggested"
                :gone="ai.modelGone"
                :empty-text="emptyText"
                @update:model-value="ai.chooseModel"
                @refresh="ai.loadModels(provider, { force: true })"
              />
            </div>
            <p
              v-if="ai.local && list?.phase === 'ready' && list.models.length === 0"
              class="mt-2 text-[13px] text-muted-foreground"
              role="status"
              data-state="no-models"
            >
              {{ emptyText }}
            </p>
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
            <p
              v-if="ai.local"
              class="mt-2 text-[12px] text-muted-foreground"
              data-state="first-run"
            >
              {{ t('settings.ai.test.firstRun') }}
            </p>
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

        <SettingsGroup :title="t('settings.ai.narration.title')" data-group="listen">
          <template v-if="speech && provider && info">
            <p class="text-[13px] leading-relaxed text-muted-foreground">
              {{ t('settings.ai.narration.description', { provider: info.name }) }}
            </p>
            <div class="mt-4 grid gap-4">
              <div class="grid gap-1.5">
                <span id="listen-voice" class="text-[13px] font-medium">{{
                  t('settings.ai.narration.voice')
                }}</span>
                <Select :model-value="voice" @update:model-value="pickVoice">
                  <SelectTrigger
                    size="sm"
                    dir="ltr"
                    class="w-full max-w-sm"
                    data-action="narration-voice"
                    aria-labelledby="listen-voice"
                    ><SelectValue
                  /></SelectTrigger>
                  <SelectContent dir="ltr">
                    <SelectItem v-for="v in speech.voices" :key="v" :value="v">{{ v }}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="grid gap-1.5">
                <span id="listen-speed" class="text-[13px] font-medium">{{
                  t('settings.ai.narration.speed')
                }}</span>
                <Select :model-value="String(ai.narration.speed)" @update:model-value="pickSpeed">
                  <SelectTrigger
                    size="sm"
                    class="w-full max-w-sm"
                    data-action="narration-speed"
                    aria-labelledby="listen-speed"
                    ><SelectValue
                  /></SelectTrigger>
                  <SelectContent>
                    <SelectItem v-for="s in NARRATION_SPEEDS" :key="s" :value="String(s)">{{
                      speedLabel(s)
                    }}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="flex flex-wrap items-center justify-between gap-3">
                <span class="min-w-0">
                  <span class="block text-[13px] font-medium">{{
                    t('settings.ai.narration.cache')
                  }}</span>
                  <span
                    v-if="cacheBytes !== null"
                    class="block text-[13px] text-muted-foreground tabular-nums"
                    data-state="cache-size"
                    >{{
                      t('settings.ai.narration.cacheSize', {
                        size: format.fileSize(cacheBytes)
                      })
                    }}</span
                  >
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-action="clear-narration-cache"
                  :aria-disabled="!cacheBytes"
                  :disabled="!cacheBytes"
                  @click="clearCache"
                >
                  {{ t('settings.ai.narration.clearCache') }}
                </Button>
              </div>
            </div>
          </template>
          <p
            v-else
            class="text-[13px] leading-relaxed text-muted-foreground"
            data-state="unsupported"
          >
            {{ t('settings.ai.narration.unsupported') }}
          </p>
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
