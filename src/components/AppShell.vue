<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import BrandMark from '@/components/BrandMark.vue'
import FullNameDialog from '@/components/FullNameDialog.vue'
import ThemeToggle from '@/components/ThemeToggle.vue'
import UndoToast from '@/components/UndoToast.vue'
import { resetDataStores } from '@/lib/reset-workspace'
import { useAuthStore } from '@/stores/auth'
import { useApplicantActivityStore } from '@/stores/applicant-activity'
import { useBoardsStore } from '@/stores/boards'
import { useHistoryStore } from '@/stores/history'
import { useOrganizationsStore } from '@/stores/organizations'
import type { OrganizationRole } from '@/types/organization'

const auth = useAuthStore()
const boards = useBoardsStore()
const history = useHistoryStore()
const activity = useApplicantActivityStore()
const organizations = useOrganizationsStore()
const route = useRoute()
const router = useRouter()

const email = computed(() => auth.user?.email ?? 'Signed in')
const activeOrganization = computed(() => organizations.activeOrganization)

const initials = computed(() => {
  const localPart = (auth.user?.email ?? 'teambuilder').split('@')[0] ?? 'teambuilder'
  const parts = localPart.split(/[._-]+/).filter(Boolean)
  const first = parts[0] ?? 'T'
  const second = parts[1] ?? first.charAt(1) ?? 'B'

  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase()
})

function roleLabel(role: OrganizationRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1)
}

async function reloadWorkspace(): Promise<void> {
  resetDataStores()
  await boards.initialize()
  await history.initialize()

  if (activity.recentLoaded) {
    await activity.loadRecent()
  }
}

async function switchOrganization(id: string): Promise<void> {
  if (id === organizations.activeOrganizationId || !organizations.setActiveOrganization(id)) {
    return
  }

  await reloadWorkspace()

  if (route.name !== 'overview') {
    await router.push('/overview')
  }
}

async function refreshWorkspace(): Promise<void> {
  const previousOrganizationId = organizations.activeOrganizationId
  await organizations.refresh()

  if (organizations.activeOrganizationId !== previousOrganizationId) {
    await reloadWorkspace()

    if (route.name !== 'overview') {
      await router.push('/overview')
    }

    return
  }

  void boards.refresh()
  void history.refresh()

  if (activity.recentLoaded) {
    void activity.loadRecent()
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    void refreshWorkspace()
  }
}

async function signOut(): Promise<void> {
  await auth.signOut()
}

onMounted(() => {
  window.addEventListener('focus', refreshWorkspace)
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('focus', refreshWorkspace)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<template>
  <div class="orbital-page app-shell">
    <header class="app-topbar">
      <div class="app-brand">
        <BrandMark />

        <v-menu v-if="activeOrganization" location="bottom start">
          <template #activator="{ props: menuProps }">
            <button
              v-bind="menuProps"
              class="app-org-switcher"
              type="button"
              :aria-label="`Switch organization, current organization ${activeOrganization.name}`"
            >
              <span class="app-org-name">{{ activeOrganization.name }}</span>
              <span class="app-org-role">{{ roleLabel(activeOrganization.role) }}</span>
              <v-icon icon="mdi-chevron-down" size="16" />
            </button>
          </template>
          <v-list class="app-menu" density="compact" lines="two">
            <v-list-item
              v-for="organization in organizations.memberships"
              :key="organization.id"
              :active="organization.id === organizations.activeOrganizationId"
              :subtitle="roleLabel(organization.role)"
              :title="organization.name"
              @click="switchOrganization(organization.id)"
            />
          </v-list>
        </v-menu>
      </div>

      <nav class="app-nav" aria-label="Workspace">
        <RouterLink class="app-nav-link" active-class="app-nav-link--active" to="/overview">
          Overview
        </RouterLink>
        <RouterLink class="app-nav-link" active-class="app-nav-link--active" to="/boards">
          Boards
        </RouterLink>
      </nav>

      <div class="topbar-actions">
        <ThemeToggle />
        <v-menu location="bottom end">
          <template #activator="{ props: menuProps }">
            <button
              v-bind="menuProps"
              class="user-avatar app-avatar"
              type="button"
              :aria-label="`Account menu for ${email}`"
            >
              {{ initials }}
            </button>
          </template>
          <v-list class="app-menu" density="compact" lines="two">
            <v-list-item :subtitle="email" title="Signed in" />
            <v-divider />
            <v-list-item prepend-icon="mdi-account-circle-outline" title="Account" to="/account" />
            <v-list-item prepend-icon="mdi-logout" title="Sign out" @click="signOut" />
          </v-list>
        </v-menu>
      </div>
    </header>

    <main class="app-main">
      <slot />
    </main>

    <FullNameDialog />
    <UndoToast />
  </div>
</template>
