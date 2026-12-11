/**
 * onStoreUpdate hears a change below a path the component subscribed to, as a
 * watcher and subscribe() do: a subscription to 'items' hears a push, a
 * splice, and a write inside an item, and a subscription to 'user' hears
 * user.name. The hook is given the path that changed and that path's new and
 * old values. A change to a path beside the subscribed one is not heard.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'

const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe('onStoreUpdate hears a change below a subscribed path', () => {
    let wildflower
    let container

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        container.remove()
    })

    const mount = async (paths) => {
        const id = ++seq
        const storeName = `subBag${id}`
        const calls = []
        wildflower.store(storeName, {
            state: { items: [{ id: 0 }], title: 'a', user: { name: 'x', role: 'r' }, itemsCount: 0 }
        })
        wildflower.component(`sub-below-${id}`, {
            subscribe: { [storeName]: paths },
            onStoreUpdate(store, path, newValue, oldValue) { calls.push({ store, path, newValue, oldValue }) }
        })
        container.innerHTML = `<div data-component="sub-below-${id}"></div>`
        wildflower.scan()
        await settle(200)
        const step = async (fn) => { calls.length = 0; fn(); await settle(); return calls.map(c => c.path) }
        return { store: wildflower.getStore(storeName), storeName, calls, step }
    }

    it('a subscription to an array hears push, splice, and a write inside an item', async () => {
        const m = await mount(['items'])

        expect(await m.step(() => { m.store.items.push({ id: 1 }) })).toContain('items.length')
        expect(m.calls.find(c => c.path === 'items.length')).toMatchObject({ store: m.storeName, newValue: 2, oldValue: 1 })

        expect(await m.step(() => { m.store.items[0].id = 9 })).toEqual(['items.0.id'])
        expect(m.calls[0]).toMatchObject({ newValue: 9, oldValue: 0 })

        expect((await m.step(() => { m.store.items.splice(0, 1) })).length).toBeGreaterThan(0)
    })

    it('a subscription to an object hears a write to one of its fields', async () => {
        const m = await mount(['user'])
        expect(await m.step(() => { m.store.user.name = 'y' })).toEqual(['user.name'])
        expect(m.calls[0]).toMatchObject({ newValue: 'y', oldValue: 'x' })
    })

    it('replacing the subscribed value is heard once, under its own path', async () => {
        const m = await mount(['items'])
        expect(await m.step(() => { m.store.items = [{ id: 5 }] })).toEqual(['items'])
    })

    it('a path beside the subscribed one, or one that only starts with the same letters, is not heard', async () => {
        const m = await mount(['items', 'user.name'])
        expect(await m.step(() => { m.store.title = 'b' })).toEqual([])
        expect(await m.step(() => { m.store.itemsCount = 3 })).toEqual([])
        expect(await m.step(() => { m.store.user.role = 'admin' })).toEqual([])
    })

    it('a component subscribed to a path and to a path above it is told once per change', async () => {
        const m = await mount(['user', 'user.name'])
        expect(await m.step(() => { m.store.user.name = 'y' })).toEqual(['user.name'])
    })
})
