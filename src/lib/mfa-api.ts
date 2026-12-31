import { supabase } from '@/lib/supabase'
import type { AssuranceLevel, MfaFactor } from '@/lib/mfa'

export interface Assurance {
  currentLevel: AssuranceLevel | null
  nextLevel: AssuranceLevel | null
}

export interface Enrollment {
  factorId: string
  qrCode: string
  secret: string
}

function level(value: unknown): AssuranceLevel | null {
  return value === 'aal1' || value === 'aal2' ? value : null
}

export async function fetchAssurance(): Promise<Assurance> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()

  if (error) {
    throw error
  }

  return { currentLevel: level(data?.currentLevel), nextLevel: level(data?.nextLevel) }
}

export async function fetchFactors(): Promise<MfaFactor[]> {
  const { data, error } = await supabase.auth.mfa.listFactors()

  if (error) {
    throw error
  }

  return (data?.all ?? [])
    .filter((factor) => factor.factor_type === 'totp')
    .map((factor) => ({
      id: factor.id,
      name: factor.friendly_name ?? 'Authenticator',
      status: factor.status === 'verified' ? ('verified' as const) : ('unverified' as const),
      createdAt: factor.created_at,
    }))
}

export async function fetchMfaRequired(): Promise<boolean> {
  const { data, error } = await supabase.rpc('mfa_required')

  if (error) {
    throw error
  }

  return data === true
}

export async function enrollTotp(friendlyName: string): Promise<Enrollment> {
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName,
    issuer: 'TeamBuilder',
  })

  if (error) {
    throw error
  }

  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret }
}

export async function verifyCode(factorId: string, code: string): Promise<void> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code })

  if (error) {
    throw error
  }
}

export async function removeFactor(factorId: string): Promise<void> {
  const { error } = await supabase.auth.mfa.unenroll({ factorId })

  if (error) {
    throw error
  }
}
