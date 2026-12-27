/**
 * Lists of plain values (strings and numbers) whose rows also read a store or
 * the component: every row draws, its other bindings follow what they read,
 * and the row's own text stays.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms))
let seq = 0

describe.skipIf(!hasFeature('lists'))('lists of plain values with other row bindings', () => {
    let wildflower
    let host

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })
    beforeEach(() => {
        resetFramework()
        host = document.createElement('div')
        document.body.appendChild(host)
    })
    afterEach(() => { host.remove() })

    // Each case has a store of its own; `html` receives its name.
    async function mount(def, html, storeState = { theme: 'light', width: '10px', open: true }) {
        const store = `lsrstore${++seq}`
        const name = `lsr-${seq}`
        let ctx
        wildflower.store(store, { state: storeState })
        wildflower.component(name, { ...def, init() { ctx = this } })
        host.innerHTML = `<div data-component="${name}">${html(store)}</div>`
        wildflower.scan(host)
        await settle()
        return { ctx, store: wildflower.getStore(store) }
    }
    const texts = (sel) => [...host.querySelectorAll(sel)].map((e) => e.textContent)
    const classes = () => [...host.querySelectorAll('li')].map((e) => e.classList.contains('on'))
    const list = (li) => `<ul data-list="tags"><template>${li}</template></ul>`
    const tags = () => ({ tags: ['red', 'blue'] })

    it('a class read from a store', async () => {
        const { store } = await mount({ state: tags() }, (s) => list(`<li data-bind-class="$${s}.theme"><b data-bind="$item"></b></li>`))
        expect(texts('b')).toEqual(['red', 'blue'])
        expect(host.querySelector('li').className).toContain('light')

        store.theme = 'dark'
        await settle()
        expect(texts('b')).toEqual(['red', 'blue'])
        expect([...host.querySelectorAll('li')].map((e) => e.className.trim())).toEqual(['dark', 'dark'])
    })

    it('an object class that compares a store value', async () => {
        const { store } = await mount({ state: tags() }, (s) => list(`<li data-bind-class="{ on: $${s}.theme === 'dark' }"><b data-bind="$this"></b></li>`))
        expect(texts('b')).toEqual(['red', 'blue'])
        expect(classes()).toEqual([false, false])

        store.theme = 'dark'
        await settle()
        expect(texts('b')).toEqual(['red', 'blue'])
        expect(classes()).toEqual([true, true])
    })

    it('store text, style, attribute, and data-show beside the value', async () => {
        const { store } = await mount({ state: tags() }, (s) => list(`
            <li data-bind-style="{ width: $${s}.width }" data-bind-attr="{ title: $${s}.theme }">
                <b data-bind="$item"></b><u data-bind="$${s}.theme"></u><i data-show="$${s}.open">x</i>
            </li>`))
        const li = () => host.querySelector('li')
        expect(texts('b')).toEqual(['red', 'blue'])
        expect(texts('u')).toEqual(['light', 'light'])
        expect(li().style.width).toBe('10px')
        expect(li().getAttribute('title')).toBe('light')
        expect(li().querySelector('i').style.display).toBe('')

        store.theme = 'dark'
        store.width = '40px'
        store.open = false
        await settle()
        expect(texts('b')).toEqual(['red', 'blue'])
        expect(texts('u')).toEqual(['dark', 'dark'])
        expect(li().style.width).toBe('40px')
        expect(li().getAttribute('title')).toBe('dark')
        expect(li().querySelector('i').style.display).toBe('none')
    })

    it("class, style, attribute, and text from the component's own state", async () => {
        const { ctx } = await mount({ state: { ...tags(), sel: 'a', w: '10px', unit: 'kg' } }, () => list(`
            <li data-bind-class="{ on: sel === 'b' }" data-bind-style="{ width: w }" data-bind-attr="{ title: sel }">
                <b data-bind="$item"></b><u data-bind="'in ' + unit"></u>
            </li>`))
        const li = () => host.querySelector('li')
        expect(texts('b')).toEqual(['red', 'blue'])
        expect(texts('u')).toEqual(['in kg', 'in kg'])
        expect(classes()).toEqual([false, false])
        expect(li().style.width).toBe('10px')
        expect(li().getAttribute('title')).toBe('a')

        ctx.sel = 'b'
        ctx.w = '40px'
        ctx.unit = 'lb'
        await settle()
        expect(texts('b')).toEqual(['red', 'blue'])
        expect(texts('u')).toEqual(['in lb', 'in lb'])
        expect(classes()).toEqual([true, true])
        expect(li().style.width).toBe('40px')
        expect(li().getAttribute('title')).toBe('b')
    })

    it('a row computed that receives the value, and the row position', async () => {
        const { ctx } = await mount({
            state: { ...tags(), sel: 'blue' },
            computed: { picked(tag) { return tag === this.sel } }
        }, () => list(`<li data-bind-class="{ on: picked, first: _first }"><b data-bind="$item"></b></li>`))
        expect(classes()).toEqual([false, true])
        expect([...host.querySelectorAll('li')].map((e) => e.classList.contains('first'))).toEqual([true, false])

        ctx.sel = 'red'
        await settle()
        expect(classes()).toEqual([true, false])
        expect(texts('b')).toEqual(['red', 'blue'])
    })

    it('numbers, 0, and an empty string', async () => {
        const { ctx, store } = await mount({ state: { tags: [3, 0, ''] } }, (s) => list(`<li data-bind-class="{ on: $${s}.theme === 'dark' }"><b data-bind="$item"></b></li>`))
        expect(texts('b')).toEqual(['3', '0', ''])

        store.theme = 'dark'
        await settle()
        expect(texts('b')).toEqual(['3', '0', ''])
        expect(classes()).toEqual([true, true, true])

        ctx.tags.push(7)
        await settle()
        expect(texts('b')).toEqual(['3', '0', '', '7'])
        expect(classes()).toEqual([true, true, true, true])
    })

    it("0, an empty string, and false follow the component's own state in every binding", async () => {
        const { ctx } = await mount({
            state: { tags: [0, '', false, 5], sel: 'a', w: '10px', open: true, pick: 5 },
            computed: { picked(tag) { return tag === this.pick } }
        }, () => list(`
            <li data-bind-class="{ on: sel === 'b' }" data-bind-style="{ width: w }" data-bind-attr="{ title: sel }">
                <b data-bind="$item"></b><u data-bind="'is ' + sel"></u><i data-show="open">x</i><s data-bind-class="{ hit: picked }"></s>
            </li>`))
        const rows = () => [...host.querySelectorAll('li')]
        const hits = () => [...host.querySelectorAll('s')].map((e) => e.classList.contains('hit'))
        expect(rows().length).toBe(4)
        expect(hits()).toEqual([false, false, false, true])

        ctx.sel = 'b'
        ctx.w = '40px'
        ctx.open = false
        ctx.pick = 0
        await settle()
        expect(classes()).toEqual([true, true, true, true])
        expect(rows().map((e) => e.style.width)).toEqual(Array(4).fill('40px'))
        expect(rows().map((e) => e.getAttribute('title'))).toEqual(Array(4).fill('b'))
        expect(texts('u')).toEqual(Array(4).fill('is b'))
        expect([...host.querySelectorAll('i')].map((e) => e.style.display)).toEqual(Array(4).fill('none'))
        expect(hits()).toEqual([true, false, false, false])
    })

    for (const count of [4, 16]) {
        it(`every row that shows the same value follows the state, ${count} rows`, async () => {
            const repeated = Array.from({ length: count }, (_, i) => ['red', 'red', null, 0][i % 4])
            const { ctx } = await mount({ state: { tags: repeated, w: '10px', unit: 'kg' } }, () => list(`
                <li><b data-bind="$item"></b><u data-bind="'in ' + unit"></u><i data-bind-style="{ width: w }"></i></li>`))
            const widths = () => [...host.querySelectorAll('i')].map((e) => e.style.width)
            ctx.unit = 'lb'
            ctx.w = '40px'
            await settle()
            expect(texts('u')).toEqual(Array(count).fill('in lb'))
            expect(widths()).toEqual(Array(count).fill('40px'))

            // One of the repeated rows goes, and one changes its value.
            ctx.tags.splice(0, 1)
            ctx.tags[1] = 'blue'
            await settle()
            ctx.unit = 'g'
            ctx.w = '20px'
            await settle()
            expect(texts('b').slice(0, 3)).toEqual(['red', 'blue', '0'])
            expect(texts('u')).toEqual(Array(count - 1).fill('in g'))
            expect(widths()).toEqual(Array(count - 1).fill('20px'))
        })
    }

    it('a longer list, then the array replaced', async () => {
        const words = (p) => Array.from({ length: 15 }, (_, i) => p + i)
        const { ctx, store } = await mount({ state: { tags: words('a') } }, (s) => list(`<li data-bind-class="{ on: $${s}.theme === 'dark' }"><b data-bind="$item"></b></li>`))
        expect(texts('b')).toEqual(words('a'))

        store.theme = 'dark'
        ctx.tags = words('b')
        await settle()
        expect(texts('b')).toEqual(words('b'))
        expect(classes().every(Boolean)).toBe(true)
    })

    for (const count of [9, 10, 300]) {
        it(`${count} rows with a class from the component's own state`, async () => {
            const words = (p, n = count) => Array.from({ length: n }, (_, i) => (i % 50 ? p + i : 0))
            const { ctx } = await mount({ state: { tags: words('a'), open: true } }, () => list('<li data-bind-class="{ on: open }"><b data-bind="$item"></b></li>'))
            const drawn = (tags, on) => {
                expect(texts('b')).toEqual(tags.map(String))
                expect(classes().filter(Boolean).length).toBe(on ? tags.length : 0)
            }
            drawn(words('a'), true)

            ctx.open = false
            await settle()
            drawn(words('a'), false)

            // As many again at the end, then other values, then only two.
            ctx.open = true
            ctx.tags.push(...words('b'))
            await settle()
            drawn([...words('a'), ...words('b')], true)
            ctx.tags = words('c')
            await settle()
            drawn(words('c'), true)
            ctx.tags = words('d', 2)
            await settle()
            drawn(words('d', 2), true)
        })
    }

    for (const name of ['$item', '$this']) {
        it(`a nested list bound with ${name} keeps its text when a store the outer row reads changes`, async () => {
            const { store } = await mount({
                state: { rows: [{ id: 1, tags: ['red', 'blue'] }, { id: 2, tags: ['green'] }] }
            }, (s) => `<ul data-list="rows"><template>
                <li data-bind-class="$${s}.theme"><i data-list="tags"><template><b data-bind="${name}"></b></template></i></li>
            </template></ul>`)
            expect(texts('b')).toEqual(['red', 'blue', 'green'])

            store.theme = 'dark'
            await settle()
            expect(texts('b')).toEqual(['red', 'blue', 'green'])
            expect([...host.querySelectorAll('li')].every((e) => e.classList.contains('dark'))).toBe(true)
        })
    }
})
