<script setup lang="ts">
import { computed, ref } from 'vue'
import { KeyRound } from '@lucide/vue'
import { toast } from 'vue-sonner'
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
import { ravenApi } from '@/lib/backend'
import { useSettingsStore } from '@/stores/settings'
import SettingsHeader from './SettingsHeader.vue'

const settings = useSettingsStore()
const proxy = computed(() => settings.state.proxy)
const manual = computed(() => proxy.value.mode === 'manual')

const portText = ref(proxy.value.port === null ? '' : String(proxy.value.port))
const password = ref('')
const passwordError = ref('')

const hostError = computed(() => {
  if (!manual.value) return ''
  const host = proxy.value.host.trim()
  if (!host) return 'Enter the proxy’s host name or IP address.'
  return /^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/i.test(host)
    ? ''
    : 'Use a host name like proxy.example.com, without http://.'
})

const portError = computed(() => {
  if (!manual.value) return ''
  const n = Number(portText.value)
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? '' : 'Ports run from 1 to 65535.'
})

function commitPort(): void {
  const n = Number(portText.value)
  proxy.value.port = Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null
}

async function savePassword(): Promise<void> {
  const api = ravenApi()
  if (!api) {
    passwordError.value =
      'Secure storage isn’t available here. Open Raven as the desktop app to save a password.'
    return
  }
  const result = await api.secrets.set('proxy.password', password.value)
  if (!result.ok) {
    passwordError.value =
      'Couldn’t save the password securely: your system keychain isn’t available.'
    return
  }
  proxy.value.hasPassword = true
  password.value = ''
  passwordError.value = ''
  toast.success('Proxy password saved to your keychain')
}

async function removePassword(): Promise<void> {
  await ravenApi()?.secrets.delete('proxy.password')
  proxy.value.hasPassword = false
  toast('Proxy password removed')
}
</script>

<template>
  <div>
    <SettingsHeader
      title="Proxy"
      description="Route Raven’s feed and sync requests through a proxy, for example on a work network. Opening articles in your browser isn’t affected."
    />

    <RadioGroup v-model="proxy.mode" class="grid gap-2" aria-label="Proxy">
      <label
        v-for="opt in [
          { v: 'none', l: 'No proxy', h: 'Connect directly' },
          {
            v: 'system',
            l: 'Use system proxy',
            h: 'Whatever your computer’s network settings say'
          },
          { v: 'manual', l: 'Manual proxy', h: 'Enter the details yourself' }
        ]"
        :key="opt.v"
        class="flex items-center gap-3 rounded-lg border border-border px-4 py-3 has-[[data-state=checked]]:border-primary/70"
      >
        <RadioGroupItem :value="opt.v" />
        <span class="text-[14px] font-medium">{{ opt.l }}</span>
        <span class="text-[12px] text-muted-foreground">{{ opt.h }}</span>
      </label>
    </RadioGroup>

    <fieldset v-if="manual" class="mt-6 grid max-w-[560px] gap-5">
      <legend class="sr-only">Manual proxy details</legend>
      <div class="grid grid-cols-[140px_1fr_110px] gap-3">
        <div class="grid gap-2">
          <Label class="text-[13px]">Protocol</Label>
          <Select v-model="proxy.protocol">
            <SelectTrigger class="w-full" aria-label="Protocol"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="http">HTTP</SelectItem>
              <SelectItem value="https">HTTPS</SelectItem>
              <SelectItem value="socks5">SOCKS5</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="grid gap-2">
          <Label for="proxy-host" class="text-[13px]">Host</Label>
          <Input
            id="proxy-host"
            v-model="proxy.host"
            spellcheck="false"
            placeholder="proxy.example.com"
            :aria-invalid="Boolean(hostError)"
          />
        </div>
        <div class="grid gap-2">
          <Label for="proxy-port" class="text-[13px]">Port</Label>
          <Input
            id="proxy-port"
            v-model="portText"
            inputmode="numeric"
            placeholder="8080"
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
          <Label for="proxy-user" class="text-[13px]"
            >Username <span class="text-muted-foreground">(optional)</span></Label
          >
          <Input id="proxy-user" v-model="proxy.username" spellcheck="false" autocomplete="off" />
        </div>
        <div class="grid gap-2">
          <Label for="proxy-pass" class="text-[13px]">Password</Label>
          <div
            v-if="proxy.hasPassword"
            class="flex h-9 items-center gap-2 text-[13px] text-muted-foreground"
          >
            <KeyRound class="size-4" /> Saved in keychain
            <Button variant="ghost" size="sm" class="ml-auto h-7" @click="removePassword"
              >Remove</Button
            >
          </div>
          <form v-else class="flex gap-2" @submit.prevent="savePassword">
            <Input id="proxy-pass" v-model="password" type="password" autocomplete="new-password" />
            <Button type="submit" variant="outline" :disabled="!password">Save</Button>
          </form>
          <p v-if="passwordError" class="text-[12px] text-destructive" role="alert">
            {{ passwordError }}
          </p>
        </div>
      </div>

      <div class="grid gap-2">
        <Label for="proxy-bypass" class="text-[13px]">Don’t use the proxy for</Label>
        <Textarea
          id="proxy-bypass"
          v-model="proxy.bypass"
          rows="2"
          spellcheck="false"
          class="text-[13px]"
        />
        <p class="text-[12px] text-muted-foreground">
          Comma-separated hosts, like localhost, *.internal.example.
        </p>
      </div>
    </fieldset>
  </div>
</template>
