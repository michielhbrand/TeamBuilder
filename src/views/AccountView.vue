<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useTheme } from 'vuetify'
import AppShell from '@/components/AppShell.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PageHeader from '@/components/PageHeader.vue'
import { checkBreached } from '@/lib/password-breach'
import { passwordProblems, passwordRule } from '@/lib/password-policy'
import { darkThemeName, lightThemeName, persistTheme } from '@/lib/theme'
import { initials } from '@/lib/pipeline'
import { useAuthStore } from '@/stores/auth'
import { useMfaStore } from '@/stores/mfa'
import { useOrganizationsStore } from '@/stores/organizations'
import type { OrganizationRole } from '@/types/organization'

const auth = useAuthStore()
const mfa = useMfaStore()
const organizations = useOrganizationsStore()
const router = useRouter()

const theme = useTheme()

const fullName = ref(auth.fullName)
const fullNameSaving = ref(false)
const fullNameSaved = ref(false)
const fullNameError = ref('')

const password = ref('')
const confirmation = ref('')
const showPassword = ref(false)
const passwordSaving = ref(false)
const passwordSaved = ref(false)
const passwordError = ref('')

const passwordRules = [passwordRule(() => auth.user?.email ?? '')]
const breachWarning = ref(false)
const factorToRemove = ref<string | null>(null)

const confirmationRules = [
  (value: string) => Boolean(value) || 'Confirm your password',
  (value: string) => value === password.value || 'Passwords do not match',
]

watch(password, () => {
  breachWarning.value = false
})

onMounted(() => {
  void mfa.ensureLoaded()
})

watch(
  () => auth.fullName,
  (value) => {
    fullName.value = value
  },
)

const themeName = computed({
  get: () => theme.global.name.value,
  set: (value: string | undefined) => {
    if (value !== lightThemeName && value !== darkThemeName) {
      return
    }
    theme.global.name.value = value
    persistTheme(value)
  },
})

const nameDirty = computed(() => {
  const trimmed = fullName.value.trim()
  return Boolean(trimmed) && trimmed !== auth.fullName
})

const passwordValid = computed(
  () =>
    passwordProblems(password.value, auth.user?.email ?? '').length === 0 &&
    confirmation.value === password.value,
)

const displayName = computed(() => auth.fullName || auth.user?.email || 'Signed in')

const avatarInitials = computed(() =>
  auth.fullName ? initials(auth.fullName) : (auth.user?.email ?? 'TB').slice(0, 2).toUpperCase(),
)

const activeOrganization = computed(() => organizations.activeOrganization)

function roleLabel(role: OrganizationRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1)
}

async function signOut(): Promise<void> {
  await auth.signOut()
  await router.replace('/')
}

async function saveFullName(): Promise<void> {
  fullNameError.value = ''
  fullNameSaved.value = false

  if (!nameDirty.value) {
    return
  }

  fullNameSaving.value = true
  const saved = await auth.updateFullName(fullName.value)
  fullNameSaving.value = false

  if (saved) {
    fullNameSaved.value = true
    return
  }

  fullNameError.value = auth.error ?? 'Your full name could not be saved.'
}

async function savePassword(): Promise<void> {
  if (!passwordValid.value) {
    return
  }

  passwordError.value = ''
  passwordSaved.value = false

  if (!breachWarning.value && (await checkBreached(password.value)) === 'breached') {
    breachWarning.value = true
    return
  }

  if (!(await mfa.ensureFreshConfirmation())) {
    return
  }

  passwordSaving.value = true
  const updated = await auth.setPassword(password.value)
  passwordSaving.value = false

  if (!updated) {
    passwordError.value = auth.error ?? 'Your password could not be updated.'
    return
  }

  passwordSaved.value = true
  breachWarning.value = false
  password.value = ''
  confirmation.value = ''
}

async function confirmRemoveFactor(): Promise<void> {
  const id = factorToRemove.value

  factorToRemove.value = null

  if (id) {
    await mfa.removeAuthenticator(id)
  }
}
</script>

<template>
  <AppShell>
    <PageHeader narrow title="Account" />

    <v-alert
      v-if="auth.error && !fullNameError && !passwordError"
      class="account-alert mb-6"
      type="error"
    >
      {{ auth.error }}
    </v-alert>

    <div class="account-column">
      <section class="data-panel" aria-labelledby="profile-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="profile-title" class="panel-title">Profile</h2>
            <p class="account-panel-hint">
              Your name appears on notes and in each applicant's activity.
            </p>
          </div>
        </div>

        <form class="data-panel-body account-form" @submit.prevent="saveFullName">
          <v-alert v-if="fullNameError" density="compact" type="error">
            {{ fullNameError }}
          </v-alert>
          <v-alert v-else-if="fullNameSaved" density="compact" type="success">
            Full name saved.
          </v-alert>

          <v-text-field
            v-model="fullName"
            autocomplete="name"
            hide-details="auto"
            label="Full name"
            prepend-inner-icon="mdi-account-outline"
          />

          <div>
            <v-text-field
              :model-value="auth.user?.email ?? ''"
              append-inner-icon="mdi-lock-outline"
              class="account-readonly"
              hide-details
              label="Email"
              readonly
            />
            <p class="account-field-hint">Your administrator manages this address.</p>
          </div>

          <div class="account-actions">
            <v-btn
              color="primary"
              :disabled="!nameDirty"
              :loading="fullNameSaving"
              type="submit"
              variant="flat"
            >
              Save changes
            </v-btn>
          </div>
        </form>
      </section>

      <section class="data-panel" aria-labelledby="organization-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="organization-title" class="panel-title">Organization</h2>
            <p class="account-panel-hint">
              You can access the hiring workspace for each organization you belong to.
            </p>
          </div>
        </div>

        <div class="data-panel-body account-form">
          <v-alert v-if="organizations.error" density="compact" type="error">
            {{ organizations.error }}
          </v-alert>

          <ul class="account-organization-list">
            <li
              v-for="organization in organizations.memberships"
              :key="organization.id"
              class="account-organization-row"
            >
              <span>
                <strong>{{ organization.name }}</strong>
                <span class="meta">{{ roleLabel(organization.role) }}</span>
              </span>
              <v-chip
                v-if="organization.id === activeOrganization?.id"
                color="primary"
                size="small"
                variant="tonal"
              >
                Active
              </v-chip>
            </li>
            <li v-if="!organizations.memberships.length" class="account-organization-row">
              <span>No organization assigned. Ask your administrator.</span>
            </li>
          </ul>
        </div>
      </section>

      <section class="data-panel" aria-labelledby="password-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="password-title" class="panel-title">Password</h2>
            <p class="account-panel-hint">
              At least 12 characters, with upper and lower case letters, a number, and a symbol.
            </p>
          </div>
        </div>

        <form class="data-panel-body account-form" @submit.prevent="savePassword">
          <v-alert v-if="passwordError" density="compact" type="error">
            {{ passwordError }}
          </v-alert>
          <v-alert v-else-if="passwordSaved" density="compact" type="success">
            Password updated.
          </v-alert>

          <div class="account-two-col">
            <v-text-field
              v-model="password"
              autocomplete="new-password"
              label="New password"
              placeholder="At least 12 characters"
              :rules="passwordRules"
              :type="showPassword ? 'text' : 'password'"
              :append-inner-icon="showPassword ? 'mdi-eye-off' : 'mdi-eye'"
              @click:append-inner="showPassword = !showPassword"
            />

            <v-text-field
              v-model="confirmation"
              autocomplete="new-password"
              label="Confirm password"
              placeholder="Repeat it"
              :rules="confirmationRules"
              :type="showPassword ? 'text' : 'password'"
            />
          </div>

          <v-alert v-if="breachWarning" density="compact" type="warning">
            This password appears in a public list of leaked passwords. Choose a different one, or
            press Update password again to use it anyway.
          </v-alert>

          <div class="account-actions">
            <v-btn
              color="primary"
              :disabled="!passwordValid"
              :loading="passwordSaving"
              type="submit"
              variant="flat"
            >
              Update password
            </v-btn>
          </div>
        </form>
      </section>

      <section class="data-panel" aria-labelledby="authenticator-title">
        <div class="data-panel-head account-panel-head">
          <div>
            <h2 id="authenticator-title" class="panel-title">Authenticator</h2>
            <p class="account-panel-hint">
              A code from your authenticator app protects your account if your password leaks. Keep
              two authenticators on different devices.
            </p>
          </div>
        </div>

        <div class="data-panel-body account-form">
          <v-alert v-if="mfa.error" density="compact" type="error">{{ mfa.error }}</v-alert>

          <ul class="account-organization-list">
            <li
              v-for="factor in mfa.verifiedFactors"
              :key="factor.id"
              class="account-organization-row"
            >
              <span>
                <strong>{{ factor.name }}</strong>
                <span class="meta">Added {{ factor.createdAt.slice(0, 10) }}</span>
              </span>
              <v-btn
                size="small"
                variant="text"
                :aria-label="`Remove ${factor.name}`"
                @click="factorToRemove = factor.id"
              >
                Remove
              </v-btn>
            </li>
            <li v-if="mfa.loaded && !mfa.verifiedFactors.length" class="account-organization-row">
              <span>No authenticator yet.</span>
            </li>
          </ul>

          <div class="account-actions">
            <v-btn color="primary" to="/mfa-setup" variant="flat">Add an authenticator</v-btn>
          </div>
        </div>
      </section>

      <section class="data-panel" aria-labelledby="appearance-title">
        <div class="data-panel-body account-row">
          <div>
            <h2 id="appearance-title" class="panel-title">Appearance</h2>
            <p class="account-panel-hint">Applies on this device.</p>
          </div>
          <div class="account-theme-choice" role="group" aria-label="Color theme">
            <v-btn
              :aria-pressed="themeName === lightThemeName"
              :color="themeName === lightThemeName ? 'primary' : undefined"
              prepend-icon="mdi-white-balance-sunny"
              :variant="themeName === lightThemeName ? 'tonal' : 'outlined'"
              @click="themeName = lightThemeName"
            >
              Light
            </v-btn>
            <v-btn
              :aria-pressed="themeName === darkThemeName"
              :color="themeName === darkThemeName ? 'primary' : undefined"
              prepend-icon="mdi-weather-night"
              :variant="themeName === darkThemeName ? 'tonal' : 'outlined'"
              @click="themeName = darkThemeName"
            >
              Dark
            </v-btn>
          </div>
        </div>
      </section>

      <section class="data-panel" aria-label="Session">
        <div class="data-panel-body account-row">
          <span class="user-avatar account-avatar">{{ avatarInitials }}</span>
          <div class="account-signed">
            <strong>Signed in as {{ displayName }}</strong>
            <span>Sign out to end this session on this device.</span>
          </div>
          <v-btn
            :loading="auth.loading"
            prepend-icon="mdi-logout"
            variant="outlined"
            @click="signOut"
          >
            Sign out
          </v-btn>
        </div>
      </section>
    </div>
    <ConfirmDialog
      :model-value="factorToRemove !== null"
      confirm-label="Remove"
      eyebrow="Authenticator"
      message="This device will no longer be able to confirm your sign-in. You will be asked for a fresh code first."
      title="Remove this authenticator?"
      @confirm="confirmRemoveFactor"
      @update:model-value="factorToRemove = null"
    />
  </AppShell>
</template>
