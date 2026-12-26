import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'

// Next dev unregisters service workers. Serve the shipped static assets on a fresh local origin.
test('Chromium updates the installed worker and uses the offline manifest only on failure', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop' || process.env.E2E_TARGET !== 'local')
  const worker = await readFile('public/sw.js')
  const manifest = await readFile('public/manifest.json', 'utf8')
  let updated = false
  let offline = false
  let hits = 0
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.url === '/sw.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(updated ? worker : "self.addEventListener('install', e => e.waitUntil(caches.open('leonety-v6')))")
    }
    if (req.url === '/manifest.json') {
      hits++
      if (offline) return res.writeHead(503).end()
      res.setHeader('Content-Type', 'application/manifest+json')
      return res.end(manifest)
    }
    if (req.url?.startsWith('/brand/')) {
      res.setHeader('Content-Type', 'image/png')
      return res.end()
    }
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html><title>Local worker test</title>')
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing local server')
    const origin = 'http://127.0.0.1:' + address.port
    await page.goto(origin)
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
    })
    expect(await page.evaluate(() => caches.keys())).toContain('leonety-v6')
    updated = true
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update() })
    await page.waitForFunction(async () => navigator.serviceWorker.controller && !(await caches.has('leonety-v6')))
    await page.goto(origin + '/app')
    const readManifest = () => page.evaluate(async () => (await fetch('/manifest.json')).text())
    const before = hits
    expect(await readManifest()).toBe(manifest)
    expect(hits).toBeGreaterThan(before)
    offline = true
    expect(await readManifest()).toBe(manifest)
    const paths = await page.evaluate(async () => {
      const cache = await caches.open('leonety-v7')
      return (await cache.keys()).map(request => new URL(request.url).pathname)
    })
    expect(paths.sort()).toEqual(['/brand/icon-192.png', '/brand/icon-512.png', '/manifest.json'])
  } finally {
    server.close()
    server.closeAllConnections()
  }
})
