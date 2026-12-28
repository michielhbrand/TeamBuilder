import { describe, expect, it } from 'vitest'
import { stripPageFurniture, type PdfPageText } from '@/lib/pdf-text'

function pages(texts: string[]): PdfPageText[] {
  return texts.map((text, index) => ({ pageNumber: index + 1, text, scanned: false }))
}

describe('stripPageFurniture', () => {
  it('removes page numbers and keeps a repeated header once', () => {
    const result = stripPageFurniture(
      pages([
        'Jane Doe CV\nExperience\nEngineer, Acme\nPage 1 of 2',
        'Jane Doe CV\nAnalyst, Beta\n2',
      ]),
    )

    expect(result[0]?.text).toBe('Jane Doe CV\nExperience\nEngineer, Acme')
    expect(result[1]?.text).toBe('Analyst, Beta')
  })

  it('removes every copy of repeated furniture when keepFirst is false', () => {
    const result = stripPageFurniture(
      pages(['Confidential\nEngineer, Acme', 'Confidential\nAnalyst, Beta']),
      false,
    )

    expect(result.map((page) => page.text)).toEqual(['Engineer, Acme', 'Analyst, Beta'])
  })

  it('leaves unique lines and single pages untouched', () => {
    const result = stripPageFurniture(pages(['Jane Doe\nEngineer, Acme\n2019 - 2021']))

    expect(result[0]?.text).toBe('Jane Doe\nEngineer, Acme\n2019 - 2021')
  })

  it('does not remove repeated lines from the middle of a page', () => {
    const body = 'Line one\nLine two\nLine three\nShared line\nLine four\nLine five\nLine six'
    const result = stripPageFurniture(pages([body, body]), false)

    expect(result[0]?.text).toContain('Shared line')
  })
})
