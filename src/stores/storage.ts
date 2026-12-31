import { ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '@/lib/storage-api'
import { updateApplicant } from '@/lib/applicants-api'
import { errorMessage } from '@/lib/store-errors'
import { useApplicantsStore } from '@/stores/applicants'
import { useBoardsStore } from '@/stores/boards'
import { useOrganizationsStore } from '@/stores/organizations'

export const useStorageStore = defineStore('storage', () => {
  const boards = useBoardsStore()
  const applicants = useApplicantsStore()
  const organizations = useOrganizationsStore()
  const error = ref<string | null>(null)

  // These run BEFORE the applicant or board row is deleted. Storage permission is looked up through that
  // row, so once it is gone a delete is silently refused and the personal data would stay in the bucket
  // forever. A failure here aborts the deletion; removing a file that is already gone is not an error,
  // so a retry is safe.
  async function removeCvObjects(paths: string[]): Promise<void> {
    for (const path of paths) {
      await api.deleteApplicantCv(path)
    }
  }

  async function removeJobSpecObject(path: string | null): Promise<void> {
    if (path) {
      await api.deleteBoardJobSpec(path)
    }
  }

  async function uploadCv(candidateId: string, file: File): Promise<boolean> {
    error.value = null
    const organizationId = organizations.activeOrganizationId
    const candidate = applicants.candidateById(candidateId)

    if (!organizationId || !candidate) {
      return false
    }

    try {
      const previousPath = candidate.cvPath ?? null
      const uploaded = await api.uploadApplicantCv(candidateId, file)

      if (previousPath && previousPath !== uploaded.path) {
        // The applicant still exists, so a failed clean-up of the replaced file is not worth failing the
        // upload for (the new file has the same path in practice, so this rarely runs at all).
        await removeCvObjects([previousPath]).catch(() => undefined)
      }

      candidate.cvPath = uploaded.path
      candidate.cvName = uploaded.name
      await updateApplicant(organizationId, candidateId, {
        cvPath: uploaded.path,
        cvName: uploaded.name,
      })
      return true
    } catch (caught) {
      error.value = errorMessage(caught)
      return false
    }
  }

  async function removeCv(candidateId: string): Promise<boolean> {
    error.value = null
    const organizationId = organizations.activeOrganizationId
    const candidate = applicants.candidateById(candidateId)
    const path = candidate?.cvPath

    if (!organizationId || !candidate || !path) {
      return false
    }

    try {
      await api.deleteApplicantCv(path)
      candidate.cvPath = null
      candidate.cvName = null
      await updateApplicant(organizationId, candidateId, { cvPath: null, cvName: null })
      return true
    } catch (caught) {
      error.value = errorMessage(caught)
      return false
    }
  }

  async function cvSignedUrl(path: string): Promise<string | undefined> {
    error.value = null

    try {
      return await api.createApplicantCvUrl(path)
    } catch (caught) {
      error.value = errorMessage(caught)
      return undefined
    }
  }

  async function cvBlob(path: string): Promise<Blob | undefined> {
    error.value = null

    try {
      return await api.downloadApplicantCv(path)
    } catch (caught) {
      error.value = errorMessage(caught)
      return undefined
    }
  }

  async function uploadJobSpec(boardId: string, file: File): Promise<boolean> {
    error.value = null
    const organizationId = organizations.activeOrganizationId
    const board = boards.boardById(boardId)

    if (!organizationId || !board) {
      return false
    }

    try {
      const uploaded = await api.uploadBoardJobSpec(boardId, file)
      await api.updateBoardJobSpec(organizationId, boardId, uploaded.path, uploaded.name)
      board.jobSpecPath = uploaded.path
      board.jobSpecName = uploaded.name
      return true
    } catch (caught) {
      error.value = errorMessage(caught)
      return false
    }
  }

  async function removeJobSpec(boardId: string): Promise<boolean> {
    error.value = null
    const organizationId = organizations.activeOrganizationId
    const board = boards.boardById(boardId)
    const path = board?.jobSpecPath

    if (!organizationId || !board || !path) {
      return false
    }

    try {
      await api.deleteBoardJobSpec(path)
      await api.updateBoardJobSpec(organizationId, boardId, null, null)
      board.jobSpecPath = null
      board.jobSpecName = null
      return true
    } catch (caught) {
      error.value = errorMessage(caught)
      return false
    }
  }

  async function jobSpecSignedUrl(path: string): Promise<string | undefined> {
    error.value = null

    try {
      return await api.createBoardJobSpecUrl(path)
    } catch (caught) {
      error.value = errorMessage(caught)
      return undefined
    }
  }

  async function jobSpecBlob(path: string): Promise<Blob | undefined> {
    error.value = null

    try {
      return await api.downloadBoardJobSpec(path)
    } catch (caught) {
      error.value = errorMessage(caught)
      return undefined
    }
  }

  function reset(): void {
    error.value = null
  }

  return {
    error,
    removeCvObjects,
    removeJobSpecObject,
    uploadCv,
    removeCv,
    cvSignedUrl,
    cvBlob,
    uploadJobSpec,
    removeJobSpec,
    jobSpecSignedUrl,
    jobSpecBlob,
    reset,
  }
})
