<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleCheck, ExternalLink } from '@lucide/vue'
import { DEFAULT_OLLAMA_ADDRESS, normalizeOllamaAddress } from '@shared/ai/ollamaAddress'
import { PROVIDER_INFO } from '@shared/ai/providers'
import { errorMessage } from '@shared/errors'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/composables/useI18n'
import { bridge } from '@/lib/bridge/port'
import { useAiStore } from '@/stores/ai'
import SettingsGroup from './SettingsGroup.vue'

// Where Ollama is on this computer. Nothing is sent until Connect is pressed.
// `heard`: whether this group is showing what the saved address answered.
const emit = defineEmits<{ heard: [heard: boolean] }>()

const { t } = useI18n()
const ai = useAiStore()

const draft = ref(ai.ollamaAddress)
const invalid = ref(false)
const list = computed(() => ai.lists.ollama)
// What was heard belongs to the saved address, not to one being typed.
const heard = computed(() => !invalid.value && draft.value === ai.ollamaAddress)
const connecting = computed(() => heard.value && list.value.phase === 'loading')
watch(heard, (now) => emit('heard', now), { immediate: true })

watch(draft, () => (invalid.value = false))
watch(
  () => ai.ollamaAddress,
  (address) => (draft.value = address)
)

function connect(): void {
  const address = normalizeOllamaAddress(draft.value)
  if (address === null) {
    invalid.value = true
    return
  }
  // The field shows the address as it is saved.
  draft.value = address
  void ai.connectOllama(address)
}
</script>

<template>
  <SettingsGroup :title="t('settings.ai.server.title')">
    <div class="grid gap-2">
      <form class="flex items-center gap-2" @submit.prevent="connect">
        <Input
          v-model="draft"
          dir="ltr"
          autocomplete="off"
          spellcheck="false"
          class="font-mono text-[13px]"
          data-action="ollama-address"
          :aria-label="t('settings.ai.server.label')"
          :aria-invalid="invalid || undefined"
          :aria-describedby="invalid ? 'ollama-address-error' : undefined"
        />
        <Button type="submit" size="sm" data-action="connect" :disabled="connecting">
          {{ connecting ? t('settings.ai.server.connecting') : t('settings.ai.server.connect') }}
        </Button>
      </form>
      <p
        v-if="invalid"
        id="ollama-address-error"
        class="text-[12px] text-destructive"
        role="alert"
        data-state="address-invalid"
      >
        {{ t('settings.ai.server.invalid', { address: DEFAULT_OLLAMA_ADDRESS }) }}
      </p>
      <p
        v-else-if="heard && list.phase === 'failed' && list.error"
        class="text-[12px] text-destructive"
        role="alert"
        data-state="server-error"
      >
        {{ t(errorMessage(list.error)) }}
      </p>
      <p
        v-else-if="heard && list.phase === 'ready'"
        class="flex items-center gap-1.5 text-[13px] text-muted-foreground"
        role="status"
        data-state="connected"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ t('settings.ai.server.connected') }}
      </p>
      <button
        type="button"
        class="flex w-fit items-center gap-1.5 text-[13px] text-primary underline-offset-2 hover:underline"
        data-action="get-ollama"
        @click="bridge().shell.openExternal(PROVIDER_INFO.ollama.downloadUrl)"
      >
        <ExternalLink class="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
        {{ t('settings.ai.server.get') }}
      </button>
    </div>
  </SettingsGroup>
</template>
