<script setup lang="ts">
import {
  AlertDialog,
  AlertDialogAction,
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
const emit = defineEmits<{ confirm: [] }>()
const { t } = useI18n()
</script>

<template>
  <AlertDialog v-model:open="open">
    <AlertDialogContent class="max-w-[420px]">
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
        <AlertDialogAction
          data-action="confirm"
          :class="buttonVariants({ variant: destructive ? 'destructive' : 'default', size: 'sm' })"
          @click="emit('confirm')"
        >
          {{ confirmLabel }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
