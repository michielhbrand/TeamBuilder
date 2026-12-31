import { describe, expect, it } from 'vitest'
import { SvgRejected, sanitizeSvg } from '../../supabase/functions/_shared/svg'

function wrap(inner: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inner}</svg>`
}

// Empty elements carry no text for the text check to catch, so only the element allowlist stops
// them. Each must be refused on its own, whatever else the file contains.
const FORBIDDEN_ELEMENTS = [
  'script',
  'style',
  'foreignObject',
  'image',
  'use',
  'a',
  'animate',
  'set',
  'animateTransform',
  'animateMotion',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'video',
  'audio',
  'text',
  'tspan',
  'title',
  'desc',
  'filter',
  'mask',
  'pattern',
  'marker',
  'symbol',
  'switch',
  'view',
  'cursor',
  'font',
]

const FORBIDDEN_ATTRIBUTES = [
  'src',
  'href',
  'xlink:href',
  'action',
  'formaction',
  'srcset',
  'data',
  'onload',
  'onerror',
  'onfocus',
  'onbegin',
  'style',
  'class',
  'lang',
  'xml:base',
  'requiredExtensions',
  'systemLanguage',
  'attributeName',
  'values',
  'begin',
  'to',
]

describe('sanitizeSvg: allowlists', () => {
  it.each(FORBIDDEN_ELEMENTS)('rejects an empty %s element', (name) => {
    expect(() => sanitizeSvg(wrap(`<${name}/>`))).toThrow('element that is not allowed')
    expect(() => sanitizeSvg(wrap(`<${name}></${name}>`))).toThrow('element that is not allowed')
  })

  it.each(FORBIDDEN_ATTRIBUTES)('rejects the %s attribute on an allowed element', (name) => {
    expect(() => sanitizeSvg(wrap(`<rect width="1" height="1" ${name}="x"/>`))).toThrow(SvgRejected)
  })

  it('rejects character and entity references anywhere in a value', () => {
    const amp = String.fromCharCode(38)

    for (const reference of [`${amp}lt;`, `${amp}#60;`, `${amp}#x3c;`, `${amp}amp;`, `${amp}x;`]) {
      expect(() => sanitizeSvg(wrap(`<rect width="1" height="1" fill="a${reference}b"/>`))).toThrow(
        SvgRejected,
      )
    }
  })

  it('rejects a DOCTYPE even when it is the only unusual thing in the file', () => {
    expect(() => sanitizeSvg('<!DOCTYPE svg>' + wrap('<rect width="1" height="1"/>'))).toThrow(
      'markup that is not allowed',
    )
  })
})
