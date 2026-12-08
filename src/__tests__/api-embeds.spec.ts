import { describe, expect, it } from 'vitest'
import { BOARD_SELECT } from '@/lib/api-shared'
import { APPLICANT_BOARD_SELECT } from '../../supabase/functions/fit-analysis/selects'

describe('PostgREST embed hints', () => {
  it('disambiguates board children by their single-column foreign keys', () => {
    expect(BOARD_SELECT).toContain('board_columns!board_columns_board_id_fkey')
    expect(BOARD_SELECT).toContain('applicants!applicants_board_id_fkey')
  })

  it('disambiguates the Edge Function applicant board join', () => {
    expect(APPLICANT_BOARD_SELECT).toContain('boards!applicants_board_id_fkey!inner')
  })
})
