/**
 * A keyed data-list after two array calls in the same turn, where the first
 * reorders the array (reverse, sort) and the second removes one row (pop,
 * shift, splice). The rows on the page are the array's rows, in its order.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled } from './helpers/load-framework.js'

describe.skipIf(!hasFeature('lists'))('a keyed list after a reorder and a removal in one turn', () => {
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

    const shown = () => Array.from(container.querySelectorAll('li')).map((li) => Number(li.textContent))

    // A component with rows 1 to n, rendered and settled.
    async function mount(n) {
        const name = 'lstm-' + (++seq)
        wildflower.component(name, { state: { rows: Array.from({ length: n }, (_, i) => ({ id: i + 1 })) } })
        container.innerHTML = `<div data-component="${name}">
            <ul data-list="rows" data-key="id"><template><li data-bind="id"></li></template></ul>
        </div>`
        wildflower.scan(container)
        await whenSettled()
        expect(shown()).toEqual(Array.from({ length: n }, (_, i) => i + 1))
        return wildflower.getComponent(name)
    }

    it('reverse() then pop()', async () => {
        const c = await mount(3)
        c.rows.reverse()
        c.rows.pop()
        expect(c.rows.map((r) => r.id)).toEqual([3, 2])
        await whenSettled()
        expect(shown()).toEqual([3, 2])
    })

    it('reverse() then shift()', async () => {
        const c = await mount(4)
        c.rows.reverse()
        c.rows.shift()
        await whenSettled()
        expect(shown()).toEqual([3, 2, 1])
    })

    it('sort() then pop()', async () => {
        const c = await mount(4)
        c.rows.sort((a, b) => b.id - a.id)
        c.rows.pop()
        await whenSettled()
        expect(shown()).toEqual([4, 3, 2])
    })

    it('reverse() then splice(1, 1)', async () => {
        const c = await mount(4)
        c.rows.reverse()
        c.rows.splice(1, 1)
        await whenSettled()
        expect(shown()).toEqual([4, 2, 1])
    })

    it('fill() then pop()', async () => {
        const c = await mount(4)
        c.rows.fill({ id: 9 }, 0, 1)
        c.rows.pop()
        expect(c.rows.map((r) => r.id)).toEqual([9, 2, 3])
        await whenSettled()
        expect(shown()).toEqual([9, 2, 3])
    })

    it('copyWithin() then pop()', async () => {
        const c = await mount(4)
        c.rows.copyWithin(0, 3)
        c.rows.pop()
        expect(c.rows.map((r) => r.id)).toEqual([4, 2, 3])
        await whenSettled()
        expect(shown()).toEqual([4, 2, 3])
    })

    it('pop() then reverse()', async () => {
        const c = await mount(4)
        c.rows.pop()
        c.rows.reverse()
        await whenSettled()
        expect(shown()).toEqual([3, 2, 1])
    })

    it('a later turn still takes a single removal', async () => {
        const c = await mount(4)
        c.rows.reverse()
        c.rows.pop()
        await whenSettled()
        expect(shown()).toEqual([4, 3, 2])
        c.rows.pop()
        await whenSettled()
        expect(shown()).toEqual([4, 3])
    })
})
