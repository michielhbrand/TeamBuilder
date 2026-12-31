<script setup lang="ts">
import { ref, watch } from 'vue'
import { useMfaStore } from '@/stores/mfa'

const mfa = useMfaStore()
const code = ref('')

watch(
  () => mfa.stepUpOpen,
  (open) => {
    if (open) {
      code.value = ''
    }
  },
)

async function submit(): Promise<void> {
  const confirmed = await mfa.confirmStepUp(code.value)

  if (!confirmed) {
    code.value = ''
  }
}
</script>

<template>
  <v-dialog
    max-width="420"
    :model-value="mfa.stepUpOpen"
    persistent
    @keydown.esc="mfa.cancelStepUp()"
  >
    <v-card class="orbital-dialog">
      <div class="orbital-dialog__head">
        <div>
          <p class="eyebrow">Confirm</p>
          <h2 class="panel-title">Confirm with your authenticator</h2>
        </div>
      </div>

      <form class="orbital-dialog__body account-form" @submit.prevent="submit">
        <p class="account-panel-hint">
          This action needs a fresh code from your authenticator app.
        </p>

        <v-alert v-if="mfa.error" density="compact" type="error">
          {{ mfa.error }}
        </v-alert>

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

        <div class="account-actions">
          <v-btn variant="text" @click="mfa.cancelStepUp()">Cancel</v-btn>
          <v-btn
            color="primary"
            :disabled="code.length < 6"
            :loading="mfa.loading"
            type="submit"
            variant="flat"
          >
            Confirm
          </v-btn>
        </div>
      </form>
    </v-card>
  </v-dialog>
</template>
