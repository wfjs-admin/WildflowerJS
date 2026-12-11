/**
 * @vitest-environment browser
 *
 * A query whose select throws on a response keeps the validator (ETag) of
 * the last response it accepted. The response it could not use is not the
 * one it asks the server about next, so a later "not modified" cannot mark
 * the old rows fresh, and with persist on cannot save them as confirmed.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('query') ? describe : describe.skip

let seq = 0
const uname = (p) => `${p}-qstv-${++seq}`
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

suite('data-query: a select that throws and the validator', () => {
    let container
    let wildflower
    let realFetch

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
        realFetch = window.fetch
    })

    afterEach(() => {
        window.fetch = realFetch
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    // A server with two versions of one address. Version a is { items: [...] }
    // with ETag "a"; version b is a body the select cannot read, with ETag "b".
    // It answers 304 to a request that names the version it holds.
    function server() {
        const s = { version: 'a', asked: [] }
        window.fetch = async (url, init) => {
            const h = (init && init.headers) || {}
            const named = (typeof h.get === 'function' ? h.get('If-None-Match') : h['If-None-Match']) || null
            s.asked.push(named)
            const etag = '"' + s.version + '"'
            if (named === etag) return new Response(null, { status: 304 })
            const body = s.version === 'a' ? { items: [{ id: 1, name: 'A' }] } : { bad: true }
            return new Response(JSON.stringify(body), { status: 200, headers: { ETag: etag } })
        }
        return s
    }

    function mount(q, options) {
        const c = uname('c')
        wildflower.query(q, Object.assign({ from: '/api/' + q + '.json', key: 'id', select: (d) => d.items.map((x) => x) }, options))
        container.innerHTML = `<div data-component="${c}"><ul data-query="${q}"><template><li data-bind="name"></li></template></ul></div>`
        wildflower.component(c, { state: {} })
        wildflower.scan(container)
    }
    const names = () => Array.from(container.querySelectorAll('li')).map((li) => li.textContent)

    it('after a response the select could not read, the next request does not name it, and the rows are not marked fresh', async () => {
        const q = uname('q')
        const s = server()
        mount(q)
        await settle()
        const store = wildflower.getStore(q)
        expect(names()).toEqual(['A'])
        expect(store.syncError).toBe(null)

        s.version = 'b'
        await store.refresh().catch(() => {})
        await settle()
        expect(names()).toEqual(['A'])
        expect(store.syncError, 'the refresh failed in the select').not.toBe(null)

        wildflower.invalidateQueries(q)
        await settle()
        const last = s.asked[s.asked.length - 1]
        expect(last, 'the request after the failure names the accepted version or none').not.toBe('"b"')
        expect(store.syncError, 'the server still holds a body the select cannot read').not.toBe(null)
        expect(names()).toEqual(['A'])
    })

    it('once the server has a readable version again, the rows follow and the error clears', async () => {
        const q = uname('q')
        const s = server()
        mount(q)
        await settle()
        const store = wildflower.getStore(q)
        s.version = 'b'
        await store.refresh().catch(() => {})
        await settle()
        expect(store.syncError).not.toBe(null)
        s.version = 'a'
        await store.refresh().catch(() => {})
        await settle()
        expect(store.syncError).toBe(null)
        expect(names()).toEqual(['A'])
    })

    it('with persist on, the failed version is not saved as the rows\' validator', async () => {
        const q = uname('q')
        const s = server()
        // What the query has saved under its key: the validator and the rows' names.
        const saved = () => {
            const text = localStorage.getItem('wf:query:' + q)
            if (text === null) return null
            const env = JSON.parse(text)
            return { etag: env.etag, names: (env.rows || []).map((r) => r.name) }
        }
        try {
            mount(q, { persist: true })
            await settle(120)
            const store = wildflower.getStore(q)
            // The first response was accepted and saved with its validator.
            expect(saved()).toEqual({ etag: '"a"', names: ['A'] })
            s.version = 'b'
            await store.refresh().catch(() => {})
            await settle()
            wildflower.invalidateQueries(q)
            await settle(120)
            expect(store.syncError).not.toBe(null)
            // The rows on disk are still paired with the version that was
            // accepted, never with the one the select could not read.
            expect(saved()).toEqual({ etag: '"a"', names: ['A'] })
        } finally {
            localStorage.removeItem('wf:query:' + q)
        }
    })
})
