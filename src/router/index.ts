import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { RELOAD_FLAG, shouldReloadForNewVersion } from '@/lib/chunk-error'
import { decideRoute } from '@/lib/route-policy'
import { useBoardsStore } from '@/stores/boards'
import { useMfaStore } from '@/stores/mfa'
import { useOrganizationsStore } from '@/stores/organizations'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
  },
  {
    path: '/forgot-password',
    name: 'forgot-password',
    component: () => import('@/views/ForgotPasswordView.vue'),
  },
  {
    path: '/no-organization',
    name: 'no-organization',
    component: () => import('@/views/NoOrganizationView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/set-password',
    name: 'set-password',
    component: () => import('@/views/SetPasswordView.vue'),
  },
  {
    path: '/mfa-challenge',
    name: 'mfa-challenge',
    component: () => import('@/views/MfaChallengeView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/mfa-setup',
    name: 'mfa-setup',
    component: () => import('@/views/MfaSetupView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/overview',
    name: 'overview',
    component: () => import('@/views/OverviewView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/boards',
    name: 'boards',
    component: () => import('@/views/BoardsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/boards/:boardId',
    name: 'board',
    component: () => import('@/views/BoardView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/members',
    name: 'members',
    component: () => import('@/views/MembersView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/organization',
    name: 'organization',
    component: () => import('@/views/OrganizationSettingsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/invitations',
    name: 'invitations',
    component: () => import('@/views/InvitationsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/create-organization',
    name: 'create-organization',
    component: () => import('@/views/CreateOrganizationView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/account',
    name: 'account',
    component: () => import('@/views/AccountView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/dashboard',
    redirect: '/account',
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/',
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

// A page left open across a deploy cannot load screens from the old build. Reload once to pick up the
// new version (the session survives a reload); a second failure falls through to the screen's message.
router.onError((error) => {
  if (shouldReloadForNewVersion(error, window.sessionStorage)) {
    window.location.reload()
  }
})

router.afterEach(() => {
  try {
    window.sessionStorage.removeItem(RELOAD_FLAG)
  } catch {
    // Storage can be unavailable in private modes; nothing to clear.
  }
})

const SECOND_FACTOR_ROUTES = new Set(['set-password', 'mfa-setup', 'mfa-challenge'])

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  const mfa = useMfaStore()
  const organizations = useOrganizationsStore()
  const routeName = typeof to.name === 'string' ? to.name : ''

  if (auth.isAuthenticated) {
    await mfa.ensureLoaded()
  }

  const mfaStep = auth.isAuthenticated ? mfa.step : null
  let hasOrganization: boolean | null = null

  if (auth.isAuthenticated && mfaStep === null && !SECOND_FACTOR_ROUTES.has(routeName)) {
    await organizations.initialize()
    hasOrganization = Boolean(organizations.activeOrganizationId)
  }

  const decision = decideRoute({
    routeName,
    requiresAuth: Boolean(to.meta.requiresAuth),
    fullPath: to.fullPath,
    redirectParam: to.query.redirect,
    isAuthenticated: auth.isAuthenticated,
    passwordSetupRequired: auth.passwordSetupRequired,
    mfaStep,
    hasOrganization,
  })

  if (decision === true && to.meta.requiresAuth && hasOrganization) {
    await useBoardsStore().initialize()
  }

  return decision
})

export default router
