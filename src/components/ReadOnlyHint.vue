<script setup lang="ts">
import { READ_ONLY_REASON } from '@/lib/use-permissions'

defineProps<{ active: boolean }>()
</script>

<template>
  <span v-if="active" class="read-only-hint" role="note">{{ READ_ONLY_REASON }}</span>
</template>
