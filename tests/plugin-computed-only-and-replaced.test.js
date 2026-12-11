/**
 * Two things about a plugin's values as other code reads them.
 *
 * A plugin that declares computed and no state has its computeds, as one
 * that also declares state does.
 *
 * A plugin registered again under its name replaces the one before, and
 * what read the earlier one (a store's computed, a component's page) reads
 * the new one from then on, and follows writes to it.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled } from './helpers/load-framework.js'

const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms))

describe.skipIf(!hasFeature('plugins'))('a plugin with only computed, and a plugin replaced', () => {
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

    it('a plugin with computed and no state has its computeds', () => {
        const name = 'only' + (++seq)
        wildflower.plugin({ name, computed: { total() { return 7 }, label() { return 'n' + this.total } } })
        expect(wildflower['$' + name].total).toBe(7)
        expect(wildflower['$' + name].label).toBe('n7')
    })

    it('such a plugin can read a store, and follows it', async () => {
        const name = 'only' + (++seq), store = 'pco-store-' + seq
        wildflower.store(store, { state: { n: 2 } })
        wildflower.plugin({ name, computed: { doubled() { return wildflower.getStore(store).n * 2 } } })
        expect(wildflower['$' + name].doubled).toBe(4)
        wildflower.getStore(store).n = 5
        await wait()
        expect(wildflower['$' + name].doubled).toBe(10)
    })

    it('a store computed that read a plugin reads the plugin that replaced it, and follows it', async () => {
        const name = 'p' + (++seq), store = 'pcr-store-' + seq
        wildflower.plugin({ name, state: { count: 1 } })
        wildflower.store(store, { state: { z: 0 }, computed: { total() { return this.z + wildflower['$' + name].count } } })
        const s = wildflower.getStore(store)
        expect(s.total).toBe(1)
        wildflower.plugin({ name, state: { count: 10 } })
        await wait()
        expect(s.total).toBe(10)
        wildflower['$' + name].count = 11
        await wait()
        expect(s.total).toBe(11)
    })

    it('a page showing a value from a plugin shows the replacement\'s, and follows it', async () => {
        const name = 'p' + (++seq), comp = 'pcr-' + seq
        wildflower.plugin({ name, state: { label: 'first' } })
        wildflower.component(comp, { computed: { shown() { return wildflower['$' + name].label } } })
        container.innerHTML = `<div data-component="${comp}"><b data-bind="shown"></b></div>`
        wildflower.scan(container)
        await whenSettled()
        await wait()
        const b = () => container.querySelector('b').textContent
        expect(b()).toBe('first')
        wildflower.plugin({ name, state: { label: 'second' } })
        await whenSettled()
        await wait()
        expect(b()).toBe('second')
        wildflower['$' + name].label = 'third'
        await whenSettled()
        await wait()
        expect(b()).toBe('third')
    })
})
