/**
 * The sse stream's credentials: stream: { url, withCredentials }.
 *
 * EventSource sends no request headers, so a stream authenticates by a
 * cookie or by its URL. The browser sends cookies to the page's own origin
 * with or without this option; a stream on another origin gets them only
 * when it is opened with { withCredentials: true }, and the server answers
 * with its exact origin and Access-Control-Allow-Credentials. The object
 * form of `stream:` asks for that. URL tokens fill the path only, so the
 * origin that receives the cookies is the one written in the declaration.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

// data-query ships in the full tier only.
const suite = hasFeature('query') ? describe : describe.skip

let seq = 0
const uname = (p) => `${p}-sse-cred-${++seq}`

async function settle(ms = 60) {
    await new Promise(r => setTimeout(r, ms))
}

suite('sse: stream credentials', () => {
    let wildflower
    let realFetch
    let realES
    let realWarn
    let warnings
    let container

    class FakeEventSource {
        constructor(url, init) { this.url = url; this.init = init; this.readyState = 1; FakeEventSource.instances.push(this) }
        addEventListener() {}
        close() { this.readyState = 2 }
    }
    const opened = () => FakeEventSource.instances.map(e => ({ url: e.url, withCredentials: !!(e.init && e.init.withCredentials) }))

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
        window.fetch = async () => new Response(JSON.stringify([{ id: 1, name: 'a' }]), { status: 200 })
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        window.fetch = realFetch
        window.EventSource = realES
        console.warn = realWarn
        container.remove()
    })

    async function mount(config) {
        const q = uname('q')
        const c = uname('c')
        wildflower.query(q, { from: '/api/items', key: 'id', refresh: 'sse', ...config })
        container.innerHTML = `<div data-component="${c}"><ul data-query="${q}"><template><li data-bind="name"></li></template></ul></div>`
        wildflower.component(c, { state: {} })
        wildflower.scan(container)
        await settle()
        return wildflower.getQuery(q)
    }

    it('stream: { url, withCredentials: true } opens the stream with credentials', async () => {
        await mount({ stream: { url: 'https://hub.example.test/stream?topic=items', withCredentials: true } })
        expect(opened()).toEqual([{ url: 'https://hub.example.test/stream?topic=items', withCredentials: true }])
    })

    it('stream: { url } opens the stream without credentials', async () => {
        await mount({ stream: { url: 'https://hub.example.test/stream' } })
        expect(opened()).toEqual([{ url: 'https://hub.example.test/stream', withCredentials: false }])
    })

    it('a string stream: opens without credentials', async () => {
        await mount({ stream: 'https://hub.example.test/stream' })
        expect(opened()).toEqual([{ url: 'https://hub.example.test/stream', withCredentials: false }])
    })

    it('the object form resolves :tokens from params, as the string does', async () => {
        await mount({ params: { room: 'r7' }, stream: { url: 'https://hub.example.test/rooms/:room/stream', withCredentials: true } })
        expect(opened()).toEqual([{ url: 'https://hub.example.test/rooms/r7/stream', withCredentials: true }])
    })

    it('the object form with no url streams from a string from:', async () => {
        await mount({ stream: { withCredentials: true } })
        expect(opened()).toEqual([{ url: '/api/items', withCredentials: true }])
    })

    it('a params change reopens the stream with credentials', async () => {
        const h = await mount({ params: { room: 'r1' }, stream: { url: 'https://hub.example.test/rooms/:room', withCredentials: true } })
        await h.refresh({ params: { room: 'r2' } })
        await settle()
        expect(opened()).toEqual([
            { url: 'https://hub.example.test/rooms/r1', withCredentials: true },
            { url: 'https://hub.example.test/rooms/r2', withCredentials: true }
        ])
    })

    const devIt = isMinifiedBuild() ? it.skip : it
    devIt('WF-989 stays silent for an object stream: whose url is not the from URL', async () => {
        const h = await mount({ stream: { url: '/api/stream', withCredentials: true } })
        for (let cycle = 0; cycle < 3; cycle++) {
            const es = FakeEventSource.instances[FakeEventSource.instances.length - 1]
            es.readyState = 2
            es.onerror()
            await settle(20)
            h.refresh()
            await settle()
        }
        expect(warnings.filter(w => w.includes('[WF-989]'))).toEqual([])
    })
})
