import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LOGO_SVG,
  MAX_SVG_BYTES,
  SvgRejected,
  sanitizeSvg,
} from '../../supabase/functions/_shared/svg'

const VALID =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#2a6df4"/><circle cx="32" cy="32" r="12" fill="white"/></svg>'

function wrap(inner: string, attributes = ''): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"${attributes}>${inner}</svg>`
}

describe('sanitizeSvg: what is kept', () => {
  it('keeps a plain logo unchanged apart from normalising', () => {
    expect(sanitizeSvg(VALID)).toBe(VALID)
  })

  it('keeps the bundled default logo', () => {
    expect(sanitizeSvg(DEFAULT_LOGO_SVG)).toContain('<path')
  })

  it('accepts the XML declaration, a byte order mark, comments, and whitespace', () => {
    const input = `\ufeff<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by a designer -->\n${VALID}\n`

    expect(sanitizeSvg(input)).toBe(VALID)
  })

  it('accepts gradients, clip paths, groups, and references that stay inside the file', () => {
    const input = wrap(
      '<defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><clipPath id="c1"><rect width="5" height="5"/></clipPath></defs><g clip-path="url(#c1)" transform="translate(1 1)"><path d="M0 0L10 10Z" fill="url(#g1)" stroke="currentColor" stroke-width="2"/></g>',
    )

    expect(sanitizeSvg(input)).toContain('fill="url(#g1)"')
  })

  it('adds the namespace and a viewBox when only unitless dimensions exist', () => {
    const output = sanitizeSvg('<svg width="40" height="20"><rect width="40" height="20"/></svg>')

    expect(output).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(output).toContain('viewBox="0 0 40 20"')
  })

  it('accepts single-quoted attributes and rebuilds them with double quotes', () => {
    expect(sanitizeSvg("<svg viewBox='0 0 4 4'><rect width='4' height='4'/></svg>")).toContain(
      'width="4"',
    )
  })
})

describe('sanitizeSvg: hostile files are rejected', () => {
  const payloads: Array<[string, string]> = [
    ['a script element', wrap('<script>alert(1)</script>')],
    ['a script element with a CDATA body', wrap('<script><![CDATA[alert(1)]]></script>')],
    ['an uppercase script element', wrap('<SCRIPT>alert(1)</SCRIPT>')],
    ['an inline event handler', wrap('<rect width="1" height="1" onload="alert(1)"/>')],
    ['an onclick handler', wrap('<circle r="1" onclick="alert(1)"/>')],
    [
      'an onmouseover handler on the root',
      wrap('<rect width="1" height="1"/>', ' onmouseover="alert(1)"'),
    ],
    ['foreignObject', wrap('<foreignObject width="10" height="10"><div>x</div></foreignObject>')],
    ['an embedded HTML body', wrap('<body onload="alert(1)"/>')],
    ['an iframe', wrap('<iframe src="https://evil.example"/>')],
    ['an image element', wrap('<image href="https://evil.example/x.png" width="1" height="1"/>')],
    [
      'an image element with a data URI',
      wrap('<image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" width="1" height="1"/>'),
    ],
    ['a use element', wrap('<use href="https://evil.example/x.svg#a"/>')],
    ['a use element with xlink', wrap('<use xlink:href="#a"/>')],
    ['an anchor', wrap('<a href="javascript:alert(1)"><rect width="1" height="1"/></a>')],
    [
      'a javascript url in an attribute',
      wrap('<rect width="1" height="1" fill="javascript:alert(1)"/>'),
    ],
    [
      'an external url in a paint attribute',
      wrap('<rect width="1" height="1" fill="url(https://evil.example/x#a)"/>'),
    ],
    [
      'a protocol-relative url in a paint attribute',
      wrap('<rect width="1" height="1" fill="url(//evil.example/x)"/>'),
    ],
    [
      'a data url in a paint attribute',
      wrap('<rect width="1" height="1" fill="url(data:image/svg+xml,x)"/>'),
    ],
    ['a style element', wrap('<style>@import url(https://evil.example/x.css);</style>')],
    ['a style attribute', wrap('<rect width="1" height="1" style="fill:red"/>')],
    ['a class attribute', wrap('<rect width="1" height="1" class="x"/>')],
    ['an animate element', wrap('<animate attributeName="href" values="javascript:alert(1)"/>')],
    ['a set element', wrap('<set attributeName="onmouseover" to="alert(1)"/>')],
    ['an animateTransform element', wrap('<animateTransform attributeName="transform"/>')],
    ['a nested svg with a script', wrap('<svg><script>alert(1)</script></svg>')],
    ['a DOCTYPE', '<!DOCTYPE svg SYSTEM "http://evil.example/x.dtd">' + VALID],
    ['an internal entity declaration', '<!DOCTYPE svg [<!ENTITY x "boom">]>' + VALID],
    ['an entity reference in a value', wrap('<rect width="&x;" height="1"/>')],
    ['a character reference in a value', wrap('<rect width="&#49;" height="1"/>')],
    [
      'a billion laughs payload',
      '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]>' +
        wrap('<rect width="1" height="1"/>'),
    ],
    [
      'a processing instruction',
      wrap('<?xml-stylesheet href="x.css"?><rect width="1" height="1"/>'),
    ],
    ['an xml-stylesheet before the root', '<?xml-stylesheet href="x.css"?>' + VALID],
    ['a CDATA section', wrap('<![CDATA[x]]>')],
    ['text content', wrap('<rect width="1" height="1"/>hello')],
    ['a text element', wrap('<text x="0" y="0">hi</text>')],
    ['a title element', wrap('<title>x</title>')],
    ['a switch element', wrap('<switch><rect width="1" height="1"/></switch>')],
    ['a filter element', wrap('<filter id="f"><feImage href="https://evil.example"/></filter>')],
    ['a mask element', wrap('<mask id="m"><rect width="1" height="1"/></mask>')],
    ['a pattern element', wrap('<pattern id="p" width="1" height="1"/>')],
    ['a marker element', wrap('<marker id="m"/>')],
    ['a symbol element', wrap('<symbol id="s"/>')],
    ['a font element', wrap('<font/>')],
    ['an unknown attribute', wrap('<rect width="1" height="1" data-x="1"/>')],
    ['an xlink attribute', wrap('<rect width="1" height="1" xlink:href="#a"/>')],
    [
      'a namespace declaration for another namespace',
      '<svg xmlns="http://www.w3.org/1999/xhtml" viewBox="0 0 1 1"/>',
    ],
    [
      'an extra xmlns:xlink declaration',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1 1"/>',
    ],
    ['a prefixed element', wrap('<svg:rect width="1" height="1"/>')],
    ['a duplicate attribute', wrap('<rect width="1" width="2" height="1"/>')],
    ['an attribute without quotes', wrap('<rect width=1 height="1"/>')],
    ['a quote inside a value', wrap('<rect width=\'1"onload="alert(1)\' height="1"/>')],
    ['an angle bracket inside a value', wrap('<rect width="1" height="1" fill="a>b"/>')],
    ['a backslash inside a value', wrap('<rect width="1" height="1" fill="a\\b"/>')],
    ['a path with letters outside the path grammar', wrap('<path d="M0 0 javascript:alert(1)"/>')],
    ['a path with an uppercase script word', wrap('<path d="M0 0 SCRIPT"/>')],
    ['a transform with a function call', wrap('<g transform="translate(1) url(#a)"/>')],
    [
      'a clip-path pointing outside the file',
      wrap('<g clip-path="url(https://evil.example/x#a)"/>'),
    ],
    ['an id with a space', wrap('<g id="a b"/>')],
    ['a root that is not svg', '<html xmlns="http://www.w3.org/1999/xhtml"></html>'],
    ['two roots', VALID + VALID],
    ['an unclosed element', '<svg viewBox="0 0 1 1"><rect width="1" height="1">'],
    [
      'a mismatched closing tag',
      '<svg viewBox="0 0 1 1"><rect width="1" height="1"></circle></svg>',
    ],
    ['a stray closing tag', '</svg>'],
    ['an unterminated tag', '<svg viewBox="0 0 1 1"'],
    ['a comment that never ends', '<svg viewBox="0 0 1 1"><!-- x</svg>'],
    ['a comment with a double dash inside', '<svg viewBox="0 0 1 1"><!-- a -- b --></svg>'],
    ['a NUL byte', VALID.replace('rect', 'rect\u0000')],
    ['a control character', VALID.replace('<rect', '\u0001<rect')],
    ['a C1 control character', VALID.replace('<rect', '\u0085<rect')],
    ['a lone surrogate', VALID.replace('<rect', '\ud800<rect')],
    ['a right-to-left override', VALID.replace('#2a6df4', '#2a6df4\u202e')],
    ['plain text', 'hello'],
    ['an HTML page', '<!doctype html><html><body><script>alert(1)</script></body></html>'],
    ['JSON', '{"svg": true}'],
    ['an empty string', ''],
    ['whitespace only', '   \n  '],
    [
      'a missing viewBox with unit dimensions',
      '<svg width="10px" height="10px"><rect width="1" height="1"/></svg>',
    ],
    ['a missing viewBox and no dimensions', '<svg><rect width="1" height="1"/></svg>'],
  ]

  it.each(payloads)('rejects %s', (_label, input) => {
    expect(() => sanitizeSvg(input)).toThrow(SvgRejected)
  })

  it('rejects a file over 100 KB', () => {
    const big = `<svg viewBox="0 0 1 1"><path d="M${'0 '.repeat(MAX_SVG_BYTES)}"/></svg>`

    expect(() => sanitizeSvg(big)).toThrow('larger than 100 KB')
  })

  it('rejects a file with too many elements', () => {
    const many = wrap('<rect width="1" height="1"/>'.repeat(401))

    expect(() => sanitizeSvg(many)).toThrow('too complex')
  })

  it('rejects a file nested too deeply', () => {
    const deep = wrap('<g>'.repeat(14) + '</g>'.repeat(14))

    expect(() => sanitizeSvg(deep)).toThrow('too deeply nested')
  })

  it('does not hang on pathological input', () => {
    const started = Date.now()

    expect(() => sanitizeSvg('<svg viewBox="0 0 1 1" ' + 'a'.repeat(50000))).toThrow(SvgRejected)
    expect(() => sanitizeSvg('<svg viewBox="0 0 1 1">' + '<g>'.repeat(5000))).toThrow(SvgRejected)
    expect(() => sanitizeSvg('<svg viewBox="' + '1 '.repeat(20000) + '"/>')).toThrow(SvgRejected)
    expect(Date.now() - started).toBeLessThan(2000)
  })
})

describe('sanitizeSvg: the output is safe by construction', () => {
  const inputs = [VALID, DEFAULT_LOGO_SVG, wrap('<g id="a"><path d="M0 0L5 5" stroke="#000"/></g>')]

  it.each(inputs)('never contains anything that can run or load', (input) => {
    const output = sanitizeSvg(input)

    expect(output).not.toMatch(
      /<script|javascript:|on[a-z]+\s*=|<style|<image|<use|<a[\s>]|<!|<\?|&/i,
    )
    expect(output).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/i)
    expect(
      [...output].every((char) => {
        const code = char.charCodeAt(0)

        return code >= 32 || code === 9 || code === 10 || code === 13
      }),
    ).toBe(true)
  })

  it('is idempotent', () => {
    const once = sanitizeSvg(VALID)

    expect(sanitizeSvg(once)).toBe(once)
  })
})
