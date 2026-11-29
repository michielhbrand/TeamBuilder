<script setup lang="ts">
import { computed } from 'vue'
import FitComparisonChart from '@/components/FitComparisonChart.vue'
import {
  FIT_WEIGHT_KEYS,
  type FitComparisonMode,
  type FitComparisonRow,
  type FitComparisonSelection,
} from '@/lib/fit-compare'
import type { FitWeightKey } from '@/types/fit'

const props = defineProps<{
  rows: FitComparisonRow[]
  mode: FitComparisonMode
  selection: FitComparisonSelection
  excludedCount: number
  loading: boolean
  error: string | null
}>()

const emit = defineEmits<{
  'update:mode': [mode: FitComparisonMode]
  'update:selection': [selection: FitComparisonSelection]
  'open-applicant': [applicantId: string]
  'refresh-fit': [applicantId: string]
}>()

const groupLabels: Record<FitWeightKey, string> = {
  minimum: 'Minimum',
  recommended: 'Recommended',
  skills: 'Skills',
}

const visibleKeys = computed(() => FIT_WEIGHT_KEYS.filter((key) => props.selection[key]))
const selectedCount = computed(() => visibleKeys.value.length)
const staleCount = computed(() => props.rows.filter((row) => row.stale).length)

const excludedText = computed(() => {
  if (!props.excludedCount) {
    return ''
  }

  return props.excludedCount === 1
    ? '1 active applicant is not fully analyzed and is shown last in gray.'
    : `${props.excludedCount} active applicants are not fully analyzed and are shown last in gray.`
})

const staleText = computed(() => {
  if (!staleCount.value) {
    return ''
  }

  return staleCount.value === 1
    ? '1 analysis is stale. Refresh it to update the comparison.'
    : `${staleCount.value} analyses are stale. Refresh them to update the comparison.`
})

function toggle(key: FitWeightKey): void {
  emit('update:selection', { ...props.selection, [key]: !props.selection[key] })
}

function setMode(mode: unknown): void {
  if (mode === 'default' || mode === 'custom') {
    emit('update:mode', mode)
  }
}
</script>

<template>
  <div class="fit-compare">
    <div class="fit-compare-controls">
      <div class="fit-compare-control">
        <span id="fit-compare-groups-label" class="meta">Show</span>
        <div class="ov-chips" role="group" aria-labelledby="fit-compare-groups-label">
          <button
            v-for="key in FIT_WEIGHT_KEYS"
            :key="key"
            class="ov-chip"
            type="button"
            :aria-pressed="selection[key]"
            @click="toggle(key)"
          >
            {{ groupLabels[key] }}
          </button>
        </div>
      </div>

      <div class="fit-compare-control">
        <span id="fit-compare-order-label" class="meta">Order</span>
        <v-btn-toggle
          :model-value="mode"
          aria-labelledby="fit-compare-order-label"
          color="primary"
          density="compact"
          divided
          mandatory
          variant="outlined"
          @update:model-value="setMode"
        >
          <v-btn value="default">Default</v-btn>
          <v-btn value="custom">Custom weights</v-btn>
        </v-btn-toggle>
      </div>
    </div>

    <div class="ov-legend fit-compare-legend" aria-label="Legend">
      <span v-for="key in visibleKeys" :key="key" class="ov-legend__item">
        <i class="ov-legend__swatch" :class="`fit-compare-swatch--${key}`" aria-hidden="true" />
        {{ groupLabels[key] }}
      </span>
    </div>

    <p class="meta fit-compare-note">
      <template v-if="mode === 'default'">
        Ordered by Minimum, then Recommended, then Skills; applicants who miss a minimum come last.
      </template>
      <template v-else
        >Ordered by weighted fit; a missed minimum does not change the order.</template
      >
      Partial matches count as half. Stage columns stay ordered by time in stage.
    </p>

    <p v-if="loading" class="meta fit-compare-empty">Loading CV analyses…</p>
    <p v-else-if="error" class="meta fit-compare-empty">{{ error }}</p>
    <p v-else-if="!rows.length" class="meta fit-compare-empty">
      No active applicants on this board.
    </p>
    <p v-else-if="!selectedCount" class="meta fit-compare-empty">
      Select at least one group to compare.
    </p>
    <FitComparisonChart
      v-else
      :rows="rows"
      :mode="mode"
      :selection="selection"
      @open-applicant="emit('open-applicant', $event)"
      @refresh-fit="emit('refresh-fit', $event)"
    />

    <p v-if="staleText" class="meta fit-compare-footnote">{{ staleText }}</p>
    <p v-if="excludedText" class="meta fit-compare-footnote">{{ excludedText }}</p>
  </div>
</template>
