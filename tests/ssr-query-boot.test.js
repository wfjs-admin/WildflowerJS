/**
 * A server-rendered page's queries at boot. An empty server-rendered list is
 * the server's answer of zero rows, so it is data: no loading state while the
 * catch-up read runs. A declared fresh:N window opens when server markup is
 * adopted, so a query that declares one sends no boot read while it is open.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? describe : describe.skip

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `sqb_${p}_${++seq}`
const kids = (el) => el ? [...el.children].filter(c => c.tagName !== 'TEMPLATE') : []
const plain = (v) => JSON.parse(JSON.stringify(v))

describeIf('server-rendered queries at boot', () => {
    let wildflower
    let container
    let realFetch
    let pending

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        realFetch = window.fetch
        pending = []
        // A read the engine cancels is no longer pending.
        window.fetch = (url, init) => new Promise((res, rej) => {
            const p = { url: String(url), res }
            pending.push(p)
            if (init && init.signal) init.signal.addEventListener('abort', () => {
                pending = pending.filter(x => x !== p)
                rej(new DOMException('Aborted', 'AbortError'))
            })
        })
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => {
        window.fetch = realFetch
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
    const list = (L, rows, extra = '') => `<ul class="lst" data-query="${L}"><template><li><span class="sku" data-bind="sku"></span></li></template>${extra}${rows.map(row).join('')}</ul>`
    const status = (L) => `<p class="spin" data-show="$${L}.isLoading" style="display:none">Loading</p><p class="none" data-show="$${L}.rows.length === 0">No orders yet</p><p class="err" data-show="$${L}.error" style="display:none">Could not load</p>`
    const mount = async (inner, ssr = true, def = { state: {} }) => {
        const c = uname('c')
        wildflower.component(c, def)
        container.innerHTML = `<div class="host" data-component="${c}"${ssr ? ' data-ssr="true"' : ''}>${inner}</div>`
        wildflower.scan(container)
        await settle()
    }
    const visible = (cls) => {
        const el = container.querySelector('.' + cls)
        return !!el && el.style.display !== 'none'
    }
    const shown = () => kids(container.querySelector('.lst')).map(li => li.querySelector('.sku').textContent)
    const flags = (L) => {
        const q = wildflower.getQuery(L)
        return { isLoading: q.isLoading, isStale: q.isStale, error: q.error, syncError: q.syncError }
    }

    const ROWS = [{ id: 1, sku: 'A' }, { id: 2, sku: 'B' }]

    // -------------------------------------------------------------------
    // An empty server-rendered list
    // -------------------------------------------------------------------

    it('an empty server-rendered list is data: no loading state while the catch-up read runs', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(status(L) + list(L, []))
        expect(requested(L)).toBe(1)
        expect(flags(L)).toEqual({ isLoading: false, isStale: true, error: null, syncError: null })
        expect(visible('spin')).toBe(false)
        expect(visible('none')).toBe(true)

        respond(L, [])
        await settle()
        expect(flags(L)).toEqual({ isLoading: false, isStale: false, error: null, syncError: null })
        expect(visible('spin')).toBe(false)
        expect(visible('none')).toBe(true)
    })

    it('an empty server-rendered list whose catch-up fails keeps the server\'s page and reports a sync error', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(status(L) + list(L, []))
        respond(L, { error: 'down' }, 503)
        await settle()
        const f = flags(L)
        expect(f.error).toBe(null)
        expect(f.syncError).not.toBe(null)
        expect(visible('err')).toBe(false)
        expect(visible('none')).toBe(true)
    })

    it('a list holding a JSON-LD script and no rows is empty too', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(status(L) + list(L, [], '<script type="application/ld+json">{"@type":"ItemList"}</script>'))
        expect(flags(L).isLoading).toBe(false)
        expect(visible('spin')).toBe(false)
    })

    it('the same empty list outside data-ssr is an ordinary first load', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(status(L) + list(L, []), false)
        expect(flags(L).isLoading).toBe(true)
        respond(L, ROWS)
        await settle()
        expect(shown()).toEqual(['A', 'B'])
    })

    it('refresh({ clear: true }) to another list after an empty server list loads as having no data', async () => {
        const L = uname('L')
        let page = 1
        wildflower.query(L, { from: `/api/${L}/:page`, key: 'id', params: () => ({ page }) })
        await mount(status(L) + list(L, []))
        respond(L, [])
        await settle()
        page = 2
        wildflower.getQuery(L).refresh({ clear: true })
        await settle(30)
        expect(flags(L).isLoading).toBe(true)
        respond(L, ROWS)
        await settle()
        expect(shown()).toEqual(['A', 'B'])
    })

    it('a new server render with an empty list empties a query that held rows, and catches up', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(status(L) + list(L, ROWS))
        respond(L, ROWS)
        await settle()
        expect(shown()).toEqual(['A', 'B'])

        // The user cleared their orders; the server re-renders the fragment.
        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = `<div class="host" data-component="${c2}" data-ssr="true">${status(L)}${list(L, [])}</div>`
        await settle()
        expect(shown()).toEqual([])
        expect(plain(wildflower.getStore(L).rows)).toEqual([])
        expect(visible('none')).toBe(true)
        expect(visible('spin')).toBe(false)
        expect(requested(L)).toBe(1)
    })

    // -------------------------------------------------------------------
    // A declared fresh:N window opens at adoption
    // -------------------------------------------------------------------

    it('without fresh:N, a server-rendered query sends its boot read', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: 'focus' })
        await mount(list(L, ROWS))
        expect(requested(L)).toBe(1)
    })

    it('with fresh:N, a server-rendered query sends no boot read, and focus inside the window sends none', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        await mount(status(L) + list(L, ROWS))
        expect(requested(L)).toBe(0)
        expect(shown()).toEqual(['A', 'B'])
        expect(flags(L)).toEqual({ isLoading: false, isStale: false, error: null, syncError: null })
        expect(wildflower.getQuery(L).lastSync).toBe(null)
        window.dispatchEvent(new Event('focus'))
        await settle()
        expect(requested(L)).toBe(0)
    })

    it('after the window closes, the next focus reads', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:1'] })
        await mount(list(L, ROWS))
        expect(requested(L)).toBe(0)
        await settle(1100)
        window.dispatchEvent(new Event('focus'))
        await settle()
        expect(requested(L)).toBe(1)
        const before = kids(container.querySelector('.lst'))
        respond(L, ROWS)
        await settle()
        expect(kids(container.querySelector('.lst'))).toEqual(before)
    })

    it('refresh() inside the window still reads', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        await mount(list(L, ROWS))
        wildflower.getQuery(L).refresh()
        await settle()
        expect(requested(L)).toBe(1)
    })

    it('with fresh:N, an empty server-rendered list sends no boot read either', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['fresh:60'] })
        await mount(status(L) + list(L, []))
        expect(requested(L)).toBe(0)
        expect(flags(L).isLoading).toBe(false)
        expect(visible('spin')).toBe(false)
    })

    it('with fresh:N, a server-rendered record sends no boot read', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}`, refresh: 'fresh:60' })
        await mount(`<article data-query="${R}" data-seed='{"id":7}'><h2 class="title" data-bind="title">Title</h2></article>`)
        expect(requested(R)).toBe(0)
        expect(plain(wildflower.getStore(R).rows)).toEqual([{ id: 7, title: 'Title' }])
    })

    it('with fresh:N, a new server render after a boot that sent no read is still adopted', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        await mount(list(L, ROWS))
        expect(requested(L)).toBe(0)

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = `<div class="host" data-component="${c2}" data-ssr="true">${list(L, [{ id: 1, sku: 'A2' }])}</div>`
        await settle()
        expect(shown()).toEqual(['A2'])
        expect(plain(wildflower.getStore(L).rows).map(r => r.sku)).toEqual(['A2'])
        expect(requested(L)).toBe(0)
    })

    it('with fresh:N, a new server render adopted inside the window sends no catch-up, and two views keep their nodes', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        await mount(list(L, ROWS))
        // A sync happened earlier (refresh() always reads).
        wildflower.getQuery(L).refresh()
        await settle()
        respond(L, ROWS)
        await settle()

        const NEW = [{ id: 1, sku: 'A2' }, { id: 3, sku: 'C' }]
        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = `<div class="host" data-component="${c2}" data-ssr="true">${list(L, NEW)}${list(L, NEW).replace('class="lst"', 'class="lst2"')}</div>`
        await settle()
        expect(requested(L)).toBe(0)
        expect(shown()).toEqual(['A2', 'C'])
        const second = () => kids(container.querySelector('.lst2')).map(li => li.querySelector('.sku').textContent)
        expect(second()).toEqual(['A2', 'C'])
        const nodes = [...kids(container.querySelector('.lst')), ...kids(container.querySelector('.lst2'))]
        await settle()
        expect([...kids(container.querySelector('.lst')), ...kids(container.querySelector('.lst2'))]).toEqual(nodes)
    })

    it('with fresh:N, a record view beside a one-row list in the same render leaves the row\'s other fields', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        const one = `<ul class="lst" data-query="${L}"><template><li><span class="sku" data-bind="sku"></span><span class="qty" data-bind="qty"></span></li></template>` +
            `<li data-seed='{"id":1}'><span class="sku" data-bind="sku">A</span><span class="qty" data-bind="qty">3</span></li></ul>`
        await mount(one + `<article data-query="${L}" data-seed='{"id":1}'><h2 data-bind="sku">A</h2></article>`)
        expect(plain(wildflower.getStore(L).rows)).toEqual([{ id: 1, sku: 'A', qty: '3' }])
        expect(container.querySelector('.qty').textContent).toBe('3')
        expect(requested(L)).toBe(0)
    })

    const oneRow = (L, sku, qty) => `<ul class="lst" data-query="${L}"><template><li><span class="sku" data-bind="sku"></span><span class="qty" data-bind="qty"></span></li></template>` +
        `<li data-seed='{"id":1}'><span class="sku" data-bind="sku">${sku}</span><span class="qty" data-bind="qty">${qty}</span></li></ul>`
    const recordView = (L, sku) => `<article data-query="${L}" data-seed='{"id":1}'><h2 data-bind="sku">${sku}</h2></article>`

    it('with fresh:N, a new server render of a one-row list and a record view leaves the row\'s other fields', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        await mount(oneRow(L, 'A', '3'))
        wildflower.getQuery(L).refresh()
        await settle()
        respond(L, [{ id: 1, sku: 'A', qty: '3' }])
        await settle()

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = `<div class="host" data-component="${c2}" data-ssr="true">${oneRow(L, 'A2', '5')}${recordView(L, 'A2')}</div>`
        await settle()
        expect(plain(wildflower.getStore(L).rows)).toEqual([{ id: 1, sku: 'A2', qty: '5' }])
        expect(container.querySelector('.qty').textContent).toBe('5')
        expect(requested(L)).toBe(0)
    })

    it('with fresh:N, a record view that mounts later beside the list leaves the rows and sends no read', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        await mount(oneRow(L, 'A', '3'))
        // A component loaded later (a dynamic import) holds the record view.
        const side = document.createElement('div')
        container.appendChild(side)
        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        side.innerHTML = `<div data-component="${c2}" data-ssr="true">${recordView(L, 'A')}</div>`
        await settle()
        expect(plain(wildflower.getStore(L).rows)).toEqual([{ id: 1, sku: 'A', qty: '3' }])
        expect(container.querySelector('.qty').textContent).toBe('3')
        expect(requested(L)).toBe(0)
    })

    // -------------------------------------------------------------------
    // The query activated before its markup was adopted
    // -------------------------------------------------------------------

    it('a component that subscribes to a query whose source waits on a token: server rows show no loading state', async () => {
        const L = uname('L')
        let phase
        wildflower.query(L, { from: `/api/${L}/:phase`, key: 'id', params: () => ({ phase }) })
        await mount(status(L) + list(L, ROWS), true, { state: {}, subscribe: [L] })
        expect(flags(L).isLoading).toBe(false)
        expect(visible('spin')).toBe(false)
        expect(shown()).toEqual(['A', 'B'])
    })

    it('a component that subscribes to the query: server rows are data during the boot read', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(status(L) + list(L, ROWS), true, { state: {}, subscribe: [L] })
        expect(shown()).toEqual(['A', 'B'])
        expect(requested(L)).toBe(1)
        expect(flags(L)).toEqual({ isLoading: false, isStale: true, error: null, syncError: null })
        expect(visible('spin')).toBe(false)
    })

    it('a component that subscribes to the query: an empty server list is data, and a failed read is a sync error', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(status(L) + list(L, []), true, { state: {}, subscribe: [L] })
        expect(flags(L).isLoading).toBe(false)
        expect(visible('spin')).toBe(false)
        respond(L, { error: 'down' }, 503)
        await settle()
        expect(flags(L).error).toBe(null)
        expect(flags(L).syncError).not.toBe(null)
        expect(visible('err')).toBe(false)
    })

    it('a component that subscribes to the query: fresh:N holds the boot read back', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        await mount(status(L) + list(L, ROWS), true, { state: {}, subscribe: [L] })
        expect(requested(L)).toBe(0)
        expect(flags(L)).toEqual({ isLoading: false, isStale: false, error: null, syncError: null })
        expect(shown()).toEqual(['A', 'B'])
    })

    it('a query read before the view scans: fresh:N holds the boot read back', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        wildflower.getQuery(L)
        await Promise.resolve()
        await mount(list(L, ROWS))
        expect(requested(L)).toBe(0)
        expect(flags(L)).toEqual({ isLoading: false, isStale: false, error: null, syncError: null })
    })

    // -------------------------------------------------------------------
    // A query declared after its markup was scanned, over an empty list
    // -------------------------------------------------------------------

    it('a query declared late over an empty server list adopts it as empty', async () => {
        const L = uname('L')
        await mount(status(L) + list(L, []))
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await settle()
        expect(flags(L).isLoading).toBe(false)
        expect(flags(L).isStale).toBe(true)
        respond(L, ROWS)
        await settle()
        expect(shown()).toEqual(['A', 'B'])
    })

    it('a query declared late over an empty server list, with fresh:N, sends no boot read', async () => {
        const L = uname('L')
        await mount(list(L, []))
        wildflower.query(L, { from: `/api/${L}`, key: 'id', refresh: ['focus', 'fresh:60'] })
        await settle()
        expect(requested(L)).toBe(0)
        expect(flags(L).isLoading).toBe(false)
    })

    // -------------------------------------------------------------------
    // A source waiting on a URL token
    // -------------------------------------------------------------------

    it('an empty server list whose source waits on a token is data, and a failed read leaves no loading state', async () => {
        const L = uname('L')
        let status
        wildflower.query(L, { from: `/api/${L}/:status`, key: 'id', params: () => ({ status }) })
        await mount(`<p class="spin" data-show="$${L}.isLoading" style="display:none">Loading</p>` + list(L, []))
        expect(flags(L).isLoading).toBe(false)
        expect(visible('spin')).toBe(false)
        status = 'open'
        wildflower.getQuery(L).refresh()
        await settle()
        respond(L, { error: 'down' }, 503)
        await settle()
        expect(flags(L).isLoading).toBe(false)
        expect(flags(L).error).toBe(null)
    })
})

// -----------------------------------------------------------------------
// A page restored from the back-forward cache (SSR or not)
// -----------------------------------------------------------------------

const describeQ = hasFeature('lists') && hasFeature('query') ? describe : describe.skip

describeQ('a page restored from the back-forward cache', () => {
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

    const respond = (name, data) => {
        const hit = pending.filter(p => p.url.includes(`/api/${name}`))
        pending = pending.filter(p => !p.url.includes(`/api/${name}`))
        for (const p of hit) p.res(new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        return hit.length
    }
    const requested = (name) => pending.filter(p => p.url.includes(`/api/${name}`)).length
    const restore = (persisted = true) => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }))

    const loaded = async (L, config) => {
        wildflower.query(L, { from: `/api/${L}`, key: 'id', ...config })
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}"><ul class="lst" data-query="${L}"><template><li data-bind="sku"></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        respond(L, [{ id: 1, sku: 'A' }])
        await settle()
        expect(kids(container.querySelector('.lst')).map(li => li.textContent)).toEqual(['A'])
    }

    it('a restored page reads its active queries again, whatever their refresh rule', async () => {
        const L = uname('L')
        await loaded(L, {})
        restore()
        await settle()
        expect(requested(L)).toBe(1)
        respond(L, [{ id: 1, sku: 'A2' }])
        await settle()
        expect(kids(container.querySelector('.lst')).map(li => li.textContent)).toEqual(['A2'])
    })

    it('an ordinary page load\'s pageshow sends nothing', async () => {
        const L = uname('L')
        await loaded(L, { refresh: 'focus' })
        restore(false)
        await settle()
        expect(requested(L)).toBe(0)
    })

    it('a restore inside a declared fresh:N window sends nothing', async () => {
        const L = uname('L')
        await loaded(L, { refresh: ['focus', 'fresh:60'] })
        restore()
        await settle()
        expect(requested(L)).toBe(0)
    })

    it('a query torn down before the user left sends nothing on restore', async () => {
        wildflower._queryTeardownGraceMs = 50
        const L = uname('L')
        await loaded(L, { refresh: 'focus' })
        container.innerHTML = '<p>other</p>'
        await settle(300)
        window.dispatchEvent(new Event('focus'))
        await settle(100)
        window.dispatchEvent(new Event('focus'))
        await settle(100)
        expect(wildflower._queryControllers.get(L).active).toBe(false)
        pending = []
        restore()
        await settle()
        expect(requested(L)).toBe(0)
    })
})
