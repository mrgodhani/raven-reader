<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { KeyRound } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { PROXY_MAX_BYPASS, PROXY_MAX_FIELD } from '@shared/proxy'
import Trans from '@/components/i18n/Trans.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/composables/useI18n'
import { bridge } from '@/lib/bridge/port'
import { useProxyStore } from '@/stores/proxy'
import { useSettingsStore } from '@/stores/settings'
import SettingsHeader from './SettingsHeader.vue'

const { t } = useI18n()
const settings = useSettingsStore()
const proxyStore = useProxyStore()
const EXAMPLE_HOST = 'proxy.example.com' // a host name, the same in every language
const EXAMPLE_PORT = '8080'
const modes = [
  { v: 'none', label: 'settings.proxy.noneLabel', hint: 'settings.proxy.noneHint' },
  { v: 'system', label: 'settings.proxy.systemLabel', hint: 'settings.proxy.systemHint' },
  { v: 'manual', label: 'settings.proxy.manualLabel', hint: 'settings.proxy.manualHint' }
] as const
const proxy = computed(() => settings.state.proxy)
const manual = computed(() => proxy.value.mode === 'manual')
// Chromium can't send a SOCKS5 password, so article images and media don't load behind one.
const socksLogin = computed(
  () =>
    proxy.value.protocol === 'socks5' && (proxy.value.username !== '' || proxy.value.hasPassword)
)

const portText = ref(proxy.value.port === null ? '' : String(proxy.value.port))
const password = ref('')
const passwordError = ref('')

const hostError = computed(() => {
  if (!manual.value) return ''
  const host = proxy.value.host.trim()
  if (!host) return t('settings.proxy.hostEmpty')
  return /^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/i.test(host) ? '' : t('settings.proxy.hostInvalid')
})

const portError = computed(() => {
  if (!manual.value) return ''
  const n = Number(portText.value)
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? '' : t('settings.proxy.portRange')
})

function commitPort(): void {
  const n = Number(portText.value)
  proxy.value.port = Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null
}

// Main keeps a password only for a usable proxy (it is tied to that proxy), so it waits for one.
const canSavePassword = computed(() => !!password.value && !hostError.value && !portError.value)

async function savePassword(): Promise<void> {
  if (!canSavePassword.value) return
  const secrets = bridge().secrets
  if (!secrets) {
    passwordError.value = t('settings.proxy.noSecureStorage')
    return
  }
  // Main ties the password to the proxy it has now, so it must have the one on screen first.
  try {
    await proxyStore.pushNow()
  } catch (error) {
    console.error('Couldn’t send the proxy settings', error)
    passwordError.value = t('settings.proxy.keychainUnavailable')
    return
  }
  const result = await secrets.set('proxy.password', password.value)
  if (!result.ok) {
    passwordError.value = t('settings.proxy.keychainUnavailable')
    return
  }
  proxy.value.hasPassword = true
  password.value = ''
  passwordError.value = ''
  toast.success(t('settings.proxy.passwordSaved'))
}

async function removePassword(): Promise<void> {
  await bridge().secrets?.delete('proxy.password')
  proxy.value.hasPassword = false
  toast(t('settings.proxy.passwordRemoved'))
}

// A saved password was saved for one proxy: when the protocol, host or port changes it no longer
// belongs to the new one, and main would refuse to send it there. Remove it, as Remove does. This
// runs only on a change, not on mount or on a mode change, which leave the three untouched.
watch(
  () => `${proxy.value.protocol}|${proxy.value.host.trim().toLowerCase()}|${proxy.value.port}`,
  () => {
    if (proxy.value.hasPassword) void removePassword()
  }
)
</script>

<template>
  <div>
    <SettingsHeader
      :title="t('settings.nav.proxy')"
      :description="t('settings.proxy.description')"
      :notice="proxyStore.isDesktop() ? undefined : t('settings.proxy.needsDesktop')"
    />

    <RadioGroup v-model="proxy.mode" class="grid gap-2" :aria-label="t('settings.nav.proxy')">
      <label
        v-for="opt in modes"
        :key="opt.v"
        class="flex items-center gap-3 rounded-lg border border-border px-4 py-3 has-[[data-state=checked]]:border-primary/70"
      >
        <RadioGroupItem :value="opt.v" />
        <span class="text-[14px] font-medium">{{ t(opt.label) }}</span>
        <span class="text-[12px] text-muted-foreground">{{ t(opt.hint) }}</span>
      </label>
    </RadioGroup>

    <fieldset v-if="manual" class="mt-6 grid max-w-[560px] gap-5">
      <legend class="sr-only">{{ t('settings.proxy.detailsLegend') }}</legend>
      <div class="grid grid-cols-[140px_1fr_110px] gap-3">
        <div class="grid gap-2">
          <Label class="text-[13px]">{{ t('settings.proxy.protocol') }}</Label>
          <Select v-model="proxy.protocol">
            <SelectTrigger class="w-full" :aria-label="t('settings.proxy.protocol')"
              ><SelectValue
            /></SelectTrigger>
            <SelectContent>
              <SelectItem value="http">HTTP</SelectItem>
              <SelectItem value="https">HTTPS</SelectItem>
              <SelectItem value="socks5">SOCKS5</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="grid gap-2">
          <Label for="proxy-host" class="text-[13px]">{{ t('settings.proxy.host') }}</Label>
          <Input
            id="proxy-host"
            v-model="proxy.host"
            :maxlength="PROXY_MAX_FIELD"
            spellcheck="false"
            dir="ltr"
            :placeholder="EXAMPLE_HOST"
            :aria-invalid="Boolean(hostError)"
          />
        </div>
        <div class="grid gap-2">
          <Label for="proxy-port" class="text-[13px]">{{ t('settings.proxy.port') }}</Label>
          <Input
            id="proxy-port"
            v-model="portText"
            inputmode="numeric"
            dir="ltr"
            :placeholder="EXAMPLE_PORT"
            :aria-invalid="Boolean(portError)"
            @blur="commitPort"
            @input="commitPort"
          />
        </div>
      </div>
      <p v-if="hostError || portError" class="-mt-3 text-[12px] text-destructive" role="alert">
        {{ hostError || portError }}
      </p>

      <div class="grid grid-cols-2 gap-3">
        <div class="grid gap-2">
          <Label for="proxy-user" class="text-[13px]">
            <Trans k="settings.proxy.usernameOptional">
              <template #note="{ text }"
                ><span class="text-muted-foreground">{{ text }}</span></template
              >
            </Trans>
          </Label>
          <Input
            id="proxy-user"
            v-model="proxy.username"
            :maxlength="PROXY_MAX_FIELD"
            spellcheck="false"
            autocomplete="off"
          />
        </div>
        <div class="grid gap-2">
          <Label for="proxy-pass" class="text-[13px]">{{ t('settings.proxy.password') }}</Label>
          <div
            v-if="proxy.hasPassword"
            class="flex h-9 items-center gap-2 text-[13px] text-muted-foreground"
          >
            <KeyRound class="size-4" /> {{ t('settings.proxy.savedInKeychain') }}
            <Button variant="ghost" size="sm" class="ms-auto h-7" @click="removePassword">{{
              t('settings.proxy.remove')
            }}</Button>
          </div>
          <form v-else class="flex gap-2" @submit.prevent="savePassword">
            <Input id="proxy-pass" v-model="password" type="password" autocomplete="new-password" />
            <Button type="submit" variant="outline" :disabled="!canSavePassword">{{
              t('settings.proxy.save')
            }}</Button>
          </form>
          <p v-if="passwordError" class="text-[12px] text-destructive" role="alert">
            {{ passwordError }}
          </p>
          <p v-if="socksLogin" class="text-[12px] text-muted-foreground">
            {{ t('settings.proxy.socksMedia') }}
          </p>
        </div>
      </div>

      <div class="grid gap-2">
        <Label for="proxy-bypass" class="text-[13px]">{{ t('settings.proxy.bypass') }}</Label>
        <Textarea
          id="proxy-bypass"
          v-model="proxy.bypass"
          :maxlength="PROXY_MAX_BYPASS"
          rows="2"
          spellcheck="false"
          dir="ltr"
          class="text-[13px]"
        />
        <p class="text-[12px] text-muted-foreground">
          {{ t('settings.proxy.bypassHint') }}
        </p>
      </div>
    </fieldset>
  </div>
</template>
