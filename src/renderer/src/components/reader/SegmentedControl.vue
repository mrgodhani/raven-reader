<script setup lang="ts" generic="T extends string | boolean">
defineProps<{
  modelValue: T
  options: { value: T; label: string }[]
  label: string
  /** Id of a visible label; when given the group is named by it instead of `label`. */
  labelledby?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
</script>

<template>
  <div
    class="flex rounded-md bg-muted p-0.5"
    role="group"
    :aria-label="labelledby ? undefined : label"
    :aria-labelledby="labelledby"
  >
    <button
      v-for="opt in options"
      :key="String(opt.value)"
      type="button"
      class="h-6 rounded-[5px] px-2.5 text-[12px] whitespace-nowrap font-medium transition-colors duration-150"
      :class="
        modelValue === opt.value
          ? 'bg-background text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.12)] dark:bg-accent'
          : 'text-muted-foreground hover:text-foreground'
      "
      :aria-pressed="modelValue === opt.value"
      @click="emit('update:modelValue', opt.value)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>
