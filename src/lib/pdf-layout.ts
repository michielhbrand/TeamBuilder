export interface LayoutItem {
  str: string
  x: number
  xEnd: number
  y: number
}

interface Row {
  y: number
  items: LayoutItem[]
}

interface TextRow {
  y: number
  text: string
  before?: string
}

interface SplitRow {
  left: LayoutItem[]
  right: LayoutItem[]
  crossing: boolean
}

const ROW_TOLERANCE = 3
const RAIL_TOLERANCE = 6
const MIN_GUTTER = 12
const MIN_ROWS = 4
const MIN_WIDTH = 200
const MIN_BOTH_ROWS = 3
const MAX_CROSS_SHARE = 0.2
const MIN_START_SHARE = 0.7
const RAIL_SHARE = 0.6
const WORD_GAP = 1.5

const DATE_LIKE_RE = /\b(?:19|20)\d{2}\b|\b(?:present|current|ongoing|to date)\b/i
const RANGE_END_RE = /(?:-|–|—|\bto\b)\s*$/i
const LABEL_RE =
  /^(?:education|qualifications?|(?:work |professional )?experience|employment(?: history)?|work history|skills|projects|certifications?|achievements|references|languages|interests|profile|summary)$/i

function isDateLike(text: string): boolean {
  return text.length <= 40 && DATE_LIKE_RE.test(text)
}

function isLabelLike(text: string): boolean {
  return text.length <= 30 && LABEL_RE.test(text.trim().replace(/:$/, ''))
}

function buildRows(items: LayoutItem[]): Row[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x)
  const rows: Row[] = []

  for (const item of sorted) {
    const row = rows[rows.length - 1]

    if (row && Math.abs(row.y - item.y) <= ROW_TOLERANCE) {
      row.items.push(item)
    } else {
      rows.push({ y: item.y, items: [item] })
    }
  }

  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x)
  }

  return rows
}

function rowText(items: LayoutItem[]): string {
  let output = ''
  let lastEnd: number | null = null

  for (const item of items) {
    if (lastEnd !== null && item.x - lastEnd > WORD_GAP) {
      output += ' '
    }

    output += item.str
    lastEnd = item.xEnd
  }

  return output
}

function splitRow(row: Row, gutter: number): SplitRow {
  const left = row.items.filter((item) => item.xEnd <= gutter)
  const right = row.items.filter((item) => item.x >= gutter)
  const lastLeft = left[left.length - 1]
  const firstRight = right[0]
  const straddles = left.length + right.length < row.items.length
  const tooClose = Boolean(lastLeft && firstRight && firstRight.x - lastLeft.xEnd < MIN_GUTTER)

  return { left, right, crossing: straddles || tooClose }
}

function findGutter(rows: Row[]): number | null {
  const filled = rows.filter((row) => row.items.length)

  if (filled.length < MIN_ROWS) {
    return null
  }

  const minX = Math.min(...filled.map((row) => row.items[0]?.x ?? Infinity))
  const maxX = Math.max(...filled.map((row) => row.items[row.items.length - 1]?.xEnd ?? 0))
  const width = maxX - minX

  if (width < MIN_WIDTH) {
    return null
  }

  const candidates = new Set<number>()

  for (const row of filled) {
    for (let index = 0; index < row.items.length - 1; index += 1) {
      const current = row.items[index]
      const next = row.items[index + 1]

      if (current && next && next.x - current.xEnd >= MIN_GUTTER) {
        candidates.add(Math.round((current.xEnd + next.x) / 2))
      }
    }
  }

  let best: number | null = null
  let bestBoth = 0

  for (const gutter of candidates) {
    if (gutter < minX + 0.12 * width || gutter > minX + 0.8 * width) {
      continue
    }

    let both = 0
    let crossing = 0
    const starts = new Map<number, number>()
    let rightRows = 0

    for (const row of filled) {
      const split = splitRow(row, gutter)

      if (split.crossing) {
        crossing += 1
        continue
      }

      const firstRight = split.right[0]

      if (firstRight) {
        const key = Math.round(firstRight.x / 4)
        starts.set(key, (starts.get(key) ?? 0) + 1)
        rightRows += 1
      }

      if (split.left.length && firstRight) {
        both += 1
      }
    }

    const modal = Math.max(0, ...starts.values())

    if (
      both < MIN_BOTH_ROWS ||
      crossing > MAX_CROSS_SHARE * filled.length ||
      modal < MIN_START_SHARE * rightRows
    ) {
      continue
    }

    if (both > bestBoth) {
      best = gutter
      bestBoth = both
    }
  }

  return best
}

function joinWrappedDates(rows: TextRow[]): TextRow[] {
  const joined: TextRow[] = []

  for (const row of rows) {
    const previous = joined[joined.length - 1]

    if (previous && RANGE_END_RE.test(previous.text) && isDateLike(row.text)) {
      previous.text = `${previous.text} ${row.text}`
    } else {
      joined.push({ ...row })
    }
  }

  return joined
}

function totalLength(rows: TextRow[]): number {
  return rows.reduce((sum, row) => sum + row.text.length, 0)
}

function pickRail(left: TextRow[], right: TextRow[]): 'left' | 'right' | null {
  const side = totalLength(left) <= totalLength(right) ? 'left' : 'right'
  const rows = joinWrappedDates(side === 'left' ? left : right)
  const railLike = rows.filter((row) => isDateLike(row.text) || isLabelLike(row.text))

  return rows.length && railLike.length / rows.length >= RAIL_SHARE ? side : null
}

function mergeRail(main: TextRow[], rail: TextRow[]): string[] {
  const merged = main.map((row) => ({ ...row }))
  const claimed = new Set<TextRow>()
  const extras: TextRow[] = []

  for (const row of joinWrappedDates(rail)) {
    let target: TextRow | undefined
    let nearest = RAIL_TOLERANCE + 1

    for (const candidate of merged) {
      const distance = Math.abs(candidate.y - row.y)

      if (!claimed.has(candidate) && distance < nearest) {
        nearest = distance
        target = candidate
      }
    }

    if (!target) {
      extras.push(row)
      continue
    }

    claimed.add(target)

    if (isDateLike(row.text)) {
      target.text = `${target.text} ${row.text}`
    } else {
      target.before = row.text
    }
  }

  return [...merged, ...extras]
    .sort((a, b) => b.y - a.y)
    .flatMap((row) => (row.before ? [row.before, row.text] : [row.text]))
}

function zoneLines(zone: Row[], gutter: number): string[] {
  const left: TextRow[] = []
  const right: TextRow[] = []

  for (const row of zone) {
    const split = splitRow(row, gutter)

    if (split.left.length) {
      left.push({ y: row.y, text: rowText(split.left) })
    }

    if (split.right.length) {
      right.push({ y: row.y, text: rowText(split.right) })
    }
  }

  if (!left.length || !right.length) {
    return [...left, ...right].map((row) => row.text)
  }

  const rail = pickRail(left, right)

  if (rail === 'left') {
    return mergeRail(right, left)
  }

  if (rail === 'right') {
    return mergeRail(left, right)
  }

  return [...left.map((row) => row.text), '', ...right.map((row) => row.text)]
}

export function layoutText(items: LayoutItem[]): string {
  const rows = buildRows(items)
  const gutter = findGutter(rows)

  if (gutter === null) {
    return rows.map((row) => rowText(row.items)).join('\n')
  }

  const lines: string[] = []
  let zone: Row[] = []

  const flush = (): void => {
    if (zone.length) {
      lines.push(...zoneLines(zone, gutter))
      zone = []
    }
  }

  for (const row of rows) {
    if (splitRow(row, gutter).crossing) {
      flush()
      lines.push(rowText(row.items))
    } else {
      zone.push(row)
    }
  }

  flush()
  return lines.join('\n')
}
