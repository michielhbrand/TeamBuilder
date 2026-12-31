import { ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '@/lib/activity-api'
import { errorMessage } from '@/lib/store-errors'
import { useApplicantsStore } from '@/stores/applicants'
import { useAuthStore } from '@/stores/auth'
import { useOrganizationsStore } from '@/stores/organizations'
import type { ApplicantEvent, ApplicantNote } from '@/types/pipeline'

export const useApplicantActivityStore = defineStore('applicant-activity', () => {
  const applicants = useApplicantsStore()
  const auth = useAuthStore()
  const organizations = useOrganizationsStore()
  const error = ref<string | null>(null)
  const applicantEvents = ref<Record<string, ApplicantEvent[]>>({})
  const applicantEventsLoading = ref<Record<string, boolean>>({})
  const applicantNotes = ref<Record<string, ApplicantNote[]>>({})
  const applicantNotesLoading = ref<Record<string, boolean>>({})
  const recent = ref<ApplicantEvent[]>([])
  const recentError = ref<string | null>(null)
  const recentLoaded = ref(false)

  function eventsFor(candidateId: string): ApplicantEvent[] {
    return applicantEvents.value[candidateId] ?? []
  }

  function eventsLoadingFor(candidateId: string): boolean {
    return Boolean(applicantEventsLoading.value[candidateId])
  }

  function setEventsLoading(candidateId: string, value: boolean): void {
    applicantEventsLoading.value = { ...applicantEventsLoading.value, [candidateId]: value }
  }

  function notesFor(candidateId: string): ApplicantNote[] {
    return applicantNotes.value[candidateId] ?? []
  }

  function notesLoadingFor(candidateId: string): boolean {
    return Boolean(applicantNotesLoading.value[candidateId])
  }

  function setNotesLoading(candidateId: string, value: boolean): void {
    applicantNotesLoading.value = { ...applicantNotesLoading.value, [candidateId]: value }
  }

  function forgetCandidate(candidateId: string): void {
    if (applicantNotes.value[candidateId]) {
      const next = { ...applicantNotes.value }
      delete next[candidateId]
      applicantNotes.value = next
    }

    if (applicantNotesLoading.value[candidateId]) {
      const next = { ...applicantNotesLoading.value }
      delete next[candidateId]
      applicantNotesLoading.value = next
    }

    if (applicantEvents.value[candidateId]) {
      const next = { ...applicantEvents.value }
      delete next[candidateId]
      applicantEvents.value = next
    }

    if (applicantEventsLoading.value[candidateId]) {
      const next = { ...applicantEventsLoading.value }
      delete next[candidateId]
      applicantEventsLoading.value = next
    }
  }

  function forgetCandidates(candidateIds: string[]): void {
    candidateIds.forEach(forgetCandidate)
  }

  async function loadEvents(candidateId: string): Promise<void> {
    const organizationId = organizations.activeOrganizationId
    const candidate = applicants.candidateById(candidateId)

    if (!organizationId || !candidate) {
      return
    }

    setEventsLoading(candidateId, true)

    try {
      const events = await api.fetchApplicantEvents(organizationId, candidate.boardId, candidateId)

      if (organizations.activeOrganizationId === organizationId) {
        applicantEvents.value = { ...applicantEvents.value, [candidateId]: events }
      }
    } catch (caught) {
      if (organizations.activeOrganizationId === organizationId) {
        error.value = errorMessage(caught)
      }
    } finally {
      if (organizations.activeOrganizationId === organizationId) {
        setEventsLoading(candidateId, false)
      }
    }
  }

  async function loadNotes(candidateId: string): Promise<void> {
    const organizationId = organizations.activeOrganizationId
    const candidate = applicants.candidateById(candidateId)

    if (!organizationId || !candidate) {
      return
    }

    setNotesLoading(candidateId, true)

    try {
      const notes = await api.fetchApplicantNotes(organizationId, candidate.boardId, candidateId)

      if (organizations.activeOrganizationId === organizationId) {
        applicantNotes.value = { ...applicantNotes.value, [candidateId]: notes }
      }
    } catch (caught) {
      if (organizations.activeOrganizationId === organizationId) {
        error.value = errorMessage(caught)
      }
    } finally {
      if (organizations.activeOrganizationId === organizationId) {
        setNotesLoading(candidateId, false)
      }
    }
  }

  async function loadRecent(limit = 30): Promise<void> {
    const organizationId = organizations.activeOrganizationId

    if (!organizationId) {
      recent.value = []
      recentLoaded.value = true
      return
    }

    try {
      const events = await api.fetchRecentEvents(organizationId, limit)

      if (organizations.activeOrganizationId === organizationId) {
        recent.value = events
        recentError.value = null
        recentLoaded.value = true
      }
    } catch (caught) {
      if (organizations.activeOrganizationId === organizationId) {
        recentError.value = errorMessage(caught)
      }
    }
  }

  async function addNote(candidateId: string, body: string): Promise<boolean> {
    error.value = null
    const organizationId = organizations.activeOrganizationId
    const candidate = applicants.candidateById(candidateId)
    const trimmed = body.trim()

    if (!organizationId || !candidate || !trimmed) {
      return false
    }

    try {
      const note = await api.createApplicantNote(organizationId, {
        boardId: candidate.boardId,
        applicantId: candidateId,
        authorName: auth.actorName,
        body: trimmed,
      })

      applicantNotes.value = {
        ...applicantNotes.value,
        [candidateId]: [note, ...notesFor(candidateId)],
      }
      return true
    } catch (caught) {
      error.value = errorMessage(caught)
      return false
    }
  }

  async function recordEdit(candidateId: string): Promise<void> {
    try {
      await api.recordApplicantEditEvent(candidateId)
      await loadEvents(candidateId)
    } catch (caught) {
      error.value = errorMessage(caught)
    }
  }

  function reset(): void {
    applicantEvents.value = {}
    applicantEventsLoading.value = {}
    applicantNotes.value = {}
    applicantNotesLoading.value = {}
    recent.value = []
    recentError.value = null
    recentLoaded.value = false
    error.value = null
  }

  return {
    error,
    recent,
    recentError,
    recentLoaded,
    eventsFor,
    eventsLoadingFor,
    notesFor,
    notesLoadingFor,
    loadEvents,
    loadNotes,
    loadRecent,
    addNote,
    recordEdit,
    forgetCandidate,
    forgetCandidates,
    reset,
  }
})
