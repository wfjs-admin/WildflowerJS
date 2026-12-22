/**
 * Server-rendered markup that mounts for a data-query the page already ran.
 * The query store outlives its markup, so an htmx swap of a re-rendered
 * fragment, or a Turbo Drive or Livewire visit back to a page, brings a newer
 * server render of rows the store already holds. The markup is the newer
 * copy: it is adopted over the store's rows, and a catch-up fetch follows.
 * A copy of the page's own client-rendered DOM put back (a history snapshot)
 * is not a new render and is not adopted.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? describe : describe.skip

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `sqfm_${p}_${++seq}`
const kids = (el) => el ? [...el.children].filter(c => c.tagName !== 'TEMPLATE') : []
const plain = (v) => JSON.parse(JSON.stringify(v))

describeIf('server markup for a query that already has data', () => {
    let wildflower
    let container
    let realFetch
    let pending

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        realFetch = window.fetch
        pending = []
        window.fetch = (url) => new Promise(res => pending.push({ url: String(url), res }))
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => {
        window.fetch = realFetch
        delete wildflower._queryTeardownGraceMs
        if (container && container.parentNode) container.parentNode.removeChild(container)
    })

    const respond = (name, data, status = 200) => {
        const hit = pending.filter(p => p.url.includes(`/api/${name}`))
        pending = pending.filter(p => !p.url.includes(`/api/${name}`))
        for (const p of hit) p.res(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }))
        return hit.length
    }
    const requested = (name) => pending.filter(p => p.url.includes(`/api/${name}`)).length

    const row = (r) => `<li data-seed='{"id":${r.id}}'><span class="sku" data-bind="sku">${r.sku}</span></li>`
    const list = (L, rows, cls = 'lst') => `<ul class="${cls}" data-query="${L}"><template><li><span class="sku" data-bind="sku"></span></li></template>${rows.map(row).join('')}</ul>`
    const record = (R, title) => `<article class="rec" data-query="${R}" data-seed='{"id":7}'><h2 class="title" data-bind="title">${title}</h2></article>`
    const page = (c, inner) => `<div class="host" data-component="${c}" data-ssr="true">${inner}</div>`
    const shown = (cls = 'lst') => kids(container.querySelector('.' + cls)).map(li => li.querySelector('.sku').textContent)

    const OLD = [{ id: 1, sku: 'A' }, { id: 2, sku: 'B' }]
    const NEW = [{ id: 1, sku: 'A2' }, { id: 2, sku: 'B' }, { id: 3, sku: 'C' }]

    // The page loads, adopts, and its first fetch confirms what it showed.
    const firstPage = async (L, R) => {
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = page(c, (R ? record(R, 'Old title') : '') + list(L, OLD))
        wildflower.scan(container)
        await settle()
        respond(L, OLD)
        if (R) respond(R, { id: 7, title: 'Old title' })
        await settle()
        expect(shown()).toEqual(['A', 'B'])
    }

    it('a swapped-in fragment shows the server rows, and the query fetches to catch up', async () => {
        const L = uname('L'); const R = uname('R')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.query(R, { from: `/api/${R}` })
        await firstPage(L, R)
        expect(requested(L)).toBe(0)

        // The server re-renders the fragment after a form post.
        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = page(c2, record(R, 'New title') + list(L, NEW))
        await settle(30)
        expect(shown()).toEqual(['A2', 'B', 'C'])
        expect(container.querySelector('.title').textContent).toBe('New title')
        expect(plain(wildflower.getStore(L).rows).map(r => r.sku)).toEqual(['A2', 'B', 'C'])
        expect(plain(wildflower.getStore(R).rows)[0].title).toBe('New title')

        await settle()
        expect(requested(L)).toBe(1)
        expect(requested(R)).toBe(1)
        const adopted = kids(container.querySelector('.lst'))
        respond(L, NEW)
        respond(R, { id: 7, title: 'New title' })
        await settle()
        expect(shown()).toEqual(['A2', 'B', 'C'])
        // The catch-up confirms the rows: the server's nodes stay.
        expect(kids(container.querySelector('.lst'))).toEqual(adopted)
    })

    it('a page visited again after its query was torn down shows the server rows, with one fetch', async () => {
        wildflower._queryTeardownGraceMs = 50
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus'] })
        await firstPage(L)

        container.innerHTML = '<p>another page</p>'
        await settle(300)
        // Focus events while away let the query notice it is unobserved.
        window.dispatchEvent(new Event('focus'))
        await settle(100)
        window.dispatchEvent(new Event('focus'))
        await settle(100)
        expect(wildflower._queryControllers.get(L).active).toBe(false)
        pending = []

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = page(c2, list(L, NEW))
        await settle(30)
        expect(shown()).toEqual(['A2', 'B', 'C'])
        await settle()
        expect(requested(L)).toBe(1)
        respond(L, NEW)
        await settle()
        expect(shown()).toEqual(['A2', 'B', 'C'])
    })

    it('two views of the query in one new render: both show the server rows, with one fetch', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await firstPage(L)

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = page(c2, list(L, NEW) + list(L, NEW, 'lst2'))
        await settle()
        expect(shown()).toEqual(['A2', 'B', 'C'])
        expect(shown('lst2')).toEqual(['A2', 'B', 'C'])
        expect(requested(L)).toBe(1)
    })

    it('the page\'s own rendered DOM put back is not adopted, and the query catches up with one read', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = page(c, list(L, OLD))
        wildflower.scan(container)
        await settle()
        // The first fetch differs from the markup, so the client renders it.
        respond(L, [{ id: 1, sku: 'A-local' }, { id: 2, sku: 'B' }])
        await settle()
        expect(shown()).toEqual(['A-local', 'B'])

        // A history snapshot of the live page is restored over it (Back with
        // Turbo, htmx 2, or Livewire), before the query is torn down.
        const snapshot = container.innerHTML
        container.innerHTML = '<p>another page</p>'
        await settle(30)
        container.innerHTML = snapshot
        await settle()
        expect(shown()).toEqual(['A-local', 'B'])
        expect(plain(wildflower.getStore(L).rows).map(r => r.sku)).toEqual(['A-local', 'B'])
        // The data may have changed while the user was away.
        expect(requested(L)).toBe(1)
        respond(L, [{ id: 1, sku: 'A-server' }, { id: 2, sku: 'B' }])
        await settle()
        expect(shown()).toEqual(['A-server', 'B'])
    })

    it('a restored copy with two views of the query sends one catch-up read', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = page(c, list(L, OLD) + list(L, OLD, 'lst2'))
        wildflower.scan(container)
        await settle()
        respond(L, OLD)
        await settle()

        const snapshot = container.innerHTML
        container.innerHTML = '<p>another page</p>'
        await settle(30)
        container.innerHTML = snapshot
        await settle()
        expect(requested(L)).toBe(1)
        respond(L, NEW)
        await settle()
        expect(shown()).toEqual(['A2', 'B', 'C'])
        expect(shown('lst2')).toEqual(['A2', 'B', 'C'])
    })

    it('a data-render section closed and opened again sends no read for the query views in it', async () => {
        const L = uname('L'); const R = uname('R')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.query(R, { from: `/api/${R}` })
        const c = uname('c')
        wildflower.component(c, { state: { open: true } })
        container.innerHTML = page(c, list(L, OLD) + `<section data-render="open">${list(L, OLD, 'lst2')}${record(R, 'Old title')}</section>`)
        wildflower.scan(container)
        await settle()
        respond(L, OLD)
        respond(R, { id: 7, title: 'Old title' })
        await settle()
        const inst = [...wildflower.componentInstances.values()].find(i => i.name === c)
        for (let i = 0; i < 3; i++) {
            inst.context.open = false
            await settle(30)
            inst.context.open = true
            await settle()
        }
        expect(shown('lst2')).toEqual(['A', 'B'])
        expect(container.querySelector('.title').textContent).toBe('Old title')
        expect(requested(L)).toBe(0)
        expect(requested(R)).toBe(0)
    })

    it('a restored copy inside a declared fresh:N window sends no read', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['fresh:300'] })
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = page(c, list(L, OLD))
        wildflower.scan(container)
        await settle()
        respond(L, OLD)
        await settle()

        const snapshot = container.innerHTML
        container.innerHTML = '<p>another page</p>'
        await settle(30)
        container.innerHTML = snapshot
        await settle()
        expect(shown()).toEqual(['A', 'B'])
        expect(requested(L)).toBe(0)
    })

    it('a detail page visited again shows the new server render, not the cached result for its URL', async () => {
        const R = uname('R')
        let id = 1
        wildflower.query(R, { from: `/api/${R}/:id`, params: () => ({ id }) })
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = page(c, record(R, 'One'))
        wildflower.scan(container)
        await settle()
        respond(R, { id: 7, title: 'One' })
        await settle()
        id = 2
        wildflower.getQuery(R).refresh()
        await settle()
        respond(R, { id: 7, title: 'Two' })
        await settle()
        expect(container.querySelector('.title').textContent).toBe('Two')

        // Back to the first item: the server renders its newer title.
        id = 1
        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = page(c2, record(R, 'One v2'))
        await settle()
        expect(requested(R)).toBe(1)
        expect(container.querySelector('.title').textContent).toBe('One v2')
        expect(plain(wildflower.getStore(R).rows)[0].title).toBe('One v2')
    })

    it('a catch-up that fails does not stop the next server render from being adopted', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await firstPage(L)

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = page(c2, list(L, NEW))
        await settle()
        respond(L, { error: 'unavailable' }, 503)
        await settle()
        expect(shown()).toEqual(['A2', 'B', 'C'])

        const c3 = uname('c')
        wildflower.component(c3, { state: {} })
        container.innerHTML = page(c3, list(L, [{ id: 3, sku: 'C3' }]))
        await settle()
        expect(shown()).toEqual(['C3'])
        expect(requested(L)).toBe(1)
    })

    it('a catch-up cut off when the user leaves does not stop the next server render from being adopted', async () => {
        wildflower._queryTeardownGraceMs = 50
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus'] })
        await firstPage(L)

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = page(c2, list(L, NEW))
        await settle()
        // The API is slow: the user leaves before the catch-up answers.
        container.innerHTML = '<p>another page</p>'
        await settle(300)
        window.dispatchEvent(new Event('focus'))
        await settle(100)
        window.dispatchEvent(new Event('focus'))
        await settle(100)
        expect(wildflower._queryControllers.get(L).active).toBe(false)
        pending = []

        const c3 = uname('c')
        wildflower.component(c3, { state: {} })
        container.innerHTML = page(c3, list(L, [{ id: 3, sku: 'C3' }]))
        await settle(30)
        expect(shown()).toEqual(['C3'])
    })

    it('a restored snapshot of a record bound on the query element itself is not adopted', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}` })
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = page(c, `<h2 class="title" data-query="${R}" data-seed='{"id":7}' data-bind="title">Old title</h2>`)
        wildflower.scan(container)
        await settle()
        respond(R, { id: 7, title: 'Fetched title', extra: 'x' })
        await settle()
        expect(container.querySelector('.title').textContent).toBe('Fetched title')

        const snapshot = container.innerHTML
        container.innerHTML = '<p>another page</p>'
        await settle(30)
        container.innerHTML = snapshot
        await settle()
        expect(plain(wildflower.getStore(R).rows)[0]).toEqual({ id: 7, title: 'Fetched title', extra: 'x' })
        // Not adopted; the query catches up, as for any copy put back.
        expect(requested(R)).toBe(1)
    })

    it('a record view mounting beside a live list of the same query leaves the list\'s rows', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await firstPage(L)

        const side = document.createElement('div')
        container.appendChild(side)
        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        side.innerHTML = page(c2, `<article class="rec2" data-query="${L}" data-seed='{"id":1}'><h2 class="t2" data-bind="sku">A2</h2></article>`)
        await settle()
        expect(plain(wildflower.getStore(L).rows).map(r => r.id)).toEqual([1, 2])
        expect(shown()).toEqual(['A', 'B'])
        // The new markup still asks the server.
        expect(requested(L)).toBe(1)
    })

    it('a fresh:N page that held its boot read takes a fragment swapped in while a refresh() runs', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['fresh:60'] })
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = page(c, list(L, OLD))
        wildflower.scan(container)
        await settle()
        expect(requested(L)).toBe(0)
        wildflower.getQuery(L).refresh()
        await settle(30)
        expect(requested(L)).toBe(1)

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = page(c2, list(L, NEW))
        await settle(30)
        expect(shown()).toEqual(['A2', 'B', 'C'])
        // The read sent before the swap answers with the rows from before it.
        const first = pending.shift()
        first.res(new Response(JSON.stringify(OLD), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        await settle()
        respond(L, NEW)
        await settle()
        expect(shown()).toEqual(['A2', 'B', 'C'])
    })

    // An app calls invalidate() because the data changed, and a library puts
    // markup into the list while that read runs, such as rows a morph put
    // back as they were. The markup shows, and the read the app asked for
    // still happens: it goes out after the markup, so its answer is newer.
    it('markup that lands while an invalidate() read runs shows, and one more read brings the data the app asked for', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['fresh:60'] })
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = page(c, list(L, OLD))
        wildflower.scan(container)
        await settle()
        expect(requested(L)).toBe(0)

        const done = wildflower.getQuery(L).invalidate()
        await settle(30)
        expect(requested(L)).toBe(1)

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = page(c2, list(L, OLD))
        await settle(30)
        expect(shown()).toEqual(['A', 'B'])
        expect(requested(L), 'one more read, sent after the markup').toBe(2)
        expect(wildflower.getStore(L).isStale, 'stale until that read lands').toBe(true)

        // The read sent before the markup answers last; it was cancelled.
        // (This file's fetch stub ignores the abort, so the cancelled
        // request still settles here, and is ignored.)
        const [first, second] = pending.splice(0)
        second.res(new Response(JSON.stringify(NEW), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        await settle()
        expect(shown()).toEqual(['A2', 'B', 'C'])
        first.res(new Response(JSON.stringify(OLD), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        await done
        await settle()
        expect(shown(), 'awaiting invalidate() ends on the read after the markup').toEqual(['A2', 'B', 'C'])
        expect(wildflower.getStore(L).isStale).toBe(false)
        expect(requested(L)).toBe(0)
    })
})
