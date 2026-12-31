import { supabase } from '@/lib/supabase'
import {
  APPLICANT_SELECT,
  applicantPatch,
  fail,
  mapApplicant,
  normalizeSkills,
} from '@/lib/api-shared'
import type { ApplicantPatch, ApplicantRow } from '@/lib/api-shared'
import { serializeEntries } from '@/lib/career'
import type { CareerEntry, Candidate } from '@/types/pipeline'
import { assertCanWrite } from '@/lib/write-guard'

export type { ApplicantPatch } from '@/lib/api-shared'

export async function createApplicant(
  organizationId: string,
  boardId: string,
  columnId: string,
  input: {
    name: string
    email: string
    phone: string
    currentRole: string
    education: CareerEntry[]
    experience: CareerEntry[]
    skills?: string[]
  },
): Promise<Candidate> {
  assertCanWrite(organizationId)
  const { data, error } = await supabase
    .from('applicants')
    .insert({
      organization_id: organizationId,
      board_id: boardId,
      column_id: columnId,
      full_name: input.name,
      email: input.email,
      phone: input.phone,
      job_title: input.currentRole,
      education: serializeEntries(input.education),
      experience: serializeEntries(input.experience),
      skills: normalizeSkills(input.skills ?? []),
    })
    .select(APPLICANT_SELECT)
    .single()

  fail(error)

  return mapApplicant(data as unknown as ApplicantRow)
}

export async function updateApplicant(
  organizationId: string,
  id: string,
  input: ApplicantPatch,
): Promise<void> {
  assertCanWrite(organizationId)
  const patch = applicantPatch(input)

  if (!Object.keys(patch).length) {
    return
  }

  const { error } = await supabase
    .from('applicants')
    .update(patch)
    .eq('organization_id', organizationId)
    .eq('id', id)
  fail(error)
}

export async function deleteApplicant(organizationId: string, id: string): Promise<void> {
  assertCanWrite(organizationId)
  const { error } = await supabase
    .from('applicants')
    .delete()
    .eq('organization_id', organizationId)
    .eq('id', id)
  fail(error)
}

export async function reopenApplicantIfStatus(
  organizationId: string,
  id: string,
  expectedStatus: 'hired' | 'rejected',
): Promise<boolean> {
  assertCanWrite(organizationId)
  const { data, error } = await supabase
    .from('applicants')
    .update({ status: 'active' })
    .eq('organization_id', organizationId)
    .eq('id', id)
    .eq('status', expectedStatus)
    .select('id')
  fail(error)

  return (data?.length ?? 0) > 0
}
