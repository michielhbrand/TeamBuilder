<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppShell from '@/components/AppShell.vue'
import PageHeader from '@/components/PageHeader.vue'
import { fetchLogoUrl } from '@/lib/organization-admin-api'
import { useOrganizationAdminStore } from '@/stores/organization-admin'
import { useOrganizationsStore } from '@/stores/organizations'
import { useMfaStore } from '@/stores/mfa'

const admin = useOrganizationAdminStore()
const organizations = useOrganizationsStore()
const mfa = useMfaStore()

const active = computed(() => organizations.activeOrganization)
const isOwner = computed(() => active.value?.role === 'owner')
const canManage = computed(() => active.value?.role === 'owner' || active.value?.role === 'admin')

const name = ref(active.value?.name ?? '')
const transferTarget = ref<string | null>(null)
const confirmName = ref('')
const deleteOpen = ref(false)
const logoUrl = ref<string | null>(null)
const logoBusy = ref(false)
const logoError = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

const renameDirty = computed(
  () => name.value.trim() !== (active.value?.name ?? '') && name.value.trim().length >= 2,
)
const admins = computed(() =>
  admin.members
    .filter((member) => member.role === 'admin')
    .map((member) => ({
      title: member.name || member.email || 'Admin',
      value: member.userId,
    })),
)
const deleteReady = computed(
  () =>
    confirmName.value.trim().toLowerCase() === (active.value?.name ?? '').trim().toLowerCase() &&
    confirmName.value.trim() !== '',
)

watch(
  () => active.value?.name,
  (value) => {
    name.value = value ?? ''
  },
)

async function loadLogo(): Promise<void> {
  logoUrl.value = active.value ? await fetchLogoUrl(active.value.id) : null
}

onMounted(async () => {
  admin.clearMessages()
  await Promise.all([
    admin.loadOrganization(),
    admin.loadOwn(),
    canManage.value ? admin.loadAudit() : Promise.resolve(),
  ])
  await loadLogo()
})

watch(
  () => active.value?.id,
  () => void loadLogo(),
)

function day(value: string): string {
  return value.slice(0, 10)
}

function describe(action: string): string {
  return action.replace(/_/g, ' ')
}

async function rename(): Promise<void> {
  if (renameDirty.value) {
    await admin.rename(name.value.trim())
  }
}

async function transfer(): Promise<void> {
  if (transferTarget.value && (await admin.requestTransfer(transferTarget.value))) {
    transferTarget.value = null
  }
}

async function confirmDelete(): Promise<void> {
  const typed = confirmName.value

  deleteOpen.value = false
  confirmName.value = ''
  await admin.deleteActive(typed)
}

function chooseLogo(): void {
  logoError.value = ''
  fileInput.value?.click()
}

async function onLogoPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]

  input.value = ''

  if (!file || !active.value) {
    return
  }

  if (file.size > 100 * 1024) {
    logoError.value = 'The logo must be smaller than 100 KB.'
    return
  }

  if (!(await mfa.ensureFreshConfirmation())) {
    return
  }

  logoBusy.value = true
  logoError.value = ''

  try {
    const { changeLogo } = await import('@/lib/organization-admin-api')

    await changeLogo(active.value.id, await file.text())
    await loadLogo()
  } catch (caught) {
    logoError.value = caught instanceof Error ? caught.message : 'The logo could not be saved.'
  } finally {
    logoBusy.value = false
  }
}

async function removeLogo(): Promise<void> {
  if (!active.value || !(await mfa.ensureFreshConfirmation())) {
    return
  }

  logoBusy.value = true
  logoError.value = ''

  try {
    const { changeLogo } = await import('@/lib/organization-admin-api')

    await changeLogo(active.value.id, null)
    logoUrl.value = null
  } catch (caught) {
    logoError.value = caught instanceof Error ? caught.message : 'The logo could not be removed.'
  } finally {
    logoBusy.value = false
  }
}
</script>

<template>
  <AppShell>
    <PageHeader title="Organization" />

    <v-alert v-if="admin.error" class="mb-6" type="error">{{ admin.error }}</v-alert>
    <v-alert v-else-if="admin.notice" class="mb-6" type="success">{{ admin.notice }}</v-alert>

    <div v-if="active" class="account-column">
      <section class="data-panel" aria-labelledby="details-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="details-title" class="panel-title">Name and logo</h2>
            <p class="account-panel-hint">
              <template v-if="isOwner"
                >Only the owner can rename the organization or change its logo.</template
              >
              <template v-else>Only the owner can change these details.</template>
            </p>
          </div>
        </div>

        <form class="data-panel-body account-form" @submit.prevent="rename">
          <v-text-field
            v-model="name"
            :disabled="!isOwner"
            hide-details="auto"
            label="Organization name"
            maxlength="80"
          />
          <div v-if="isOwner" class="account-actions">
            <v-btn
              color="primary"
              :disabled="!renameDirty"
              :loading="admin.busy"
              type="submit"
              variant="flat"
            >
              Save name
            </v-btn>
          </div>

          <div class="account-row">
            <span class="user-avatar account-avatar">
              <img
                v-if="logoUrl"
                :alt="`${active.name} logo`"
                height="40"
                :src="logoUrl"
                width="40"
              />
              <template v-else>{{ active.name.slice(0, 2).toUpperCase() }}</template>
            </span>
            <div class="account-signed">
              <strong>Logo</strong>
              <span>An SVG file up to 100 KB. Scripts and links are removed or refused.</span>
            </div>
            <span v-if="isOwner" class="account-actions">
              <input
                ref="fileInput"
                accept="image/svg+xml,.svg"
                class="sr-only"
                tabindex="-1"
                type="file"
                @change="onLogoPicked"
              />
              <v-btn :loading="logoBusy" variant="outlined" @click="chooseLogo">Upload logo</v-btn>
              <v-btn v-if="logoUrl" :disabled="logoBusy" variant="text" @click="removeLogo"
                >Remove</v-btn
              >
            </span>
          </div>
          <v-alert v-if="logoError" density="compact" type="error">{{ logoError }}</v-alert>
        </form>
      </section>

      <section v-if="isOwner" class="data-panel" aria-labelledby="transfer-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="transfer-title" class="panel-title">Transfer ownership</h2>
            <p class="account-panel-hint">
              Choose one of your admins. They must have an authenticator and accept within 7 days.
              You become an admin when they accept.
            </p>
          </div>
        </div>

        <form class="data-panel-body account-form" @submit.prevent="transfer">
          <v-select
            v-model="transferTarget"
            :disabled="!admins.length"
            hide-details
            :items="admins"
            :label="admins.length ? 'New owner' : 'Make someone an admin first'"
          />
          <div class="account-actions">
            <v-btn
              color="primary"
              :disabled="!transferTarget"
              :loading="admin.busy"
              type="submit"
              variant="flat"
            >
              Ask them to take over
            </v-btn>
          </div>
        </form>
      </section>

      <section v-if="canManage" class="data-panel" aria-labelledby="audit-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="audit-title" class="panel-title">Recent changes</h2>
            <p class="account-panel-hint">
              Who joined, left, or changed access. This list cannot be edited.
            </p>
          </div>
        </div>

        <div class="data-panel-body account-form">
          <ul v-if="admin.audit.length" class="account-organization-list">
            <li v-for="entry in admin.audit" :key="entry.id" class="account-organization-row">
              <span>
                <strong>{{ describe(entry.action) }}</strong>
                <span class="meta">
                  {{ day(entry.createdAt) }} · {{ entry.actorEmail ?? entry.actorRole }}
                  <template v-if="entry.targetEmail"> · {{ entry.targetEmail }}</template>
                </span>
              </span>
            </li>
          </ul>
          <p v-else class="account-panel-hint">Nothing to show yet.</p>
          <div v-if="admin.audit.length && !admin.auditExhausted" class="account-actions">
            <v-btn variant="text" @click="admin.loadAudit(true)">Show older changes</v-btn>
          </div>
        </div>
      </section>

      <section v-if="isOwner" class="data-panel" aria-labelledby="danger-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="danger-title" class="panel-title">Delete this organization</h2>
            <p class="account-panel-hint">
              Everyone loses access at once. You have 7 days to restore it; after that every board,
              applicant, CV, and note is permanently deleted.
            </p>
          </div>
        </div>

        <div class="data-panel-body account-actions">
          <v-btn color="error" variant="outlined" @click="deleteOpen = true"
            >Delete organization</v-btn
          >
        </div>
      </section>
    </div>

    <v-dialog v-model="deleteOpen" max-width="460">
      <v-card class="orbital-dialog">
        <div class="orbital-dialog__head">
          <div>
            <p class="eyebrow">Delete</p>
            <h2 class="panel-title">Type the name to confirm</h2>
          </div>
        </div>
        <form class="orbital-dialog__body account-form" @submit.prevent="confirmDelete">
          <p class="account-panel-hint">
            Type <strong>{{ active?.name }}</strong> to delete it. You will be asked for an
            authenticator code.
          </p>
          <v-text-field
            v-model="confirmName"
            autocomplete="off"
            hide-details
            label="Organization name"
          />
          <div class="account-actions">
            <v-btn variant="text" @click="deleteOpen = false">Cancel</v-btn>
            <v-btn color="error" :disabled="!deleteReady" type="submit" variant="flat"
              >Delete</v-btn
            >
          </div>
        </form>
      </v-card>
    </v-dialog>
  </AppShell>
</template>
