// Organization logos are uploaded by users and later shown to every member, so an SVG is treated as
// hostile input. This module does not try to clean a file: it parses a small, strict subset of SVG
// and rebuilds the file from the parts it understood. Anything else is rejected.
//
//   * elements and attributes come from fixed allowlists (exact, case-sensitive names)
//   * every attribute value must match a pattern for its attribute, and may never contain
//     quotes, angle brackets, ampersands, backslashes, or control characters
//   * no text, no style, no scripts, no links or images, no DOCTYPE, entities, CDATA, or processing
//     instructions (only the plain XML declaration is dropped), no namespaces besides xmlns
//   * paint and clip references may only point inside the file (`url(#id)`)

export class SvgRejected extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SvgRejected'
  }
}

export const MAX_SVG_BYTES = 100 * 1024
const MAX_ELEMENTS = 400
const MAX_DEPTH = 12
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

const ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
])

const NUMBER = String.raw`-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`
const LENGTH = new RegExp(`^${NUMBER}(?:px|%|em|rem|pt)?$`)
const UNITLESS = new RegExp(`^${NUMBER}$`)
const VIEW_BOX = new RegExp(`^${NUMBER}(?:[ ,]+${NUMBER}){3}$`)
const PAINT_REFERENCE = /^url\(#[A-Za-z][A-Za-z0-9_-]{0,40}\)$/
const COLOR =
  /^(?:none|currentColor|#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[a-zA-Z]{3,20}|rgba?\([\d.%\s,]{1,40}\))$/
const TRANSFORM =
  /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([-0-9eE.,\s+]{0,120}\)\s*){0,8}$/

type Validator = (value: string) => boolean

const paint: Validator = (value) => COLOR.test(value) || PAINT_REFERENCE.test(value)
const oneOf =
  (...options: string[]): Validator =>
  (value) =>
    options.includes(value)

const ATTRIBUTES: Record<string, Validator> = {
  d: (value) => value.length <= 20000 && /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]*$/.test(value),
  points: (value) => value.length <= 20000 && /^[0-9eE.,\s+-]*$/.test(value),
  transform: (value) => TRANSFORM.test(value),
  gradientTransform: (value) => TRANSFORM.test(value),
  viewBox: (value) => VIEW_BOX.test(value),
  preserveAspectRatio: (value) => /^[a-zA-Z\s]{1,40}$/.test(value),
  fill: paint,
  stroke: paint,
  'stop-color': paint,
  'clip-path': (value) => PAINT_REFERENCE.test(value),
  'fill-rule': oneOf('evenodd', 'nonzero'),
  'clip-rule': oneOf('evenodd', 'nonzero'),
  'stroke-linecap': oneOf('butt', 'round', 'square'),
  'stroke-linejoin': oneOf('miter', 'round', 'bevel'),
  gradientUnits: oneOf('userSpaceOnUse', 'objectBoundingBox'),
  id: (value) => /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(value),
  version: (value) => /^1\.[01]$/.test(value),
  xmlns: (value) => value === SVG_NAMESPACE,
}

for (const name of [
  'x',
  'y',
  'cx',
  'cy',
  'fx',
  'fy',
  'r',
  'rx',
  'ry',
  'x1',
  'x2',
  'y1',
  'y2',
  'width',
  'height',
  'stroke-width',
]) {
  ATTRIBUTES[name] = (value) => LENGTH.test(value)
}

for (const name of ['opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'offset']) {
  ATTRIBUTES[name] = (value) => LENGTH.test(value)
}

interface Node {
  name: string
  attributes: Array<[string, string]>
  children: Node[]
}

const ATTRIBUTE_PATTERN = /^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(?:"([^"<>&\\]*)"|'([^'<>&\\]*)')/

function assertCleanCharacters(text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)

    if (code === 0xfffe || code === 0xffff || (code >= 0xd800 && code <= 0xdfff)) {
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(index + 1)

        if (next >= 0xdc00 && next <= 0xdfff) {
          index += 1
          continue
        }
      }

      throw new SvgRejected('The file contains invalid characters.')
    }

    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159)) {
      throw new SvgRejected('The file contains control characters.')
    }
  }
}

function stripComments(text: string): string {
  let output = ''
  let cursor = 0

  for (;;) {
    const start = text.indexOf('<!--', cursor)

    if (start === -1) {
      return output + text.slice(cursor)
    }

    const end = text.indexOf('-->', start + 4)

    if (end === -1 || text.slice(start + 4, end).includes('--')) {
      throw new SvgRejected('The file contains a malformed comment.')
    }

    output += text.slice(cursor, start)
    cursor = end + 3
  }
}

function parse(text: string): Node {
  const stack: Node[] = []
  let root: Node | null = null
  let elements = 0
  let index = 0

  while (index < text.length) {
    if (text[index] !== '<') {
      const next = text.indexOf('<', index)
      const chunk = text.slice(index, next === -1 ? text.length : next)

      if (chunk.trim() !== '') {
        throw new SvgRejected('Text is not allowed inside a logo.')
      }

      index = next === -1 ? text.length : next
      continue
    }

    if (text[index + 1] === '/') {
      const closing = /^<\/([A-Za-z][A-Za-z0-9]*)\s*>/.exec(text.slice(index, index + 80))
      const open = stack.pop()

      if (!closing || !open || closing[1] !== open.name) {
        throw new SvgRejected('The file is not well formed.')
      }

      index += closing[0].length
      continue
    }

    const opening = /^<([A-Za-z][A-Za-z0-9]*)/.exec(text.slice(index, index + 40))

    if (!opening || !opening[1] || !ELEMENTS.has(opening[1])) {
      throw new SvgRejected('The file uses an element that is not allowed.')
    }

    const node: Node = { name: opening[1], attributes: [], children: [] }
    const seen = new Set<string>()
    let cursor = index + opening[0].length
    let selfClosing = false
    let closed = false
    let needsSpace = true

    while (cursor < text.length) {
      const rest = text.slice(cursor, cursor + 24000)
      const space = /^\s+/.exec(rest)

      if (space) {
        cursor += space[0].length
        needsSpace = false
        continue
      }

      if (rest.startsWith('/>')) {
        selfClosing = true
        closed = true
        cursor += 2
        break
      }

      if (rest.startsWith('>')) {
        closed = true
        cursor += 1
        break
      }

      const attribute = ATTRIBUTE_PATTERN.exec(rest)

      if (!attribute || needsSpace) {
        throw new SvgRejected('The file contains an attribute that is not allowed.')
      }

      const name = attribute[1] as string
      const value = attribute[2] ?? attribute[3] ?? ''
      const validate = ATTRIBUTES[name]

      if (!validate || seen.has(name)) {
        throw new SvgRejected(`The attribute "${name}" is not allowed.`)
      }

      if (name === 'xmlns' && node.name !== 'svg') {
        throw new SvgRejected('The file contains an attribute that is not allowed.')
      }

      if (!validate(value.trim())) {
        throw new SvgRejected(`The value of "${name}" is not allowed.`)
      }

      seen.add(name)
      node.attributes.push([name, value.trim()])
      cursor += attribute[0].length
      needsSpace = true
    }

    if (!closed) {
      throw new SvgRejected('The file is not well formed.')
    }

    elements += 1

    if (elements > MAX_ELEMENTS) {
      throw new SvgRejected('The logo is too complex.')
    }

    const parent = stack[stack.length - 1]

    if (parent) {
      parent.children.push(node)
    } else if (root) {
      throw new SvgRejected('The file has more than one root element.')
    } else {
      if (node.name !== 'svg') {
        throw new SvgRejected('The file must be an SVG image.')
      }

      root = node
    }

    if (!selfClosing) {
      stack.push(node)

      if (stack.length > MAX_DEPTH) {
        throw new SvgRejected('The logo is too deeply nested.')
      }
    }

    index = cursor
  }

  if (stack.length > 0 || !root) {
    throw new SvgRejected('The file is not well formed.')
  }

  return root
}

function serialize(node: Node): string {
  const attributes = node.attributes.map(([name, value]) => ` ${name}="${value}"`).join('')

  if (node.children.length === 0) {
    return `<${node.name}${attributes}/>`
  }

  return `<${node.name}${attributes}>${node.children.map(serialize).join('')}</${node.name}>`
}

export function sanitizeSvg(input: string): string {
  if (typeof input !== 'string' || input.length === 0) {
    throw new SvgRejected('The file is empty.')
  }

  if (new TextEncoder().encode(input).byteLength > MAX_SVG_BYTES) {
    throw new SvgRejected('The logo is larger than 100 KB.')
  }

  let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  assertCleanCharacters(text)

  text = text.replace(
    /^\s*<\?xml\s+version="1\.[01]"(?:\s+encoding="[Uu][Tt][Ff]-8")?(?:\s+standalone="(?:yes|no)")?\s*\?>/,
    '',
  )
  text = stripComments(text)

  if (/<[!?]/.test(text)) {
    throw new SvgRejected('The file contains markup that is not allowed.')
  }

  const root = parse(text.trim())
  const attributes = new Map(root.attributes)

  if (!attributes.has('xmlns')) {
    root.attributes.unshift(['xmlns', SVG_NAMESPACE])
  }

  if (!attributes.has('viewBox')) {
    const width = attributes.get('width')
    const height = attributes.get('height')

    if (!width || !height || !UNITLESS.test(width) || !UNITLESS.test(height)) {
      throw new SvgRejected('The logo needs a viewBox.')
    }

    root.attributes.push(['viewBox', `0 0 ${width} ${height}`])
  }

  const output = serialize(root)

  if (new TextEncoder().encode(output).byteLength > MAX_SVG_BYTES) {
    throw new SvgRejected('The logo is larger than 100 KB.')
  }

  return output
}

export const DEFAULT_LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#2a6df4"/><path d="M20 22h24M32 22v22" stroke="#ffffff" stroke-width="6" stroke-linecap="round" fill="none"/></svg>'
