/**
 * A burst of signals while a read runs.
 *
 * invalidate(), invalidateQueries(), a plain refresh(), and an empty or
 * non-JSON stream message say the data may have changed. One that arrives
 * while a read is running does not abort that read: the change may be newer
 * than what the running read returns, so one more read goes out when it
 * lands, and every signal until then joins that read. A burst of any size
 * costs the running read and one more, and the rows end current.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('query') ? describe : describe.skip

let seq = 0
const uname = (p) => `${p}-burst-${++seq}`

async function settle(ms = 80) {
    await new Promise(r => setTimeout(r, ms))
}

suite('signals during a running read', () => {
    let wildflower
    let realFetch
    let realWarn
    let realES

    class FakeEventSource {
        constructor(url) { this.url = url; this.readyState = 1; FakeEventSource.instances.push(this) }
        addEventListener() {}
        close() { this.readyState = 2 }
    }

    beforeAll(async () => { await loadFramework() })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        realFetch = window.fetch
        realWarn = console.warn
        realES = window.EventSource
        FakeEventSource.instances = []
        window.EventSource = FakeEventSource
        console.warn = () => {}
    })

    afterEach(() => {
        window.fetch = realFetch
        window.EventSource = realES
        console.warn = realWarn
    })

    // Answers with the version current when the request was sent, after ms;
    // counts requests and aborts, and keeps each request's headers and URL.
    function versionedServer(ms) {
        const s = { version: 'v1', requests: [], aborts: 0 }
        window.fetch = (url, init) => new Promise((resolve, reject) => {
            const v = s.version
            s.requests.push({ url: String(url), headers: { ...(init.headers || {}) } })
            let done = false
            const t = setTimeout(() => { done = true; resolve(new Response(JSON.stringify([{ id: 1, v }]), { status: 200, headers: { ETag: `"${v}"` } })) }, ms)
            // An abort after the response is in hand changes nothing, as with fetch.
            init.signal.addEventListener('abort', () => {
                if (done) return
                clearTimeout(t)
                s.aborts++
                reject(new DOMException('aborted', 'AbortError'))
            })
        })
        return s
    }

    async function started(config = {}) {
        const q = uname('orders')
        const server = versionedServer(150)
        wildflower.query(q, { from: `/api/${q}`, ...config })
        const h = wildflower.getQuery(q)
        await settle(250)
        expect(h.rows[0].v).toBe('v1')
        return { h, server, q }
    }

    it('ten invalidate() calls during a read send one more read, and the rows end current', async () => {
        const { h, server } = await started()
        const before = server.requests.length
        server.version = 'v2'
        h.invalidate()
        await settle(30)
        server.version = 'v3'
        for (let i = 0; i < 10; i++) h.invalidate()
        await settle(500)
        expect(server.requests.length - before, 'the running read and one more').toBe(2)
        expect(server.aborts, 'the running read is not aborted').toBe(0)
        expect(h.rows[0].v).toBe('v3')
    })

    it('ten invalidateQueries() calls during a read send one more read', async () => {
        const { h, server, q } = await started()
        const before = server.requests.length
        h.invalidate()
        await settle(30)
        server.version = 'v2'
        for (let i = 0; i < 10; i++) wildflower.invalidateQueries(q)
        await settle(500)
        expect(server.requests.length - before).toBe(2)
        expect(server.aborts).toBe(0)
        expect(h.rows[0].v).toBe('v2')
    })

    it('ten empty stream messages during a read send one more read', async () => {
        const { h, server } = await started({ refresh: 'sse', stream: '/stream' })
        expect(FakeEventSource.instances.length).toBe(1)
        const es = FakeEventSource.instances[0]
        const before = server.requests.length
        es.onmessage({ data: '' })
        await settle(30)
        server.version = 'v2'
        for (let i = 0; i < 10; i++) es.onmessage({ data: i % 2 ? '' : 'not json' })
        await settle(500)
        expect(server.requests.length - before).toBe(2)
        expect(server.aborts).toBe(0)
        expect(h.rows[0].v).toBe('v2')
    })

    it('a refresh() during a read does not abort it, and the read after it asks without a validator', async () => {
        const { h, server } = await started()
        h.invalidate()
        await settle(30)
        const before = server.requests.length
        h.refresh()
        h.invalidate()
        await settle(500)
        expect(server.aborts).toBe(0)
        expect(server.requests.length - before).toBe(1)
        expect(server.requests[server.requests.length - 1].headers['If-None-Match'], 'a refresh asks unconditionally').toBeUndefined()
    })

    it('an awaited invalidate() made during a read resolves with rows newer than that read\'s', async () => {
        const { h, server } = await started()
        server.version = 'v2'
        h.invalidate()
        await settle(30)
        server.version = 'v3'
        const seen = await h.invalidate().then(() => h.rows[0].v)
        expect(seen).toBe('v3')
    })

    it('the running read\'s own promise resolves with the read after it', async () => {
        const { h, server } = await started()
        server.version = 'v2'
        const first = h.invalidate().then(() => h.rows[0].v)
        await settle(30)
        server.version = 'v3'
        h.invalidate()
        expect(await first).toBe('v3')
    })

    it('a signal with no read running reads at once', async () => {
        const { h, server } = await started()
        const before = server.requests.length
        h.invalidate()
        expect(server.requests.length - before).toBe(1)
    })

    it('a read that starts after the signals answers them: a page change leaves no read after it', async () => {
        const { h, server } = await started()
        h.invalidate()
        await settle(30)
        h.invalidate()
        const before = server.requests.length
        h.refresh({ params: { page: 2 } })
        await settle(500)
        expect(server.requests.length - before, 'the page read only').toBe(1)
        expect(server.requests[server.requests.length - 1].url).toContain('page=2')
    })

    it('a write\'s confirmation reads at once, with a read running', async () => {
        const q = uname('orders')
        const server = versionedServer(150)
        let confirm
        wildflower.query(q, { from: `/api/${q}`, key: 'id', to: () => new Promise((r) => { confirm = r }) })
        const h = wildflower.getQuery(q)
        await settle(250)
        h.write({ id: 1, v: 'mine' }).catch(() => {})
        await settle(20)
        h.invalidate()
        await settle(20)
        const before = server.requests.length
        confirm('not a record')
        await settle(20)
        expect(server.requests.length - before, 'the confirmation reads at once').toBe(1)
    })

    it('a refresh() after params moved to another page replaces the running read', async () => {
        const q = uname('orders')
        const server = versionedServer(150)
        const state = { page: 1 }
        wildflower.query(q, { from: `/api/${q}`, params: () => ({ page: state.page }) })
        const h = wildflower.getQuery(q)
        await settle(250)
        h.invalidate()
        await settle(30)
        const aborts = server.aborts
        state.page = 2
        h.refresh()
        await settle(400)
        expect(server.aborts - aborts, 'the page 1 read is aborted').toBe(1)
        expect(server.requests[server.requests.length - 1].url).toContain('page=2')
    })

    it('rows pushed on the stream answer the signals waiting for a read', async () => {
        const { h, server } = await started({ refresh: 'sse', stream: '/stream' })
        const es = FakeEventSource.instances[0]
        h.invalidate()
        await settle(30)
        h.invalidate()
        const before = server.requests.length
        es.onmessage({ data: JSON.stringify([{ id: 1, v: 'pushed' }]) })
        await settle(400)
        expect(server.requests.length - before, 'no read after the push').toBe(0)
        expect(h.rows[0].v).toBe('pushed')
    })

    it('a function source: a refresh() during a read replaces it, since the inputs may have moved', async () => {
        const q = uname('pages')
        const state = { page: 1 }
        const calls = []
        wildflower.query(q, { key: 'id', from: () => new Promise((res) => calls.push({ page: state.page, res })) })
        const h = wildflower.getQuery(q)
        await settle(30)
        calls[0].res([{ id: 1, page: 1 }])
        await settle(30)
        state.page = 2
        h.refresh()
        await settle(20)
        state.page = 3
        h.refresh()
        await settle(20)
        expect(calls.map(c => c.page), 'page 3 is asked for at once').toEqual([1, 2, 3])
        calls[2].res([{ id: 1, page: 3 }])
        await settle(20)
        calls[1].res([{ id: 1, page: 2 }])
        await settle(40)
        expect(h.rows[0].page, 'the page 2 answer is dropped').toBe(3)
    })

    it('a function source: an invalidate() during a read still waits for it', async () => {
        const q = uname('pages')
        const calls = []
        wildflower.query(q, { key: 'id', from: () => new Promise((res) => calls.push(res)) })
        const h = wildflower.getQuery(q)
        await settle(30)
        calls[0]([{ id: 1 }])
        await settle(30)
        h.invalidate()
        await settle(20)
        h.invalidate()
        await settle(20)
        expect(calls.length).toBe(2)
    })

    it('a function source: a page load that lands before the read a signal waits on leaves the query working', async () => {
        const q = uname('pages')
        const calls = []
        wildflower.query(q, { key: 'id', from: () => new Promise((res) => calls.push(res)) })
        const h = wildflower.getQuery(q)
        await settle(30)
        calls[0]([{ id: 1 }])
        await settle(30)
        h.invalidate()
        await settle(20)
        const signal = h.invalidate()
        const page = h.refresh({ append: true })
        await settle(20)
        expect(calls.length, 'the read and the page load').toBe(3)
        const outcome = (p) => Promise.race([p.then(() => 'settled'), new Promise(r => setTimeout(() => r('stuck'), 400))])
        calls[2]([{ id: 2 }])
        await settle(20)
        calls[1]([{ id: 1 }])
        expect(await outcome(page), 'the page load').toBe('settled')
        await settle(30)
        expect(calls.length, 'the read the signal waits for goes out').toBe(4)
        calls[3]([{ id: 1 }, { id: 2 }])
        expect(await outcome(signal), 'the signal').toBe('settled')
        await settle(30)
        const before = calls.length
        h.invalidate()
        await settle(30)
        expect(calls.length - before, 'a later signal reads').toBe(1)
    })

    it('a refresh() waiting on a read does not cancel a page load started after it', async () => {
        const { h, server } = await started()
        h.invalidate()
        await settle(30)
        h.refresh()
        h.refresh({ append: true, params: { page: 2 } })
        await settle(30)
        const aborts = server.aborts
        const before = server.requests.length
        await settle(500)
        expect(server.aborts - aborts, 'the page load is not aborted').toBe(0)
        expect(server.requests.length - before, 'and no read replaces it').toBe(0)
        expect(server.requests[server.requests.length - 1].url).toContain('page=2')
    })

    it('a query torn down while a signal waits sends no read for it', async () => {
        const q = uname('orders')
        const server = versionedServer(800)
        wildflower._queryTeardownGraceMs = 100
        try {
            wildflower.query(q, { from: `/api/${q}`, key: 'id', refresh: 'focus' })
            const host = document.createElement('div')
            const c = uname('c')
            wildflower.component(c, { state: {} })
            host.innerHTML = `<div data-component="${c}"><ul data-query="${q}"><template><li data-bind="v"></li></template></ul></div>`
            document.body.appendChild(host)
            wildflower.scan(host)
            await settle(900)
            const h = wildflower.getQuery(q)
            h.invalidate()
            await settle(20)
            h.invalidate()
            host.remove()
            await settle(150)
            window.dispatchEvent(new Event('focus'))
            await settle(150)
            window.dispatchEvent(new Event('focus'))
            expect(wildflower._queryControllers.get(q).active, 'torn down').toBe(false)
            const before = server.requests.length
            await settle(300)
            expect(server.requests.length - before).toBe(0)
        } finally {
            delete wildflower._queryTeardownGraceMs
        }
    })

    it('server markup adopted inside a fresh window answers a signal waiting on the read it ends', async () => {
        const q = uname('orders')
        const server = versionedServer(300)
        wildflower.query(q, { from: `/api/${q}`, key: 'id', refresh: ['fresh:60'] })
        const h = wildflower.getQuery(q)
        h.refresh()
        await settle(20)
        h.invalidate()
        const before = server.requests.length
        const host = document.createElement('div')
        const c = uname('c')
        wildflower.component(c, { state: {} })
        host.innerHTML = `<div data-component="${c}" data-ssr="true"><ul data-query="${q}"><template><li data-bind="v"></li></template><li data-bind="v">server</li></ul></div>`
        document.body.appendChild(host)
        try {
            wildflower.scan(host)
            await settle(600)
            expect(server.requests.length - before, 'no read inside the window').toBe(0)
            expect(h.rows.map(r => r.v)).toEqual(['server'])
        } finally {
            host.remove()
        }
    })

    it('a refresh({ params }) during a read still replaces it', async () => {
        const { h, server } = await started()
        h.invalidate()
        await settle(30)
        h.refresh({ params: { page: 2 } })
        await settle(400)
        expect(server.aborts, 'the running read is aborted').toBe(1)
        expect(server.requests[server.requests.length - 1].url).toContain('page=2')
    })
})
