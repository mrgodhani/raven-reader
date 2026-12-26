<script setup lang="ts">
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { useI18n } from '@/composables/useI18n'

const open = defineModel<boolean>('open', { default: false })
defineProps<{ title: string; description: string; confirmLabel: string; destructive?: boolean }>()
const emit = defineEmits<{
  confirm: []
  /** Prevent it to put the focus somewhere other than where it was before the dialog. */
  closeAutoFocus: [event: Event]
}>()
const { t } = useI18n()

function confirm(): void {
  emit('confirm')
  open.value = false
}
</script>

<template>
  <AlertDialog v-model:open="open">
    <AlertDialogContent
      class="max-w-[420px]"
      @close-auto-focus="(event) => emit('closeAutoFocus', event)"
    >
      <AlertDialogHeader>
        <AlertDialogTitle class="text-[15px]">{{ title }}</AlertDialogTitle>
        <AlertDialogDescription class="text-[13px] leading-relaxed">{{
          description
        }}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel :class="buttonVariants({ variant: 'outline', size: 'sm' })">{{
          t('dialogs.cancel')
        }}</AlertDialogCancel>
        <!-- Not AlertDialogAction: it closes the dialog first, and callers clear their pending
             target on close, so their confirm handler would find nothing to act on. -->
        <button
          type="button"
          data-action="confirm"
          :class="buttonVariants({ variant: destructive ? 'destructive' : 'default', size: 'sm' })"
          @click="confirm"
        >
          {{ confirmLabel }}
        </button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
