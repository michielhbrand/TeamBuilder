<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import AppShell from '@/components/AppShell.vue'
import PageHeader from '@/components/PageHeader.vue'
import { useOrganizationAdminStore } from '@/stores/organization-admin'
import { useOrganizationsStore } from '@/stores/organizations'

const admin = useOrganizationAdminStore()
const organizations = useOrganizationsStore()
const router = useRouter()

const hasWork = computed(
  () => admin.pendingInvitations.length > 0 || admin.pendingTransfers.length > 0,
)

onMounted(async () => {
  admin.clearMessages()
  await admin.loadOwn()
})

function roleText(role: 'admin' | 'member'): string {
  return role === 'admin'
    ? 'Admin: can read and change all hiring data and manage members.'
    : 'Member: can read the organization, read-only.'
}

function day(value: string): string {
  return value.slice(0, 10)
}

async function accept(id: string): Promise<void> {
  const joined = await admin.accept(id)

  if (joined) {
    organizations.setActiveOrganization(joined)
    await router.replace('/overview')
  }
}

async function takeOwnership(organizationId: string): Promise<void> {
  if (await admin.acceptTransfer(organizationId)) {
    organizations.setActiveOrganization(organizationId)
    await router.replace('/overview')
  }
}
</script>

<template>
  <AppShell>
    <PageHeader narrow title="Invitations" />

    <v-alert v-if="admin.error" class="account-alert mb-6" type="error">{{ admin.error }}</v-alert>
    <v-alert v-else-if="admin.notice" class="account-alert mb-6" type="success">{{
      admin.notice
    }}</v-alert>

    <div class="account-column">
      <section
        v-if="admin.pendingTransfers.length"
        class="data-panel"
        aria-labelledby="transfers-title"
      >
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="transfers-title" class="panel-title">Ownership requests</h2>
            <p class="account-panel-hint">
              Nothing changes until you accept. The current owner becomes an admin.
            </p>
          </div>
        </div>

        <div class="data-panel-body account-form">
          <ul class="account-organization-list">
            <li
              v-for="transfer in admin.pendingTransfers"
              :key="transfer.organizationId"
              class="account-organization-row"
            >
              <span>
                <strong>{{ transfer.organizationName }}</strong>
                <span class="meta"
                  >From {{ transfer.fromEmail }} · expires {{ day(transfer.expiresAt) }}</span
                >
              </span>
              <v-btn
                color="primary"
                :loading="admin.busy"
                variant="flat"
                @click="takeOwnership(transfer.organizationId)"
              >
                Accept ownership
              </v-btn>
            </li>
          </ul>
        </div>
      </section>

      <section class="data-panel" aria-labelledby="invitations-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="invitations-title" class="panel-title">Invitations to join</h2>
            <p class="account-panel-hint">
              Only accept invitations from people you know. You can leave an organization at any
              time.
            </p>
          </div>
        </div>

        <div class="data-panel-body account-form">
          <ul v-if="admin.pendingInvitations.length" class="account-organization-list">
            <li
              v-for="invitation in admin.pendingInvitations"
              :key="invitation.id"
              class="account-organization-row"
            >
              <span>
                <strong>{{ invitation.organizationName }}</strong>
                <span class="meta">
                  Invited by {{ invitation.invitedBy ?? 'an administrator' }} · organization created
                  {{ day(invitation.organizationCreatedAt) }} · expires
                  {{ day(invitation.expiresAt) }}
                </span>
                <span class="meta">{{ roleText(invitation.role) }}</span>
              </span>
              <span class="account-actions">
                <v-btn :disabled="admin.busy" variant="text" @click="admin.decline(invitation.id)">
                  Decline
                </v-btn>
                <v-btn
                  color="primary"
                  :loading="admin.busy"
                  variant="flat"
                  @click="accept(invitation.id)"
                >
                  Accept
                </v-btn>
              </span>
            </li>
          </ul>
          <p v-else-if="!hasWork" class="account-panel-hint">You have no pending invitations.</p>

          <div v-if="organizations.hasOrganization" class="account-actions">
            <v-btn to="/overview" variant="text">Back to your workspace</v-btn>
          </div>
        </div>
      </section>
    </div>
  </AppShell>
</template>
