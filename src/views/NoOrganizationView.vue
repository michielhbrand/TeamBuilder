<script setup lang="ts">
import { useRouter } from 'vue-router'
import AppShell from '@/components/AppShell.vue'
import PageHeader from '@/components/PageHeader.vue'
import { useAuthStore } from '@/stores/auth'
import { useOrganizationsStore } from '@/stores/organizations'

const auth = useAuthStore()
const organizations = useOrganizationsStore()
const router = useRouter()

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
            Your account is signed in but has not been added to an organization. Ask your
            administrator to add you, then check again.
          </p>
        </div>
      </div>

      <div class="data-panel-body account-form">
        <v-alert v-if="organizations.error" density="compact" type="error">
          {{ organizations.error }}
        </v-alert>

        <div class="account-actions">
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
