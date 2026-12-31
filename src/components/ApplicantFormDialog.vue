<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import CareerTimeline from '@/components/CareerTimeline.vue'
import { careerEntryError, isEntryEmpty, sortEntries } from '@/lib/career'
import { PDF_MAX_BYTES, isPdfFile } from '@/lib/pdf'
import { defaultApplicantStep } from '@/lib/pipeline'
import {
  importApplicantFromPdf,
  mergeApplicantDraft,
  type ApplicantDraft,
  type ApplicantDraftField,
  type ApplicantFormValues,
} from '@/lib/resume-import'
import { usePermissions } from '@/lib/use-permissions'
import { isValidEmail, isValidPhone } from '@/lib/validation'
import { useApplicantsStore } from '@/stores/applicants'
import { useStorageStore } from '@/stores/storage'
import type { Board, Candidate, CareerEntry, CareerKind } from '@/types/pipeline'

const props = defineProps<{
  modelValue: boolean
  board?: Board | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  created: [candidate: Candidate]
}>()

const { canWrite, readOnlyReason } = usePermissions()
const store = useApplicantsStore()
const storage = useStorageStore()
const submitting = ref(false)
const localError = ref('')
const stepId = ref('')
const cvFile = ref<File | null>(null)
const cvName = ref('')
const importing = ref(false)
const importStatus = ref('')
const importProgress = ref(0)
const importError = ref('')
const dragging = ref(false)
const careerOpen = ref(false)
const autoFilled = reactive(new Set<ApplicantDraftField>())
const editedFields = reactive(new Set<ApplicantDraftField>())
const form = reactive<ApplicantFormValues>({
  name: '',
  email: '',
  phone: '',
  currentRole: '',
  education: [],
  experience: [],
  skills: [],
})

let importController: AbortController | null = null
let importRun = 0

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const steps = computed(() => props.board?.steps ?? [])

function syncForm(): void {
  form.name = ''
  form.email = ''
  form.phone = ''
  form.currentRole = ''
  form.education = []
  form.experience = []
  form.skills = []
  stepId.value = (props.board ? defaultApplicantStep(props.board)?.id : undefined) ?? ''
  localError.value = ''
  autoFilled.clear()
  editedFields.clear()
  careerOpen.value = false
  dragging.value = false
  resetImport(true)
}

function cancelImport(clearFile = false): void {
  importRun += 1
  importController?.abort()
  importController = null
  importing.value = false
  importStatus.value = ''
  importProgress.value = 0

  if (clearFile) {
    cvFile.value = null
    cvName.value = ''
  }
}

function resetImport(clearFile = false): void {
  cancelImport(clearFile)
  importError.value = ''
}

function applyDraft(draft: ApplicantDraft): void {
  mergeApplicantDraft(form, draft, editedFields, autoFilled)
}

function setField(field: 'name' | 'email' | 'phone' | 'currentRole', value: unknown): void {
  form[field] = String(value ?? '')
  editedFields.add(field)
  autoFilled.delete(field)
}

function setEntries(field: CareerKind, entries: CareerEntry[]): void {
  form[field] = entries
  editedFields.add(field)
  autoFilled.delete(field)
}

function careerError(): string {
  const sections: Array<{ field: CareerKind; label: string }> = [
    { field: 'experience', label: 'Work experience' },
    { field: 'education', label: 'Education' },
  ]

  for (const { field, label } of sections) {
    for (const entry of form[field]) {
      if (isEntryEmpty(entry)) {
        continue
      }

      const message = careerEntryError(entry, field)

      if (message) {
        const title = entry.title.trim()
        return `${label}${title ? ` (“${title}”)` : ''}: ${message}`
      }
    }
  }

  return ''
}

function chooseCv(): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'application/pdf,.pdf'
  input.addEventListener(
    'change',
    () => {
      const file = input.files?.[0]

      if (file) {
        void handleCv(file)
      }
    },
    { once: true },
  )
  input.click()
}

function validateFile(file: File): boolean {
  if (!isPdfFile(file)) {
    importError.value = 'Choose a PDF file.'
    return false
  }

  if (file.size > PDF_MAX_BYTES) {
    importError.value = 'The CV must be smaller than 10 MB.'
    return false
  }

  return true
}

async function handleCv(file: File): Promise<void> {
  if (!validateFile(file)) {
    return
  }

  cancelImport()
  importError.value = ''
  cvFile.value = file
  cvName.value = file.name
  importing.value = true
  importStatus.value = 'Reading the PDF…'
  importProgress.value = 0

  const run = importRun + 1
  importRun = run
  const controller = new AbortController()
  importController = controller

  try {
    await importApplicantFromPdf(file, {
      signal: controller.signal,
      onDraft: (draft) => {
        if (run === importRun) {
          applyDraft(draft)
        }
      },
      onProgress: (progress) => {
        if (run !== importRun) {
          return
        }

        importStatus.value = progress.message
        importProgress.value =
          progress.total && progress.current
            ? Math.round((progress.current / progress.total) * 100)
            : 0
      },
    })

    if (run !== importRun) {
      return
    }

    importing.value = false
    importProgress.value = 100
    const notFound = [
      !autoFilled.has('experience') && !form.experience.length ? 'work experience' : '',
      !autoFilled.has('education') && !form.education.length ? 'education' : '',
    ].filter(Boolean)

    importStatus.value = !autoFilled.size
      ? 'No details could be read from this PDF. Enter them manually.'
      : notFound.length
        ? `Details filled from the CV. No ${notFound.join(' or ')} found, so add it manually if needed.`
        : 'Details filled from the CV. Review and edit anything.'
  } catch (error) {
    if (run !== importRun) {
      return
    }

    importing.value = false
    importStatus.value = ''

    if (error instanceof Error && error.name === 'AbortError') {
      return
    }

    importError.value = 'The CV could not be read. You can still enter details manually.'
  } finally {
    if (run === importRun) {
      importController = null
    }
  }
}

function onDragLeave(event: DragEvent): void {
  const zone = event.currentTarget as HTMLElement | null

  if (!zone?.contains(event.relatedTarget as Node | null)) {
    dragging.value = false
  }
}

async function onDrop(event: DragEvent): Promise<void> {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]

  if (file) {
    await handleCv(file)
  }
}

function removeCv(): void {
  resetImport(true)
  importStatus.value = ''
}

async function submit(): Promise<void> {
  localError.value = ''
  cancelImport()

  if (!props.board || !canWrite.value) {
    return
  }

  if (!form.name.trim()) {
    localError.value = 'Enter the applicant name.'
    return
  }

  const emailValue = form.email.trim()

  if (emailValue && !isValidEmail(emailValue)) {
    localError.value = 'Enter a valid email address.'
    return
  }

  const phoneValue = form.phone.trim()

  if (phoneValue && !isValidPhone(phoneValue)) {
    localError.value = 'Enter a phone number using digits only.'
    return
  }

  const entriesError = careerError()

  if (entriesError) {
    localError.value = entriesError
    return
  }

  submitting.value = true

  try {
    const created = await store.createApplicant(
      props.board.id,
      {
        name: form.name,
        email: emailValue,
        phone: phoneValue,
        currentRole: form.currentRole,
        education: sortEntries(form.education),
        experience: sortEntries(form.experience),
        skills: form.skills,
        stepId: stepId.value,
      },
      cvFile.value,
    )

    if (created) {
      emit('created', created)
      open.value = false
    }
  } finally {
    submitting.value = false
  }
}

watch(
  () => autoFilled.has('experience') || autoFilled.has('education'),
  (filled) => {
    if (filled) {
      careerOpen.value = true
    }
  },
)

watch([() => props.modelValue, () => props.board?.id], ([value]) => {
  if (value) {
    syncForm()
  }
})

watch(
  () => props.modelValue,
  (value) => {
    if (!value) {
      resetImport(true)
    }
  },
)

onBeforeUnmount(() => resetImport(true))
</script>

<template>
  <v-dialog v-model="open" max-width="720">
    <v-card class="orbital-dialog">
      <form @submit.prevent="submit">
        <div class="orbital-dialog__head">
          <div>
            <h2 class="panel-title">Add applicant</h2>
            <p v-if="board" class="orbital-dialog__sub">
              {{ board.name }} · {{ board.department }}
            </p>
          </div>
          <v-btn icon="mdi-close" variant="text" aria-label="Close" @click="open = false" />
        </div>

        <div class="orbital-dialog__body">
          <v-alert
            v-if="localError || store.error || storage.error"
            class="orbital-alert"
            type="error"
            density="compact"
          >
            {{ localError || store.error || storage.error }}
          </v-alert>

          <section
            class="applicant-import"
            :class="{ 'applicant-import--over': dragging }"
            @dragenter.prevent="dragging = true"
            @dragover.prevent="dragging = true"
            @dragleave.prevent="onDragLeave"
            @drop.prevent="onDrop"
          >
            <div class="applicant-import__head">
              <v-icon class="applicant-import__icon" icon="mdi-file-upload-outline" />
              <div class="applicant-import__copy">
                <p class="applicant-import__title">Start with a CV</p>
                <p class="applicant-import__hint">
                  Drop a PDF here or choose one. We fill in what we can; every field stays editable.
                </p>
              </div>
              <v-btn
                class="orbital-btn"
                color="primary"
                prepend-icon="mdi-paperclip"
                :disabled="submitting"
                @click="chooseCv"
              >
                {{ cvFile ? 'Choose another' : 'Choose PDF' }}
              </v-btn>
            </div>

            <div v-if="cvFile" class="applicant-import__file">
              <v-icon icon="mdi-file-pdf-box" />
              <span>{{ cvName }}</span>
              <v-btn icon="mdi-close" variant="text" aria-label="Remove CV" @click="removeCv" />
            </div>

            <div v-if="importing" class="applicant-import__progress">
              <div class="applicant-import__status" role="status" aria-live="polite">
                <span>{{ importStatus }}</span>
                <v-btn variant="text" size="small" @click="cancelImport()">Cancel</v-btn>
              </div>
              <v-progress-linear :model-value="importProgress" color="primary" height="3" rounded />
            </div>

            <p
              v-else-if="importStatus"
              class="applicant-import__status-text"
              role="status"
              aria-live="polite"
            >
              {{ importStatus }}
            </p>

            <v-alert v-if="importError" class="orbital-alert" type="warning" density="compact">
              {{ importError }}
            </v-alert>
          </section>

          <div class="orbital-dialog__grid">
            <v-text-field
              class="orbital-field"
              :class="{ 'orbital-field--autofilled': autoFilled.has('name') }"
              label="Full name (required)"
              placeholder="e.g. Naledi Mokoena"
              variant="outlined"
              :model-value="form.name"
              autofocus
              @update:model-value="setField('name', $event)"
            />
            <v-text-field
              class="orbital-field"
              :class="{ 'orbital-field--autofilled': autoFilled.has('currentRole') }"
              label="Current role"
              placeholder="e.g. Senior frontend engineer"
              variant="outlined"
              :model-value="form.currentRole"
              @update:model-value="setField('currentRole', $event)"
            />
            <v-text-field
              class="orbital-field"
              :class="{ 'orbital-field--autofilled': autoFilled.has('email') }"
              label="Email"
              placeholder="name@example.com"
              type="email"
              variant="outlined"
              :model-value="form.email"
              @update:model-value="setField('email', $event)"
            />
            <v-text-field
              class="orbital-field"
              :class="{ 'orbital-field--autofilled': autoFilled.has('phone') }"
              label="Phone"
              placeholder="082 123 4567"
              type="tel"
              variant="outlined"
              :model-value="form.phone"
              @update:model-value="setField('phone', $event)"
            />
            <v-select
              v-model="stepId"
              class="orbital-field"
              label="Stage"
              :items="steps"
              item-title="name"
              item-value="id"
              variant="outlined"
            />
          </div>

          <div class="applicant-career-disclosure">
            <button
              type="button"
              class="applicant-disclosure"
              :aria-expanded="careerOpen"
              aria-controls="applicant-career-panel"
              @click="careerOpen = !careerOpen"
            >
              <v-icon :icon="careerOpen ? 'mdi-chevron-down' : 'mdi-chevron-right'" />
              <span class="applicant-disclosure__title">Career history</span>
              <span class="applicant-disclosure__meta">
                Optional · Work {{ form.experience.length }} · Education
                {{ form.education.length }}
              </span>
            </button>

            <div v-show="careerOpen" id="applicant-career-panel" class="applicant-career-panel">
              <section class="applicant-section">
                <div class="career-section__head">
                  <p class="eyebrow">Work experience</p>
                  <span v-if="autoFilled.has('experience')" class="career-section__badge">
                    Filled from CV
                  </span>
                </div>
                <CareerTimeline
                  kind="experience"
                  :entries="form.experience"
                  @update:entries="setEntries('experience', $event)"
                />
              </section>

              <section class="applicant-section">
                <div class="career-section__head">
                  <p class="eyebrow">Education</p>
                  <span v-if="autoFilled.has('education')" class="career-section__badge">
                    Filled from CV
                  </span>
                </div>
                <CareerTimeline
                  kind="education"
                  :entries="form.education"
                  @update:entries="setEntries('education', $event)"
                />
              </section>
            </div>
          </div>
        </div>

        <div class="orbital-dialog__actions">
          <v-btn variant="text" @click="open = false">Cancel</v-btn>
          <v-btn
            color="primary"
            type="submit"
            :disabled="!canWrite"
            :title="readOnlyReason"
            :loading="submitting"
          >
            Add applicant
          </v-btn>
        </div>
      </form>
    </v-card>
  </v-dialog>
</template>
