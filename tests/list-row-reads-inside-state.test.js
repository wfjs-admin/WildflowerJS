/**
 * A list row that reads component state holding an object or an array follows
 * what is inside it: an entry pushed to an array, a field of an object, a key
 * added to a map. Whatever kind of binding reads it, and from the first
 * change on.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('lists') ? describe : describe.skip
const settle = (ms = 80) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('a list row that reads inside component state', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const items = () => [1, 2, 3].map(id => ({ id, name: `n${id}` }))

    // Each kind of binding shows a condition; `on` reads it back per row.
    const KINDS = {
        'a class on the row': [(e) => `<li class="r" data-bind-class="{ on: ${e} }"><b data-bind="name"></b></li>`, (el) => el.classList.contains('on')],
        'a class in the row': [(e) => `<li><b data-bind="name"></b><i class="r" data-bind-class="${e} ? 'on' : ''"></i></li>`, (el) => el.classList.contains('on')],
        'text': [(e) => `<li><i class="r" data-bind="${e} ? 'on' : 'off'"></i></li>`, (el) => el.textContent === 'on'],
        'a style': [(e) => `<li><i class="r" data-bind-style="{ color: ${e} ? 'red' : 'blue' }">x</i></li>`, (el) => el.style.color === 'red'],
        'an attribute': [(e) => `<li><i class="r" data-bind-attr="{ title: ${e} ? 'on' : 'off' }">x</i></li>`, (el) => el.title === 'on'],
        'data-show': [(e) => `<li><i class="r" data-show="${e}">x</i></li>`, (el) => el.style.display !== 'none'],
    }
    const mount = async (row, state, own = false) => {
        const c = `lrris-${++seq}`
        wildflower.component(c, { state: { items: items(), label: 'L', ...state } })
        container.innerHTML = `<div data-component="${c}">${own ? '<p data-bind="label"></p>' : ''}<ul data-list="items" data-key="id"><template>${row}</template></ul></div>`
        wildflower.scan(container)
        await settle()
        return wildflower.getComponent(c)
    }

    for (const [kind, [row, on]] of Object.entries(KINDS)) {
        const shown = () => [...container.querySelectorAll('.r')].map(on)

        for (const own of [false, true]) {
            it(`an array the row looks itself up in: ${kind}${own ? ', in a component with a binding of its own' : ''}`, async () => {
                const c = await mount(row('picked.includes(id)'), { picked: [] }, own)
                expect(shown()).toEqual([false, false, false])
                c.picked.push(2)
                await settle()
                expect(shown()).toEqual([false, true, false])
                c.picked.push(3)
                await settle()
                expect(shown()).toEqual([false, true, true])
                c.picked.splice(0, 1)
                await settle()
                expect(shown()).toEqual([false, false, true])
                c.picked = [1]
                await settle()
                expect(shown()).toEqual([true, false, false])
                c.picked.push(3)
                await settle()
                expect(shown()).toEqual([true, false, true])
            })
        }

        it(`a field of an object: ${kind}`, async () => {
            const c = await mount(row('id === ui.sel'), { ui: { sel: null } })
            for (const [sel, want] of [[2, [false, true, false]], [3, [false, false, true]], [null, [false, false, false]]]) {
                c.ui.sel = sel
                await settle()
                expect(shown()).toEqual(want)
            }
            c.ui = { sel: 1 }
            await settle()
            expect(shown()).toEqual([true, false, false])
            c.ui.sel = 2
            await settle()
            expect(shown()).toEqual([false, true, false])
        })

        it(`a field two objects down: ${kind}`, async () => {
            const c = await mount(row('id === ui.list.sel'), { ui: { list: { sel: null } } })
            c.ui.list.sel = 2
            await settle()
            expect(shown()).toEqual([false, true, false])
            c.ui.list = { sel: 3 }
            await settle()
            expect(shown()).toEqual([false, false, true])
            c.ui.list.sel = 1
            await settle()
            expect(shown()).toEqual([true, false, false])
        })

        it(`a map by key, with a key added and a row added: ${kind}`, async () => {
            const c = await mount(row('flags[id]'), { flags: {} })
            c.flags[2] = true
            await settle()
            expect(shown()).toEqual([false, true, false])
            c.flags[2] = false
            await settle()
            expect(shown()).toEqual([false, false, false])
            c.items.push({ id: 9, name: 'n9' })
            await settle()
            c.flags[9] = true
            await settle()
            expect(shown()).toEqual([false, false, false, true])
            delete c.flags[9]
            await settle()
            expect(shown()).toEqual([false, false, false, false])
        })
    }

    const cls = KINDS['a class on the row']
    const shown = () => [...container.querySelectorAll('.r')].map(cls[1])

    it('from a method of the component', async () => {
        const c = `lrris-${++seq}`
        wildflower.component(c, { state: { items: items(), picked: [] }, pick() { this.picked.push(this.items[1].id) } })
        container.innerHTML = `<div data-component="${c}"><button data-action="pick">p</button><ul data-list="items" data-key="id"><template>${cls[0]('picked.includes(id)')}</template></ul></div>`
        wildflower.scan(container)
        await settle()
        container.querySelector('button').click()
        await settle()
        expect(shown()).toEqual([false, true, false])
    })

    it('an entry replaced in an array of objects', async () => {
        const c = await mount(cls[0]('picked.some(p => p.id === id)'), { picked: [{ id: 1 }] })
        expect(shown()).toEqual([true, false, false])
        c.picked[0] = { id: 2 }
        await settle()
        expect(shown()).toEqual([false, true, false])
    })

    it('a list that starts empty', async () => {
        const c = await mount(cls[0]('picked.includes(id)'), { items: [], picked: [] })
        c.items = items()
        await settle()
        c.picked.push(2)
        await settle()
        expect(shown()).toEqual([false, true, false])
    })

    it('a value that starts as null and becomes an array', async () => {
        const c = await mount(cls[0]('picked && picked.includes(id)'), { picked: null })
        c.picked = []
        await settle()
        c.picked.push(3)
        await settle()
        expect(shown()).toEqual([false, false, true])
    })

    it('rows with a template for each kind', async () => {
        const c = `lrris-${++seq}`
        wildflower.component(c, { state: { picked: [], items: [{ id: 1, kind: 'a' }, { id: 2, kind: 'b' }] } })
        const li = '<li class="r" data-bind-class="{ on: picked.includes(id) }"><b data-bind="id"></b></li>'
        container.innerHTML = `<div data-component="${c}"><ul data-list="items" data-key="id" data-template-key="kind"><template data-type="a">${li}</template><template data-type="b">${li}</template></ul></div>`
        wildflower.scan(container)
        await settle()
        wildflower.getComponent(c).picked.push(2)
        await settle()
        expect(shown()).toEqual([false, true])
    })

    it('a list inside a row', async () => {
        const c = `lrris-${++seq}`
        wildflower.component(c, { state: { picked: [], groups: [{ id: 'g', rows: items() }] } })
        container.innerHTML = `<div data-component="${c}"><div data-list="groups" data-key="id"><template><ul data-list="rows" data-key="id"><template>${cls[0]('picked.includes(id)')}</template></ul></template></div></div>`
        wildflower.scan(container)
        await settle()
        wildflower.getComponent(c).picked.push(3)
        await settle()
        expect(shown()).toEqual([false, false, true])
    })

    for (const [kind, [row, on]] of Object.entries(KINDS)) {
        const shown = () => [...container.querySelectorAll('.r')].map(on)

        it(`a value read both by a field and by the row's key: ${kind}`, async () => {
            const c = await mount(row('flags.any && flags[id]'), { flags: { any: true } })
            c.flags[2] = true
            await settle()
            expect(shown()).toEqual([false, true, false])
            c.flags.any = false
            await settle()
            expect(shown()).toEqual([false, false, false])
        })

        for (const expr of ['config[id].open', '(config[id] || {}).open', 'all.config[id]?.open']) {
            it(`a field of an entry looked up by key, ${expr}: ${kind}`, async () => {
                const config = () => ({ 1: { open: false }, 2: { open: false }, 3: { open: false } })
                const c = await mount(row(expr), { config: config(), all: { config: config() } })
                const of = expr.startsWith('all') ? c.all.config : c.config
                of[2].open = true
                await settle()
                expect(shown()).toEqual([false, true, false])
                of[3] = { open: true }
                await settle()
                expect(shown()).toEqual([false, true, true])
                of[3].open = false
                await settle()
                expect(shown()).toEqual([false, true, false])
            })
        }

        it(`the length of an array: ${kind}`, async () => {
            const c = await mount(row('picked.length > 1'), { picked: [] })
            c.picked.push(5, 6)
            await settle()
            expect(shown()).toEqual([true, true, true])
            c.picked.pop()
            await settle()
            expect(shown()).toEqual([false, false, false])
        })
    }

    class Order {
        constructor() { this.customer = null }
        get label() { return this.customer.name }
    }
    for (const [kind, [row, on]] of Object.entries(KINDS)) {
        it(`a getter its expression guards: ${kind}`, async () => {
            const c = await mount(row('(order.customer ? order.label === name : false)'), { order: new Order() })
            const shown = () => [...container.querySelectorAll('.r')].map(on)
            expect(shown()).toEqual([false, false, false])
            c.order.customer = { name: 'n2' }
            await settle()
            expect(shown()).toEqual([false, true, false])
            c.order.customer = null
            await settle()
            expect(shown()).toEqual([false, false, false])
        })
    }

    it('a selection repaints two rows, beside a class that reads an array', async () => {
        const c = `lrris-${++seq}`
        const read = []
        wildflower.component(c, { state: { items: [], selected: null, picked: [3] } })
        container.innerHTML = `<div data-component="${c}"><ul data-list="items" data-key="id"><template><li class="r" data-bind-class="{ on: id === selected, p: picked.includes(id) && mark }"><b data-bind="id"></b></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        const comp = wildflower.getComponent(c)
        comp.items = [1, 2, 3, 4, 5].map(id => ({ id, get mark() { read.push(id); return true } }))
        await settle()
        const classes = () => [...container.querySelectorAll('.r')].map(el => el.className)
        comp.selected = 2
        await settle()
        read.length = 0
        comp.selected = 4
        await settle()
        expect([...new Set(read)].every(id => id === 2 || id === 4)).toBe(true)
        expect(classes()).toEqual(['r', 'r', 'r p', 'r on', 'r'])
        comp.picked.push(1)
        comp.selected = 5
        await settle()
        expect(classes()).toEqual(['r p', 'r', 'r p', 'r', 'r on'])
    })

    it('objects replaced many times over, then written to in place', async () => {
        const quotes = (n) => Object.fromEntries(Array.from({ length: 200 }, (_, i) => [i + 1, { last: n }]))
        const c = await mount('<li><i class="r" data-bind="quotes[id].last"></i><b data-bind="owner.name"></b></li>', {
            quotes: quotes(0), items: items().map(i => ({ ...i, owner: { name: 'o0' } }))
        })
        const shown = () => [...container.querySelectorAll('li')].map(li => li.textContent)
        for (let i = 1; i <= 5; i++) {
            c.quotes = quotes(i)
            c.items = items().map(item => ({ ...item, owner: { name: `o${i}` } }))
            await settle(20)
        }
        expect(shown()).toEqual(['5o5', '5o5', '5o5'])
        c.quotes[2].last = 6
        c.items[2].owner.name = 'new'
        await settle()
        expect(shown()).toEqual(['5o5', '6o5', '5new'])
    })

    it('an entry replaced in an array of values', async () => {
        for (const [kind, [row, on]] of Object.entries(KINDS)) {
            const c = await mount(row('picked.indexOf(id) > -1'), { picked: [1] })
            c.picked[0] = 3
            await settle()
            expect([kind, ...[...container.querySelectorAll('.r')].map(on)]).toEqual([kind, false, false, true])
        }
    })

    // A list in each row of another, all reading one object of the component.
    const mountInner = async (line, state, rows) => {
        const c = `lrris-${++seq}`
        wildflower.component(c, { state: { items: Array.from({ length: rows }, (_, i) => ({ id: i + 1, lines: [{ id: i + 1 }, { id: i + 2 }] })), ...state } })
        container.innerHTML = `<div data-component="${c}"><div data-list="items" data-key="id"><template><ul data-list="lines" data-key="id"><template>${line}</template></ul></template></div></div>`
        wildflower.scan(container)
        await settle()
        return wildflower.getComponent(c)
    }

    it('lists in rows look through an object once between them', async () => {
        let reads = 0
        class Product {
            constructor(label) { this.label = label }
            get name() { reads++; return this.label }
        }
        const products = {}
        for (let i = 1; i <= 60; i++) products[i] = new Product(`p${i}`)
        const c = await mountInner('<li class="r" data-bind="products[id].name"></li>', { products }, 40)
        const shown = () => [...container.querySelectorAll('.r')].map(el => el.textContent)
        expect(shown().slice(0, 4)).toEqual(['p1', 'p2', 'p2', 'p3'])
        // A look through for each of the 40 lists would be 2,400 reads.
        expect(reads).toBeLessThan(1000)
        c.products[2].label = 'new'
        await settle()
        expect(shown().slice(0, 4)).toEqual(['p1', 'new', 'new', 'p3'])
    })

    for (const [kind, line] of [
        ['text', `<li class="r" data-bind="open[id] ? 'on' : 'off'"></li>`],
        ['a class', `<li class="r" data-bind-class="open[id] ? 'on' : 'off'"></li>`],
        ['text and a class', `<li class="r" data-bind-class="open[id] ? 'on' : 'off'" data-bind="open[id] ? '' : ''"></li>`]
    ]) {
        it(`lists in rows go on following an object as others come and go: ${kind}`, async () => {
            const c = await mountInner(line, { open: {} }, 3)
            const on = () => [...container.querySelectorAll('.r')].map(el => (el.textContent || el.className).includes('on') ? 1 : 0).join('')
            expect(on()).toBe('000000')
            c.items.shift()
            await settle()
            c.open[3] = true
            await settle()
            expect(on()).toBe('0110')
            c.items.push({ id: 9, lines: [{ id: 3 }, { id: 9 }] })
            await settle()
            expect(on()).toBe('011010')
            c.open[9] = true
            await settle()
            expect(on()).toBe('011011')
            c.items = []
            await settle()
            c.items = [{ id: 1, lines: [{ id: 3 }, { id: 4 }] }]
            await settle()
            c.open = { 4: true }
            await settle()
            expect(on()).toBe('01')
            c.open[3] = true
            await settle()
            expect(on()).toBe('11')
        })
    }

    it('a row reads the array only as far as its expression does', async () => {
        const c = `lrris-${++seq}`
        let reads = 0
        wildflower.component(c, {
            state: { items: [], picked: [1, 2], other: { a: 1 } },
        })
        window.__lrrisRead = () => { reads++; return true }
        container.innerHTML = `<div data-component="${c}"><ul data-list="items" data-key="id"><template><li class="r" data-bind-class="{ on: picked.length > 1 && look.on }"><b data-bind="id"></b></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        const comp = wildflower.getComponent(c)
        comp.items = [1, 2].map(id => ({ id, look: { get on() { return window.__lrrisRead() } } }))
        await settle()
        reads = 0
        comp.picked[0] = 7
        comp.other.a = 2
        await settle()
        expect(reads).toBe(0)
        comp.picked.push(3)
        await settle()
        expect(reads).toBeGreaterThan(0)
        delete window.__lrrisRead
    })
})
