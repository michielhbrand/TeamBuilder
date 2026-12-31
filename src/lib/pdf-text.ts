import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { layoutText, type LayoutItem } from '@/lib/pdf-layout'

export interface PdfPageText {
  pageNumber: number
  text: string
  scanned: boolean
}

export interface PdfTextProgress {
  message: string
  current?: number
  total?: number
}

export interface PdfTextOptions {
  signal?: AbortSignal
  onProgress?: (progress: PdfTextProgress) => void
  onPages?: (pages: PdfPageText[], ocrUsed: boolean) => void
  shouldOcr?: (pages: PdfPageText[], text: string) => boolean
  maxOcrPages?: number
  cacheKeyPrefix?: string
  readingMessage?: string
}

export interface PdfTextResult {
  pages: PdfPageText[]
  text: string
  ocrUsed: boolean
}

export const PDF_OCR_MAX_PAGES = 3
export const MIN_PDF_TEXT_LENGTH = 120

const PDF_MAX_RENDER_WIDTH = 1700
const PDF_MAX_RENDER_SCALE = 2.5
const OCR_CACHE_DB = 'teambuilder-ocr'
const OCR_CACHE_STORE = 'pages'
const OCR_CACHE_VERSION = 1

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null

async function loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
      return pdfjs
    })
  }

  return pdfjsPromise
}

export function normalizePdfText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\t/g, ' ')
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function combinePdfPages(pages: PdfPageText[]): string {
  return pages
    .map((page) => page.text)
    .filter(Boolean)
    .join('\n\n')
}

export function pageLooksScanned(text: string): boolean {
  return normalizePdfText(text).replace(/\s/g, '').length < 24
}

const PAGE_NUMBER_RE = /^(?:page\s*)?\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?$/i
const PAGE_EDGE_LINES = 3
const PAGE_FURNITURE_MAX_LENGTH = 80

function furnitureKey(line: string): string {
  return line.toLowerCase().replace(/\s+/g, ' ').trim()
}

function edgeLineIndexes(lines: string[]): Set<number> {
  const filled = lines.flatMap((line, index) => (line.trim() ? [index] : []))
  return new Set([...filled.slice(0, PAGE_EDGE_LINES), ...filled.slice(-PAGE_EDGE_LINES)])
}

export function stripPageFurniture(pages: PdfPageText[], keepFirst = true): PdfPageText[] {
  const lines = pages.map((page) => page.text.split('\n'))
  const edges = lines.map(edgeLineIndexes)
  const seenOn = new Map<string, number[]>()

  lines.forEach((pageLines, pageIndex) => {
    for (const index of edges[pageIndex] ?? []) {
      const line = pageLines[index]?.trim() ?? ''

      if (!line || line.length > PAGE_FURNITURE_MAX_LENGTH || PAGE_NUMBER_RE.test(line)) {
        continue
      }

      const key = furnitureKey(line)
      const found = seenOn.get(key) ?? []

      if (!found.includes(pageIndex)) {
        found.push(pageIndex)
      }

      seenOn.set(key, found)
    }
  })

  return pages.map((page, pageIndex) => {
    const edge = edges[pageIndex] ?? new Set<number>()
    const kept = (lines[pageIndex] ?? []).filter((line, index) => {
      if (!edge.has(index)) {
        return true
      }

      const value = line.trim()

      if (PAGE_NUMBER_RE.test(value)) {
        return false
      }

      const found = seenOn.get(furnitureKey(value))

      if (!found || found.length < 2) {
        return true
      }

      return keepFirst && found[0] === pageIndex
    })

    return { ...page, text: kept.join('\n').trim() }
  })
}

interface TextItemLike {
  str?: string
  hasEOL?: boolean
  width?: number
  transform?: number[]
}

function placeItems(items: TextItemLike[]): LayoutItem[] | null {
  const placed: LayoutItem[] = []

  for (const item of items) {
    if (typeof item.str !== 'string' || !item.str.trim()) {
      continue
    }

    const x = item.transform?.[4]
    const y = item.transform?.[5]

    if (typeof x !== 'number' || typeof y !== 'number') {
      return null
    }

    placed.push({ str: item.str, x, xEnd: x + (item.width ?? 0), y })
  }

  return placed.length ? placed : null
}

function textFromItems(items: TextItemLike[]): string {
  const placed = placeItems(items)

  if (placed) {
    return normalizePdfText(layoutText(placed))
  }

  let output = ''
  let lastY: number | null = null
  let lastXEnd: number | null = null

  for (const item of items) {
    if (typeof item.str !== 'string') {
      continue
    }

    if (!item.str) {
      if (item.hasEOL) {
        output += '\n'
        lastY = null
        lastXEnd = null
      }
      continue
    }

    const x = item.transform?.[4] ?? null
    const y = item.transform?.[5] ?? null
    const width = item.width ?? 0

    if (lastY !== null && y !== null) {
      if (Math.abs(y - lastY) > 1.5) {
        output += '\n'
        lastXEnd = null
      } else if (lastXEnd !== null && x !== null && x - lastXEnd > 1.5) {
        output += ' '
      }
    }

    output += item.str
    lastY = y
    lastXEnd = x !== null ? x + width : null

    if (item.hasEOL) {
      output += '\n'
      lastY = null
      lastXEnd = null
    }
  }

  return normalizePdfText(output)
}

async function readPageTexts(doc: PDFDocumentProxy, signal?: AbortSignal): Promise<PdfPageText[]> {
  const pages: PdfPageText[] = []

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    throwIfAborted(signal)
    const page = await doc.getPage(pageNumber)
    const content = await page.getTextContent()
    const text = textFromItems(content.items as TextItemLike[])

    pages.push({ pageNumber, text, scanned: pageLooksScanned(text) })
  }

  stripPageFurniture(pages, false).forEach((clean, index) => {
    const page = pages[index]

    if (page) {
      page.scanned = pageLooksScanned(clean.text)
    }
  })

  return pages
}

function ocrAssetUrl(path: string): string {
  const base = import.meta.env.BASE_URL.endsWith('/')
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`
  const relative = `${base}ocr/${path}`

  if (typeof window === 'undefined') {
    return relative
  }

  return new URL(relative, window.location.origin).href
}

export async function fingerprintPdf(buffer: Uint8Array): Promise<string | null> {
  if (!globalThis.crypto?.subtle) {
    return null
  }

  try {
    const copy = new Uint8Array(buffer.byteLength)
    copy.set(buffer)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer)
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

function openOcrCache(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null)
  }

  return new Promise((resolve) => {
    const request = indexedDB.open(OCR_CACHE_DB, OCR_CACHE_VERSION)

    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(OCR_CACHE_STORE)) {
        request.result.createObjectStore(OCR_CACHE_STORE)
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
  })
}

// OCR text is a copy of a CV on this device. It is removed when the person signs out or switches
// organization, so the next person to use the browser, or another organization, cannot find it.
export async function clearOcrCache(): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    return
  }

  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(OCR_CACHE_DB)

    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    // Another tab holding the database open delays the delete; do not wait for it forever.
    request.onblocked = () => resolve()
  })
}

async function readOcrCache(key: string): Promise<Record<number, string> | null> {
  const db = await openOcrCache()

  if (!db) {
    return null
  }

  return new Promise((resolve) => {
    const transaction = db.transaction(OCR_CACHE_STORE, 'readonly')
    const request = transaction.objectStore(OCR_CACHE_STORE).get(key)

    request.onsuccess = () => resolve((request.result as Record<number, string>) ?? null)
    request.onerror = () => resolve(null)
    transaction.oncomplete = () => db.close()
  })
}

async function writeOcrCache(key: string, pages: Record<number, string>): Promise<void> {
  const db = await openOcrCache()

  if (!db) {
    return
  }

  await new Promise<void>((resolve) => {
    const transaction = db.transaction(OCR_CACHE_STORE, 'readwrite')
    transaction.objectStore(OCR_CACHE_STORE).put(pages, key)
    transaction.oncomplete = () => {
      db.close()
      resolve()
    }
    transaction.onerror = () => {
      db.close()
      resolve()
    }
  })
}

function abortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The PDF import was cancelled.', 'AbortError')
  }

  const error = new Error('The PDF import was cancelled.')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw abortError()
  }
}

async function renderPage(doc: PDFDocumentProxy, pageNumber: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNumber)
  const baseViewport = page.getViewport({ scale: 1 })
  const scale = Math.min(PDF_MAX_RENDER_SCALE, PDF_MAX_RENDER_WIDTH / baseViewport.width)
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(viewport.width))
  canvas.height = Math.max(1, Math.floor(viewport.height))

  const context = canvas.getContext('2d')

  if (!context) {
    page.cleanup()
    throw new Error('This browser could not prepare the scanned PDF.')
  }

  await page.render({
    canvas,
    canvasContext: context,
    viewport,
    background: '#ffffff',
  }).promise

  page.cleanup()
  return canvas
}

export async function extractPdfText(
  file: Blob,
  options: PdfTextOptions = {},
): Promise<PdfTextResult> {
  throwIfAborted(options.signal)

  const pdfjs = await loadPdfjs()
  const buffer = new Uint8Array(await file.arrayBuffer())
  const loadingTask = pdfjs.getDocument({ data: buffer })
  const doc = await loadingTask.promise
  const fingerprint = await fingerprintPdf(buffer)
  const cacheKey = fingerprint ? `${options.cacheKeyPrefix ?? ''}${fingerprint}` : null
  const maxOcrPages = options.maxOcrPages ?? PDF_OCR_MAX_PAGES

  try {
    options.onProgress?.({ message: options.readingMessage ?? 'Reading the PDF…' })
    const pages = await readPageTexts(doc, options.signal)
    throwIfAborted(options.signal)

    let ocrUsed = false
    const cachedOcr: Record<number, string> = {}

    if (cacheKey) {
      const cached = await readOcrCache(cacheKey)

      if (cached) {
        for (const page of pages) {
          const text = cached[page.pageNumber]

          if (text) {
            page.text = text
            page.scanned = false
            ocrUsed = true
            cachedOcr[page.pageNumber] = text
          }
        }
      }
    }

    options.onPages?.(
      pages.map((page) => ({ ...page })),
      ocrUsed,
    )
    let combined = combinePdfPages(pages)

    const scannedPages = pages.filter((page) => page.scanned)
    const shouldOcr = options.shouldOcr
      ? options.shouldOcr(pages, combined)
      : scannedPages.length > 0

    if (shouldOcr && scannedPages.length) {
      const targets = scannedPages.slice(0, maxOcrPages)
      options.onProgress?.({ message: 'Preparing text recognition…' })
      const { createWorker } = await import('tesseract.js')
      let worker: Awaited<ReturnType<typeof createWorker>> | null = null
      let cancelled = false
      let currentTarget = 1

      const cancel = (): void => {
        cancelled = true
        void worker?.terminate()
        worker = null
      }

      options.signal?.addEventListener('abort', cancel, { once: true })

      try {
        worker = await createWorker('eng', 1, {
          workerPath: ocrAssetUrl('worker.min.js'),
          langPath: ocrAssetUrl(''),
          corePath: ocrAssetUrl(''),
          workerBlobURL: false,
          logger: (message) => {
            if (cancelled) {
              return
            }

            if (message.status === 'recognizing text') {
              options.onProgress?.({
                message: 'Reading scanned text…',
                current: currentTarget,
                total: targets.length,
              })
            } else if (message.status.includes('language')) {
              options.onProgress?.({ message: 'Loading language data…' })
            } else if (message.status.includes('core') || message.status.includes('initializ')) {
              options.onProgress?.({ message: 'Starting text recognition…' })
            }
          },
        })

        const ocrText: Record<number, string> = { ...cachedOcr }

        try {
          for (const [index, target] of targets.entries()) {
            throwIfAborted(options.signal)

            if (cancelled || !worker) {
              throw abortError()
            }

            currentTarget = index + 1
            options.onProgress?.({
              message: `Reading page ${index + 1} of ${targets.length}…`,
              current: index + 1,
              total: targets.length,
            })

            const canvas = await renderPage(doc, target.pageNumber)

            try {
              const result = await worker.recognize(canvas)
              throwIfAborted(options.signal)
              const text = normalizePdfText(result.data.text)

              if (text) {
                target.text = text
                target.scanned = false
                ocrText[target.pageNumber] = text
                ocrUsed = true
                combined = combinePdfPages(pages)
                options.onPages?.(
                  pages.map((page) => ({ ...page })),
                  true,
                )
              }
            } finally {
              canvas.width = 0
              canvas.height = 0
            }
          }
        } finally {
          if (cacheKey && Object.keys(ocrText).length) {
            await writeOcrCache(cacheKey, ocrText)
          }
        }

        throwIfAborted(options.signal)
      } finally {
        options.signal?.removeEventListener('abort', cancel)

        if (worker) {
          await worker.terminate()
        }
      }
    }

    return { pages, text: combinePdfPages(pages), ocrUsed }
  } finally {
    await loadingTask.destroy()
  }
}
