/**
 * streamEvent: the events of the sse stream a query hears.
 *
 * A server can name each message of an event stream (`event: update`), and
 * EventSource delivers a named message only to a listener for that name.
 * `streamEvent` names the events the query hears, a string or an array, in
 * place of the default, unnamed messages ('message'). Laravel's
 * response()->eventStream() names every message 'update', its closing
 * '</stream>' included.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

// data-query ships in the full tier only.
const suite = hasFeature('query') ? describe : describe.skip

let seq = 0
const uname = (p) => `${p}-sse-ev-${++seq}`

async function settle(ms = 60) {
    await new Promise(r => setTimeout(r, ms))
}

suite('sse: streamEvent', () => {
    let wildflower
    let realFetch
    let realES
    let realWarn
    let warnings
    let container
    let reads

    // Delivers a message as EventSource does: an unnamed one ('message') to
    // onmessage and to 'message' listeners, a named one to its listeners only.
    class FakeEventSource {
        constructor(url) { this.url = url; this.readyState = 1; this.listeners = {}; FakeEventSource.instances.push(this) }
        addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn) }
        removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn) }
        close() { this.readyState = 2 }
        emit(type, data) {
            const ev = { type, data }
            if (type === 'message' && this.onmessage) this.onmessage(ev)
            for (const fn of this.listeners[type] || []) fn(ev)
        }
    }
    const es = () => FakeEventSource.instances[0]
    const rows = (name) => [{ id: 1, name }]

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        realFetch = window.fetch
        realES = window.EventSource
        realWarn = console.warn
        warnings = []
        console.warn = (...a) => { warnings.push(a.join(' ')) }
        FakeEventSource.instances = []
        window.EventSource = FakeEventSource
        reads = 0
        window.fetch = async () => { reads++; return new Response(JSON.stringify(rows('read ' + reads)), { status: 200 }) }
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        window.fetch = realFetch
        window.EventSource = realES
        console.warn = realWarn
        container.remove()
    })

    async function mount(extra) {
        const q = uname('q')
        const c = uname('c')
        wildflower.query(q, { from: '/api/x', stream: '/api/x/stream', key: 'id', refresh: 'sse', ...extra })
        container.innerHTML = `<div data-component="${c}"><ul data-query="${q}"><template><li data-bind="name"></li></template></ul></div>`
        wildflower.component(c, { state: {} })
        wildflower.scan(container)
        await settle()
        expect(FakeEventSource.instances.length).toBe(1)
        return wildflower.getQuery(q)
    }
    const shown = () => [...container.querySelectorAll('li')].map(li => li.textContent)

    it('a message named as streamEvent names it applies its rows', async () => {
        const h = await mount({ streamEvent: 'update' })
        const before = reads
        es().emit('update', JSON.stringify(rows('pushed')))
        await settle()
        expect(h.rows.map(r => r.name)).toEqual(['pushed'])
        expect(shown()).toEqual(['pushed'])
        expect(reads - before, 'no read').toBe(0)
    })

    it('an empty message under that name sends one read', async () => {
        await mount({ streamEvent: 'update' })
        const before = reads
        es().emit('update', '')
        await settle()
        expect(reads - before).toBe(1)
    })

    it('an unnamed message is not heard when streamEvent names others', async () => {
        const h = await mount({ streamEvent: 'update' })
        const was = h.rows.map(r => r.name)
        es().emit('message', JSON.stringify(rows('unnamed')))
        await settle()
        expect(h.rows.map(r => r.name)).toEqual(was)
    })

    it('an array hears each event it names', async () => {
        const h = await mount({ streamEvent: ['update', 'message'] })
        es().emit('update', JSON.stringify(rows('named')))
        await settle()
        expect(h.rows.map(r => r.name)).toEqual(['named'])
        es().emit('message', JSON.stringify(rows('unnamed')))
        await settle()
        expect(h.rows.map(r => r.name)).toEqual(['unnamed'])
    })

    it('with no streamEvent, unnamed messages are heard and named ones are not', async () => {
        const h = await mount({})
        es().emit('message', JSON.stringify(rows('unnamed')))
        await settle()
        expect(h.rows.map(r => r.name)).toEqual(['unnamed'])
        es().emit('update', JSON.stringify(rows('named')))
        await settle()
        expect(h.rows.map(r => r.name)).toEqual(['unnamed'])
    })

    it('Laravel\'s closing message (update, </stream>) is an invalidation: one read, rows kept', async () => {
        const h = await mount({ streamEvent: 'update' })
        es().emit('update', JSON.stringify(rows('pushed')))
        await settle()
        const before = reads
        es().emit('update', '</stream>')
        await settle()
        expect(reads - before).toBe(1)
        expect(h.syncError).toBe(null)
    })

    const devIt = isMinifiedBuild() ? it.skip : it
    devIt('streamEvent is a known query option (no unknown-key warning)', async () => {
        await mount({ streamEvent: 'update' })
        expect(warnings.filter(w => /streamEvent/.test(w))).toEqual([])
    })
})
