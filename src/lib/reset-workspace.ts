import { useApplicantActivityStore } from '@/stores/applicant-activity'
import { useApplicantsStore } from '@/stores/applicants'
import { useBoardsStore } from '@/stores/boards'
import { useFitStore } from '@/stores/fit'
import { useHistoryStore } from '@/stores/history'
import { useOrganizationsStore } from '@/stores/organizations'
import { useStorageStore } from '@/stores/storage'
import { useUndoStore } from '@/stores/undo'

export function resetDataStores(): void {
  useBoardsStore().reset()
  useApplicantsStore().reset()
  useApplicantActivityStore().reset()
  useStorageStore().reset()
  useFitStore().reset()
  useHistoryStore().reset()
  useUndoStore().reset()
}

export function resetWorkspace(): void {
  resetDataStores()
  useOrganizationsStore().reset()
}
