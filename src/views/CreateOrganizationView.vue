<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppShell from '@/components/AppShell.vue'
import PageHeader from '@/components/PageHeader.vue'
import { useOrganizationAdminStore } from '@/stores/organization-admin'
import { useOrganizationsStore } from '@/stores/organizations'

const admin = useOrganizationAdminStore()
const organizations = useOrganizationsStore()
const router = useRouter()

const name = ref('')

onMounted(async () => {
  admin.clearMessages()
  await admin.loadOwn()
})

const rules = [
  (value: string) => value.trim().length >= 2 || 'Use at least 2 characters',
  (value: string) => value.trim().length <= 80 || 'Use at most 80 characters',
]

async function submit(): Promise<void> {
  const created = await admin.create(name.value)

  if (created) {
    organizations.setActiveOrganization(created)
    await router.replace('/overview')
  }
}
</script>

<template>
  <AppShell>
    <PageHeader narrow title="Create an organization" />

    <div class="account-column">
      <section class="data-panel" aria-labelledby="create-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="create-title" class="panel-title">Name your organization</h2>
            <p class="account-panel-hint">
              You become its owner. You can invite people, change the name, and add a logo
              afterwards.
            </p>
          </div>
        </div>

        <div class="data-panel-body account-form">
          <v-alert v-if="admin.allowance < 1" density="compact" type="info">
            Your account is not set up to create organizations. Ask your TeamBuilder administrator.
          </v-alert>
          <v-alert v-else-if="admin.error" density="compact" type="error">{{
            admin.error
          }}</v-alert>

          <form class="account-form" @submit.prevent="submit">
            <v-text-field
              v-model="name"
              :disabled="admin.allowance < 1"
              hide-details="auto"
              label="Organization name"
              maxlength="80"
              :rules="rules"
            />

            <div class="account-actions">
              <v-btn v-if="organizations.hasOrganization" to="/overview" variant="text"
                >Cancel</v-btn
              >
              <v-btn
                color="primary"
                :disabled="admin.allowance < 1 || name.trim().length < 2"
                :loading="admin.busy"
                type="submit"
                variant="flat"
              >
                Create organization
              </v-btn>
            </div>
          </form>
        </div>
      </section>
    </div>
  </AppShell>
</template>
