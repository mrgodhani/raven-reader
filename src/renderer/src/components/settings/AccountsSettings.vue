<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, Plus, Trash2 } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { errorMessage, type CodedError } from '@shared/errors'
import { normaliseServerUrl } from '@shared/sync/serverUrl'
import { SERVICES, isSyncable, serviceOf } from '@shared/sync/services'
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
  accountHost,
  accountLabel,
  accountSubtitleMessage,
  localize,
  defaultAccountName,
  type AccountEntry
} from '@/lib/accounts'
import { bridge, isDesktop } from '@/lib/bridge/port'
import { formatAgo } from '@/lib/time'
import { useLibraryStore } from '@/stores/library'
import { useSyncStore } from '@/stores/sync'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import SettingsGroup from './SettingsGroup.vue'
import SettingsHeader from './SettingsHeader.vue'

const { t, locale } = useI18n()
const settings = useSettingsStore()
const library = useLibraryStore()
const sync = useSyncStore()
const ui = useUiStore()
const { accounts } = useAccounts()

const EXAMPLE_SERVER = 'reader.example.com' // a host name, the same in every language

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

const spec = computed(() => serviceOf(service.value))
const nameOf = (id: SyncService): string => serviceOf(id).name

function serverUrlFor(): string {
  if (spec.value.server.kind === 'fixed') return spec.value.server.origin
  return normaliseServerUrl(service.value, server.value)
}

function validate(): boolean {
  const e: Record<string, string> = {}
  const url = serverUrlFor()
  if (
    spec.value.server.kind === 'user' &&
    (!server.value.trim() || !isSafeExternalUrl(url) || !hostnameOf(url).includes('.'))
  ) {
    e.server = t('settings.accounts.enterServer')
  }
  const { fields } = spec.value
  if (fields.enterUsername && !username.value.trim()) e.username = t(fields.enterUsername)
  if (!secret.value) e.secret = t(fields.enterSecret)
  // Same service, server and sign-in is the same account. Miniflux signs in with a key alone,
  // so two Miniflux accounts on one server can't be told apart here and are both allowed.
  const user = username.value.trim().toLowerCase()
  const taken =
    Boolean(spec.value.fields.username) &&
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

// Why a check failed, in words; nothing is saved when it does.
function failureText(error: CodedError, id: SyncService): string {
  if (error.code === 'sync-auth')
    return t('settings.accounts.credentialsRejected', { service: nameOf(id) })
  if (error.code === 'keychain-unavailable') return t('settings.accounts.keychainUnavailable')
  return localize(t, errorMessage(error))
}

// What the service adds when it refuses a sign-in (say, where API access is turned on), or ''.
function hintFor(error: CodedError, id: SyncService): string {
  const hint = serviceOf(id).authHint
  return error.code === 'sync-auth' && hint ? t(hint) : ''
}

async function save(): Promise<void> {
  if (saving.value || !validate()) return
  // A preview's fake sync counts as the desktop, so the `?sync=` states can add an account.
  if (!isDesktop('sync')) {
    errors.value = { secret: t('settings.accounts.noSecureStorage') }
    return
  }
  saving.value = true
  const id = `${service.value}-${Date.now().toString(36)}`
  try {
    // The main process checks the sign-in with the service (when it has an adapter) and keeps the
    // secret; nothing is added here unless it says ok.
    const stored = await sync.verifyAndSave({
      accountId: id,
      service: service.value,
      serverUrl: serverUrlFor(),
      username: username.value.trim(),
      secret: secret.value
    })
    if (!stored.ok) {
      // Nothing at that address is the service: the address is what to fix, not the secret.
      const field = stored.error.code === 'sync-not-found' ? 'server' : 'secret'
      errors.value = { [field]: failureText(stored.error, service.value) }
      const hint = hintFor(stored.error, service.value)
      if (hint) errors.value.hint = hint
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
    toast.success(t('settings.accounts.added', { name: account.name ?? nameOf(account.service) }), {
      description: t('settings.accounts.addedDescription')
    })
    const syncable = isSyncable(account.service)
    accountName.value = server.value = username.value = secret.value = ''
    adding.value = false
    selectedId.value = id
    // Main learns the account only from this list; the first sync starts on success.
    await sync.pushAccounts()
    if (syncable) void sync.syncNow(id)
  } catch (error) {
    console.error(error)
    errors.value = { secret: t('settings.accounts.saveFailed') }
  } finally {
    saving.value = false
  }
}

// Sync details for the selected account.
const syncable = computed(
  () => selected.value.kind === 'sync' && isSyncable(selected.value.account.service)
)
const status = computed(() => sync.statusOf(selected.value.id))
const syncing = computed(() => status.value?.phase === 'syncing')
const needsSignIn = computed(() => status.value?.phase === 'needs-sign-in')
const pending = computed(() => status.value?.pending ?? 0)
const statusLine = computed(() => {
  const st = status.value
  if (!st) return t('settings.accounts.neverSynced')
  if (st.phase === 'syncing') return t('settings.accounts.syncingNow')
  if (st.phase === 'failed' && st.error) {
    return t('settings.accounts.syncFailed', { problem: localize(t, errorMessage(st.error)) })
  }
  if (st.phase === 'needs-sign-in' && selected.value.kind === 'sync') {
    return t('settings.accounts.needsSignIn', { service: nameOf(selected.value.account.service) })
  }
  if (!st.lastSyncAt) return t('settings.accounts.neverSynced')
  return t('settings.accounts.lastSynced', {
    time: formatAgo(new Date(st.lastSyncAt), new Date(), locale.value, { t })
  })
})
const pendingText = computed(() =>
  pending.value > 0 ? t('settings.accounts.pendingChanges', { count: pending.value }) : ''
)
/** Feed and folder changes, counted apart from what was read and starred. */
const editTexts = computed(() => {
  const { waitingEdits = 0, refusedEdits = 0 } = status.value ?? {}
  return [
    ...(refusedEdits > 0 ? [t('settings.accounts.editsRefused', { count: refusedEdits })] : []),
    ...(waitingEdits > 0 ? [t('settings.accounts.editsWaiting', { count: waitingEdits })] : [])
  ]
})

// Sign in again: the same account id, checked and kept by the main process, which resumes the sync.
const signingIn = ref(false)
const signInUsername = ref('')
const signInSecret = ref('')
const signInError = ref('')
const signInHint = ref('')
const signInBusy = ref(false)
watch(selectedId, () => {
  signingIn.value = false
  signInSecret.value = ''
  signInError.value = ''
  signInHint.value = ''
})
function startSignIn(): void {
  if (selected.value.kind !== 'sync') return
  signInUsername.value = selected.value.account.username
  signInSecret.value = ''
  signInError.value = ''
  signInHint.value = ''
  signingIn.value = true
}
async function signInAgain(): Promise<void> {
  const entry = selected.value
  if (entry.kind !== 'sync' || signInBusy.value) return
  signInHint.value = ''
  const fields = serviceOf(entry.account.service).fields
  if (fields.enterUsername && !signInUsername.value.trim()) {
    signInError.value = t(fields.enterUsername)
    return
  }
  if (!signInSecret.value) {
    signInError.value = t(fields.enterSecret)
    return
  }
  signInBusy.value = true
  try {
    const result = await sync.verifyAndSave({
      accountId: entry.id,
      service: entry.account.service,
      serverUrl: entry.account.serverUrl,
      username: fields.username ? signInUsername.value.trim() : entry.account.username,
      secret: signInSecret.value
    })
    if (!result.ok) {
      signInError.value = failureText(result.error, entry.account.service)
      signInHint.value = hintFor(result.error, entry.account.service)
      return
    }
    const account = settings.state.accounts.find((a) => a.id === entry.id)
    if (account && fields.username) account.username = signInUsername.value.trim()
    if (account) account.hasSecret = true
    signInSecret.value = ''
    signingIn.value = false
  } catch (error) {
    console.error(error)
    signInError.value = t('settings.accounts.saveFailed')
  } finally {
    signInBusy.value = false
  }
}

// Removing forgets the account here only: its key, and its copy of the library.
const removing = ref<Extract<AccountEntry, { kind: 'sync' }> | null>(null)
const confirmOpen = ref(false)
const removeDescription = computed(() => {
  if (!removing.value) return ''
  const base = t('settings.accounts.removeDescription', {
    host: accountHost(removing.value.account)
  })
  const { pending = 0, waitingEdits = 0, refusedEdits = 0 } = sync.statusOf(removing.value.id) ?? {}
  const edits = waitingEdits + refusedEdits
  return [
    base,
    ...(pending > 0 ? [t('settings.accounts.removePending', { count: pending })] : []),
    ...(edits > 0 ? [t('settings.accounts.removeEdits', { count: edits })] : [])
  ].join(' ')
})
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
    await bridge().secrets?.delete(`account.${entry.id}`)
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
            v-if="a.kind === 'sync' && !isSyncable(a.account.service)"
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
            v-for="s in SERVICES"
            :key="s.id"
            class="flex cursor-default flex-col gap-1 rounded-lg border border-border p-3 transition-colors hover:bg-hover has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-selected"
          >
            <span class="flex items-center gap-2 text-[14px] font-medium">
              <RadioGroupItem :value="s.id" />
              {{ s.name }}
            </span>
            <span class="text-[12px] leading-snug text-muted-foreground">{{
              t(s.fields.blurb)
            }}</span>
          </label>
        </RadioGroup>

        <div v-if="spec.server.kind === 'user'" class="grid gap-2">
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
            :aria-describedby="errors.server ? 'sync-server-error' : undefined"
          />
          <p
            v-if="errors.server"
            id="sync-server-error"
            class="text-[12px] text-destructive"
            role="alert"
          >
            {{ errors.server }}
          </p>
        </div>
        <div v-if="spec.fields.username" class="grid gap-2">
          <Label for="sync-user" class="text-[13px]">{{ t(spec.fields.username) }}</Label>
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
          <Label for="sync-secret" class="text-[13px]">{{ t(spec.fields.secret) }}</Label>
          <Input
            id="sync-secret"
            v-model="secret"
            type="password"
            autocomplete="current-password"
            :aria-invalid="Boolean(errors.secret)"
            :aria-describedby="
              errors.secret
                ? errors.hint
                  ? 'sync-secret-error sync-secret-hint'
                  : 'sync-secret-error'
                : undefined
            "
          />
          <p
            v-if="errors.secret"
            id="sync-secret-error"
            class="text-[12px] text-destructive"
            role="alert"
          >
            {{ errors.secret }}
          </p>
          <p v-if="errors.hint" id="sync-secret-hint" class="text-[12px] text-muted-foreground">
            {{ errors.hint }}
          </p>
        </div>
        <div v-if="spec.helpUrl && isSafeExternalUrl(spec.helpUrl)">
          <Button
            type="button"
            variant="link"
            size="sm"
            class="h-auto p-0 text-[13px]"
            data-action="service-help"
            dir="auto"
            @click="bridge().shell.openExternal(spec.helpUrl ?? '')"
            >{{ t('settings.feeds.openService', { service: spec.name }) }}</Button
          >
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
            :placeholder="spec.name"
            maxlength="40"
          />
          <p class="text-[12px] text-muted-foreground">
            {{ t('settings.accounts.nameHint', { service: spec.name }) }}
          </p>
        </div>
        <div class="flex gap-2">
          <Button type="submit" size="sm" :disabled="saving">{{
            saving
              ? isSyncable(service)
                ? t('settings.accounts.verifying')
                : t('settings.accounts.saving')
              : t('settings.accounts.add')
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
          : t(
              syncable
                ? 'settings.accounts.syncingDescription'
                : 'settings.accounts.syncDescription',
              {
                service: nameOf(selected.account.service),
                host: accountHost(selected.account)
              }
            )
      "
    >
      <div data-account-details class="grid max-w-[520px] gap-5">
        <div v-if="selected.kind === 'sync'" class="grid gap-2">
          <Label for="account-name" class="text-[13px]">{{ t('dialogs.name') }}</Label>
          <Input
            id="account-name"
            v-model="nameDraft"
            dir="auto"
            :placeholder="nameOf(selected.account.service)"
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
            <dd>{{ nameOf(selected.account.service) }}</dd>
            <dt class="text-muted-foreground">{{ t('settings.accounts.server') }}</dt>
            <dd class="truncate">{{ accountHost(selected.account) }}</dd>
            <template v-if="selected.account.username">
              <dt class="text-muted-foreground">
                {{
                  t(
                    serviceOf(selected.account.service).fields.username ?? 'settings.proxy.username'
                  )
                }}
              </dt>
              <dd class="truncate">{{ selected.account.username }}</dd>
            </template>
            <dt class="text-muted-foreground">
              {{ t(serviceOf(selected.account.service).fields.secret) }}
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

        <div v-if="selected.kind === 'sync'" data-sync-details class="grid gap-3 text-[13px]">
          <p v-if="!syncable" class="text-muted-foreground" data-sync-unavailable>
            {{
              t('settings.accounts.syncUnavailable', { service: nameOf(selected.account.service) })
            }}
          </p>
          <template v-else>
            <p data-sync-status>{{ statusLine }}</p>
            <p v-if="pendingText" class="text-muted-foreground" data-sync-pending>
              {{ pendingText }}
            </p>
            <p
              v-if="editTexts.length"
              class="text-pretty text-muted-foreground tabular-nums"
              data-sync-edits
            >
              {{ editTexts.join(' · ') }}{{ ' · '
              }}<button
                type="button"
                data-action="show-edits"
                class="rounded-sm text-start text-foreground underline underline-offset-2 hover:text-foreground/80"
                @click="ui.showChanges(selected.id)"
              >
                {{ t('settings.accounts.showEdits') }}
              </button>
            </p>
            <div class="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                data-action="sync-now"
                :disabled="syncing"
                @click="sync.syncNow(selected.id)"
                >{{ t('settings.accounts.syncNow') }}</Button
              >
              <Button
                v-if="needsSignIn && !signingIn"
                size="sm"
                data-action="sign-in-again"
                @click="startSignIn"
                >{{ t('settings.accounts.signInAgain') }}</Button
              >
            </div>
            <form
              v-if="signingIn"
              class="grid gap-3 rounded-lg border border-border p-4"
              data-sign-in-form
              @submit.prevent="signInAgain"
            >
              <p class="font-medium">
                {{
                  t('settings.accounts.signInTitle', { name: localize(t, accountLabel(selected)) })
                }}
              </p>
              <p class="text-muted-foreground">
                {{
                  t('settings.accounts.signInDescription', {
                    service: nameOf(selected.account.service),
                    host: accountHost(selected.account)
                  })
                }}
              </p>
              <div v-if="serviceOf(selected.account.service).fields.username" class="grid gap-2">
                <Label for="signin-user" class="text-[13px]">{{
                  t(serviceOf(selected.account.service).fields.username!)
                }}</Label>
                <Input
                  id="signin-user"
                  v-model="signInUsername"
                  spellcheck="false"
                  dir="ltr"
                  autocomplete="username"
                />
              </div>
              <div class="grid gap-2">
                <Label for="signin-secret" class="text-[13px]">{{
                  t(serviceOf(selected.account.service).fields.secret)
                }}</Label>
                <Input
                  id="signin-secret"
                  v-model="signInSecret"
                  type="password"
                  autocomplete="current-password"
                  :aria-invalid="Boolean(signInError)"
                />
                <p v-if="signInError" class="text-[12px] text-destructive" role="alert">
                  {{ signInError }}
                </p>
                <p v-if="signInHint" class="text-[12px] text-muted-foreground">
                  {{ signInHint }}
                </p>
              </div>
              <div class="flex gap-2">
                <Button type="submit" size="sm" :disabled="signInBusy">{{
                  signInBusy ? t('settings.accounts.verifying') : t('settings.accounts.signInAgain')
                }}</Button>
                <Button type="button" variant="ghost" size="sm" @click="signingIn = false">{{
                  t('dialogs.cancel')
                }}</Button>
              </div>
            </form>
          </template>
        </div>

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
      :description="removeDescription"
      :confirm-label="t('settings.accounts.removeConfirm')"
      destructive
      @confirm="remove"
    />
  </div>
</template>
