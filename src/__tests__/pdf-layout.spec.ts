import { describe, expect, it } from 'vitest'
import { layoutText, type LayoutItem } from '@/lib/pdf-layout'

function item(str: string, x: number, y: number, width = str.length * 5): LayoutItem {
  return { str, x, xEnd: x + width, y }
}

describe('layoutText', () => {
  it('moves a left date column onto the entry line in the right column', () => {
    const text = layoutText([
      item('2019 – 2021', 50, 700),
      item('Engineer, Acme', 200, 700),
      item('Built the platform.', 200, 686),
      item('2017 – 2019', 50, 660),
      item('Analyst, Beta', 200, 660),
      item('Built dashboards.', 200, 646),
      item('2013 – 2016', 50, 620),
      item('BSc Computer Science, University of Cape Town', 200, 620),
      item('Honours', 200, 606),
    ])

    expect(text.split('\n')).toEqual([
      'Engineer, Acme 2019 – 2021',
      'Built the platform.',
      'Analyst, Beta 2017 – 2019',
      'Built dashboards.',
      'BSc Computer Science, University of Cape Town 2013 – 2016',
      'Honours',
    ])
  })

  it('places a left label column above the content it labels', () => {
    const text = layoutText([
      item('Work Experience', 50, 700),
      item('Engineer, Acme 2019 – 2021', 200, 700),
      item('Built the platform.', 200, 686),
      item('Analyst, Beta 2017 – 2019', 200, 660),
      item('Built dashboards.', 200, 640),
      item('Education', 50, 600),
      item('BSc Computer Science, University of Cape Town 2013 – 2016', 200, 600),
      item('Honours', 200, 586),
      item('Skills', 50, 560),
      item('Figma, React', 200, 560),
    ])

    const lines = text.split('\n')

    expect(lines.slice(0, 3)).toEqual([
      'Work Experience',
      'Engineer, Acme 2019 – 2021',
      'Built the platform.',
    ])
    expect(lines).toContain('Education')
    expect(lines.indexOf('Education')).toBe(lines.indexOf('Skills') - 3)
  })

  it('reads a sidebar column before the main column instead of interleaving them', () => {
    const text = layoutText([
      item('jane@example.com', 50, 700),
      item('Work Experience', 250, 700),
      item('+27 82 555 0100', 50, 686),
      item('Engineer, Acme', 250, 686),
      item('Figma', 50, 672),
      item('2019 – 2021', 250, 672),
      item('React', 50, 658),
      item('Built the platform.', 250, 658),
      item('TypeScript', 50, 644),
      item('Analyst, Beta', 250, 644),
      item('Jira', 50, 630),
      item('2017 – 2019', 250, 630),
    ])

    expect(text).toContain('Jira\n\nWork Experience\nEngineer, Acme\n2019 – 2021')
    expect(text.indexOf('jane@example.com')).toBeLessThan(text.indexOf('Work Experience'))
  })

  it('keeps a single column with right-aligned dates on one line', () => {
    const text = layoutText([
      item('Engineer, Acme', 50, 700),
      item('2019 – 2021', 450, 700),
      item('Built it.', 50, 686),
      item('Analyst, Beta', 50, 660),
      item('2017 – 2019', 450, 660),
      item('Built dashboards.', 50, 646),
      item('BSc Computer Science', 50, 620),
      item('2013 – 2016', 450, 620),
      item('Honours', 50, 606),
    ])

    expect(text.split('\n')).toEqual([
      'Engineer, Acme 2019 – 2021',
      'Built it.',
      'Analyst, Beta 2017 – 2019',
      'Built dashboards.',
      'BSc Computer Science 2013 – 2016',
      'Honours',
    ])
  })

  it('keeps a full-width header above a two-column body', () => {
    const text = layoutText([
      item('Jane Doe', 50, 760, 400),
      item('2019 – 2021', 50, 700),
      item('Engineer, Acme', 200, 700),
      item('Built the platform.', 200, 686),
      item('2017 – 2019', 50, 660),
      item('Analyst, Beta', 200, 660),
      item('Built dashboards.', 200, 646),
      item('2013 – 2016', 50, 620),
      item('BSc Computer Science, University of Cape Town', 200, 620),
      item('Honours', 200, 606),
    ])

    const lines = text.split('\n')

    expect(lines[0]).toBe('Jane Doe')
    expect(lines[1]).toBe('Engineer, Acme 2019 – 2021')
  })

  it('joins words on a row and leaves too-short text alone', () => {
    expect(layoutText([item('Hello', 10, 100), item('world', 60, 100)])).toBe('Hello world')
    expect(layoutText([item('A', 10, 100, 5), item('B', 15, 100, 5)])).toBe('AB')
  })
})
