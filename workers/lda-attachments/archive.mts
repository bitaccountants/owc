import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'

interface HtmlElement {
  text: string
  querySelectorAll(selector: string): HtmlElement[]
  querySelector(selector: string): HtmlElement | null
  getAttribute(name: string): string | undefined
}
// Use the HTML parser shipped with this project's locked Next.js dependency.
const { parse } = createRequire(import.meta.url)('next/dist/compiled/node-html-parser') as {
  parse(html: string): HtmlElement
}

interface Attachment {
  url: string
  modified: string
  size: string
  blob: string
  bytes: number
  watermark?: { status: string; text?: string; owc?: string }
}
interface Catalogue {
  source: string
  files: Record<string, Attachment>
}

const ref = 'refs/heads/lda-attachments'
const root = new URL(process.env.LDA_SOURCE_URL || '')
if (!['http:', 'https:'].includes(root.protocol) || root.username || root.password || root.search || root.hash) {
  throw new Error('LDA_SOURCE_URL must be an HTTP(S) directory URL without credentials, query or fragment')
}
if (!root.pathname.endsWith('/')) root.pathname += '/'
function integerOption(name: string, fallback: number, max: number) {
  const value = Number(process.env[name] || fallback)
  if (!Number.isInteger(value) || value < 0 || value > max) throw new Error(`Invalid ${name}`)
  return value
}
const maxDepth = integerOption('LDA_MAX_DEPTH', 10, 100)
const maxBytes = integerOption('LDA_MAX_MB', 20, 99) * 1024 ** 2
const pause = integerOption('LDA_DELAY_MS', 500, 60000)
const force = process.env.LDA_FORCE === 'true'
const nameFilter = (process.env.LDA_NAME_CONTAINS || '').toLowerCase()

class TooLarge extends Error {}
async function readSource(url: URL, limit: number) {
  for (let attempt = 1; ; attempt++) {
    await delay(pause)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 60000)
    try {
      const response = await fetch(url, { redirect: 'error', signal: controller.signal })
      if (!response.ok || !response.body) throw new Error(`Source returned HTTP ${response.status}`)
      if (Number(response.headers.get('content-length')) > limit) throw new TooLarge('size limit')
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let length = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > limit) throw new TooLarge('size limit')
        chunks.push(value)
      }
      return Buffer.concat(chunks)
    } catch (error) {
      if (error instanceof TooLarge || attempt === 3) throw error
      await delay(750 * 2 ** (attempt - 1))
    } finally {
      controller.abort()
      clearTimeout(timer)
    }
  }
}

function watermark(pdf: Buffer): Attachment['watermark'] {
  try {
    const pages = execFileSync('pdftotext', ['-enc', 'UTF-8', '-', '-'], {
      input: pdf, encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 ** 2,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).split('\f')
    const counts = new Map<string, number>()
    for (const page of pages) {
      const match = page.match(/OWC\s*NO\s*:\s*\d+\s*\|\s*UPLOADED\s*:\s*\d{2}-\d{2}-\d{4}/i)
      if (match) counts.set(match[0], (counts.get(match[0]) || 0) + 1)
    }
    const text = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
    return text ? { status: 'OK', text, owc: text.match(/\d+/)![0] } : { status: 'NO_MATCH' }
  } catch {
    return { status: 'ERROR' }
  }
}

function listing(html: string, directory: URL) {
  const table = parse(html).querySelectorAll('table').find(t =>
    t.querySelectorAll('th').some(h => h.text.trim().toLowerCase() === 'name'))
  if (!table) throw new Error('Expected an Apache index table with a Name heading')
  const entries = []
  for (const row of table.querySelectorAll('tr')) {
    const cells = row.querySelectorAll('td')
    const i = cells.findIndex(cell => cell.querySelector('a[href]') !== null)
    if (i < 0) continue
    const href = cells[i].querySelector('a[href]')!.getAttribute('href')
    if (!href || href.startsWith('?') || href.startsWith('#')) continue
    const url = new URL(href, directory)
    if (url.origin !== root.origin || url.search || url.hash || url.username || url.password ||
        !url.pathname.startsWith(root.pathname) || url.pathname === root.pathname) continue
    const parts = url.pathname.slice(root.pathname.length).replace(/\/$/, '').split('/').map(decodeURIComponent)
    if (parts.some(p => !p || /[\\/\x00-\x1f]/.test(p) || ['.','..','.git'].includes(p.toLowerCase()))) continue
    entries.push({ url, path: 'attachments/' + parts.join('/'), name: parts[parts.length - 1],
      modified: cells[i + 1]?.text.trim() || '', size: cells[i + 2]?.text.trim() || '' })
  }
  return entries
}

async function archive(index: string) {
  function git(args: string[], input?: Buffer | string) {
    return execFileSync('git', args, { input, encoding: 'utf8', maxBuffer: 64 * 1024 ** 2,
      env: { ...process.env, GIT_INDEX_FILE: index, GIT_AUTHOR_NAME: 'OWC attachment worker',
        GIT_COMMITTER_NAME: 'OWC attachment worker', GIT_AUTHOR_EMAIL: 'worker@users.noreply.github.com',
        GIT_COMMITTER_EMAIL: 'worker@users.noreply.github.com' } }).trim()
  }
  function stage(path: string, content: Buffer | string) {
    const blob = git(['hash-object', '-w', '--stdin'], content)
    git(['update-index', '--add', '--cacheinfo', '100644', blob, path])
    return blob
  }
  const exists = git(['ls-remote', '--heads', 'origin', ref])
  let parent = ''
  let catalogue: Catalogue = { source: root.href, files: {} }
  if (exists) {
    git(['fetch', '--depth=1', 'origin', ref])
    parent = git(['rev-parse', 'FETCH_HEAD'])
    catalogue = JSON.parse(git(['show', parent + ':catalogue.json']))
    if (catalogue.source !== root.href) throw new Error('Archive already belongs to another source URL')
    git(['read-tree', parent])
  }
  const queue = [{ url: root, depth: 0 }]
  const visited = new Set([root.href])
  let saved = 0, skipped = 0, oversized = 0, failed = 0
  for (const { url, depth } of queue) {
    let entries
    try {
      entries = listing((await readSource(url, 16 * 1024 ** 2)).toString('utf8'), url)
    } catch (error) {
      console.error('Listing failed', url.href, error)
      failed++
      continue
    }
    for (const entry of entries) {
      if (visited.has(entry.url.href)) continue
      if (entry.url.pathname.endsWith('/')) {
        if (depth < maxDepth) {
          visited.add(entry.url.href)
          queue.push({ url: entry.url, depth: depth + 1 })
        }
        continue
      }
      visited.add(entry.url.href)
      if (!entry.name.toLowerCase().includes(nameFilter)) continue
      const prior = catalogue.files[entry.path]
      if (prior && prior.url !== entry.url.href) throw new Error('Conflicting source paths for ' + entry.path)
      if (!force && prior && (entry.modified || entry.size) &&
          prior.modified === entry.modified && prior.size === entry.size) {
        skipped++
        continue
      }
      let content
      try {
        content = await readSource(entry.url, maxBytes)
      } catch (error) {
        if (error instanceof TooLarge) oversized++
        else { console.error('Download failed', entry.path, error); failed++ }
        continue
      }
      catalogue.files[entry.path] = { url: entry.url.href, modified: entry.modified, size: entry.size,
        blob: stage(entry.path, content), bytes: content.length,
        watermark: entry.name.toLowerCase().endsWith('.pdf') ? watermark(content) : undefined }
      saved++
    }
  }
  if (saved || (!parent && !failed)) {
    stage('catalogue.json', JSON.stringify(catalogue, null, 2) + '\n')
    const tree = git(['write-tree'])
    if (!parent || tree !== git(['rev-parse', parent + '^{tree}'])) {
      const commit = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'Archive LDA attachments'])
      git(['push', 'origin', commit + ':' + ref])
    }
  }
  console.log(`Processed ${saved}, unchanged ${skipped}, over size limit ${oversized}, failed ${failed}`)
  if (failed) process.exitCode = 1
}

const temp = mkdtempSync(join(tmpdir(), 'lda-index-'))
try {
  await archive(join(temp, 'index'))
} finally {
  rmSync(temp, { recursive: true, force: true })
}
