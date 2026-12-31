import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '@/lib/organization-admin-api'
import { OrgActionError } from '@/lib/org-errors'
import { useMfaStore } from '@/stores/mfa'
import { useOrganizationsStore } from '@/stores/organizations'
import type {
  AuditEntry,
  DeletedOrganization,
  OrganizationInvitation,
  OrganizationMember,
  PendingInvitation,
  PendingTransfer,
} from '@/types/organization'

function messageOf(caught: unknown): string {
  return caught instanceof OrgActionError
    ? caught.message
    : 'That did not work. Try again in a moment.'
}

export const useOrganizationAdminStore = defineStore('organization-admin', () => {
  const organizations = useOrganizationsStore()
  const mfa = useMfaStore()

  const members = ref<OrganizationMember[]>([])
  const invitations = ref<OrganizationInvitation[]>([])
  const audit = ref<AuditEntry[]>([])
  const auditExhausted = ref(false)
  const pendingInvitations = ref<PendingInvitation[]>([])
  const pendingTransfers = ref<PendingTransfer[]>([])
  const deleted = ref<DeletedOrganization[]>([])
  const allowance = ref(0)
  const logoUrl = ref<string | null>(null)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  // Responses that arrive after the organization changed are dropped, so one organization's list
  // can never be shown under another's name.
  let epoch = 0

  const organizationId = computed(() => organizations.activeOrganizationId)

  function clearMessages(): void {
    error.value = null
    notice.value = null
  }

  function setLogoUrl(url: string | null): void {
    if (logoUrl.value) {
      URL.revokeObjectURL(logoUrl.value)
    }

    logoUrl.value = url
  }

  async function loadLogo(): Promise<void> {
    const id = organizationId.value

    if (!id) {
      setLogoUrl(null)
      return
    }

    const url = await api.fetchLogoUrl(id).catch(() => null)

    if (id !== organizationId.value) {
      if (url) {
        URL.revokeObjectURL(url)
      }

      return
    }

    setLogoUrl(url)
  }

  async function loadOwn(): Promise<void> {
    const mine = epoch

    const [pendingList, transfers, deletedList, creation] = await Promise.all([
      api.fetchPendingInvitations().catch(() => [] as PendingInvitation[]),
      api.fetchPendingTransfers().catch(() => [] as PendingTransfer[]),
      api.fetchDeletedOrganizations().catch(() => [] as DeletedOrganization[]),
      api.fetchCreationAllowance().catch(() => 0),
    ])

    if (mine !== epoch) {
      return
    }

    pendingInvitations.value = pendingList
    pendingTransfers.value = transfers
    deleted.value = deletedList
    allowance.value = creation
  }

  async function loadOrganization(): Promise<void> {
    const id = organizationId.value
    const mine = epoch

    if (!id) {
      return
    }

    loading.value = true

    try {
      const list = await api.fetchMembers(id)
      const canManage = organizations.activeOrganization?.role !== 'member'
      const sent = canManage ? await api.fetchInvitations(id) : []

      if (mine !== epoch || id !== organizationId.value) {
        return
      }

      members.value = list
      invitations.value = sent
    } catch (caught) {
      if (mine === epoch) {
        error.value = messageOf(caught)
      }
    } finally {
      loading.value = false
    }
  }

  async function loadAudit(more = false): Promise<void> {
    const id = organizationId.value
    const mine = epoch

    if (!id) {
      return
    }

    const before = more ? (audit.value[audit.value.length - 1]?.id ?? null) : null

    try {
      const page = await api.fetchAuditLog(id, before)

      if (mine !== epoch || id !== organizationId.value) {
        return
      }

      audit.value = more ? [...audit.value, ...page] : page
      auditExhausted.value = page.length < 50
    } catch (caught) {
      if (mine === epoch) {
        error.value = messageOf(caught)
      }
    }
  }

  // Runs one action. `sensitive` actions ask for a fresh authenticator code first, then everything
  // reloads from the database so the screen shows what is true, not what was expected.
  async function run(
    action: () => Promise<void>,
    options: { sensitive?: boolean; success?: string; reload?: boolean } = {},
  ): Promise<boolean> {
    if (busy.value) {
      return false
    }

    clearMessages()

    if (options.sensitive && !(await mfa.ensureFreshConfirmation())) {
      return false
    }

    busy.value = true

    try {
      await action()
    } catch (caught) {
      if (caught instanceof OrgActionError && caught.stepUp) {
        // The server wants a newer confirmation than the screen thought it needed. Ask once and retry.
        busy.value = false

        if (await mfa.ensureFreshConfirmation()) {
          return run(action, { ...options, sensitive: false })
        }

        error.value = 'Confirm with your authenticator to continue.'
        return false
      }

      error.value = messageOf(caught)
      busy.value = false
      return false
    }

    busy.value = false

    if (options.success) {
      notice.value = options.success
    }

    if (options.reload !== false) {
      await Promise.all([loadOrganization(), loadOwn()])
    }

    return true
  }

  function currentId(): string | null {
    return organizationId.value
  }

  async function invite(email: string, role: 'admin' | 'member'): Promise<boolean> {
    const id = currentId()

    return id
      ? run(() => api.sendInvitation(id, email, role), {
          sensitive: role === 'admin',
          success: 'The invitation was sent.',
        })
      : false
  }

  async function revoke(invitationId: string): Promise<boolean> {
    return run(() => api.revokeInvitation(invitationId), {
      success: 'The invitation was withdrawn.',
    })
  }

  async function resend(item: OrganizationInvitation): Promise<boolean> {
    return invite(item.email, item.role)
  }

  async function setRole(userId: string, role: 'admin' | 'member'): Promise<boolean> {
    const id = currentId()

    return id
      ? run(() => api.changeMemberRole(id, userId, role), {
          sensitive: true,
          success: 'The role was changed.',
        })
      : false
  }

  async function remove(userId: string, wasAdmin: boolean): Promise<boolean> {
    const id = currentId()

    return id
      ? run(() => api.removeMember(id, userId), {
          sensitive: wasAdmin,
          success: 'The member was removed.',
        })
      : false
  }

  async function leave(): Promise<boolean> {
    const id = currentId()

    if (!id) {
      return false
    }

    const left = await run(() => api.leaveOrganization(id), { reload: false })

    if (left) {
      await organizations.refresh()
    }

    return left
  }

  async function rename(name: string): Promise<boolean> {
    const id = currentId()

    if (!id) {
      return false
    }

    const renamed = await run(() => api.renameOrganization(id, name), {
      sensitive: true,
      success: 'The organization was renamed.',
      reload: false,
    })

    if (renamed) {
      await organizations.refresh()
    }

    return renamed
  }

  async function requestTransfer(userId: string): Promise<boolean> {
    const id = currentId()

    return id
      ? run(
          async () => {
            await api.requestOwnershipTransfer(id, userId)
          },
          {
            sensitive: true,
            success: 'The transfer request was sent. Nothing changes until they accept.',
          },
        )
      : false
  }

  async function acceptTransfer(transferOrganizationId: string): Promise<boolean> {
    const accepted = await run(() => api.acceptOwnershipTransfer(transferOrganizationId), {
      sensitive: true,
      success: 'You are now the owner.',
      reload: false,
    })

    if (accepted) {
      await organizations.refresh()
      await Promise.all([loadOrganization(), loadOwn()])
    }

    return accepted
  }

  async function cancelTransfer(transferOrganizationId: string): Promise<boolean> {
    return run(() => api.cancelOwnershipTransfer(transferOrganizationId), {
      success: 'The transfer was cancelled.',
    })
  }

  async function accept(invitationId: string): Promise<string | null> {
    let joined: string | null = null

    const ok = await run(
      async () => {
        joined = await api.acceptInvitation(invitationId)
      },
      { reload: false },
    )

    if (!ok) {
      return null
    }

    await organizations.refresh()
    await loadOwn()

    return joined
  }

  async function decline(invitationId: string): Promise<boolean> {
    return run(() => api.declineInvitation(invitationId), {
      success: 'The invitation was declined.',
    })
  }

  async function deleteActive(confirmName: string): Promise<boolean> {
    const id = currentId()

    if (!id) {
      return false
    }

    const removed = await run(
      async () => {
        await api.deleteOrganization(id, confirmName)
      },
      { sensitive: true, reload: false },
    )

    if (removed) {
      await organizations.refresh()
      await loadOwn()
    }

    return removed
  }

  async function restore(id: string): Promise<boolean> {
    const restored = await run(() => api.restoreOrganization(id), {
      sensitive: true,
      success: 'The organization was restored.',
      reload: false,
    })

    if (restored) {
      await organizations.refresh()
      await loadOwn()
    }

    return restored
  }

  async function create(name: string): Promise<string | null> {
    let created: string | null = null

    const ok = await run(
      async () => {
        created = await api.createOrganization(name)
      },
      { sensitive: true, reload: false },
    )

    if (!ok || !created) {
      return null
    }

    await organizations.refresh()
    await loadOwn()

    return created
  }

  function reset(): void {
    epoch += 1
    setLogoUrl(null)
    members.value = []
    invitations.value = []
    audit.value = []
    auditExhausted.value = false
    pendingInvitations.value = []
    pendingTransfers.value = []
    deleted.value = []
    allowance.value = 0
    loading.value = false
    busy.value = false
    error.value = null
    notice.value = null
  }

  return {
    members,
    invitations,
    audit,
    auditExhausted,
    pendingInvitations,
    pendingTransfers,
    deleted,
    allowance,
    logoUrl,
    loading,
    busy,
    error,
    notice,
    clearMessages,
    loadLogo,
    setLogoUrl,
    loadOwn,
    loadOrganization,
    loadAudit,
    invite,
    revoke,
    resend,
    setRole,
    remove,
    leave,
    rename,
    requestTransfer,
    acceptTransfer,
    cancelTransfer,
    accept,
    decline,
    deleteActive,
    restore,
    create,
    reset,
  }
})
