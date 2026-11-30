<script setup lang="ts">
import { computed } from 'vue'
import { LOCALES, isLocaleCode, localeInfo } from '@shared/i18n/locales'
import { PSEUDO_LOCALES, isPseudoCode } from '@shared/i18n/pseudo'
import { useI18n } from '@/composables/useI18n'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSettingsStore } from '@/stores/settings'
import SettingsGroup from './SettingsGroup.vue'

const settings = useSettingsStore()
const { t, format, systemLocale } = useI18n()

const showPseudo = computed(() => import.meta.env.DEV)

const systemLabel = computed(() =>
  t('language.system', { language: localeInfo(systemLocale.value).endonym })
)

// The name in the interface language, unless it only repeats the endonym.
const languages = computed(() =>
  LOCALES.map((locale) => {
    const name = format.value.languageName(locale.nameTag)
    return { ...locale, secondary: name === locale.endonym ? '' : name }
  })
)

const selected = computed(() => {
  const value = settings.state.language
  if (isLocaleCode(value)) return { label: localeInfo(value).endonym, lang: value }
  const pseudo = PSEUDO_LOCALES.find((p) => p.code === value)
  return pseudo
    ? { label: pseudo.label, lang: undefined }
    : { label: systemLabel.value, lang: undefined }
})

function choose(value: unknown): void {
  if (value === 'system' || isLocaleCode(value) || (showPseudo.value && isPseudoCode(value))) {
    settings.state.language = value
  }
}
</script>

<template>
  <SettingsGroup :title="t('language.title')" :description="t('language.description')">
    <Select :model-value="settings.state.language" @update:model-value="choose">
      <SelectTrigger :aria-label="t('language.title')" class="w-full max-w-80 text-[14px]">
        <SelectValue>
          <span :lang="selected.lang">{{ selected.label }}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="system">{{ systemLabel }}</SelectItem>
        <SelectSeparator />
        <SelectItem v-for="locale in languages" :key="locale.code" :value="locale.code">
          <span :lang="locale.code" :dir="locale.dir" class="text-[14px] text-foreground">{{
            locale.endonym
          }}</span>
          <span v-if="locale.secondary" class="ms-2 text-[12px] text-muted-foreground">{{
            locale.secondary
          }}</span>
        </SelectItem>
        <template v-if="showPseudo">
          <SelectSeparator />
          <SelectGroup>
            <SelectLabel>Development</SelectLabel>
            <SelectItem v-for="pseudo in PSEUDO_LOCALES" :key="pseudo.code" :value="pseudo.code">
              {{ pseudo.label }}
            </SelectItem>
          </SelectGroup>
        </template>
      </SelectContent>
    </Select>
  </SettingsGroup>
</template>
