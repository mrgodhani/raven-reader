<script setup lang="ts">
defineProps<{ title: string; description?: string }>()
</script>

<template>
  <section class="border-t border-border py-6">
    <div class="mb-4">
      <h3 dir="auto" class="text-[14px] font-semibold">{{ title }}</h3>
      <p v-if="description" class="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
        {{ description }}
      </p>
    </div>
    <slot />
  </section>
</template>
