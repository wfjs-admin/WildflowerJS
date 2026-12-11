/**
 * A frozen array or object put in state (Object.freeze, a shared constant)
 * reads as it would unfrozen: its entries, their fields, a computed over
 * them, and a list of them.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled } from './helpers/load-framework.js'

describe('frozen values in state', () => {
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

    const store = (state, extra) => {
        const name = 'fvs-' + (++seq)
        wildflower.store(name, Object.assign({ state }, extra))
        return wildflower.getStore(name)
    }

    it('an entry of a frozen array assigned to state reads its fields', () => {
        const s = store({ rows: [] })
        s.rows = Object.freeze([{ id: 1, tags: ['a'] }, { id: 2, tags: [] }])
        expect(s.rows[0].id).toBe(1)
        expect(s.rows[1].id).toBe(2)
        expect(s.rows[0].tags[0]).toBe('a')
        expect(s.rows.length).toBe(2)
        expect(s.rows.map((r) => r.id)).toEqual([1, 2])
    })

    it('a frozen array in the state a store starts with reads its entries', () => {
        const s = store({ rows: Object.freeze([{ id: 7 }]) })
        expect(s.rows[0].id).toBe(7)
    })

    it('a frozen object reads a nested object', () => {
        const s = store({ cfg: null })
        s.cfg = Object.freeze({ inner: { n: 1 }, list: [{ k: 'x' }] })
        expect(s.cfg.inner.n).toBe(1)
        expect(s.cfg.list[0].k).toBe('x')
    })

    it('a deeply frozen value reads at every level', () => {
        const s = store({ rows: [] })
        s.rows = Object.freeze([Object.freeze({ id: 1, sub: Object.freeze({ name: 'Ada' }) })])
        expect(s.rows[0].sub.name).toBe('Ada')
    })

    it('a computed over a frozen array follows the array being replaced', async () => {
        const s = store({ rows: Object.freeze([{ id: 1 }]) }, { computed: { ids() { return this.rows.map((r) => r.id).join(',') }, first() { return this.rows[0] ? this.rows[0].id : null } } })
        expect([s.ids, s.first]).toEqual(['1', 1])
        s.rows = Object.freeze([{ id: 5 }, { id: 6 }])
        await whenSettled()
        expect([s.ids, s.first]).toEqual(['5,6', 5])
    })

    it('a getter on a frozen object that returns a live object is followed', async () => {
        const model = { n: 1 }
        const s = store({ model: null, shell: null }, { computed: { seen() { return this.shell ? this.shell.current.n : null } } })
        s.model = model
        s.shell = Object.freeze({ get current() { return model } })
        expect(s.seen).toBe(1)
        s.model.n = 2
        await whenSettled()
        expect(s.seen).toBe(2)
    })

    it('a sealed object, and one that only refuses new keys, read and follow their fields', async () => {
        const s = store({ sealed: null, closed: null }, { computed: { both() { return this.sealed && this.closed ? this.sealed.inner.n + ',' + this.closed.inner.n : '' } } })
        s.sealed = Object.seal({ inner: { n: 1 } })
        s.closed = Object.preventExtensions({ inner: { n: 5 } })
        expect(s.both).toBe('1,5')
        s.sealed.inner.n = 2
        s.closed.inner.n = 6
        await whenSettled()
        expect(s.both).toBe('2,6')
    })

    it('an object whose one field is locked reads that field, and follows its other fields', async () => {
        const locked = Object.preventExtensions(Object.defineProperty({ open: { n: 1 } }, 'fixed', { value: { n: 9 }, enumerable: true }))
        const s = store({ box: null }, { computed: { sum() { return this.box ? this.box.fixed.n + this.box.open.n : 0 } } })
        s.box = locked
        expect(s.sum).toBe(10)
        s.box.open.n = 2
        await whenSettled()
        expect(s.sum).toBe(11)
    })

    it.skipIf(!hasFeature('lists'))('a list renders a frozen array of rows held in state, nested fields included', async () => {
        const name = 'fvs-list-' + (++seq)
        wildflower.component(name, { state: { rows: [] } })
        container.innerHTML = `<div data-component="${name}">
            <ul data-list="rows" data-key="id"><template><li><b data-bind="id"></b> <i data-bind="sub.name"></i></li></template></ul>
        </div>`
        wildflower.scan(container)
        await whenSettled()
        const c = wildflower.getComponent(name)
        c.rows = Object.freeze([{ id: 1, sub: { name: 'Ada' } }, Object.freeze({ id: 2, sub: Object.freeze({ name: 'Grace' }) })])
        await whenSettled()
        expect(Array.from(container.querySelectorAll('li')).map((li) => li.querySelector('b').textContent + ' ' + li.querySelector('i').textContent)).toEqual(['1 Ada', '2 Grace'])
        expect(c.rows[1].sub.name).toBe('Grace')
        c.rows = Object.freeze([])
        await whenSettled()
        expect(container.querySelectorAll('li').length).toBe(0)
    })
})
