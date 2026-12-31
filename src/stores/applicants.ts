import { ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '@/lib/applicants-api'
import { normalizeSkills } from '@/lib/api-shared'
import { sortEntries } from '@/lib/career'
import { defaultApplicantStep, nextStep } from '@/lib/pipeline'
import { errorMessage } from '@/lib/store-errors'
import { useApplicantActivityStore } from '@/stores/applicant-activity'
import { useBoardsStore } from '@/stores/boards'
import { useOrganizationsStore } from '@/stores/organizations'
import { useStorageStore } from '@/stores/storage'
import { useUndoStore } from '@/stores/undo'
import type {
  ApplicantInput,
  Board,
  Candidate,
  CandidateStatus,
  CareerEntry,
  CareerKind,
} from '@/types/pipeline'

interface CandidateContext {
  board: Board
  candidate: Candidate
}

export type EditableCandidateField =
  'name' | 'email' | 'phone' | 'currentRole' | 'remChannel' | 'salaryBand'

export type EditableCandidateNumberField = 'noticePeriodMonths' | 'salaryExpectationCents'

type SavableCandidateField =
  EditableCandidateField | EditableCandidateNumberField | CareerKind | 'favorite'
export type PendingProfileValues = Partial<Pick<Candidate, SavableCandidateField>>

type ProfileSnapshot = Pick<
  Candidate,
  | 'name'
  | 'email'
  | 'phone'
  | 'currentRole'
  | 'remChannel'
  | 'salaryBand'
  | 'noticePeriodMonths'
  | 'salaryExpectationCents'
  | 'education'
  | 'experience'
  | 'skills'
  | 'favorite'
  | 'cvPath'
  | 'cvName'
>

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'failed'

const SAVE_DELAY_MS = 500

export const useApplicantsStore = defineStore('applicants', () => {
  const boards = useBoardsStore()
  const organizations = useOrganizationsStore()
  const error = ref<string | null>(null)
  const unsavedCandidates = ref<Record<string, boolean>>({})
  const saveStatuses = ref<Record<string, SaveStatus>>({})
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const editSnapshots = new Map<string, ProfileSnapshot>()
  const dirtyFields = new Map<string, Set<SavableCandidateField>>()

  function candidateById(id: string): Candidate | undefined {
    return candidateContext(id)?.candidate
  }

  function candidateContext(candidateId: string): CandidateContext | undefined {
    for (const board of boards.boards) {
      const candidate = board.candidates.find((item) => item.id === candidateId)

      if (candidate) {
        return { board, candidate }
      }
    }

    return undefined
  }

  function profileSnapshot(candidate: Candidate): ProfileSnapshot {
    return {
      name: candidate.name,
      email: candidate.email,
      phone: candidate.phone,
      currentRole: candidate.currentRole,
      remChannel: candidate.remChannel,
      salaryBand: candidate.salaryBand,
      noticePeriodMonths: candidate.noticePeriodMonths,
      salaryExpectationCents: candidate.salaryExpectationCents,
      education: candidate.education,
      experience: candidate.experience,
      skills: candidate.skills,
      favorite: candidate.favorite,
      cvPath: candidate.cvPath ?? null,
      cvName: candidate.cvName ?? null,
    }
  }

  function profileChanged(snapshot: ProfileSnapshot, candidate: Candidate): boolean {
    const current = profileSnapshot(candidate)
    return (Object.keys(current) as Array<keyof ProfileSnapshot>).some((key) => {
      const before = snapshot[key]
      const after = current[key]

      return Array.isArray(before) && Array.isArray(after)
        ? JSON.stringify(before) !== JSON.stringify(after)
        : before !== after
    })
  }

  function hasUnsavedChanges(candidateId: string): boolean {
    return unsavedCandidates.value[candidateId] === true
  }

  function saveStatusFor(candidateId: string): SaveStatus {
    return saveStatuses.value[candidateId] ?? 'idle'
  }

  function setSaveStatus(candidateId: string, status: SaveStatus): void {
    const next = { ...saveStatuses.value }

    if (status === 'idle') {
      delete next[candidateId]
    } else {
      next[candidateId] = status
    }

    saveStatuses.value = next
  }

  function setUnsaved(candidateId: string, unsaved: boolean): void {
    const next = { ...unsavedCandidates.value }

    if (unsaved) {
      next[candidateId] = true
    } else {
      delete next[candidateId]
    }

    unsavedCandidates.value = next
  }

  function beginCandidateEdit(candidateId: string): void {
    const context = candidateContext(candidateId)

    setSaveStatus(candidateId, 'idle')

    if (context) {
      editSnapshots.set(candidateId, profileSnapshot(context.candidate))
    } else {
      editSnapshots.delete(candidateId)
    }
  }

  function markDirty(candidateId: string, field: SavableCandidateField): void {
    const fields = dirtyFields.get(candidateId) ?? new Set<SavableCandidateField>()
    fields.add(field)
    dirtyFields.set(candidateId, fields)
  }

  function pendingProfileValues(candidateId: string): PendingProfileValues | undefined {
    const fields = dirtyFields.get(candidateId)
    const candidate = candidateById(candidateId)

    if (!fields?.size || !candidate) {
      return undefined
    }

    return Object.fromEntries(
      [...fields].map((field) => [field, candidate[field]]),
    ) as PendingProfileValues
  }

  async function createApplicant(
    boardId: string,
    input: ApplicantInput,
    cvFile?: File | null,
  ): Promise<Candidate | null> {
    error.value = null
    const organizationId = organizations.activeOrganizationId
    const board = boards.boardById(boardId)
    const defaultStep = board ? defaultApplicantStep(board) : undefined

    if (!organizationId) {
      error.value = 'Select an organization before adding an applicant.'
      return null
    }

    if (!board || !defaultStep) {
      error.value = 'Add a stage to this board before adding an applicant.'
      return null
    }

    const stepId =
      input.stepId && board.steps.some((step) => step.id === input.stepId)
        ? input.stepId
        : defaultStep.id

    try {
      const candidate = await api.createApplicant(organizationId, boardId, stepId, {
        name: input.name.trim(),
        email: input.email.trim(),
        phone: input.phone.trim(),
        currentRole: input.currentRole?.trim() ?? '',
        education: sortEntries(input.education ?? []),
        experience: sortEntries(input.experience ?? []),
        skills: input.skills ?? [],
      })
      board.candidates = [...board.candidates, candidate]

      if (cvFile) {
        await useStorageStore().uploadCv(candidate.id, cvFile)
      }

      return candidate
    } catch (caught) {
      error.value = errorMessage(caught)
      return null
    }
  }

  async function deleteApplicant(candidateId: string): Promise<boolean> {
    error.value = null
    const organizationId = organizations.activeOrganizationId
    const context = candidateContext(candidateId)

    if (!organizationId || !context) {
      return false
    }

    const cvPath = context.candidate.cvPath
    let fileRemoved = false

    try {
      clearSaveTimer(candidateId)

      if (cvPath) {
        await useStorageStore().removeCvObjects([cvPath])
        fileRemoved = true
      }

      await api.deleteApplicant(organizationId, candidateId)
      context.board.candidates = context.board.candidates.filter(
        (candidate) => candidate.id !== candidateId,
      )
      editSnapshots.delete(candidateId)
      dirtyFields.delete(candidateId)
      setUnsaved(candidateId, false)
      setSaveStatus(candidateId, 'idle')
      useApplicantActivityStore().forgetCandidate(candidateId)

      return true
    } catch (caught) {
      if (fileRemoved) {
        // The file is gone but the applicant remains: do not leave a link to a missing file.
        context.candidate.cvPath = null
        context.candidate.cvName = null
        void api
          .updateApplicant(organizationId, candidateId, { cvPath: null, cvName: null })
          .catch(() => undefined)
      }

      error.value = errorMessage(caught)
      return false
    }
  }

  function updateCandidateField(
    candidateId: string,
    field: EditableCandidateField,
    value: string,
  ): void {
    const context = candidateContext(candidateId)

    if (context) {
      context.candidate[field] = value
      markDirty(candidateId, field)
      scheduleSave(candidateId)
    }
  }

  function updateCandidateNumber(
    candidateId: string,
    field: EditableCandidateNumberField,
    value: number,
  ): void {
    const context = candidateContext(candidateId)

    if (context) {
      context.candidate[field] = value
      markDirty(candidateId, field)
      scheduleSave(candidateId)
    }
  }

  function updateCandidateEntries(
    candidateId: string,
    field: CareerKind,
    entries: CareerEntry[],
  ): void {
    const context = candidateContext(candidateId)

    if (context) {
      context.candidate[field] = sortEntries(entries)
      markDirty(candidateId, field)
      scheduleSave(candidateId)
    }
  }

  async function resyncCandidateProfile(
    candidateId: string,
    profile: {
      education: CareerEntry[]
      experience: CareerEntry[]
      skills: string[]
    },
  ): Promise<boolean> {
    const organizationId = organizations.activeOrganizationId
    const context = candidateContext(candidateId)

    if (!organizationId || !context) {
      return false
    }

    clearSaveTimer(candidateId)
    dirtyFields.delete(candidateId)
    setUnsaved(candidateId, false)
    setSaveStatus(candidateId, 'saving')

    const previous = {
      education: context.candidate.education,
      experience: context.candidate.experience,
      skills: context.candidate.skills,
    }
    const next = {
      education: sortEntries(profile.education),
      experience: sortEntries(profile.experience),
      skills: normalizeSkills(profile.skills),
    }

    context.candidate.education = next.education
    context.candidate.experience = next.experience
    context.candidate.skills = next.skills

    try {
      await api.updateApplicant(organizationId, candidateId, next)
      setSaveStatus(candidateId, 'saved')
      error.value = null
      await useApplicantActivityStore().recordEdit(candidateId)
      return true
    } catch (caught) {
      context.candidate.education = previous.education
      context.candidate.experience = previous.experience
      context.candidate.skills = previous.skills
      setSaveStatus(candidateId, 'failed')
      error.value = errorMessage(caught)
      return false
    }
  }

  function toggleFavorite(candidateId: string): void {
    const context = candidateContext(candidateId)

    if (context) {
      context.candidate.favorite = !context.candidate.favorite
      markDirty(candidateId, 'favorite')
      scheduleSave(candidateId)
    }
  }

  async function moveCandidate(candidateId: string, stepId: string): Promise<void> {
    const organizationId = organizations.activeOrganizationId
    const context = candidateContext(candidateId)

    if (
      !organizationId ||
      !context ||
      !context.board.steps.some((step) => step.id === stepId) ||
      context.candidate.stepId === stepId
    ) {
      return
    }

    error.value = null
    const previousStepId = context.candidate.stepId
    const previousStatus = context.candidate.status
    const previousStepEnteredAt = context.candidate.stepEnteredAt
    const now = new Date().toISOString()
    context.candidate.stepId = stepId
    context.candidate.status = 'active'
    context.candidate.stepEnteredAt = now

    try {
      await api.updateApplicant(organizationId, candidateId, {
        columnId: stepId,
        status: 'active',
        stepEnteredAt: now,
      })
    } catch (caught) {
      if (context.candidate.stepId === stepId) {
        context.candidate.stepId = previousStepId
      }

      if (context.candidate.status === 'active') {
        context.candidate.status = previousStatus
      }

      if (context.candidate.stepEnteredAt === now) {
        context.candidate.stepEnteredAt = previousStepEnteredAt
      }

      error.value = errorMessage(caught)
    }
  }

  async function advanceCandidate(candidateId: string): Promise<void> {
    const context = candidateContext(candidateId)

    if (!context) {
      return
    }

    const next = nextStep(context.board, context.candidate)

    if (next) {
      await moveCandidate(candidateId, next.id)
    }
  }

  async function setCandidateStatus(
    candidateId: string,
    status: CandidateStatus,
  ): Promise<boolean> {
    const organizationId = organizations.activeOrganizationId
    const context = candidateContext(candidateId)

    if (!organizationId || !context || context.candidate.status === status) {
      return false
    }

    error.value = null
    const previousStatus = context.candidate.status
    context.candidate.status = status

    try {
      await api.updateApplicant(organizationId, candidateId, { status })
      return true
    } catch (caught) {
      if (context.candidate.status === status) {
        context.candidate.status = previousStatus
      }

      error.value = errorMessage(caught)
      return false
    }
  }

  async function decideCandidate(
    candidateId: string,
    status: 'hired' | 'rejected',
  ): Promise<boolean> {
    const saved = await setCandidateStatus(candidateId, status)
    const candidate = candidateById(candidateId)

    if (saved && candidate) {
      useUndoStore().push(`${candidate.name} ${status}`, () => undoDecision(candidateId, status))
    }

    return saved
  }

  async function undoDecision(candidateId: string, status: 'hired' | 'rejected'): Promise<void> {
    const organizationId = organizations.activeOrganizationId
    const context = candidateContext(candidateId)

    if (!organizationId || !context || context.candidate.status !== status) {
      return
    }

    error.value = null
    context.candidate.status = 'active'

    try {
      const changed = await api.reopenApplicantIfStatus(organizationId, candidateId, status)

      if (!changed) {
        if (context.candidate.status === 'active') {
          context.candidate.status = status
        }

        void useBoardsStore().refresh()
      }
    } catch (caught) {
      if (context.candidate.status === 'active') {
        context.candidate.status = status
      }

      error.value = errorMessage(caught)
    }
  }

  function hireCandidate(candidateId: string): Promise<boolean> {
    return decideCandidate(candidateId, 'hired')
  }

  function rejectCandidate(candidateId: string): Promise<boolean> {
    return decideCandidate(candidateId, 'rejected')
  }

  function reopenCandidate(candidateId: string): Promise<boolean> {
    return setCandidateStatus(candidateId, 'active')
  }

  function clearSaveTimer(candidateId: string): void {
    const timer = saveTimers.get(candidateId)

    if (timer) {
      clearTimeout(timer)
      saveTimers.delete(candidateId)
    }
  }

  function scheduleSave(candidateId: string): void {
    clearSaveTimer(candidateId)
    setSaveStatus(candidateId, 'pending')
    saveTimers.set(
      candidateId,
      setTimeout(() => {
        saveTimers.delete(candidateId)
        void persistCandidate(candidateId)
      }, SAVE_DELAY_MS),
    )
  }

  async function persistCandidate(candidateId: string): Promise<boolean> {
    const organizationId = organizations.activeOrganizationId
    const candidate = candidateById(candidateId)
    const fields = dirtyFields.get(candidateId)

    if (!organizationId || !candidate) {
      return false
    }

    if (!fields?.size) {
      error.value = null
      return true
    }

    const savedFields = new Set(fields)
    const patch = Object.fromEntries(
      [...savedFields].map((field) => [field, candidate[field]]),
    ) as PendingProfileValues

    setSaveStatus(candidateId, 'saving')

    try {
      await api.updateApplicant(organizationId, candidateId, patch)
      const remaining = dirtyFields.get(candidateId)

      if (remaining) {
        savedFields.forEach((field) => {
          if (candidate[field] === patch[field]) {
            remaining.delete(field)
          }
        })

        if (!remaining.size) {
          dirtyFields.delete(candidateId)
        }
      }

      setUnsaved(candidateId, false)
      error.value = null

      if (dirtyFields.has(candidateId)) {
        scheduleSave(candidateId)
      } else {
        setSaveStatus(candidateId, 'saved')
      }

      return true
    } catch (caught) {
      setUnsaved(candidateId, true)
      setSaveStatus(candidateId, 'failed')
      error.value = errorMessage(caught)
      return false
    }
  }

  function retryCandidateSave(candidateId: string): Promise<boolean> {
    clearSaveTimer(candidateId)
    return persistCandidate(candidateId)
  }

  async function flushCandidate(candidateId: string): Promise<void> {
    clearSaveTimer(candidateId)
    const context = candidateContext(candidateId)
    const snapshot = editSnapshots.get(candidateId)
    const saved = await persistCandidate(candidateId)
    editSnapshots.delete(candidateId)

    if (!saved || !context || !snapshot || !profileChanged(snapshot, context.candidate)) {
      return
    }

    await useApplicantActivityStore().recordEdit(candidateId)
  }

  function forgetCandidate(candidateId: string): void {
    clearSaveTimer(candidateId)
    editSnapshots.delete(candidateId)
    dirtyFields.delete(candidateId)
    setUnsaved(candidateId, false)
    setSaveStatus(candidateId, 'idle')
  }

  function forgetCandidates(candidateIds: string[]): void {
    candidateIds.forEach(forgetCandidate)
  }

  function reset(): void {
    for (const timer of saveTimers.values()) {
      clearTimeout(timer)
    }

    saveTimers.clear()
    editSnapshots.clear()
    dirtyFields.clear()
    unsavedCandidates.value = {}
    saveStatuses.value = {}
    error.value = null
  }

  return {
    error,
    candidateById,
    hasUnsavedChanges,
    saveStatusFor,
    pendingProfileValues,
    createApplicant,
    deleteApplicant,
    updateCandidateField,
    updateCandidateNumber,
    updateCandidateEntries,
    resyncCandidateProfile,
    toggleFavorite,
    advanceCandidate,
    moveCandidate,
    hireCandidate,
    rejectCandidate,
    reopenCandidate,
    flushCandidate,
    retryCandidateSave,
    beginCandidateEdit,
    forgetCandidate,
    forgetCandidates,
    reset,
  }
})
