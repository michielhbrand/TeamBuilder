<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import AppShell from '@/components/AppShell.vue'
import PageHeader from '@/components/PageHeader.vue'
import { useAuthStore } from '@/stores/auth'
import { useOrganizationAdminStore } from '@/stores/organization-admin'
import { useOrganizationsStore } from '@/stores/organizations'

const auth = useAuthStore()
const admin = useOrganizationAdminStore()
const organizations = useOrganizationsStore()
const router = useRouter()

onMounted(() => {
  void admin.loadOwn()
})

async function checkAgain(): Promise<void> {
  await organizations.refresh()

  if (organizations.activeOrganizationId) {
    await router.replace('/overview')
  }
}

async function signOut(): Promise<void> {
  await auth.signOut()
  await router.replace('/')
}
</script>

<template>
  <AppShell>
    <PageHeader title="Organization" />

    <section class="data-panel" aria-labelledby="no-organization-title">
      <div class="data-panel-head">
        <div>
          <h2 id="no-organization-title" class="panel-title">No organization yet</h2>
          <p class="account-panel-hint">
            Your account is signed in but has not been added to an organization. Accept an
            invitation or ask an administrator to invite you, then check again.
          </p>
        </div>
      </div>

      <div class="data-panel-body account-form">
        <v-alert v-if="organizations.error" density="compact" type="error">
          {{ organizations.error }}
        </v-alert>

        <v-alert v-if="admin.pendingInvitations.length" density="compact" type="info">
          You have {{ admin.pendingInvitations.length }}
          {{ admin.pendingInvitations.length === 1 ? 'invitation' : 'invitations' }} waiting.
        </v-alert>

        <div class="account-actions">
          <v-btn
            v-if="admin.pendingInvitations.length || admin.pendingTransfers.length"
            color="primary"
            to="/invitations"
            variant="flat"
          >
            Review invitations
          </v-btn>
          <v-btn v-if="admin.allowance > 0" to="/create-organization" variant="outlined">
            Create an organization
          </v-btn>
          <v-btn
            color="primary"
            :loading="organizations.loading"
            variant="flat"
            @click="checkAgain"
          >
            Check again
          </v-btn>
          <v-btn :loading="auth.loading" variant="text" @click="signOut">Sign out</v-btn>
        </div>
      </div>
    </section>
  </AppShell>
</template>
