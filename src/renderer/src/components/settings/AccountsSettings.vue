<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, Plus, Trash2 } from '@lucide/vue'
import { toast } from 'vue-sonner'
import type { MessageKey } from '@shared/i18n/translate'
import type { SyncAccount, SyncService } from '@shared/types'
import { hostnameOf, isSafeExternalUrl } from '@shared/url'
import Trans from '@/components/i18n/Trans.vue'
import ConfirmDialog from '@/components/dialogs/ConfirmDialog.vue'
import AccountMark from '@/components/shell/AccountMark.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useAccounts } from '@/composables/useAccounts'
import { useI18n } from '@/composables/useI18n'
import {
  LOCAL_ACCOUNT,
  SERVICE_NAMES,
  accountHost,
  accountLabel,
  accountSubtitleMessage,
  localize,
  defaultAccountName,
  type AccountEntry
} from '@/lib/accounts'
import { ravenApi } from '@/lib/backend'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'

const { t } = useI18n()
const settings = useSettingsStore()
const library = useLibraryStore()
const ui = useUiStore()
const { accounts } = useAccounts()

const EXAMPLE_SERVER = 'reader.example.com' // a host name, the same in every language

// Labels and messages are catalog keys; the server address is data.
const SERVICES: Record<
  SyncService,
  {
    blurb: MessageKey
    secretLabel: MessageKey
    enterSecret: MessageKey
    userLabel?: MessageKey
    enterUser?: MessageKey
    fixedServer?: string
  }
> = {
  miniflux: {
    blurb: 'settings.accounts.blurbMiniflux',
    secretLabel: 'settings.accounts.apiKey',
    enterSecret: 'settings.accounts.enterApiKey'
  },
  freshrss: {
    blurb: 'settings.accounts.blurbFreshrss',
    secretLabel: 'settings.accounts.apiPassword',
    enterSecret: 'settings.accounts.enterApiPassword',
    userLabel: 'settings.proxy.username',
    enterUser: 'settings.accounts.enterUsername'
  },
  feedbin: {
    blurb: 'settings.accounts.blurbFeedbin',
    secretLabel: 'settings.proxy.password',
    enterSecret: 'settings.accounts.enterPassword',
    userLabel: 'settings.accounts.email',
    enterUser: 'settings.accounts.enterEmail',
    fixedServer: 'https://api.feedbin.com'
  }
}

// Which account the details below the list describe: the one open in the reader, at first.
const selectedId = ref(settings.state.account)
const selected = computed<AccountEntry>(
  () => accounts.value.find((a) => a.id === selectedId.value) ?? accounts.value[0]
)
const summary = computed(() => library.accountSummary(selected.value.id))

const feedsText = (count: number): string => t('dialogs.addFeed.feedCount', { count })

function openInReader(id: string): void {
  ui.switchAccount(id)
  ui.view = 'reader'
}

// Rename: saved when the field is committed; an empty name falls back to the service's.
const nameDraft = ref('')
watch(
  selected,
  (entry) => {
    nameDraft.value = entry.kind === 'sync' ? (entry.account.name ?? '') : ''
  },
  { immediate: true }
)
function revertName(): void {
  if (selected.value.kind === 'sync') nameDraft.value = selected.value.account.name ?? ''
}
function commitName(): void {
  if (selected.value.kind !== 'sync') return
  const account = settings.state.accounts.find((a) => a.id === selected.value.id)
  if (!account) return
  const name = nameDraft.value.trim()
  if (name) account.name = name
  else delete account.name
  nameDraft.value = name
}

// Adding an account is optional and waits until asked for, from here or the switcher.
const adding = ref(false)
if (ui.addAccountRequested) {
  adding.value = true
  ui.addAccountRequested = false
}
const service = ref<SyncService>('miniflux')
const accountName = ref('')
const server = ref('')
const username = ref('')
const secret = ref('')
const errors = ref<Record<string, string>>({})
const saving = ref(false)

const spec = computed(() => SERVICES[service.value])

function serverUrlFor(): string {
  if (spec.value.fixedServer) return spec.value.fixedServer
  const raw = server.value.trim()
  return /^https?:\/\//i.test(raw) ? raw.replace(/\/+$/, '') : `https://${raw.replace(/\/+$/, '')}`
}

function validate(): boolean {
  const e: Record<string, string> = {}
  const url = serverUrlFor()
  if (
    !spec.value.fixedServer &&
    (!server.value.trim() || !isSafeExternalUrl(url) || !hostnameOf(url).includes('.'))
  ) {
    e.server = t('settings.accounts.enterServer')
  }
  if (spec.value.enterUser && !username.value.trim()) e.username = t(spec.value.enterUser)
  if (!secret.value) e.secret = t(spec.value.enterSecret)
  // Same service, server and sign-in is the same account. Miniflux signs in with a key alone,
  // so two Miniflux accounts on one server can't be told apart here and are both allowed.
  const user = username.value.trim().toLowerCase()
  const taken =
    Boolean(spec.value.userLabel) &&
    settings.state.accounts.some(
      (a) =>
        a.service === service.value &&
        a.serverUrl.toLowerCase() === url.toLowerCase() &&
        a.username.toLowerCase() === user
    )
  if (!e.server && !e.username && taken) e.username = t('settings.accounts.duplicate')
  errors.value = e
  return Object.keys(e).length === 0
}

function startAdding(): void {
  errors.value = {}
  adding.value = true
}

async function save(): Promise<void> {
  if (!validate()) return
  const api = ravenApi()
  if (!api?.secrets) {
    errors.value = { secret: t('settings.accounts.noSecureStorage') }
    return
  }
  saving.value = true
  const id = `${service.value}-${Date.now().toString(36)}`
  try {
    const stored = await api.secrets.set(`account.${id}`, secret.value)
    if (!stored.ok) {
      errors.value = { secret: t('settings.accounts.keychainUnavailable') }
      return
    }
    const account: SyncAccount = {
      id,
      service: service.value,
      serverUrl: serverUrlFor(),
      username: username.value.trim(),
      hasSecret: true,
      addedAt: new Date().toISOString()
    }
    // No name given: number it when the service's name is already showing ("Miniflux 2").
    const name =
      accountName.value.trim() || defaultAccountName(settings.state.accounts, service.value)
    if (name) account.name = name
    settings.state.accounts.push(account)
    toast.success(
      t('settings.accounts.added', { name: account.name ?? SERVICE_NAMES[account.service] }),
      {
        description: t('settings.accounts.addedDescription')
      }
    )
    accountName.value = server.value = username.value = secret.value = ''
    adding.value = false
    selectedId.value = id
  } catch (error) {
    console.error(error)
    errors.value = { secret: t('settings.accounts.saveFailed') }
  } finally {
    saving.value = false
  }
}

// Removing forgets the account here only: its key, and its copy of the library.
const removing = ref<Extract<AccountEntry, { kind: 'sync' }> | null>(null)
const confirmOpen = ref(false)
function askToRemove(): void {
  if (selected.value.kind !== 'sync') return
  removing.value = selected.value
  confirmOpen.value = true
}
async function remove(): Promise<void> {
  // The dialog closes before it confirms, so the account is read here, not cleared on close.
  const entry = removing.value
  if (!entry) return
  try {
    await ravenApi()?.secrets.delete(`account.${entry.id}`)
  } catch (error) {
    console.error(error)
    toast.error(t('settings.accounts.keyDeleteFailed'), {
      description: t('settings.accounts.keyDeleteFailedHint')
    })
  }
  if (settings.state.account === entry.id) ui.switchAccount(LOCAL_ACCOUNT)
  settings.state.accounts = settings.state.accounts.filter((a) => a.id !== entry.id)
  library.removeAccount(entry.id)
  selectedId.value = LOCAL_ACCOUNT
  toast(t('settings.accounts.removed', { name: entry.name }))
}
</script>

<template>
  <div>
    <SettingsHeader
      :title="t('settings.nav.accounts')"
      :description="t('settings.accounts.description')"
    >
      <Button v-if="!adding" size="sm" data-action="add-account" @click="startAdding"
        ><Plus /> {{ t('settings.accounts.add') }}</Button
      >
    </SettingsHeader>

    <ul
      class="overflow-hidden rounded-lg border border-border"
      :aria-label="t('settings.nav.accounts')"
    >
      <li v-for="a in accounts" :key="a.id" class="border-b border-border/70 last:border-0">
        <button
          type="button"
          :data-account-row="a.id"
          :aria-pressed="a.id === selected.id"
          class="flex h-14 w-full items-center gap-3 px-4 text-start transition-colors duration-150 hover:bg-hover aria-pressed:bg-selected"
          @click="selectedId = a.id"
        >
          <AccountMark :entry="a" :size="28" />
          <span class="min-w-0 flex-1">
            <span dir="auto" class="block truncate text-[14px] font-medium">{{
              localize(t, accountLabel(a))
            }}</span>
            <span class="block truncate text-[12px] text-muted-foreground">{{
              localize(t, accountSubtitleMessage(a))
            }}</span>
          </span>
          <span
            v-if="a.kind === 'sync'"
            class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[12px] leading-none font-medium text-muted-foreground"
            >{{ t('settings.accounts.notConnected') }}</span
          >
          <span v-else class="shrink-0 text-[12px] text-muted-foreground tabular-nums">{{
            feedsText(library.accountSummary(a.id).feeds)
          }}</span>
        </button>
      </li>
    </ul>

    <SettingsGroup
      v-if="adding"
      class="mt-8"
      :title="t('settings.accounts.addTitle')"
      :description="t('settings.accounts.addDescription')"
    >
      <form class="grid max-w-[520px] gap-5" data-add-account-form @submit.prevent="save">
        <RadioGroup
          v-model="service"
          class="grid grid-cols-3 gap-2"
          :aria-label="t('settings.accounts.service')"
        >
          <label
            v-for="(s, key) in SERVICES"
            :key="key"
            class="flex cursor-default flex-col gap-1 rounded-lg border border-border p-3 transition-colors hover:bg-hover has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-selected"
          >
            <span class="flex items-center gap-2 text-[14px] font-medium">
              <RadioGroupItem :value="key" />
              {{ SERVICE_NAMES[key] }}
            </span>
            <span class="text-[12px] leading-snug text-muted-foreground">{{ t(s.blurb) }}</span>
          </label>
        </RadioGroup>

        <div v-if="!spec.fixedServer" class="grid gap-2">
          <Label for="sync-server" class="text-[13px]">{{
            t('settings.accounts.serverAddress')
          }}</Label>
          <Input
            id="sync-server"
            v-model="server"
            spellcheck="false"
            dir="ltr"
            :placeholder="EXAMPLE_SERVER"
            :aria-invalid="Boolean(errors.server)"
          />
          <p v-if="errors.server" class="text-[12px] text-destructive" role="alert">
            {{ errors.server }}
          </p>
        </div>
        <div v-if="spec.userLabel" class="grid gap-2">
          <Label for="sync-user" class="text-[13px]">{{ t(spec.userLabel) }}</Label>
          <Input
            id="sync-user"
            v-model="username"
            spellcheck="false"
            dir="ltr"
            autocomplete="username"
            :aria-invalid="Boolean(errors.username)"
          />
          <p v-if="errors.username" class="text-[12px] text-destructive" role="alert">
            {{ errors.username }}
          </p>
        </div>
        <div class="grid gap-2">
          <Label for="sync-secret" class="text-[13px]">{{ t(spec.secretLabel) }}</Label>
          <Input
            id="sync-secret"
            v-model="secret"
            type="password"
            autocomplete="current-password"
            :aria-invalid="Boolean(errors.secret)"
          />
          <p v-if="errors.secret" class="text-[12px] text-destructive" role="alert">
            {{ errors.secret }}
          </p>
        </div>
        <div class="grid gap-2">
          <Label for="sync-name" class="text-[13px]">
            <Trans k="settings.accounts.nameOptional">
              <template #note="{ text }"
                ><span class="font-normal text-muted-foreground">{{ text }}</span></template
              >
            </Trans>
          </Label>
          <Input
            id="sync-name"
            v-model="accountName"
            dir="auto"
            :placeholder="SERVICE_NAMES[service]"
            maxlength="40"
          />
          <p class="text-[12px] text-muted-foreground">
            {{ t('settings.accounts.nameHint', { service: SERVICE_NAMES[service] }) }}
          </p>
        </div>
        <div class="flex gap-2">
          <Button type="submit" size="sm" :disabled="saving">{{
            saving ? t('settings.accounts.saving') : t('settings.accounts.add')
          }}</Button>
          <Button type="button" variant="ghost" size="sm" @click="adding = false">{{
            t('dialogs.cancel')
          }}</Button>
        </div>
      </form>
    </SettingsGroup>

    <SettingsGroup
      v-else
      class="mt-8"
      :title="localize(t, accountLabel(selected))"
      :description="
        selected.kind === 'local'
          ? t('settings.accounts.localDescription')
          : t('settings.accounts.syncDescription', {
              service: SERVICE_NAMES[selected.account.service],
              host: accountHost(selected.account)
            })
      "
    >
      <div data-account-details class="grid max-w-[520px] gap-5">
        <div v-if="selected.kind === 'sync'" class="grid gap-2">
          <Label for="account-name" class="text-[13px]">{{ t('dialogs.name') }}</Label>
          <Input
            id="account-name"
            v-model="nameDraft"
            dir="auto"
            :placeholder="SERVICE_NAMES[selected.account.service]"
            maxlength="40"
            @change="commitName"
            @keydown.enter.prevent="commitName"
            @keydown.esc.stop="revertName"
          />
        </div>

        <dl class="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-[13px]">
          <template v-if="selected.kind === 'local'">
            <dt class="text-muted-foreground">{{ t('settings.accounts.stored') }}</dt>
            <dd>{{ t('shell.accounts.onThisComputer') }}</dd>
            <dt class="text-muted-foreground">{{ t('settings.accounts.feeds') }}</dt>
            <dd class="tabular-nums">
              {{
                t('settings.import.fileSummary', {
                  feeds: feedsText(summary.feeds),
                  folders: t('settings.feeds.folderCount', { count: summary.folders })
                })
              }}
            </dd>
            <dt class="text-muted-foreground">{{ t('list.unreadFilter') }}</dt>
            <dd class="tabular-nums">{{ summary.unread }}</dd>
          </template>
          <template v-else>
            <dt class="text-muted-foreground">{{ t('settings.accounts.service') }}</dt>
            <dd>{{ SERVICE_NAMES[selected.account.service] }}</dd>
            <dt class="text-muted-foreground">{{ t('settings.accounts.server') }}</dt>
            <dd class="truncate">{{ accountHost(selected.account) }}</dd>
            <template v-if="selected.account.username">
              <dt class="text-muted-foreground">
                {{ t(SERVICES[selected.account.service].userLabel ?? 'settings.proxy.username') }}
              </dt>
              <dd class="truncate">{{ selected.account.username }}</dd>
            </template>
            <dt class="text-muted-foreground">
              {{ t(SERVICES[selected.account.service].secretLabel) }}
            </dt>
            <dd>
              {{
                selected.account.hasSecret
                  ? t('settings.accounts.keychain')
                  : t('settings.accounts.missingSecret')
              }}
            </dd>
          </template>
        </dl>

        <div class="flex items-center gap-2">
          <Button variant="outline" size="sm" @click="openInReader(selected.id)">
            {{ t('settings.accounts.openInReader') }}
            <ArrowRight class="rtl:-scale-x-100" />
          </Button>
          <Button
            v-if="selected.kind === 'sync'"
            variant="ghost"
            size="sm"
            class="text-muted-foreground hover:text-destructive"
            data-action="remove-account"
            @click="askToRemove"
          >
            <Trash2 /> {{ t('settings.accounts.removeAccount') }}
          </Button>
        </div>
      </div>
    </SettingsGroup>

    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="t('settings.accounts.removeTitle', { name: removing?.name ?? '' })"
      :description="
        removing
          ? t('settings.accounts.removeDescription', { host: accountHost(removing.account) })
          : ''
      "
      :confirm-label="t('settings.accounts.removeConfirm')"
      destructive
      @confirm="remove"
    />
  </div>
</template>
