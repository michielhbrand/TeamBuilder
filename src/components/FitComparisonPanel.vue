<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatRelativeTime } from '@/lib/applicant-events'
import FitComparisonContent from '@/components/FitComparisonContent.vue'
import OverviewPanel from '@/components/OverviewPanel.vue'
import {
  DEFAULT_FIT_SELECTION,
  DEFAULT_FIT_WEIGHTS,
  FIT_WEIGHT_KEYS,
  buildFitComparison,
  fitWeightsTotal,
  isValidFitWeights,
  parseFitWeights,
  rebalanceWeights,
  type FitComparisonEntry,
  type FitComparisonMode,
  type FitComparisonSelection,
} from '@/lib/fit-compare'
import { useMediaQuery } from '@/lib/use-media-query'
import { useBoardsStore } from '@/stores/boards'
import { useFitStore } from '@/stores/fit'
import type { FitWeightKey, FitWeights } from '@/types/fit'
import type { Board } from '@/types/pipeline'

const props = defineProps<{ board: Board }>()

const emit = defineEmits<{
  'open-applicant': [applicantId: string]
  'refresh-fit': [applicantId: string]
}>()

const boards = useBoardsStore()
const fit = useFitStore()
const isPhone = useMediaQuery('(max-width: 720px)')
const isCompact = useMediaQuery('(max-width: 1024px), (hover: none)')
const secondaryHeight = computed(() => (isCompact.value ? 40 : 36))

const expanded = ref(false)
const phoneOpen = ref(false)
const mode = ref<FitComparisonMode>('default')
const selection = ref<FitComparisonSelection>({ ...DEFAULT_FIT_SELECTION })
const weightsOpen = ref(false)
const draftWeights = ref<FitWeights>({ ...DEFAULT_FIT_WEIGHTS })
const weightDragBase = ref<FitWeights | null>(null)
const weightsBaseUpdatedAt = ref<string | null>(null)
const savingWeights = ref(false)
const weightsError = ref('')

const groupLabels: Record<FitWeightKey, string> = {
  minimum: 'Minimum',
  recommended: 'Recommended',
  skills: 'Skills',
}

const stageNames = computed(() => new Map(props.board.steps.map((step) => [step.id, step.name])))

const entries = computed<FitComparisonEntry[]>(() =>
  props.board.candidates
    .filter((candidate) => candidate.status === 'active')
    .map((candidate) => {
      const summary = fit.summaryFor(candidate.id)
      const rankable = fit.isRankableFor(candidate.id)
      const stale = fit.isStaleFor(candidate.id)
      const excludedReason = !summary
        ? 'No analysis yet'
        : !rankable
          ? stale
            ? 'Stale, incomplete analysis'
            : 'Incomplete analysis'
          : null

      return {
        applicantId: candidate.id,
        name: candidate.name,
        stageName: stageNames.value.get(candidate.stepId) ?? '',
        summary: rankable ? summary : undefined,
        stale,
        excludedReason,
      }
    }),
)

const boardWeights = computed(() => parseFitWeights(props.board.fitWeights))
const draftTotal = computed(() => fitWeightsTotal(draftWeights.value))
const draftValid = computed(() => isValidFitWeights(draftWeights.value))
const previewWeights = computed(() =>
  weightsOpen.value && draftValid.value ? draftWeights.value : boardWeights.value,
)
const weightsUpdatedText = computed(() =>
  props.board.updatedAt ? `Board last updated ${formatRelativeTime(props.board.updatedAt)}.` : '',
)
const weightsConflict = computed(
  () =>
    weightsOpen.value &&
    weightsBaseUpdatedAt.value !== null &&
    props.board.updatedAt !== undefined &&
    props.board.updatedAt !== weightsBaseUpdatedAt.value,
)

const rows = computed(() =>
  buildFitComparison(entries.value, {
    mode: mode.value,
    weights: previewWeights.value,
    selection: selection.value,
  }),
)

const activeCount = computed(
  () => props.board.candidates.filter((candidate) => candidate.status === 'active').length,
)
const analysedCount = computed(() => entries.value.filter((entry) => entry.summary).length)
const excludedCount = computed(() => Math.max(0, activeCount.value - analysedCount.value))
const missingMinimum = computed(() => rows.value.filter((row) => row.tier === 1).length)
const staleCount = computed(() => entries.value.filter((entry) => entry.stale).length)
const loading = computed(() => fit.isBoardLoading(props.board.id))
const error = computed(() => fit.boardErrorFor(props.board.id))

const summaryText = computed(() => {
  const parts = [`${activeCount.value} active`]

  if (analysedCount.value) {
    parts.push(`${analysedCount.value} analyzed`)
  } else {
    parts.push('no CV analyses yet')
  }

  if (missingMinimum.value) {
    parts.push(
      `${missingMinimum.value} ${missingMinimum.value === 1 ? 'misses' : 'miss'} a minimum`,
    )
  }

  if (staleCount.value) {
    parts.push(`${staleCount.value} stale`)
  }

  if (excludedCount.value) {
    parts.push(`${excludedCount.value} not fully analyzed`)
  }

  if (analysedCount.value) {
    parts.push(mode.value === 'default' ? 'default order' : 'custom weights')
  }

  return parts.join(' · ')
})

watch(
  () => props.board.id,
  () => {
    expanded.value = false
    phoneOpen.value = false
    weightsOpen.value = false
    weightDragBase.value = null
    weightsBaseUpdatedAt.value = null
    mode.value = 'default'
    selection.value = { ...DEFAULT_FIT_SELECTION }
  },
)

function toggleExpanded(): void {
  if (isPhone.value) {
    phoneOpen.value = true
    return
  }

  expanded.value = !expanded.value
}

function openWeights(): void {
  draftWeights.value = { ...boardWeights.value }
  weightDragBase.value = null
  weightsBaseUpdatedAt.value = props.board.updatedAt ?? null
  weightsError.value = ''
  weightsOpen.value = true
  mode.value = 'custom'
}

function resetWeights(): void {
  draftWeights.value = { ...DEFAULT_FIT_WEIGHTS }
  weightDragBase.value = null
  weightsError.value = ''
}

function reloadWeights(): void {
  draftWeights.value = { ...boardWeights.value }
  weightDragBase.value = null
  weightsBaseUpdatedAt.value = props.board.updatedAt ?? null
  weightsError.value = ''
}

function beginWeightDrag(): void {
  weightDragBase.value = { ...draftWeights.value }
}

function endWeightDrag(): void {
  weightDragBase.value = null
}

function setWeight(key: FitWeightKey, value: number | number[]): void {
  const next = Array.isArray(value) ? value[0] : value

  if (typeof next !== 'number' || !Number.isFinite(next)) {
    return
  }

  draftWeights.value = rebalanceWeights(weightDragBase.value ?? draftWeights.value, key, next)
  weightsError.value = ''
}

async function saveWeights(): Promise<void> {
  if (!draftValid.value || savingWeights.value) {
    return
  }

  savingWeights.value = true
  weightsError.value = ''
  const saved = await boards.updateBoard(props.board.id, {
    fitWeights: { ...draftWeights.value },
  })
  savingWeights.value = false

  if (saved) {
    weightsOpen.value = false
    weightsBaseUpdatedAt.value = null
    return
  }

  weightsError.value = boards.error ?? 'The custom weights could not be saved.'
}

function openApplicant(applicantId: string): void {
  phoneOpen.value = false
  emit('open-applicant', applicantId)
}
</script>

<template>
  <OverviewPanel
    class="fit-compare-band"
    :class="{ 'fit-compare-band--collapsed': !expanded || isPhone }"
    title="Applicant comparison"
    :subtitle="summaryText"
  >
    <template #actions>
      <v-btn
        variant="text"
        :height="secondaryHeight"
        prepend-icon="mdi-tune-variant"
        @click="openWeights"
      >
        Weights
      </v-btn>
      <v-btn
        variant="text"
        :height="secondaryHeight"
        :append-icon="expanded || phoneOpen ? 'mdi-chevron-up' : 'mdi-chevron-down'"
        :aria-expanded="isPhone ? phoneOpen : expanded"
        aria-controls="fit-compare-body"
        @click="toggleExpanded"
      >
        {{ expanded || phoneOpen ? 'Hide' : 'Show' }}
      </v-btn>
    </template>

    <div v-if="expanded && !isPhone" id="fit-compare-body">
      <FitComparisonContent
        :rows="rows"
        :mode="mode"
        :selection="selection"
        :excluded-count="excludedCount"
        :loading="loading"
        :error="error"
        @update:mode="mode = $event"
        @update:selection="selection = $event"
        @open-applicant="openApplicant"
        @refresh-fit="emit('refresh-fit', $event)"
      />
    </div>
  </OverviewPanel>

  <v-dialog v-model="phoneOpen" fullscreen transition="dialog-bottom-transition">
    <v-card class="orbital-dialog fit-compare-sheet">
      <div class="orbital-dialog__head fit-compare-sheet__head">
        <div class="fit-compare-sheet__titles">
          <p class="eyebrow">{{ board.name }}</p>
          <h2 class="panel-title">Applicant comparison</h2>
          <p class="meta">{{ summaryText }}</p>
        </div>
        <v-btn
          icon="mdi-close"
          variant="text"
          aria-label="Close applicant comparison"
          @click="phoneOpen = false"
        />
      </div>
      <div id="fit-compare-body" class="fit-compare-sheet__body">
        <v-btn
          class="fit-compare-sheet__weights"
          variant="outlined"
          :height="secondaryHeight"
          prepend-icon="mdi-tune-variant"
          @click="openWeights"
        >
          Weights
        </v-btn>
        <FitComparisonContent
          :rows="rows"
          :mode="mode"
          :selection="selection"
          :excluded-count="excludedCount"
          :loading="loading"
          :error="error"
          @update:mode="mode = $event"
          @update:selection="selection = $event"
          @open-applicant="openApplicant"
          @refresh-fit="emit('refresh-fit', $event)"
        />
      </div>
    </v-card>
  </v-dialog>

  <v-dialog v-model="weightsOpen" max-width="480">
    <v-card class="orbital-dialog fit-compare-weights">
      <div class="orbital-dialog__head">
        <div>
          <p class="eyebrow">Applicant comparison</p>
          <h2 class="panel-title">Custom weights</h2>
          <p v-if="weightsUpdatedText" class="meta fit-compare-weights__updated">
            {{ weightsUpdatedText }}
          </p>
        </div>
        <v-btn
          icon="mdi-close"
          variant="text"
          aria-label="Close custom weights"
          @click="weightsOpen = false"
        />
      </div>

      <div class="orbital-dialog__body">
        <p class="fit-compare-weights__intro">
          Weights order the comparison chart by weighted fit, with no minimum gate. They are shared
          by everyone on this board and never reorder stage columns.
        </p>

        <v-alert
          v-if="weightsConflict"
          class="orbital-alert"
          type="warning"
          density="compact"
          variant="tonal"
        >
          <div class="fit-compare-weights__conflict-body">
            <span>
              This board changed since you opened the dialog. Saving will overwrite the newer
              weights.
            </span>
            <v-btn size="small" variant="text" @click="reloadWeights">Reload weights</v-btn>
          </div>
        </v-alert>

        <div class="fit-compare-weights__fields">
          <div v-for="key in FIT_WEIGHT_KEYS" :key="key" class="fit-compare-weights__field">
            <div class="fit-compare-weights__field-head">
              <span class="fit-compare-weights__label">
                <i
                  class="ov-legend__swatch"
                  :class="`fit-compare-swatch--${key}`"
                  aria-hidden="true"
                />
                {{ groupLabels[key] }}
              </span>
              <span class="fit-compare-weights__value">{{ draftWeights[key] }}%</span>
            </div>
            <v-slider
              :model-value="draftWeights[key]"
              :min="0"
              :max="100"
              :step="1"
              color="primary"
              density="compact"
              hide-details
              :aria-label="`${groupLabels[key]} weight`"
              @start="beginWeightDrag"
              @end="endWeightDrag"
              @update:model-value="setWeight(key, $event)"
            />
          </div>
        </div>

        <div>
          <p
            class="fit-compare-weights__sum"
            :class="{ 'fit-compare-weights__sum--error': !draftValid }"
          >
            Total {{ draftTotal }}%
            <template v-if="!draftValid"> · weights must add up to 100%</template>
          </p>
          <p class="meta">
            Moving one slider adjusts its neighbor first, then the third if the neighbor reaches
            zero.
          </p>
        </div>

        <v-alert
          v-if="weightsError"
          class="orbital-alert"
          type="error"
          density="compact"
          variant="tonal"
        >
          {{ weightsError }}
        </v-alert>
      </div>

      <div class="orbital-dialog__actions">
        <v-btn class="fit-compare-weights__reset" variant="text" @click="resetWeights">
          Reset
        </v-btn>
        <v-btn variant="text" @click="weightsOpen = false">Cancel</v-btn>
        <v-btn
          color="primary"
          :disabled="!draftValid || savingWeights"
          :loading="savingWeights"
          @click="saveWeights"
        >
          Save weights
        </v-btn>
      </div>
    </v-card>
  </v-dialog>
</template>
