/**
 * The sse rung on a server-rendered page. Adopting the server's markup counts
 * as a sync: a declared fresh:N window runs from it, so a stream that drops
 * and reopens inside the window sends no catch-up read, and an outage over
 * rows that came only from the markup is recorded as one.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('query') && hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip

let seq = 0
const uname = (p) => `${p}-sse-ssr-${++seq}`

async function settle(ms = 60) {
    await new Promise(r => setTimeout(r, ms))
}

suite('sse: a stream over server-rendered rows', () => {
    let wildflower
    let realFetch
    let realES
    let container
    let reads

    class FakeEventSource {
        constructor(url) { this.url = url; this.readyState = 1; FakeEventSource.instances.push(this) }
        addEventListener() {}
        close() { this.readyState = 2 }
    }
    const stream = () => FakeEventSource.instances[FakeEventSource.instances.length - 1]

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        realFetch = window.fetch
        realES = window.EventSource
        FakeEventSource.instances = []
        window.EventSource = FakeEventSource
        reads = 0
        window.fetch = async () => { reads++; return new Response(JSON.stringify([{ id: 1, name: 'a' }]), { status: 200 }) }
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        window.fetch = realFetch
        window.EventSource = realES
        container.remove()
    })

    async function mountServerList(refresh) {
        const q = uname('q')
        const c = uname('c')
        wildflower.query(q, { from: '/api/items', key: 'id', refresh })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul data-query="${q}"><template><li data-bind="name"></li></template><li data-seed='{"id":1}' data-bind="name">a</li></ul></div>`
        wildflower.component(c, { state: {} })
        wildflower.scan(container)
        await settle()
        return wildflower.getQuery(q)
    }

    it('a stream that reopens inside the fresh window adoption opened sends no read', async () => {
        await mountServerList(['sse', 'fresh:300'])
        expect(reads).toBe(0)
        stream().onerror()
        await settle()
        stream().onopen()
        await settle()
        expect(reads).toBe(0)
    })

    it('a stream that drops over rows from the server markup marks the query interrupted and stale', async () => {
        const h = await mountServerList(['sse', 'fresh:300'])
        stream().onerror()
        await settle()
        expect(h.syncError).toBe('stream interrupted')
        expect(h.isStale).toBe(true)
        stream().onopen()
        await settle()
        expect(h.syncError).toBe(null)
    })

    it('with no fresh window, a reopen still catches up with one read', async () => {
        await mountServerList(['sse'])
        const before = reads
        stream().onerror()
        await settle()
        stream().onopen()
        await settle()
        expect(reads - before).toBe(1)
    })
})
