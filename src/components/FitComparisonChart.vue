<script setup lang="ts">
import { computed } from 'vue'
import { useChartHover } from '@/lib/chart-tooltip'
import {
  FIT_WEIGHT_KEYS,
  type FitComparisonMode,
  type FitComparisonRow,
  type FitComparisonSelection,
} from '@/lib/fit-compare'
import type { FitRequirementCounts } from '@/lib/fit-rank'
import type { FitWeightKey } from '@/types/fit'

const props = defineProps<{
  rows: FitComparisonRow[]
  mode: FitComparisonMode
  selection: FitComparisonSelection
}>()

const emit = defineEmits<{
  'open-applicant': [applicantId: string]
  'refresh-fit': [applicantId: string]
}>()

const hover = useChartHover()

const groupLabels: Record<FitWeightKey, string> = {
  minimum: 'Minimum',
  recommended: 'Recommended',
  skills: 'Skills',
}

const visibleKeys = computed(() => FIT_WEIGHT_KEYS.filter((key) => props.selection[key]))

function rowStatus(row: FitComparisonRow): string {
  if (!row.summary) {
    return row.excludedReason ?? 'not analyzed'
  }

  if (row.stale) {
    return 'stale analysis'
  }

  return ''
}

const chartLabel = computed(() => {
  const mode = props.mode === 'custom' ? 'Custom weights comparison' : 'Default comparison'
  const values = props.rows
    .map((row, index) => {
      const status = rowStatus(row)
      const suffix = status ? `, ${status}` : ''

      if (props.mode === 'custom') {
        return `${row.name} ${row.summary && row.total !== null ? `${Math.round(row.total)}%` : 'not comparable'}${suffix}`
      }

      return row.summary
        ? `${index + 1}. ${row.name}${suffix}`
        : `${row.name}, ${status || 'not analyzed'}`
    })
    .join(', ')

  return `${mode} for ${props.rows.length} applicants: ${values}`
})

function percent(value: number | null): string {
  return value === null ? '–' : `${Math.round(value)}%`
}

function barHeight(row: FitComparisonRow, key: FitWeightKey): string {
  const share = row.summary ? row.shares[key] : null

  return share === null ? '2px' : `${share * 100}%`
}

function countLabel(counts: FitRequirementCounts | undefined): string {
  return counts?.total ? `${counts.full}/${counts.total}` : '–'
}

function tooltipText(row: FitComparisonRow, key: FitWeightKey): string {
  if (!row.summary) {
    return `${row.excludedReason ?? 'Not analyzed.'} Refresh to analyze this applicant.`
  }

  const counts = row.summary[key]

  if (!counts.total) {
    return 'No requirements in this group.'
  }

  const parts = [`${counts.full} of ${counts.total} met`]

  if (counts.partial) {
    parts.push(`${counts.partial} partial`)
  }

  if (counts.none) {
    parts.push(`${counts.none} not shown`)
  }

  const stale = row.stale ? ' · Stale analysis' : ''

  return `${parts.join(' · ')} · ${percent(row.shares[key])}${stale}`
}

function refreshLabel(row: FitComparisonRow): string {
  const status = row.stale ? 'Stale analysis' : (row.excludedReason ?? 'Not analyzed')

  return `${status}, refresh analysis for ${row.name}`
}

function openLabel(row: FitComparisonRow, index: number): string {
  if (!row.summary) {
    return `Open ${row.name}, ${row.stageName}, ${row.excludedReason ?? 'not analyzed'}`
  }

  const status = row.stale ? ', stale analysis' : ''
  const order =
    props.mode === 'custom'
      ? row.total === null
        ? 'not comparable'
        : `custom weights fit ${Math.round(row.total)}%`
      : `default order position ${index + 1}`

  return `Open ${row.name}, ${row.stageName}, ${order}${status}`
}

function displayValue(row: FitComparisonRow, index: number): string {
  if (!row.summary) {
    return '–'
  }

  return props.mode === 'custom' ? percent(row.total) : `#${index + 1}`
}

function fitCell(row: FitComparisonRow, index: number): string {
  if (!row.summary) {
    return 'Not analyzed'
  }

  return props.mode === 'custom' ? percent(row.total) : `#${index + 1}`
}

function cellValue(row: FitComparisonRow, key: FitWeightKey): string {
  if (!props.selection[key]) {
    return 'Not selected'
  }

  if (!row.summary) {
    return '–'
  }

  return percent(row.shares[key])
}

function statusCell(row: FitComparisonRow): string {
  if (!row.summary) {
    return row.excludedReason ?? 'Not analyzed'
  }

  return row.stale ? 'Stale' : 'Current'
}
</script>

<template>
  <div class="fit-compare-chart">
    <div class="fit-compare-axis" aria-hidden="true">
      <span class="fit-compare-axis__tick fit-compare-axis__tick--top">100%</span>
      <span class="fit-compare-axis__tick fit-compare-axis__tick--mid">50%</span>
      <span class="fit-compare-axis__tick fit-compare-axis__tick--bottom">0%</span>
    </div>

    <div class="fit-compare-scroll">
      <div class="fit-compare-plot">
        <div class="fit-compare-grid" aria-hidden="true">
          <span class="fit-compare-grid__line fit-compare-grid__line--top" />
          <span class="fit-compare-grid__line fit-compare-grid__line--mid" />
          <span class="fit-compare-grid__line fit-compare-grid__line--bottom" />
        </div>

        <ul class="fit-compare-clusters" :aria-label="chartLabel">
          <li
            v-for="(row, index) in rows"
            :key="row.applicantId"
            class="fit-compare-cluster"
            :class="{ 'fit-compare-cluster--excluded': !row.summary }"
          >
            <button
              type="button"
              class="fit-compare-cluster__button"
              :aria-label="openLabel(row, index)"
              @click="emit('open-applicant', row.applicantId)"
            >
              <span class="fit-compare-cluster__bars">
                <span
                  v-for="key in visibleKeys"
                  :key="key"
                  class="fit-compare-bar-wrap"
                  v-bind="hover(`${row.name} · ${groupLabels[key]}`, tooltipText(row, key))"
                >
                  <span
                    class="fit-compare-bar"
                    :class="[
                      `fit-compare-bar--${key}`,
                      { 'fit-compare-bar--empty': !row.summary || row.shares[key] === null },
                    ]"
                    :style="{ height: barHeight(row, key) }"
                  />
                </span>
              </span>

              <span class="fit-compare-cluster__value">{{ displayValue(row, index) }}</span>
              <span class="fit-compare-cluster__name">{{ row.name }}</span>
              <span class="fit-compare-cluster__stage">{{ row.stageName }}</span>
              <span class="fit-compare-cluster__counts">
                <span v-for="key in visibleKeys" :key="key" class="fit-compare-count">
                  <span class="sr-only">{{ groupLabels[key] }}</span>
                  {{ countLabel(row.summary?.[key]) }}
                </span>
              </span>
            </button>

            <div v-if="row.stale || !row.summary" class="fit-compare-cluster__actions">
              <button
                type="button"
                class="fit-compare-cluster__status"
                :class="{ 'fit-compare-cluster__status--stale': row.stale }"
                :aria-label="refreshLabel(row)"
                :title="refreshLabel(row)"
                @click="emit('refresh-fit', row.applicantId)"
              >
                <template v-if="!row.summary">
                  {{ row.excludedReason ?? 'Not analyzed' }}
                </template>
                <template v-else>
                  <v-icon icon="mdi-alert-circle-outline" size="14" aria-hidden="true" />
                  Stale
                </template>
              </button>
            </div>
          </li>
        </ul>
      </div>
    </div>

    <table class="sr-only">
      <caption>
        Applicant comparison,
        {{
          mode === 'custom' ? 'custom weights' : 'default order'
        }}
      </caption>
      <thead>
        <tr>
          <th scope="col">Applicant</th>
          <th scope="col">Stage</th>
          <th scope="col">Status</th>
          <th scope="col">Minimum</th>
          <th scope="col">Recommended</th>
          <th scope="col">Skills</th>
          <th scope="col">{{ mode === 'custom' ? 'Custom weights fit' : 'Default order' }}</th>
          <th scope="col">Minimum missed</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, index) in rows" :key="row.applicantId">
          <th scope="row">{{ row.name }}</th>
          <td>{{ row.stageName }}</td>
          <td>{{ statusCell(row) }}</td>
          <td>{{ cellValue(row, 'minimum') }}</td>
          <td>{{ cellValue(row, 'recommended') }}</td>
          <td>{{ cellValue(row, 'skills') }}</td>
          <td>{{ fitCell(row, index) }}</td>
          <td>{{ row.summary ? (row.summary.minimum.none ? 'Yes' : 'No') : '–' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
