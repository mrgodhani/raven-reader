<script setup lang="ts">
import { Check, ChevronsUpDown, Plus, Settings2 } from '@lucide/vue'
import { DropdownMenuItemIndicator, DropdownMenuRadioItem } from 'reka-ui'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useAccounts } from '@/composables/useAccounts'
import { useI18n } from '@/composables/useI18n'
import { accountLabel, accountSubtitleMessage, localize } from '@/lib/accounts'
import { truncTitle as vTruncTitle } from '@/lib/truncTitle'
import { useLibraryStore } from '@/stores/library'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import AccountMark from './AccountMark.vue'

// The top of the sidebar, once there is more than one account: like a workspace switcher,
// it names the open account and swaps the whole library for another.
const ui = useUiStore()
const library = useLibraryStore()
const settings = useSettingsStore()
const sync = useSyncStore()
const needsSignIn = (id: string): boolean => sync.statusOf(id)?.phase === 'needs-sign-in'
const refused = (id: string): number => sync.statusOf(id)?.refusedEdits ?? 0
const { accounts, current } = useAccounts()
const { t, format } = useI18n()
const nameOf = (entry: (typeof accounts.value)[number]): string => localize(t, accountLabel(entry))

function addAccount(): void {
  ui.addAccountRequested = true
  ui.openSettings('sync')
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        data-account-switcher
        class="app-no-drag -ms-1.5 flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 transition-colors duration-150 hover:bg-hover data-[state=open]:bg-hover"
        :aria-label="t('shell.accounts.switchLabel', { name: nameOf(current) })"
      >
        <AccountMark :entry="current" :size="22" />
        <span
          v-trunc-title
          dir="auto"
          class="truncate text-[15px] font-semibold tracking-[-0.01em]"
          >{{ nameOf(current) }}</span
        >
        <ChevronsUpDown class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" :side-offset="4" class="w-72">
      <!-- Radio items: screen readers hear which account is open, as "checked". -->
      <DropdownMenuRadioGroup
        :model-value="settings.state.account"
        @update:model-value="(id) => ui.switchAccount(String(id))"
      >
        <DropdownMenuRadioItem
          v-for="a in accounts"
          :key="a.id"
          :value="a.id"
          :data-account-option="a.id"
          class="relative flex cursor-default items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground"
        >
          <AccountMark :entry="a" :size="18" />
          <span class="min-w-0 flex-1">
            <span v-trunc-title dir="auto" class="block truncate text-[13px]">{{ nameOf(a) }}</span>
            <span v-trunc-title class="block truncate text-[12px] text-muted-foreground">{{
              localize(t, accountSubtitleMessage(a))
            }}</span>
          </span>
          <span
            v-if="needsSignIn(a.id)"
            :data-needs-sign-in="a.id"
            class="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-warning"
          >
            <span class="size-1.5 rounded-full bg-warning" aria-hidden="true" />
            {{ t('shell.accounts.needsSignIn') }}
          </span>
          <span
            v-else-if="refused(a.id)"
            :data-refused="a.id"
            class="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-warning tabular-nums"
          >
            <span class="size-1.5 rounded-full bg-warning" aria-hidden="true" />
            {{ t('shell.accounts.refused', { count: refused(a.id) }) }}
          </span>
          <span
            v-if="library.accountSummary(a.id).unread"
            class="text-[12px] text-muted-foreground tabular-nums"
            ><span aria-hidden="true">{{ format.number(library.accountSummary(a.id).unread) }}</span
            ><span class="sr-only">{{
              t('shell.accounts.unread', { count: library.accountSummary(a.id).unread })
            }}</span></span
          >
          <span class="grid size-3.5 shrink-0 place-items-center">
            <DropdownMenuItemIndicator>
              <Check class="size-3.5 text-foreground" aria-hidden="true" />
            </DropdownMenuItemIndicator>
          </span>
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem @select="addAccount"
        ><Plus /> {{ t('shell.accounts.addAccount') }}</DropdownMenuItem
      >
      <DropdownMenuItem @select="ui.openSettings('sync')"
        ><Settings2 /> {{ t('shell.accounts.manageAccounts') }}</DropdownMenuItem
      >
    </DropdownMenuContent>
  </DropdownMenu>
</template>
