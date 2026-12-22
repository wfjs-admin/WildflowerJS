/**
 * A save that succeeds after a refresh failed.
 *
 * The confirmation covers the saved row and nothing else, so it does not end
 * the failed refresh: syncError and isStale stay, lastSync does not move, and
 * the query reads again once no write is pending. A read that succeeds clears
 * all three.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('query') ? describe : describe.skip

let seq = 0
const uname = (p) => `${p}-waf-${++seq}`
const settle = (ms = 60) => new Promise(r => setTimeout(r, ms))
const ROWS = [{ id: 1, name: 'a' }, { id: 2, name: 'b' }]

suite('a save after a failed refresh', () => {
    let container, wildflower, realFetch, realES, server, held

    beforeAll(async () => { await loadFramework() })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
        realFetch = window.fetch
        realES = window.EventSource
        server = { ok: true, reads: 0, rows: ROWS }
        held = null
        window.fetch = async () => {
            server.reads++
            if (held) await held
            return server.ok
                ? new Response(JSON.stringify(server.rows), { status: 200 })
                : new Response('down', { status: 500 })
        }
    })

    afterEach(() => {
        window.fetch = realFetch
        window.EventSource = realES
        container.remove()
    })

    async function start(config = {}) {
        const q = uname('q'); const c = uname('c')
        wildflower.query(q, { from: '/api/people', key: 'id', to: async (item) => item, ...config })
        container.innerHTML = `
            <div data-component="${c}">
                <ul data-query="${q}"><template><li class="row" data-bind="name"></li></template></ul>
            </div>`
        wildflower.component(c, { state: {} })
        wildflower.scan(container)
        await settle()
        return wildflower.getQuery(q)
    }

    async function failRefresh(h) {
        server.ok = false
        await h.refresh()
        await settle(20)
        expect(h.syncError, 'the refresh failed').toBeTruthy()
        expect(h.isStale).toBe(true)
    }

    it('reads again, and the read that succeeds clears the error and brings the other rows up to date', async () => {
        const h = await start()
        await failRefresh(h)
        server.ok = true
        server.rows = [{ id: 1, name: 'saved' }, { id: 2, name: 'b, changed elsewhere' }]
        const before = server.reads

        await h.write({ id: 1, name: 'saved' })
        await settle()

        expect(server.reads, 'one read').toBe(before + 1)
        expect(h.syncError).toBe(null)
        expect(h.isStale).toBe(false)
        expect([...container.querySelectorAll('.row')].map(e => e.textContent)).toEqual(['saved', 'b, changed elsewhere'])
    })

    it('keeps the error, the stale mark, and lastSync while reads still fail', async () => {
        const h = await start()
        const synced = h.lastSync
        await failRefresh(h)
        const message = h.syncError
        const before = server.reads

        await h.write({ id: 1, name: 'saved' })
        await settle()

        expect(server.reads, 'one read, not a loop').toBe(before + 1)
        expect(h.syncError).toBe(message)
        expect(h.isStale).toBe(true)
        expect(h.lastSync).toBe(synced)
        expect(h.rows[0].name, 'the save stands').toBe('saved')
    })

    it('does not clear the error before the read has answered', async () => {
        const h = await start()
        const synced = h.lastSync
        await failRefresh(h)
        server.ok = true
        let release
        held = new Promise(r => { release = r })

        await h.write({ id: 1, name: 'saved' })
        await settle(20)
        expect(h.syncError).toBeTruthy()
        expect(h.isStale).toBe(true)
        expect(h.lastSync).toBe(synced)

        release()
        await settle()
        expect(h.syncError).toBe(null)
        expect(h.isStale).toBe(false)
    })

    it('a failed save shows its own error, sends no read, and leaves the rows stale', async () => {
        let saveFails = true
        const h = await start({
            to: async (item) => { if (saveFails) throw new Error('name taken'); return item }
        })
        const synced = h.lastSync
        await failRefresh(h)
        const message = h.syncError
        const before = server.reads

        await expect(h.write({ id: 1, name: 'x' })).rejects.toThrow('name taken')
        await settle()
        expect(h.syncError).toContain('name taken')
        expect(h.isStale, 'the refresh still has not succeeded').toBe(true)
        expect(h.lastSync).toBe(synced)
        expect(server.reads).toBe(before)

        saveFails = false
        await h.write({ id: 1, name: 'y' })
        await settle()
        expect(h.syncError, "back to the refresh's error").toBe(message)
        expect(server.reads).toBe(before + 1)
    })

    it('overlapping saves send one read, after the last settles', async () => {
        const pending = []
        const h = await start({ to: (item) => new Promise(r => pending.push(() => r(item))) })
        await failRefresh(h)
        server.ok = true
        const before = server.reads

        const p1 = h.write({ id: 1, name: 'one' })
        const p2 = h.write({ id: 2, name: 'two' })
        await settle(20)
        pending[0]()
        await p1
        await settle(20)
        expect(server.reads, 'a save is still pending').toBe(before)
        expect(h.syncError).toBeTruthy()

        pending[1]()
        await p2
        await settle()
        expect(server.reads).toBe(before + 1)
        expect(h.syncError).toBe(null)
    })

    it('a refresh that succeeds while the save is pending settles the error: no further read', async () => {
        let finish
        const h = await start({ to: (item) => new Promise(r => { finish = () => r(item) }) })
        await failRefresh(h)
        server.ok = true

        const p = h.write({ id: 1, name: 'saved' })
        await settle(20)
        await h.refresh()
        await settle(20)
        const before = server.reads
        finish()
        await p
        await settle()

        expect(server.reads).toBe(before)
        expect(h.syncError).toBe(null)
        expect(h.isStale).toBe(false)
    })

    it('a save with no failed refresh before it sends no read', async () => {
        const h = await start()
        const before = server.reads
        await h.write({ id: 1, name: 'saved' })
        await settle()
        expect(server.reads).toBe(before)
        expect(h.syncError).toBe(null)
        expect(h.isStale).toBe(false)
    })

    describe('a dropped stream', () => {
        let stream
        beforeEach(() => {
            window.EventSource = class {
                constructor() { stream = this; this.readyState = 1 }
                close() {}
                addEventListener() {}
            }
        })

        it('a save during the outage reads, and does not call the rows current by itself', async () => {
            const h = await start({ refresh: ['sse', 'fresh:300'], stream: '/api/people/stream' })
            stream.onerror()
            await settle(20)
            server.ok = false
            const before = server.reads

            await h.write({ id: 1, name: 'saved' })
            await settle()
            expect(server.reads).toBe(before + 1)
            expect(h.syncError).toBeTruthy()
            expect(h.isStale).toBe(true)
        })

        it('after a reopen inside fresh:N the message is gone, and a save still reads', async () => {
            const h = await start({ refresh: ['sse', 'fresh:300'], stream: '/api/people/stream' })
            stream.onerror()
            stream.onopen()
            await settle(20)
            expect(h.syncError).toBe(null)
            expect(h.isStale).toBe(true)
            const before = server.reads

            await h.write({ id: 1, name: 'saved' })
            await settle()
            expect(server.reads).toBe(before + 1)
            expect(h.isStale).toBe(false)
        })

        it('a pushed message settles the outage: a save after it sends no read', async () => {
            const h = await start({ refresh: ['sse', 'fresh:300'], stream: '/api/people/stream' })
            stream.onerror()
            stream.onmessage({ data: JSON.stringify(ROWS) })
            await settle(20)
            expect(h.syncError).toBe(null)
            const before = server.reads
            await h.write({ id: 1, name: 'saved' })
            await settle()
            expect(server.reads).toBe(before)
            expect(h.isStale).toBe(false)
        })
    })
})
