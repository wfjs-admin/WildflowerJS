/**
 * write()'s confirmation merges into the row field by field where both sides
 * hold a plain object (JSON Merge Patch). A value that is not a plain object
 * (a Date, a class instance, a Map) is a value: it lands in the row as itself.
 * Only a function `to:` or a `confirmation` callback can return one; JSON
 * cannot carry these types.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('query') ? describe : describe.skip

let seq = 0
const uname = (p) => `${p}-cvt-${++seq}`
const settle = (ms = 80) => new Promise(r => setTimeout(r, ms))

class Money {
    constructor(cents) { this.cents = cents }
    format() { return '$' + (this.cents / 100).toFixed(2) }
}

suite('data-query write() confirmation: a value that is not a plain object lands as itself', () => {
    let container
    let wildflower
    let realFetch

    beforeAll(async () => { await loadFramework() })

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

    const mountQuery = async (opts, firstRow = { id: 1, title: 'Buy milk' }) => {
        const q = uname('q'); const c = uname('c')
        window.fetch = async () => new Response(JSON.stringify([firstRow]), { status: 200 })
        wildflower.query(q, { from: '/api/todos', key: 'id', ...opts })
        container.innerHTML = `<div data-component="${c}"><ul data-query="${q}"><template><li class="row" data-bind="title"></li></template></ul></div>`
        wildflower.component(c, { state: {} })
        wildflower.scan(container)
        await settle()
        return wildflower.getQuery(q)
    }

    it('a Date from a function to: is still a Date', async () => {
        const h = await mountQuery({ to: (item) => ({ id: item.id, title: 'confirmed', at: new Date(86400000) }) })
        await h.write({ id: 1, title: 'x' })
        await settle(40)
        expect(h.rows[0].title).toBe('confirmed')
        expect(h.rows[0].at instanceof Date).toBe(true)
        expect(h.rows[0].at.getTime()).toBe(86400000)
    })

    it('a class instance keeps its methods', async () => {
        const h = await mountQuery({ to: (item) => ({ id: item.id, title: 'confirmed', price: new Money(250) }) })
        await h.write({ id: 1, title: 'x' })
        await settle(40)
        expect(h.rows[0].price instanceof Money).toBe(true)
        expect(h.rows[0].price.format()).toBe('$2.50')
    })

    it('a Map is still a Map', async () => {
        const h = await mountQuery({ to: (item) => ({ id: item.id, title: 'confirmed', tags: new Map([['a', 1]]) }) })
        await h.write({ id: 1, title: 'x' })
        await settle(40)
        expect(h.rows[0].tags instanceof Map).toBe(true)
        expect(h.rows[0].tags.get('a')).toBe(1)
    })

    it('a Date from a confirmation callback is still a Date', async () => {
        const h = await mountQuery({
            to: '/api/todos',
            confirmation: (body) => ({ ...body.item, at: new Date(0) }),
        })
        window.fetch = async (url, init) => (!init || !init.method || init.method === 'GET')
            ? new Response(JSON.stringify([{ id: 1, title: 'Buy milk' }]), { status: 200 })
            : new Response(JSON.stringify({ item: { id: 1, title: 'confirmed' } }), { status: 200 })
        await h.write({ id: 1, title: 'x' })
        await settle(40)
        expect(h.rows[0].title).toBe('confirmed')
        expect(h.rows[0].at instanceof Date).toBe(true)
    })

    it('a plain object still merges field by field', async () => {
        const h = await mountQuery(
            { to: (item) => ({ id: item.id, title: 'confirmed', meta: { rev: 2 } }) },
            { id: 1, title: 'Buy milk', meta: { rev: 1, owner: 'ada' } })
        await h.write({ id: 1, title: 'x' })
        await settle(40)
        expect(JSON.parse(JSON.stringify(h.rows[0].meta))).toEqual({ rev: 2, owner: 'ada' })
    })
})
