/**
 * reverse(), sort(), fill() and copyWithin() return the array they were
 * called on. Called on an array in state, what comes back is that same
 * state array, so a write made through it reaches the page as a write
 * through the state does.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled } from './helpers/load-framework.js'

describe('an array method that returns its own array, called on state', () => {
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

    it('returns the state array itself', () => {
        const name = 'amrs-store-' + (++seq)
        wildflower.store(name, { state: { rows: [{ id: 3 }, { id: 1 }, { id: 2 }], nums: [1, 2, 3, 4] } })
        const s = wildflower.getStore(name)
        expect(s.rows.reverse()).toBe(s.rows)
        expect(s.rows.sort((a, b) => a.id - b.id)).toBe(s.rows)
        expect(s.nums.fill(0, 1, 2)).toBe(s.nums)
        expect(s.nums.copyWithin(0, 2)).toBe(s.nums)
        expect(s.rows.map((r) => r.id)).toEqual([1, 2, 3])
    })

    it('a computed follows a write made through the returned array', async () => {
        const name = 'amrs-count-' + (++seq)
        wildflower.store(name, {
            state: { rows: [{ id: 2 }, { id: 1 }] },
            computed: { count() { return this.rows.length }, first() { return this.rows[0].id } },
        })
        const s = wildflower.getStore(name)
        expect([s.count, s.first]).toEqual([2, 2])
        const sorted = s.rows.sort((a, b) => a.id - b.id)
        sorted.push({ id: 3 })
        sorted[0].id = 10
        await whenSettled()
        expect([s.count, s.first]).toEqual([3, 10])
    })

    it.skipIf(!hasFeature('lists'))('a list shows a row pushed, and a field written, through the returned array', async () => {
        const name = 'amrs-list-' + (++seq)
        wildflower.component(name, { state: { rows: [{ id: 1, label: 'a' }, { id: 2, label: 'b' }] } })
        container.innerHTML = `<div data-component="${name}">
            <ul data-list="rows" data-key="id"><template><li data-bind="label"></li></template></ul>
        </div>`
        wildflower.scan(container)
        await whenSettled()
        const shown = () => Array.from(container.querySelectorAll('li')).map((li) => li.textContent)
        expect(shown()).toEqual(['a', 'b'])
        const c = wildflower.getComponent(name)
        const reversed = c.rows.reverse()
        await whenSettled()
        expect(shown()).toEqual(['b', 'a'])
        reversed.push({ id: 3, label: 'c' })
        await whenSettled()
        expect(shown()).toEqual(['b', 'a', 'c'])
        reversed[0].label = 'B'
        await whenSettled()
        expect(shown()).toEqual(['B', 'a', 'c'])
    })
})
