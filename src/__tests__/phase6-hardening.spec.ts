import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const calls = vi.hoisted(() => ({
  signed: [] as Array<{ bucket: string; path: string; seconds: number }>,
  filters: [] as Array<[string, unknown]>,
  updated: [] as unknown[],
  deleteDatabase: vi.fn<(name: string) => unknown>(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: (path: string, seconds: number) => {
          calls.signed.push({ bucket, path, seconds })
          return Promise.resolve({
            data: { signedUrl: 'https://example.test/signed' },
            error: null,
          })
        },
      }),
    },
    from: () => ({
      update: (values: unknown) => {
        calls.updated.push(values)
        const chain = {
          eq: (column: string, value: unknown) => {
            calls.filters.push([column, value])
            return column === 'id' ? Promise.resolve({ error: null }) : chain
          },
        }
        return chain
      },
    }),
  },
}))

import { clearOcrCache } from '@/lib/pdf-text'
import {
  SIGNED_URL_SECONDS,
  createApplicantCvUrl,
  createBoardJobSpecUrl,
  updateBoardJobSpec,
} from '@/lib/storage-api'
import { resetDataStores } from '@/lib/reset-workspace'
import { useOrganizationsStore } from '@/stores/organizations'

beforeEach(() => {
  setActivePinia(createPinia())
  calls.signed.length = 0
  calls.filters.length = 0
  calls.updated.length = 0
  calls.deleteDatabase.mockReset()
})

describe('signed URLs', () => {
  it('live for two minutes, for both documents, and are created on every request', async () => {
    await createApplicantCvUrl('a1/cv.pdf')
    await createApplicantCvUrl('a1/cv.pdf')
    await createBoardJobSpecUrl('b1/job-spec.pdf')

    expect(SIGNED_URL_SECONDS).toBe(120)
    expect(calls.signed.map((item) => item.seconds)).toEqual([120, 120, 120])
    expect(calls.signed).toHaveLength(3)
  })
})

describe('updateBoardJobSpec', () => {
  it('only touches a board of the organization it was called for', async () => {
    useOrganizationsStore().memberships = [{ id: 'org-1', name: 'Acme', role: 'admin' }]
    useOrganizationsStore().activeOrganizationId = 'org-1'

    await updateBoardJobSpec('org-1', 'b1', 'b1/job-spec.pdf', 'Role.pdf')

    expect(calls.filters).toEqual([
      ['organization_id', 'org-1'],
      ['id', 'b1'],
    ])
    expect(calls.updated).toEqual([{ job_spec_path: 'b1/job-spec.pdf', job_spec_name: 'Role.pdf' }])
  })

  it('is refused for a member before any request is made', async () => {
    useOrganizationsStore().memberships = [{ id: 'org-1', name: 'Acme', role: 'member' }]
    useOrganizationsStore().activeOrganizationId = 'org-1'

    await expect(updateBoardJobSpec('org-1', 'b1', null, null)).rejects.toThrow('read-only')
    expect(calls.updated).toHaveLength(0)
  })
})

describe('OCR cache', () => {
  it('is deleted, and the delete never hangs or throws when the browser blocks it', async () => {
    const request: Record<string, (() => void) | undefined> = {}
    vi.stubGlobal('indexedDB', {
      deleteDatabase: (name: string) => {
        calls.deleteDatabase(name)
        queueMicrotask(() => request.onblocked?.())
        return request
      },
    })

    await expect(clearOcrCache()).resolves.toBeUndefined()
    expect(calls.deleteDatabase).toHaveBeenCalledWith('teambuilder-ocr')
    vi.unstubAllGlobals()
  })

  it('does nothing where there is no IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined)

    await expect(clearOcrCache()).resolves.toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('is cleared whenever the workspace data is reset (sign-out and organization switch)', () => {
    const request: Record<string, (() => void) | undefined> = {}
    vi.stubGlobal('indexedDB', {
      deleteDatabase: (name: string) => {
        calls.deleteDatabase(name)
        return request
      },
    })

    resetDataStores()

    expect(calls.deleteDatabase).toHaveBeenCalledWith('teambuilder-ocr')
    vi.unstubAllGlobals()
  })
})
