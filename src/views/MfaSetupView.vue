<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AuthShell from '@/components/AuthShell.vue'
import { qrImageSource } from '@/lib/mfa'
import { useAuthStore } from '@/stores/auth'
import { useMfaStore } from '@/stores/mfa'

const auth = useAuthStore()
const mfa = useMfaStore()
const router = useRouter()

const code = ref('')
const done = ref(false)

const hasAuthenticator = computed(() => mfa.verifiedFactors.length > 0)
const qrSource = computed(() => qrImageSource(mfa.enrollment?.qrCode))

onMounted(async () => {
  mfa.error = null
  await mfa.ensureLoaded()
  await mfa.startEnrollment()
})

onBeforeUnmount(() => {
  if (!done.value && mfa.enrollment) {
    void mfa.cancelEnrollment()
  }
})

async function submit(): Promise<void> {
  const confirmed = await mfa.confirmEnrollment(code.value)

  if (!confirmed) {
    code.value = ''
    return
  }

  done.value = true
  await router.replace('/overview')
}

async function addAnother(): Promise<void> {
  code.value = ''
  await mfa.startEnrollment()
}

async function signOut(): Promise<void> {
  await auth.signOut()
  await router.replace('/')
}
</script>

<template>
  <AuthShell
    eyebrow="Account security"
    title="Protect your account."
    subtitle="Add an authenticator app so a stolen password alone cannot open your workspace."
  >
    <div class="panel-head">
      <div>
        <h2 class="panel-title">Set up your authenticator</h2>
        <p class="panel-sub">
          Use an app such as Google Authenticator, 1Password, or Microsoft Authenticator.
        </p>
      </div>
    </div>

    <v-alert v-if="mfa.error" class="mb-5" density="compact" type="error">
      {{ mfa.error }}
    </v-alert>

    <ol class="mfa-steps">
      <li>
        <strong>Scan this code</strong>
        <span class="meta">Open your authenticator app and add a new account.</span>
        <div class="mfa-qr">
          <img
            v-if="qrSource"
            alt="QR code to add TeamBuilder to your authenticator app"
            height="176"
            :src="qrSource"
            width="176"
          />
          <v-progress-circular v-else-if="mfa.loading" indeterminate size="32" />
        </div>
        <details v-if="mfa.enrollment" class="mfa-secret">
          <summary>Cannot scan? Enter the key by hand</summary>
          <code>{{ mfa.enrollment.secret }}</code>
        </details>
      </li>
      <li>
        <strong>Enter the 6 digit code</strong>
        <span class="meta">The app shows a new code every 30 seconds.</span>
      </li>
    </ol>

    <form class="auth-form" @submit.prevent="submit">
      <v-text-field
        v-model="code"
        autocomplete="one-time-code"
        inputmode="numeric"
        label="6 digit code"
        maxlength="7"
        placeholder="123456"
        prepend-inner-icon="mdi-shield-key-outline"
      />

      <v-btn
        block
        color="primary"
        :disabled="code.length < 6 || !mfa.enrollment"
        :loading="mfa.loading"
        size="large"
        type="submit"
      >
        Turn on authenticator
        <v-icon end icon="mdi-arrow-right" />
      </v-btn>
    </form>

    <div class="auth-note">
      <v-icon icon="mdi-shield-lock-outline" size="18" />
      <p>
        We recommend adding a second authenticator on another device afterwards, so losing one phone
        does not lock you out.
      </p>
    </div>

    <div class="auth-panel-footer">
      <v-btn v-if="hasAuthenticator" variant="text" @click="addAnother">Restart setup</v-btn>
      <span v-else class="meta">Not now?</span>
      <v-btn color="primary" :loading="auth.loading" variant="text" @click="signOut">
        Sign out
      </v-btn>
    </div>
  </AuthShell>
</template>
