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
  loading: boolean
  error: string | null
}>()

const emit = defineEmits<{
  'update:mode': [mode: FitComparisonMode]
  'update:selection': [selection: FitComparisonSelection]
  'open-applicant': [applicantId: string]
  'refresh-fit': [applicantId: string]
  'open-weights': []
}>()

const groupLabels: Record<FitWeightKey, string> = {
  minimum: 'Minimum',
  recommended: 'Recommended',
  skills: 'Skills',
}

const selectedCount = computed(() => FIT_WEIGHT_KEYS.filter((key) => props.selection[key]).length)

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
            class="ov-chip fit-compare-chip"
            :class="`fit-compare-chip--${key}`"
            type="button"
            :aria-pressed="selection[key]"
            @click="toggle(key)"
          >
            {{ groupLabels[key] }}
          </button>
        </div>
      </div>

      <div class="fit-compare-control fit-compare-control--order">
        <div class="fit-compare-order" role="radiogroup" aria-label="Order">
          <div class="fit-compare-order__row">
            <v-radio
              name="fit-compare-order"
              label="Default ranking"
              density="compact"
              :model-value="mode === 'default'"
              @update:model-value="setMode('default')"
            />
          </div>
          <div class="fit-compare-order__row">
            <v-radio
              name="fit-compare-order"
              label="Custom"
              density="compact"
              :model-value="mode === 'custom'"
              @update:model-value="setMode('custom')"
            />
            <v-btn
              icon="mdi-tune-variant"
              variant="text"
              density="compact"
              aria-label="Edit custom weights"
              title="Edit custom weights"
              @click="emit('open-weights')"
            />
          </div>
        </div>
      </div>
    </div>

    <p class="meta fit-compare-note">
      <template v-if="mode === 'default'">
        Ordered by Minimum, then Recommended, then Skills; applicants who miss a minimum come last.
      </template>
      <template v-else
        >Ordered by weighted fit; a missed minimum does not change the order.</template
      >
      Partial matches count as half.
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
  </div>
</template>
