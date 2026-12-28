// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { layoutText } from '@/lib/pdf-layout'
import { normalizePdfText, stripPageFurniture } from '@/lib/pdf-text'
import { extractApplicantDraft } from '@/lib/resume-import'

type Cell = [text: string, x: number, y: number]

async function makePdf(pages: Cell[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)

  for (const cells of pages) {
    const page = doc.addPage([595, 842])

    for (const [text, x, y] of cells) {
      page.drawText(text, { x, y, size: 10, font })
    }
  }

  return doc.save()
}

async function readCvText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise
  const pages: Array<{ pageNumber: number; text: string; scanned: boolean }> = []

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    const content = await (await doc.getPage(pageNumber)).getTextContent()
    const items = (content.items as Array<{ str: string; width: number; transform: number[] }>)
      .filter((item) => item.str.trim())
      .map((item) => ({
        str: item.str,
        x: item.transform[4] ?? 0,
        xEnd: (item.transform[4] ?? 0) + item.width,
        y: item.transform[5] ?? 0,
      }))

    pages.push({ pageNumber, text: normalizePdfText(layoutText(items)), scanned: false })
  }

  return stripPageFurniture(pages)
    .map((page) => page.text)
    .join('\n')
}

describe('two-column PDFs exported from Word tables', () => {
  it('reads a left date column beside the entry details across pages', async () => {
    const text = await readCvText(
      await makePdf([
        [
          ['Jane Doe', 50, 800],
          ['jane@example.com | +27 82 555 0100', 50, 786],
          ['Work Experience', 50, 750],
          ['2019 - 2021', 50, 720],
          ['Senior Engineer, Acme Corp', 180, 720],
          ['Built the platform.', 180, 706],
          ['2017 - 2019', 50, 670],
          ['Analyst, Beta Ltd', 180, 670],
          ['Built dashboards.', 180, 656],
        ],
        [
          ['Work Experience (continued)', 50, 780],
          ['2011 - 2012', 50, 750],
          ['Intern, Gamma Inc', 180, 750],
          ['Supported the team.', 180, 736],
          ['Education', 50, 690],
          ['2013 - 2016', 50, 660],
          ['BSc Computer Science, University of Cape Town', 180, 660],
          ['Honours project on robotics.', 180, 646],
        ],
      ]),
    )
    const draft = extractApplicantDraft(text)

    expect(draft.name).toBe('Jane Doe')
    expect(draft.experience.map((entry) => [entry.title, entry.organization])).toEqual([
      ['Senior Engineer', 'Acme Corp'],
      ['Analyst', 'Beta Ltd'],
      ['Intern', 'Gamma Inc'],
    ])
    expect(draft.experience[0]).toMatchObject({ start: '2019-01', end: '2021-12' })
    expect(draft.education).toHaveLength(1)
    expect(draft.education[0]).toMatchObject({
      title: 'BSc Computer Science',
      organization: 'University of Cape Town',
      start: '2013-01',
      end: '2016-12',
    })
  })

  it('reads a left label column beside the section content', async () => {
    const text = await readCvText(
      await makePdf([
        [
          ['Jane Doe', 50, 800],
          ['jane@example.com', 50, 786],
          ['Work Experience', 50, 740],
          ['Senior Engineer, Acme Corp 2019 - 2021', 180, 740],
          ['Built the platform.', 180, 726],
          ['Analyst, Beta Ltd 2017 - 2019', 180, 700],
          ['Built dashboards.', 180, 686],
          ['Education', 50, 640],
          ['BSc Computer Science, University of Cape Town 2013 - 2016', 180, 640],
          ['Honours', 180, 626],
          ['Skills', 50, 590],
          ['Figma, React', 180, 590],
        ],
      ]),
    )
    const draft = extractApplicantDraft(text)

    expect(draft.experience.map((entry) => entry.title)).toEqual(['Senior Engineer', 'Analyst'])
    expect(draft.education).toHaveLength(1)
    expect(draft.skills).toEqual(['Figma', 'React'])
  })
})
