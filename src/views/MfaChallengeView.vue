<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AuthShell from '@/components/AuthShell.vue'
import { safeRedirect } from '@/lib/route-policy'
import { useAuthStore } from '@/stores/auth'
import { useMfaStore } from '@/stores/mfa'

const auth = useAuthStore()
const mfa = useMfaStore()
const route = useRoute()
const router = useRouter()

const code = ref('')

onMounted(async () => {
  mfa.error = null
  await mfa.ensureLoaded()
})

async function submit(): Promise<void> {
  const confirmed = await mfa.challenge(code.value)

  if (!confirmed) {
    code.value = ''
    return
  }

  await router.replace(safeRedirect(route.query.redirect))
}

async function signOut(): Promise<void> {
  await auth.signOut()
  await router.replace('/')
}
</script>

<template>
  <AuthShell
    eyebrow="Second step"
    title="Confirm it is you."
    subtitle="Enter the code from your authenticator app to open your workspace."
  >
    <div class="panel-head">
      <div>
        <h2 class="panel-title">Authenticator code</h2>
        <p class="panel-sub">Open your authenticator app and enter the 6 digit code.</p>
      </div>
    </div>

    <v-alert v-if="mfa.error" class="mb-5" density="compact" type="error">
      {{ mfa.error }}
    </v-alert>

    <form class="auth-form" @submit.prevent="submit">
      <v-text-field
        v-model="code"
        autocomplete="one-time-code"
        autofocus
        inputmode="numeric"
        label="6 digit code"
        maxlength="7"
        placeholder="123456"
        prepend-inner-icon="mdi-shield-key-outline"
      />

      <v-btn
        block
        color="primary"
        :disabled="code.length < 6"
        :loading="mfa.loading"
        size="large"
        type="submit"
      >
        Confirm
        <v-icon end icon="mdi-arrow-right" />
      </v-btn>
    </form>

    <div class="auth-note">
      <v-icon icon="mdi-shield-lock-outline" size="18" />
      <p>
        Lost your device? Ask the person who runs your TeamBuilder account to reset your
        authenticator.
      </p>
    </div>

    <div class="auth-panel-footer">
      <span class="meta">Not you?</span>
      <v-btn color="primary" :loading="auth.loading" variant="text" @click="signOut">
        Sign out
      </v-btn>
    </div>
  </AuthShell>
</template>
