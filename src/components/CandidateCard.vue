<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { usePermissions } from '@/lib/use-permissions'
import { useApplicantsStore } from '@/stores/applicants'
import { useFitStore } from '@/stores/fit'
import {
  applicantActions,
  daysInStep as getDaysInStep,
  initials as getInitials,
} from '@/lib/pipeline'
import type { Board, Candidate, PipelineStep } from '@/types/pipeline'

const props = defineProps<{
  board: Board
  candidate: Candidate
  dragging?: boolean
  settling?: boolean
}>()

const emit = defineEmits<{
  'drag-start': [candidate: Candidate]
  'drag-end': []
  'open-profile': [candidate: Candidate]
  'refresh-fit': [applicantId: string]
}>()

const store = useApplicantsStore()
const fit = useFitStore()
const menuOpen = ref(false)
const choosingStage = ref(false)
const menuList = ref<{ $el: HTMLElement } | null>(null)

const actions = computed(() => applicantActions(props.board, props.candidate))
const next = computed(() => actions.value.next)
const previous = computed(() => actions.value.previous)
const { canWrite } = usePermissions()
const canDrag = computed(() => canWrite.value && Boolean(next.value || previous.value))
const otherSteps = computed(() =>
  props.board.steps.filter((step) => step.id !== props.candidate.stepId),
)

const initials = computed(() => getInitials(props.candidate.name))

const daysLabel = computed(() => {
  const days = getDaysInStep(props.candidate)

  if (days === 0) {
    return 'Entered this stage today'
  }

  return `${days} ${days === 1 ? 'day' : 'days'} in stage`
})

const fitSummary = computed(() => fit.summaryFor(props.candidate.id))
const fitStale = computed(() => fit.isStaleFor(props.candidate.id))
const fitAnalyzing = computed(() => fit.isAnalyzingFor(props.candidate.id))
const hasFitCounts = computed(() => {
  const summary = fitSummary.value

  return Boolean(
    summary && (summary.minimum.total || summary.recommended.total || summary.minimum.none),
  )
})

const fitLabel = computed(() => {
  const summary = fitSummary.value

  if (!summary) {
    return ''
  }

  const parts: string[] = []

  if (summary.minimum.total) {
    parts.push(`minimum ${summary.minimum.full} of ${summary.minimum.total} fully met`)
  }

  if (summary.recommended.total) {
    parts.push(`recommended ${summary.recommended.full} of ${summary.recommended.total} fully met`)
  }

  if (summary.minimum.none) {
    parts.push(`${summary.minimum.none} minimum not met`)
  }

  return parts.join(', ')
})

function refreshFit(): void {
  emit('refresh-fit', props.candidate.id)
}

watch(menuOpen, (open) => {
  if (!open) {
    choosingStage.value = false
  }
})

function moveTo(target: PipelineStep | undefined): void {
  if (target) {
    void store.moveCandidate(props.candidate.id, target.id)
  }
}

function openProfile(): void {
  if (!props.dragging) {
    emit('open-profile', props.candidate)
  }
}

function showStages(value: boolean): void {
  choosingStage.value = value
  void nextTick(() => menuList.value?.$el.querySelector<HTMLElement>('.v-list-item')?.focus())
}

function fromMenu(action: () => unknown): void {
  menuOpen.value = false
  void action()
}

function createDragImage(source: HTMLElement): HTMLElement {
  const ghost = source.cloneNode(true) as HTMLElement
  ghost.classList.add('candidate-card--drag-ghost')
  ghost.style.position = 'fixed'
  ghost.style.top = '-1000px'
  ghost.style.left = '-1000px'
  ghost.style.width = `${source.offsetWidth}px`
  ghost.style.pointerEvents = 'none'
  document.body.appendChild(ghost)
  return ghost
}

function onDragStart(event: DragEvent): void {
  if (!canDrag.value || !event.dataTransfer) {
    event.preventDefault()
    return
  }

  const source = event.currentTarget as HTMLElement | null

  if (source) {
    const rect = source.getBoundingClientRect()
    const ghost = createDragImage(source)
    event.dataTransfer.setDragImage(ghost, event.clientX - rect.left, event.clientY - rect.top)
    window.setTimeout(() => ghost.remove(), 0)
  }

  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', props.candidate.id)
  emit('drag-start', props.candidate)
}

function onDragEnd(): void {
  emit('drag-end')
}
</script>

<template>
  <article
    class="candidate-card"
    :class="{
      'candidate-card--draggable': canDrag,
      'candidate-card--dragging': dragging,
      'candidate-card--settling': settling,
      'candidate-card--menu-open': menuOpen,
    }"
    :draggable="canDrag"
    @click="openProfile"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
  >
    <div class="candidate-card__top">
      <span class="candidate-avatar" aria-hidden="true">{{ initials }}</span>
      <button
        class="candidate-card__open"
        type="button"
        :aria-label="`Open profile for ${candidate.name}`"
        @click.stop="openProfile"
      >
        <span class="candidate-name">{{ candidate.name }}</span>
        <span v-if="candidate.currentRole" class="candidate-source">
          {{ candidate.currentRole }}
        </span>
      </button>
      <v-btn
        class="candidate-favorite"
        :class="{ 'candidate-favorite--on': candidate.favorite }"
        :icon="candidate.favorite ? 'mdi-star' : 'mdi-star-outline'"
        :color="candidate.favorite ? 'primary' : undefined"
        variant="text"
        :aria-label="
          candidate.favorite
            ? `Remove ${candidate.name} from favorites`
            : `Add ${candidate.name} to favorites`
        "
        :aria-pressed="candidate.favorite"
        :disabled="!canWrite"
        @click.stop="store.toggleFavorite(candidate.id)"
      />
    </div>

    <p v-if="hasFitCounts" class="candidate-fit" :aria-label="fitLabel">
      <span v-if="fitSummary?.minimum.total" class="candidate-fit__item">
        Min {{ fitSummary?.minimum.full }}/{{ fitSummary?.minimum.total }}
      </span>
      <span v-if="fitSummary?.recommended.total" class="candidate-fit__item">
        Rec {{ fitSummary?.recommended.full }}/{{ fitSummary?.recommended.total }}
      </span>
      <v-icon
        v-if="fitSummary?.minimum.none"
        class="candidate-fit__warning"
        icon="mdi-alert-circle-outline"
        size="15"
        aria-hidden="true"
      />
    </p>

    <p v-if="fitStale" class="candidate-stale">
      <span class="candidate-stale__flag">
        <v-icon icon="mdi-alert-circle-outline" size="15" aria-hidden="true" />
        Analysis stale
      </span>
      <v-btn
        class="candidate-stale__refresh"
        icon="mdi-refresh"
        variant="text"
        size="x-small"
        :loading="fitAnalyzing"
        :aria-label="`Refresh analysis for ${candidate.name}`"
        @click.stop="refreshFit"
      />
    </p>

    <div class="candidate-card__foot">
      <p class="candidate-days">
        <v-icon icon="mdi-clock-outline" size="16" aria-hidden="true" />
        <span>{{ daysLabel }}</span>
      </p>

      <div class="candidate-tools" @click.stop>
        <v-btn
          v-if="previous && canWrite"
          class="candidate-tool"
          icon="mdi-chevron-left"
          variant="text"
          :aria-label="`Move ${candidate.name} back to ${previous.name}`"
          @click="moveTo(previous)"
        />
        <v-btn
          v-if="next && canWrite"
          class="candidate-tool"
          icon="mdi-chevron-right"
          variant="text"
          :aria-label="`Move ${candidate.name} forward to ${next.name}`"
          @click="moveTo(next)"
        />
        <v-menu
          v-model="menuOpen"
          :close-on-content-click="false"
          location="bottom end"
          :offset="4"
        >
          <template #activator="{ props: menuProps }">
            <v-btn
              v-bind="menuProps"
              class="candidate-tool"
              icon="mdi-dots-horizontal"
              variant="text"
              :aria-label="`More actions for ${candidate.name}`"
            />
          </template>

          <v-list
            v-if="!choosingStage"
            ref="menuList"
            class="app-menu candidate-menu"
            density="compact"
          >
            <v-list-item
              prepend-icon="mdi-open-in-new"
              title="Open profile"
              @click="fromMenu(openProfile)"
            />
            <v-list-item
              v-if="otherSteps.length && canWrite"
              prepend-icon="mdi-arrow-right"
              append-icon="mdi-chevron-right"
              title="Move to..."
              @click="showStages(true)"
            />
            <v-divider v-if="canWrite" class="my-1" />
            <v-list-item
              v-if="canWrite"
              class="candidate-menu__hire"
              prepend-icon="mdi-check-circle-outline"
              title="Hire"
              @click="fromMenu(() => store.hireCandidate(candidate.id))"
            />
            <v-list-item
              v-if="canWrite"
              class="candidate-menu__reject"
              prepend-icon="mdi-close-circle-outline"
              title="Reject"
              @click="fromMenu(() => store.rejectCandidate(candidate.id))"
            />
          </v-list>

          <v-list v-else ref="menuList" class="app-menu candidate-menu" density="compact">
            <v-list-item prepend-icon="mdi-chevron-left" title="Back" @click="showStages(false)" />
            <v-divider class="my-1" />
            <v-list-subheader>Move to stage</v-list-subheader>
            <v-list-item
              v-for="step in otherSteps"
              :key="step.id"
              :title="step.name"
              @click="fromMenu(() => moveTo(step))"
            />
          </v-list>
        </v-menu>
      </div>
    </div>
  </article>
</template>
