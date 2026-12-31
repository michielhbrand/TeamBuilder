<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppShell from '@/components/AppShell.vue'
import OrganizationLogo from '@/components/OrganizationLogo.vue'
import PageHeader from '@/components/PageHeader.vue'
import { formatEventTime, formatRelativeTime } from '@/lib/applicant-events'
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
const logoBusy = ref(false)
const logoError = ref('')
const logoOver = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const auditPage = ref(0)
const auditLoading = ref(false)

const AUDIT_PAGE_SIZE = 8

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

const auditEntries = computed(() =>
  admin.audit.slice(auditPage.value * AUDIT_PAGE_SIZE, (auditPage.value + 1) * AUDIT_PAGE_SIZE),
)
const auditFrom = computed(() => (admin.audit.length ? auditPage.value * AUDIT_PAGE_SIZE + 1 : 0))
const auditTo = computed(() => auditPage.value * AUDIT_PAGE_SIZE + auditEntries.value.length)
const auditHasPrevious = computed(() => auditPage.value > 0)
const auditHasNext = computed(
  () => (auditPage.value + 1) * AUDIT_PAGE_SIZE < admin.audit.length || !admin.auditExhausted,
)

watch(
  () => active.value?.name,
  (value) => {
    name.value = value ?? ''
  },
)

onMounted(async () => {
  admin.clearMessages()
  await Promise.all([
    admin.loadOrganization(),
    admin.loadOwn(),
    canManage.value ? admin.loadAudit() : Promise.resolve(),
    admin.loadLogo(),
  ])
})

watch(
  () => active.value?.id,
  () => {
    auditPage.value = 0
  },
)

function describe(action: string): string {
  const text = action.replace(/_/g, ' ')

  return text.charAt(0).toUpperCase() + text.slice(1)
}

async function nextAuditPage(): Promise<void> {
  const next = auditPage.value + 1

  if (next * AUDIT_PAGE_SIZE >= admin.audit.length && !admin.auditExhausted) {
    auditLoading.value = true
    await admin.loadAudit(true)
    auditLoading.value = false
  }

  if (next * AUDIT_PAGE_SIZE < admin.audit.length) {
    auditPage.value = next
  }
}

function previousAuditPage(): void {
  auditPage.value = Math.max(0, auditPage.value - 1)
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
  await saveLogoFile(file)
}

async function onLogoDropped(event: DragEvent): Promise<void> {
  logoOver.value = false

  if (isOwner.value) {
    await saveLogoFile(event.dataTransfer?.files?.[0])
  }
}

async function saveLogoFile(file: File | undefined): Promise<void> {
  if (!file || !active.value || !isOwner.value) {
    return
  }

  if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') {
    logoError.value = 'The logo must be an SVG file.'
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
    await admin.loadLogo()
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
    admin.setLogoUrl(null)
  } catch (caught) {
    logoError.value = caught instanceof Error ? caught.message : 'The logo could not be removed.'
  } finally {
    logoBusy.value = false
  }
}
</script>

<template>
  <AppShell>
    <PageHeader narrow title="Organization" />

    <v-alert v-if="admin.error" class="account-alert mb-6" type="error">{{ admin.error }}</v-alert>
    <v-alert v-else-if="admin.notice" class="account-alert mb-6" type="success">{{
      admin.notice
    }}</v-alert>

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

          <div
            class="logo-field"
            :class="{ 'logo-field--editable': isOwner, 'logo-field--over': logoOver }"
            @dragleave="logoOver = false"
            @dragover.prevent="logoOver = isOwner"
            @drop.prevent="onLogoDropped"
          >
            <OrganizationLogo :name="active.name" size="lg" :url="admin.logoUrl" />
            <div class="logo-field__copy">
              <strong>Logo</strong>
              <span v-if="isOwner">
                Shown beside the organization name in the top bar. Drop an SVG here or choose a
                file. Up to 100 KB; scripts and links are refused.
              </span>
              <span v-else>Shown beside the organization name in the top bar.</span>
            </div>
            <div v-if="isOwner" class="logo-field__actions">
              <input
                ref="fileInput"
                accept="image/svg+xml,.svg"
                class="sr-only"
                tabindex="-1"
                type="file"
                @change="onLogoPicked"
              />
              <v-btn
                :loading="logoBusy"
                prepend-icon="mdi-upload-outline"
                variant="outlined"
                @click="chooseLogo"
              >
                {{ admin.logoUrl ? 'Replace logo' : 'Upload logo' }}
              </v-btn>
              <v-btn v-if="admin.logoUrl" :disabled="logoBusy" variant="text" @click="removeLogo">
                Remove
              </v-btn>
            </div>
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
          <ol v-if="admin.audit.length" class="audit-list">
            <li v-for="entry in auditEntries" :key="entry.id" class="audit-entry">
              <span class="audit-entry__dot" aria-hidden="true" />
              <p class="audit-entry__message">
                {{ describe(entry.action) }}
                <template v-if="entry.targetEmail"> · {{ entry.targetEmail }}</template>
              </p>
              <p class="audit-entry__meta">
                {{ entry.actorEmail ?? entry.actorRole }}
                <span aria-hidden="true">·</span>
                <time :datetime="entry.createdAt" :title="formatEventTime(entry.createdAt)">
                  {{ formatRelativeTime(entry.createdAt) }}
                </time>
              </p>
            </li>
          </ol>
          <p v-else class="account-panel-hint">Nothing to show yet.</p>
          <nav v-if="admin.audit.length" aria-label="Recent changes pages" class="audit-pager">
            <span class="audit-pager__range">
              {{ auditFrom }}–{{ auditTo
              }}<template v-if="admin.auditExhausted"> of {{ admin.audit.length }}</template>
            </span>
            <span class="audit-pager__buttons">
              <v-btn
                aria-label="Newer changes"
                :disabled="!auditHasPrevious"
                icon="mdi-chevron-left"
                size="small"
                variant="outlined"
                @click="previousAuditPage"
              />
              <v-btn
                aria-label="Older changes"
                :disabled="!auditHasNext"
                icon="mdi-chevron-right"
                :loading="auditLoading"
                size="small"
                variant="outlined"
                @click="nextAuditPage"
              />
            </span>
          </nav>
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
          <v-btn class="orbital-btn--danger" variant="outlined" @click="deleteOpen = true"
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
