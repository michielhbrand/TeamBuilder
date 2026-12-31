import { supabase } from '@/lib/supabase'
import { BOARD_SELECT, boardPatch, fail, mapBoard } from '@/lib/api-shared'
import type { BoardRow } from '@/lib/api-shared'
import type { Board, BoardInput } from '@/types/pipeline'
import { assertCanWrite } from '@/lib/write-guard'

export async function fetchBoards(organizationId: string): Promise<Board[]> {
  const { data, error } = await supabase
    .from('boards')
    .select(BOARD_SELECT)
    .eq('organization_id', organizationId)
    .order('name', { ascending: true })

  fail(error)

  return ((data ?? []) as unknown as BoardRow[]).map(mapBoard)
}

export async function fetchBoard(organizationId: string, id: string): Promise<Board | undefined> {
  const { data, error } = await supabase
    .from('boards')
    .select(BOARD_SELECT)
    .eq('organization_id', organizationId)
    .eq('id', id)
    .maybeSingle()

  fail(error)

  return data ? mapBoard(data as unknown as BoardRow) : undefined
}

export async function createBoard(organizationId: string, input: BoardInput): Promise<Board> {
  assertCanWrite(organizationId)
  const { data, error } = await supabase.rpc('create_board', {
    p_organization_id: organizationId,
    p_name: input.name,
    p_department: input.department,
    p_deadline: input.deadline,
    p_open_positions: input.openPositions,
  })

  fail(error)

  const board = await fetchBoard(organizationId, String(data))

  if (!board) {
    throw new Error('The board was created but could not be loaded.')
  }

  return board
}

export async function updateBoard(
  organizationId: string,
  id: string,
  input: Partial<BoardInput>,
): Promise<void> {
  assertCanWrite(organizationId)
  const patch = boardPatch(input)

  if (!Object.keys(patch).length) {
    return
  }

  const { error } = await supabase
    .from('boards')
    .update(patch)
    .eq('organization_id', organizationId)
    .eq('id', id)
  fail(error)
}

export async function deleteBoard(organizationId: string, id: string): Promise<void> {
  assertCanWrite(organizationId)
  const { error } = await supabase
    .from('boards')
    .delete()
    .eq('organization_id', organizationId)
    .eq('id', id)
  fail(error)
}

export async function addBoardColumn(
  organizationId: string,
  boardId: string,
  name: string,
): Promise<{ id: string; name: string }> {
  assertCanWrite(organizationId)
  const { data: board, error: boardError } = await supabase
    .from('boards')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('id', boardId)
    .maybeSingle()

  fail(boardError)

  if (!board) {
    throw new Error('The board could not be found.')
  }

  const { data, error } = await supabase.rpc('add_board_column', {
    p_board_id: boardId,
    p_name: name,
  })

  fail(error)

  return { id: String(data), name }
}

export async function renameBoardColumn(
  organizationId: string,
  id: string,
  name: string,
): Promise<void> {
  assertCanWrite(organizationId)
  const { error } = await supabase
    .from('board_columns')
    .update({ name })
    .eq('organization_id', organizationId)
    .eq('id', id)
  fail(error)
}

export async function deleteBoardColumn(organizationId: string, id: string): Promise<void> {
  assertCanWrite(organizationId)
  const { data: column, error: columnError } = await supabase
    .from('board_columns')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('id', id)
    .maybeSingle()

  fail(columnError)

  if (!column) {
    throw new Error('The stage could not be found.')
  }

  const { error } = await supabase.rpc('delete_board_column', { p_column_id: id })
  fail(error)
}

export async function reorderBoardColumns(
  organizationId: string,
  boardId: string,
  columnIds: string[],
): Promise<void> {
  assertCanWrite(organizationId)
  const { data: board, error: boardError } = await supabase
    .from('boards')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('id', boardId)
    .maybeSingle()

  fail(boardError)

  if (!board) {
    throw new Error('The board could not be found.')
  }

  const { error } = await supabase.rpc('reorder_board_columns', {
    p_board_id: boardId,
    p_column_ids: columnIds,
  })

  fail(error)
}
