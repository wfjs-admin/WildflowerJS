/**
 * An object with a locked field, put in state after the page is up. A field
 * made by Object.defineProperty(obj, 'meta', { value: ... }) can be neither
 * reassigned nor redefined, and it reads as any other field does: in a
 * binding, a computed, a handler, a list row, and JSON.stringify.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled } from './helpers/load-framework.js'

describe('locked fields in state', () => {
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
        const name = 'lfs-' + (++seq)
        wildflower.store(name, Object.assign({ state }, extra))
        return wildflower.getStore(name)
    }
    const mount = async (def, html) => {
        const name = 'lfs-page-' + (++seq)
        wildflower.component(name, def)
        container.innerHTML = `<div data-component="${name}">${html}</div>`
        wildflower.scan(container)
        await whenSettled()
        return wildflower.getComponent(name)
    }
    const text = () => Array.from(container.querySelectorAll('b')).map((b) => b.textContent)
    const lock = (obj, key, value) => Object.defineProperty(obj, key, { value, enumerable: true })
    const doc = (title, author) => lock({ title }, 'meta', { author })

    it('a binding shows it, and follows the object being replaced', async () => {
        const c = await mount({ state: { doc: null } }, '<b data-bind="doc.title"></b><b data-bind="doc.meta.author"></b>')
        c.doc = doc('one', 'Ada')
        await whenSettled()
        expect(text()).toEqual(['one', 'Ada'])
        c.doc = doc('two', 'Grace')
        await whenSettled()
        expect(text()).toEqual(['two', 'Grace'])
    })

    it('a computed and a click handler read it', async () => {
        let clicked
        const c = await mount({
            state: { doc: null },
            computed: { who() { return this.doc ? this.doc.meta.author : '' } },
            read() { clicked = this.doc.meta.author }
        }, '<b data-bind="who"></b><button data-action="read">read</button>')
        c.doc = doc('one', 'Ada')
        await whenSettled()
        expect(text()).toEqual(['Ada'])
        container.querySelector('button').click()
        await whenSettled()
        expect(clicked).toBe('Ada')
    })

    it.skipIf(!hasFeature('lists'))('list rows show it, for rows in state and for rows a computed builds', async () => {
        const rows = '<template><p><b data-bind="title"></b><b data-bind="meta.author"></b></p></template>'
        const c = await mount({
            state: { docs: [], names: [] },
            computed: { built() { return this.names.map((n) => doc('built ' + n, n)) } }
        }, `<div data-list="docs">${rows}</div><div data-list="built">${rows}</div>`)
        c.docs = [doc('one', 'Ada'), doc('two', 'Grace')]
        c.names = ['Alan']
        await whenSettled()
        expect(text()).toEqual(['one', 'Ada', 'two', 'Grace', 'built Alan', 'Alan'])
        c.docs.push(doc('three', 'Edsger'))
        await whenSettled()
        expect(text().slice(4, 6)).toEqual(['three', 'Edsger'])
    })

    it('JSON.stringify and a spread carry it', () => {
        const s = store({ doc: null })
        s.doc = doc('one', 'Ada')
        expect(JSON.stringify(s.doc)).toBe('{"title":"one","meta":{"author":"Ada"}}')
        expect({ ...s.doc }.meta.author).toBe('Ada')
    })

    // The parent has been read before the link to it is.
    it('a child with a locked link to its parent reads the parent', () => {
        const s = store({ folder: null })
        const folder = { name: 'root', files: [] }
        folder.files.push(lock({ name: 'a.txt' }, 'parent', folder))
        s.folder = folder
        expect(s.folder.name).toBe('root')
        expect(s.folder.files[0].parent.name).toBe('root')
        expect(s.folder.files[0].parent.files[0].name).toBe('a.txt')
    })

    it('an object read first through an ordinary field reads through a locked one too, in either order', () => {
        const s = store({ open: null, holder: null })
        const shared = { n: 1 }
        s.open = { it: shared }
        s.holder = lock({}, 'it', shared)
        expect(s.open.it.n).toBe(1)
        expect(s.holder.it.n).toBe(1)
        expect(s.open.it.n).toBe(1)
        expect(s.holder.it.n).toBe(1)
    })

    it('the ordinary fields beside it are followed as before', async () => {
        const s = store({ doc: null }, { computed: { line() { return this.doc ? this.doc.meta.author + ' ' + this.doc.stats.views : '' } } })
        s.doc = lock({ stats: { views: 1 } }, 'meta', { author: 'Ada' })
        expect(s.line).toBe('Ada 1')
        s.doc.stats.views = 2
        await whenSettled()
        expect(s.line).toBe('Ada 2')
        s.doc.stats = { views: 3 }
        await whenSettled()
        expect(s.line).toBe('Ada 3')
    })

    it('an object frozen after it was read still reads', () => {
        const s = store({ box: null })
        const box = { inner: { n: 1 } }
        s.box = box
        expect(s.box.inner.n).toBe(1)
        Object.freeze(box)
        expect(s.box.inner.n).toBe(1)
    })

    it("a class instance reads its own locked field through a getter", () => {
        class Doc {
            constructor() { lock(this, 'meta', { author: 'Ada' }) }
            get author() { return this.meta.author }
        }
        const s = store({ doc: null })
        s.doc = new Doc()
        expect(s.doc.author).toBe('Ada')
        expect(s.doc.meta.author).toBe('Ada')
    })

    for (const method of ['reverse', 'sort', 'push', 'pop', 'splice']) {
        it(`a frozen array with a ${method} of its own gives that function`, () => {
            const s = store({ rows: [] })
            const own = () => 'own'
            const rows = [3, 1, 2]
            rows[method] = own
            s.rows = Object.freeze(rows)
            expect(s.rows[method]).toBe(own)
            expect(s.rows[method]()).toBe('own')
        })
    }

    it('a frozen array without one still refuses to be changed, and an open one changes', async () => {
        const s = store({ rows: [], open: [3, 1, 2] }, { computed: { shown() { return this.open.join(',') } } })
        s.rows = Object.freeze([3, 1, 2])
        expect(() => s.rows.reverse()).toThrow(TypeError)
        expect(s.shown).toBe('3,1,2')
        s.open.reverse()
        await whenSettled()
        expect(s.shown).toBe('2,1,3')
    })
})
