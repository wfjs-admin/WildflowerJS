/**
 * beforeUpdate runs for a write to a store the component reads now: one a
 * computed has moved to, one that another computed still reads after its
 * neighbor has moved away, one read by a binding alone, and one named in
 * subscribe: {} whether or not the page shows it.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled } from './helpers/load-framework.js'

const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms))

describe('update hooks follow the stores a component reads now', () => {
    let wildflower
    let container
    let seq = 0

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    const settle = async () => { await whenSettled(); await wait() }

    it('a computed that moves from one store to another: a write to the one it reads now runs the hook', async () => {
        const left = 'uhcr-left-' + (++seq), right = 'uhcr-right-' + seq, name = 'uhcr-' + seq
        const calls = []
        wildflower.store(left, { state: { n: 1 } })
        wildflower.store(right, { state: { n: 2 } })
        wildflower.component(name, {
            state: { useLeft: true },
            computed: { shown() { return wildflower.getStore(this.useLeft ? left : right).n } },
            beforeUpdate() { calls.push('before') },
        })
        container.innerHTML = `<div data-component="${name}"><b data-bind="shown"></b></div>`
        wildflower.scan(container)
        await settle()
        const b = () => container.querySelector('b').textContent
        expect(b()).toBe('1')

        wildflower.getComponent(name).useLeft = false
        await settle()
        expect(b()).toBe('2')
        calls.length = 0

        wildflower.getStore(right).n = 4
        await settle()
        expect(calls).toEqual(['before'])
        expect(b()).toBe('4')
    })

    it('two computeds read a store and one leaves it: a write to it still runs the hook, once', async () => {
        const a = 'uhcr-a-' + (++seq), other = 'uhcr-b-' + seq, name = 'uhcr-' + seq
        const calls = []
        wildflower.store(a, { state: { n: 1 } })
        wildflower.store(other, { state: { n: 10 } })
        wildflower.component(name, {
            state: { moved: false },
            computed: {
                stays() { return wildflower.getStore(a).n },
                moves() { return wildflower.getStore(this.moved ? other : a).n },
            },
            beforeUpdate() { calls.push('before') },
        })
        container.innerHTML = `<div data-component="${name}"><b id="stays" data-bind="stays"></b><b id="moves" data-bind="moves"></b></div>`
        wildflower.scan(container)
        await settle()
        wildflower.getComponent(name).moved = true
        await settle()
        expect(container.querySelector('#moves').textContent).toBe('10')
        calls.length = 0

        wildflower.getStore(a).n = 2
        await settle()
        expect(calls).toEqual(['before'])
        expect(container.querySelector('#stays').textContent).toBe('2')
    })

    it('a store read by a binding, with no computed, runs the hook', async () => {
        const store = 'uhcr-cart-' + (++seq), name = 'uhcr-' + seq
        const calls = []
        wildflower.store(store, { state: { n: 0 } })
        wildflower.component(name, { beforeUpdate() { calls.push('before') } })
        container.innerHTML = `<div data-component="${name}"><b data-bind="$${store}.n"></b></div>`
        wildflower.scan(container)
        await settle()
        calls.length = 0
        wildflower.getStore(store).n = 5
        await settle()
        expect(calls).toEqual(['before'])
        expect(container.querySelector('b').textContent).toBe('5')
    })

    it('a store\'s computed shown through the component\'s own computed runs the hook with the page still showing the old value', async () => {
        const store = 'uhcr-sum-' + (++seq), name = 'uhcr-' + seq
        const seen = []
        wildflower.store(store, { state: { n: 1 }, computed: { double() { return this.n * 2 } } })
        wildflower.component(name, {
            computed: { shown() { return wildflower.getStore(store).double } },
            beforeUpdate() { seen.push(container.querySelector('b').textContent) },
        })
        container.innerHTML = `<div data-component="${name}"><b data-bind="shown"></b></div>`
        wildflower.scan(container)
        await settle()
        expect(container.querySelector('b').textContent).toBe('2')
        seen.length = 0
        wildflower.getStore(store).n = 5
        await settle()
        expect(container.querySelector('b').textContent).toBe('10')
        expect(seen[0]).toBe('2')
    })

    it('a store named in subscribe: {} runs the hook for its path, shown on the page or not', async () => {
        const store = 'uhcr-sub-' + (++seq), name = 'uhcr-' + seq
        const calls = []
        wildflower.store(store, { state: { n: 0, other: 0 } })
        wildflower.component(name, { subscribe: { [store]: ['n'] }, beforeUpdate() { calls.push('before') } })
        container.innerHTML = `<div data-component="${name}"><i>static</i></div>`
        wildflower.scan(container)
        await settle()
        calls.length = 0
        wildflower.getStore(store).n = 1
        await settle()
        expect(calls).toEqual(['before'])
        wildflower.getStore(store).other = 1
        await settle()
        expect(calls).toEqual(['before'])
    })
})
