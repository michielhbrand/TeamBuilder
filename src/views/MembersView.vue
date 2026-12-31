<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppShell from '@/components/AppShell.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PageHeader from '@/components/PageHeader.vue'
import { isValidEmail } from '@/lib/validation'
import { useAuthStore } from '@/stores/auth'
import { useOrganizationAdminStore } from '@/stores/organization-admin'
import { useOrganizationsStore } from '@/stores/organizations'
import type { OrganizationMember } from '@/types/organization'

const auth = useAuthStore()
const admin = useOrganizationAdminStore()
const organizations = useOrganizationsStore()
const router = useRouter()

const email = ref('')
const role = ref<'admin' | 'member'>('member')
const removing = ref<OrganizationMember | null>(null)
const leaving = ref(false)

const active = computed(() => organizations.activeOrganization)
const canManage = computed(() => active.value?.role === 'owner' || active.value?.role === 'admin')
const isOwner = computed(() => active.value?.role === 'owner')
const myId = computed(() => auth.user?.id ?? '')
const emailValid = computed(() => isValidEmail(email.value.trim()))

onMounted(async () => {
  admin.clearMessages()
  await Promise.all([admin.loadOrganization(), admin.loadOwn()])
})

function roleLabel(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function day(value: string): string {
  return value.slice(0, 10)
}

function canChange(member: OrganizationMember): boolean {
  return canManage.value && member.role !== 'owner' && member.userId !== myId.value
}

async function send(): Promise<void> {
  if (!emailValid.value) {
    return
  }

  if (await admin.invite(email.value.trim(), role.value)) {
    email.value = ''
    role.value = 'member'
  }
}

async function confirmRemove(): Promise<void> {
  const target = removing.value

  removing.value = null

  if (target) {
    await admin.remove(target.userId, target.role === 'admin')
  }
}

async function confirmLeave(): Promise<void> {
  leaving.value = false

  if (await admin.leave()) {
    await router.replace('/overview')
  }
}
</script>

<template>
  <AppShell>
    <PageHeader narrow title="Members" />

    <v-alert v-if="admin.error" class="account-alert mb-6" type="error">{{ admin.error }}</v-alert>
    <v-alert v-else-if="admin.notice" class="account-alert mb-6" type="success">{{
      admin.notice
    }}</v-alert>

    <div class="account-column">
      <section v-if="canManage" class="data-panel" aria-labelledby="invite-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="invite-title" class="panel-title">Invite someone</h2>
            <p class="account-panel-hint">
              New people get an e-mail with a link to set up their account, and they join as soon as
              they finish. People who already have an account find the invitation under Invitations.
              Admins can read and change all hiring data and manage members. Members are read-only.
            </p>
          </div>
        </div>

        <form class="data-panel-body account-form" @submit.prevent="send">
          <div class="account-two-col">
            <v-text-field
              v-model="email"
              autocomplete="off"
              hide-details="auto"
              label="E-mail address"
              type="email"
            />
            <v-select
              v-model="role"
              hide-details
              :items="[
                { title: 'Member (read-only)', value: 'member' },
                { title: 'Admin (read and change)', value: 'admin' },
              ]"
              label="Role"
            />
          </div>

          <div class="account-actions">
            <v-btn
              color="primary"
              :disabled="!emailValid"
              :loading="admin.busy"
              type="submit"
              variant="flat"
            >
              Send invitation
            </v-btn>
          </div>
        </form>
      </section>

      <section class="data-panel" aria-labelledby="members-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="members-title" class="panel-title">People in {{ active?.name }}</h2>
            <p class="account-panel-hint">
              <template v-if="canManage"
                >Only the owner can change the owner role, by transferring ownership.</template
              >
              <template v-else>You can see who is in this organization.</template>
            </p>
          </div>
        </div>

        <div class="data-panel-body account-form">
          <ul class="account-organization-list">
            <li
              v-for="member in admin.members"
              :key="member.userId"
              class="account-organization-row"
            >
              <span>
                <strong>{{ member.name || member.email || 'Member' }}</strong>
                <span class="meta">
                  {{ roleLabel(member.role) }}
                  <template v-if="member.email && member.name"> · {{ member.email }}</template>
                  <template v-if="member.userId === myId"> · you</template>
                  · joined {{ day(member.joinedAt) }}
                </span>
              </span>
              <span v-if="canChange(member)" class="account-actions">
                <v-btn
                  :disabled="admin.busy"
                  size="small"
                  variant="text"
                  @click="
                    admin.setRole(member.userId, member.role === 'admin' ? 'member' : 'admin')
                  "
                >
                  {{ member.role === 'admin' ? 'Make member' : 'Make admin' }}
                </v-btn>
                <v-btn
                  :disabled="admin.busy"
                  :aria-label="`Remove ${member.name || member.email}`"
                  size="small"
                  variant="text"
                  @click="removing = member"
                >
                  Remove
                </v-btn>
              </span>
            </li>
            <li v-if="!admin.members.length && !admin.loading" class="account-organization-row">
              <span>No members to show.</span>
            </li>
          </ul>

          <div v-if="active && !isOwner" class="account-actions">
            <v-btn variant="outlined" @click="leaving = true">Leave this organization</v-btn>
          </div>
        </div>
      </section>

      <section v-if="canManage" class="data-panel" aria-labelledby="sent-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="sent-title" class="panel-title">Waiting to join</h2>
            <p class="account-panel-hint">
              Invitations expire after 7 days. Send again to renew one.
            </p>
          </div>
        </div>

        <div class="data-panel-body account-form">
          <ul v-if="admin.invitations.length" class="account-organization-list">
            <li
              v-for="invitation in admin.invitations"
              :key="invitation.id"
              class="account-organization-row"
            >
              <span>
                <strong>{{ invitation.email }}</strong>
                <span class="meta">
                  {{ roleLabel(invitation.role) }} · invited by
                  {{ invitation.invitedBy ?? 'unknown' }} ·
                  {{ invitation.expired ? 'expired' : `expires ${day(invitation.expiresAt)}` }}
                </span>
              </span>
              <span class="account-actions">
                <v-btn
                  :disabled="admin.busy"
                  size="small"
                  variant="text"
                  @click="admin.resend(invitation)"
                >
                  Send again
                </v-btn>
                <v-btn
                  :disabled="admin.busy"
                  size="small"
                  variant="text"
                  @click="admin.revoke(invitation.id)"
                >
                  Withdraw
                </v-btn>
              </span>
            </li>
          </ul>
          <p v-else class="account-panel-hint">Nobody is waiting to join.</p>
        </div>
      </section>
    </div>

    <ConfirmDialog
      :model-value="removing !== null"
      confirm-label="Remove"
      eyebrow="Members"
      :message="`${removing?.name || removing?.email || 'This person'} will lose access to ${active?.name ?? 'this organization'} immediately.`"
      title="Remove this person?"
      @confirm="confirmRemove"
      @update:model-value="removing = null"
    />

    <ConfirmDialog
      :model-value="leaving"
      confirm-label="Leave"
      eyebrow="Members"
      :message="`You will lose access to ${active?.name ?? 'this organization'}. An admin can invite you again.`"
      title="Leave this organization?"
      @confirm="confirmLeave"
      @update:model-value="leaving = false"
    />
  </AppShell>
</template>
