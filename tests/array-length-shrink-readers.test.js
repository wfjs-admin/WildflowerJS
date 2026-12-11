/**
 * An array in state made shorter by writing its length: what read an entry
 * that is now gone reads again, as it does after a pop() or a splice().
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled } from './helpers/load-framework.js'

describe('an array in state shortened by writing its length', () => {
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

    // A component whose page shows its second and its last row through computeds.
    async function mount() {
        const name = 'alsr-' + (++seq)
        wildflower.component(name, {
            state: { rows: [{ n: 'one' }, { n: 'two' }, { n: 'three' }] },
            computed: {
                second() { return this.rows[1] ? this.rows[1].n : 'none' },
                third() { return this.rows[2] ? this.rows[2].n : 'none' },
                count() { return this.rows.length },
            },
        })
        container.innerHTML = `<div data-component="${name}">
            <b id="second" data-bind="second"></b><b id="third" data-bind="third"></b><b id="count" data-bind="count"></b>
        </div>`
        wildflower.scan(container)
        await whenSettled()
        return wildflower.getComponent(name)
    }
    const shown = () => ['second', 'third', 'count'].map((id) => container.querySelector('#' + id).textContent)

    it('a computed that read a removed entry updates', async () => {
        const c = await mount()
        expect(shown()).toEqual(['two', 'three', '3'])
        c.rows.length = 2
        await whenSettled()
        expect(shown()).toEqual(['two', 'none', '2'])
        c.rows.length = 1
        await whenSettled()
        expect(shown()).toEqual(['none', 'none', '1'])
        c.rows.length = 0
        await whenSettled()
        expect(shown()).toEqual(['none', 'none', '0'])
    })

    it('an entry put back at a removed index is read again', async () => {
        const c = await mount()
        c.rows.length = 1
        await whenSettled()
        c.rows.push({ n: 'new two' })
        await whenSettled()
        expect(shown()).toEqual(['new two', 'none', '2'])
        c.rows[2] = { n: 'new three' }
        await whenSettled()
        expect(shown()).toEqual(['new two', 'new three', '3'])
    })

    it('a watcher on a computed over a removed entry runs', async () => {
        const name = 'alsr-watch-' + (++seq)
        const seen = []
        wildflower.store(name, {
            state: { rows: [1, 2, 3] },
            computed: { last() { return this.rows[2] === undefined ? 'none' : this.rows[2] } },
            watch: { last(value) { seen.push(value) } },
        })
        const s = wildflower.getStore(name)
        await whenSettled()
        s.rows.length = 2
        await whenSettled()
        expect(seen).toEqual(['none'])
        expect(s.last).toBe('none')
    })

    it.skipIf(!hasFeature('lists'))('a list drops the rows past the new length', async () => {
        const name = 'alsr-list-' + (++seq)
        wildflower.component(name, { state: { rows: [{ id: 1 }, { id: 2 }, { id: 3 }] } })
        container.innerHTML = `<div data-component="${name}">
            <ul data-list="rows" data-key="id"><template><li data-bind="id"></li></template></ul>
        </div>`
        wildflower.scan(container)
        await whenSettled()
        wildflower.getComponent(name).rows.length = 1
        await whenSettled()
        expect(Array.from(container.querySelectorAll('li')).map((li) => li.textContent)).toEqual(['1'])
    })
})
