/**
 * A list row's class binding follows every value it reads: the component's
 * state as well as the row's own fields, whichever row is selected and
 * whichever rows have the field.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('lists') ? describe : describe.skip
const settle = (ms = 100) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('a list row class binding that reads component state', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const classes = () => [...container.querySelectorAll('.r')].map(el =>
        [...el.classList].filter(c => c !== 'r').sort().join(' '))

    const mount = async (expr, state, { own = true, onRoot = true, key = 'id' } = {}) => {
        const c = `lrccs-${++seq}`
        wildflower.component(c, { state: { label: 'L', ...state } })
        const row = onRoot
            ? `<li class="r" data-bind-class="${expr}"><b data-bind="name"></b></li>`
            : `<li><b data-bind="name"></b><i class="r" data-bind-class="${expr}">r</i></li>`
        container.innerHTML = `<div data-component="${c}">${own ? '<p data-bind="label"></p>' : ''}<ul data-list="items" data-key="${key}"><template>${row}</template></ul></div>`
        wildflower.scan(container)
        await settle()
        return wildflower.getComponent(c)
    }
    const items = () => [1, 2, 3].map(id => ({ id, name: `n${id}` }))

    for (const own of [true, false]) {
        for (const onRoot of [true, false]) {
            const where = `${onRoot ? 'on the row' : 'inside the row'}, ${own ? 'a component with a binding of its own' : 'only the list'}`

            it(`every row follows a second value while a row is selected (${where})`, async () => {
                const c = await mount("{ sel: id === selected, dark: theme === 'dark' }",
                    { items: items(), selected: 2, theme: 'light' }, { own, onRoot })
                expect(classes()).toEqual(['', 'sel', ''])
                c.theme = 'dark'
                await settle()
                expect(classes()).toEqual(['dark', 'dark sel', 'dark'])
                c.selected = 3
                await settle()
                expect(classes()).toEqual(['dark', 'dark', 'dark sel'])
                c.theme = 'light'
                await settle()
                expect(classes()).toEqual(['', '', 'sel'])
            })

            it(`a field the first row lacks (${where})`, async () => {
                const rows = items()
                rows[1].hot = false
                const c = await mount('{ hot: hot }', { items: rows }, { own, onRoot })
                expect(classes()).toEqual(['', '', ''])
                c.items[1].hot = true
                await settle()
                expect(classes()).toEqual(['', 'hot', ''])
                c.items[1].hot = false
                await settle()
                expect(classes()).toEqual(['', '', ''])
            })
        }
    }

    it('both values changed at once', async () => {
        const c = await mount("{ sel: id === selected, dark: theme === 'dark' }",
            { items: items(), selected: 2, theme: 'light' })
        c.selected = 1
        c.theme = 'dark'
        await settle()
        expect(classes()).toEqual(['dark sel', 'dark', 'dark'])
    })

    it('a limit whose value is also the key of a row', async () => {
        const c = await mount('{ on: level >= min }',
            { items: items().map(i => ({ ...i, level: i.id })), min: 9 })
        expect(classes()).toEqual(['', '', ''])
        c.min = 2
        await settle()
        expect(classes()).toEqual(['', 'on', 'on'])
        c.min = 1
        await settle()
        expect(classes()).toEqual(['on', 'on', 'on'])
    })

    it('a value compared with the key and read again in the same binding', async () => {
        const c = await mount('{ sel: id === selected, some: selected !== null }',
            { items: items(), selected: null })
        c.selected = 2
        await settle()
        expect(classes()).toEqual(['some', 'sel some', 'some'])
        c.selected = null
        await settle()
        expect(classes()).toEqual(['', '', ''])
    })

    it('a value in arithmetic beside the comparison', async () => {
        const c = await mount('{ next: id === selected + 1 }', { items: items(), selected: 1 })
        expect(classes()).toEqual(['', 'next', ''])
        c.selected = 2
        await settle()
        expect(classes()).toEqual(['', '', 'next'])
    })

    it('a value inside an object changed together with the selection', async () => {
        const c = await mount('{ sel: id === selected, dark: view.dark }',
            { items: items(), selected: 1, view: { dark: false } })
        expect(classes()).toEqual(['sel', '', ''])
        c.selected = 2
        c.view.dark = true
        await settle()
        expect(classes()).toEqual(['dark', 'dark sel', 'dark'])
        c.view.dark = false
        await settle()
        expect(classes()).toEqual(['', 'sel', ''])
    })

    const SELECTIONS = [
        ['key first', '{ sel: id === selected }'],
        ['key second', '{ sel: selected === id }'],
        ['as a ternary', "selected === id ? 'sel' : ''"],
        ['loosely equal', '{ sel: id == selected }'],
        ['a class named like the value', '{ selected: id === selected }'],
        ['negated', '{ rest: id !== selected }'],
    ]
    for (const [label, expr] of SELECTIONS) {
        it(`moving the selection: ${label}`, async () => {
            const c = await mount(expr, { items: items(), selected: null })
            const at = (n) => [1, 2, 3].map(id => {
                if (expr.includes('rest')) return id === n ? '' : 'rest'
                return id === n ? (expr.includes('{ selected') ? 'selected' : 'sel') : ''
            })
            expect(classes()).toEqual(at(null))
            for (const n of [2, 3, null, 1]) {
                c.selected = n
                await settle()
                expect(classes()).toEqual(at(n))
            }
        })
    }

    it('a loosely equal selection held as text', async () => {
        const c = await mount('{ sel: id == selected }', { items: items(), selected: 1 })
        c.selected = '3'
        await settle()
        expect(classes()).toEqual(['', '', 'sel'])
    })

    it('a selection named by another key field', async () => {
        const c = await mount("{ sel: code === selected, dark: theme === 'dark' }",
            { items: ['a', 'b', 'c'].map(code => ({ code, name: code })), selected: 'a', theme: 'light' }, { key: 'code' })
        c.selected = 'c'
        await settle()
        expect(classes()).toEqual(['', '', 'sel'])
        c.theme = 'dark'
        await settle()
        expect(classes()).toEqual(['dark', 'dark', 'dark sel'])
    })

    describe('in a list with a template for each kind of row', () => {
        const mountKinds = async (a, b, state) => {
            const c = `lrccs-${++seq}`
            wildflower.component(c, { state: {
                items: [{ id: 1, kind: 'a' }, { id: 2, kind: 'b', urgent: true }, { id: 3, kind: 'b' }, { id: 4, kind: 'a' }],
                ...state
            } })
            container.innerHTML = `<div data-component="${c}"><ul data-list="items" data-key="id" data-template-key="kind">
                <template data-type="a"><li class="r" data-bind-class="${a}"><b data-bind="id"></b></li></template>
                <template data-type="b"><li class="r" data-bind-class="${b}"><b data-bind="id"></b></li></template></ul></div>`
            wildflower.scan(container)
            await settle()
            return wildflower.getComponent(c)
        }

        it('each row keeps the classes of its own template', async () => {
            const c = await mountKinds("{ sel: id === selected, dark: theme === 'dark' }", '{ urgent: urgent }',
                { selected: null, theme: 'light' })
            expect(classes()).toEqual(['', 'urgent', '', ''])
            for (const [selected, theme, want] of [
                [1, 'light', ['sel', 'urgent', '', '']],
                [99, 'light', ['', 'urgent', '', '']],
                [4, 'dark', ['dark', 'urgent', '', 'dark sel']],
                [2, 'dark', ['dark', 'urgent', '', 'dark']],
                [null, 'light', ['', 'urgent', '', '']],
            ]) {
                c.selected = selected
                c.theme = theme
                await settle()
                expect(classes()).toEqual(want)
            }
        })

        it('a value that only the second template reads', async () => {
            const c = await mountKinds('{ sel: id === selected }', "{ urgent: urgent, dark: theme === 'dark' }",
                { selected: 1, theme: 'light' })
            c.theme = 'dark'
            await settle()
            expect(classes()).toEqual(['sel', 'dark urgent', 'dark', ''])
            c.selected = 4
            await settle()
            expect(classes()).toEqual(['', 'dark urgent', 'dark', 'sel'])
        })
    })

    // The name of a class is no field of the row: the template stays on the
    // direct path. (The property keeps its name in development builds only.)
    it.skipIf(typeof __WILDFLOWER_DIST__ === 'undefined' || !/dev|raw/.test(__WILDFLOWER_DIST__))(
        'a class name in an object is not taken for a missing field', async () => {
            await mount('{ danger: id === selected }', { items: items(), selected: null })
            const row = container.querySelector('.r')
            expect(row.closest('ul')._wfListSinkDispatcher.uniformStamps).toBeTruthy()
        })

    it('moving a selection repaints the two rows it touches and no others', async () => {
        const read = new Set()
        const c = await mount("{ sel: id === selected, dark: theme === 'dark', seen: seen }",
            { items: items().map(i => ({ ...i, seen: true })), selected: 2, theme: 'light' })
        // Assigned, because the rows a definition holds are copied.
        c.items = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, name: `n${i + 1}`, get seen() { read.add(i + 1); return true } }))
        await settle()
        read.clear()
        c.selected = 7
        await settle()
        expect(classes().indexOf('seen sel')).toBe(6)
        expect([...read].sort((a, b) => a - b)).toEqual([2, 7])
        read.clear()
        c.theme = 'dark'
        await settle()
        expect(read.size).toBe(50)
    })
})
