/**
 * The `in` operator on state: a computed that asks whether an object has a
 * key ('ready' in this.flags) reads again when that key is added or removed,
 * as one that reads the key's value does.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled } from './helpers/load-framework.js'

describe("the in operator on state", () => {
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

    it('a computed bound to the page follows a key being added and removed', async () => {
        const name = 'iotk-' + (++seq)
        wildflower.component(name, {
            state: { flags: {} },
            computed: { status() { return 'ready' in this.flags ? 'ready' : 'waiting' } },
        })
        container.innerHTML = `<div data-component="${name}"><b data-bind="status"></b></div>`
        wildflower.scan(container)
        await whenSettled()
        const shown = () => container.querySelector('b').textContent
        const c = wildflower.getComponent(name)
        expect(shown()).toBe('waiting')
        c.flags.ready = true
        await whenSettled()
        expect(shown()).toBe('ready')
        delete c.flags.ready
        await whenSettled()
        expect(shown()).toBe('waiting')
        c.flags.other = 1
        await whenSettled()
        expect(shown()).toBe('waiting')
        c.flags.ready = null
        await whenSettled()
        expect(shown()).toBe('ready')
    })

    it('a watcher on such a computed runs when the key arrives', async () => {
        const name = 'iotk-store-' + (++seq)
        const seen = []
        wildflower.store(name, {
            state: { byId: {} },
            computed: { hasSeven() { return 7 in this.byId } },
            watch: { hasSeven(value) { seen.push(value) } },
        })
        const s = wildflower.getStore(name)
        await whenSettled()
        s.byId[7] = { id: 7 }
        await whenSettled()
        expect(seen).toEqual([true])
        delete s.byId[7]
        await whenSettled()
        expect(seen).toEqual([true, false])
    })

    it('an index asked of an array follows the array growing and shrinking', async () => {
        const name = 'iotk-array-' + (++seq)
        wildflower.component(name, {
            state: { rows: ['a'] },
            computed: { hasThird() { return 2 in this.rows ? 'yes' : 'no' } },
        })
        container.innerHTML = `<div data-component="${name}"><b data-bind="hasThird"></b></div>`
        wildflower.scan(container)
        await whenSettled()
        const shown = () => container.querySelector('b').textContent
        const c = wildflower.getComponent(name)
        expect(shown()).toBe('no')
        c.rows.push('b', 'c')
        await whenSettled()
        expect(shown()).toBe('yes')
        c.rows.pop()
        await whenSettled()
        expect(shown()).toBe('no')
    })
})
