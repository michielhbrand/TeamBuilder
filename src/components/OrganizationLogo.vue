<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  name: string
  url: string | null
  size?: 'md' | 'lg'
}>()

const letters = computed(() => {
  const words = props.name.trim().split(/\s+/).filter(Boolean)
  const first = words[0] ?? ''

  return (
    words.length > 1 ? `${first.charAt(0)}${words[1]?.charAt(0) ?? ''}` : first.slice(0, 2)
  ).toUpperCase()
})
</script>

<template>
  <span
    class="org-logo"
    :class="[`org-logo--${size ?? 'md'}`, { 'org-logo--image': url }]"
    aria-hidden="true"
  >
    <img v-if="url" alt="" :src="url" />
    <template v-else>{{ letters }}</template>
  </span>
</template>
