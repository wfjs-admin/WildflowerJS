/**
 * A row that looks a field up by key: `cells[col]`, `cells['a']`, `marks[0]`.
 * The row shows the field the lookup finds and follows it, as it follows
 * `cells.a`, whichever binding does the looking up.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 100) => new Promise((r) => setTimeout(r, ms))
const shown = (el) => getComputedStyle(el).display !== 'none'
let seq = 0

// [the lookup, a change to the field it finds in a row, the change]
const LOOKUPS = [
    ['cells[col]', (row) => { row.cells.a = 'new' }],
    [`cells['a']`, (row) => { row.cells.a = 'new' }],
    ['cells["a"]', (row) => { row.cells.a = 'new' }],
    [`cells['first name']`, (row) => { row.cells['first name'] = 'new' }],
    ['cells[key]', (row) => { row.cells.a = 'new' }],
    [`cells['q' + n]`, (row) => { row.cells.q1 = 'new' }],
    ['cells.deep[col]', (row) => { row.cells.deep.a = 'new' }],
    ['cells[col2][col]', (row) => { row.cells.deep.a = 'new' }],
    ['cells[cols[0]]', (row) => { row.cells.a = 'new' }],
    ['(cells || {})[col]', (row) => { row.cells.a = 'new' }, true],
    ['marks[0]', (row) => { row.marks[0] = 'new' }],
    ['marks[pos]', (row) => { row.marks[0] = 'new' }],
    ['tags[0].name', (row) => { row.tags[0].name = 'new' }],
    ['tags[pos].name', (row) => { row.tags[0].name = 'new' }],
    ['$item[field]', (row) => { row.label = 'new' }],
    ['$this[field]', (row) => { row.label = 'new' }],
    ['$item[part][col]', (row) => { row.cells.a = 'new' }],
    ['$item.cells[col]', (row) => { row.cells.a = 'new' }],
    [`$item['label']`, (row) => { row.label = 'new' }],
    ['$item.marks[0]', (row) => { row.marks[0] = 'new' }],
    ['$item.tags[pos].name', (row) => { row.tags[0].name = 'new' }]
]

// [the binding, its markup for a lookup, whether it shows a value]
const BINDINGS = [
    ['text', (e) => `<li><b data-bind="${e}"></b></li>`, (li, v) => li.querySelector('b').textContent === v],
    ['text on the row', (e) => `<li data-bind="${e}"></li>`, (li, v) => li.textContent === v],
    ['html', (e) => `<li><b data-bind-html="${e}"></b></li>`, (li, v) => li.querySelector('b').innerHTML === v],
    ['class', (e) => `<li data-bind-class="{ on: ${e} === 'new' }"></li>`, (li, v) => li.classList.contains('on') === (v === 'new')],
    ['attribute', (e) => `<li data-bind-attr="{ title: ${e} }"></li>`, (li, v) => li.title === v],
    ['style', (e) => `<li><b data-bind-style="{ color: ${e} === 'new' ? 'red' : 'blue' }"></b></li>`, (li, v) => li.querySelector('b').style.color === (v === 'new' ? 'red' : 'blue')],
    ['show', (e) => `<li><b data-show="${e} === 'new'">x</b></li>`, (li, v) => shown(li.querySelector('b')) === (v === 'new')],
    ['render', (e) => `<li><i><b data-render="${e} === 'new'">x</b></i></li>`, (li, v) => !!li.querySelector('b') === (v === 'new')]
]

describe.skipIf(!hasFeature('lists'))('a row that looks a field up by key', () => {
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
    afterEach(() => {
        host.remove()
        wildflower._useCSPSafeEvaluation = false
        wildflower.options.forceCSPMode = false
    })

    const item = (id) => ({
        id, key: 'a', label: 'old',
        cells: { a: 'old', b: 'b' + id, 'first name': 'old', q1: 'old', q2: 'q' + id, deep: { a: 'old', b: 'd' + id } },
        marks: ['old', 'm' + id],
        tags: [{ name: 'old' }, { name: 't' + id }]
    })
    const items = (count) => Array.from({ length: count }, (_, i) => item(i + 1))
    const rows = () => [...host.querySelectorAll('li')]
    const texts = () => rows().map((li) => li.querySelector('b').textContent)

    async function mount(row, state) {
        const name = `llk-${++seq}`
        let ctx
        wildflower.component(name, {
            state: { col: 'a', col2: 'deep', cols: ['a'], n: 1, pos: 0, field: 'label', part: 'cells', ...state },
            init() { ctx = this }
        })
        host.innerHTML = `<div data-component="${name}"><ul data-list="items" data-key="id"><template>${row}</template></ul></div>`
        wildflower.scan(host)
        await settle()
        return ctx
    }

    it('follows the row\'s own cells in a list of arrays', async () => {
        for (const cell of ['$item[0]', '$item[pos]']) {
            const name = `llk-${++seq}`
            let ctx
            wildflower.component(name, { state: { pos: 0, lines: [['old', 'x'], ['old', 'y']] }, init() { ctx = this } })
            host.innerHTML = `<div data-component="${name}"><ul data-list="lines"><template><li><b data-bind="${cell}"></b></li></template></ul></div>`
            wildflower.scan(host)
            await settle()
            expect(texts(), cell).toEqual(['old', 'old'])
            ctx.lines[1][0] = 'new'
            await settle()
            expect(texts(), cell).toEqual(['old', 'new'])
        }
    })

    it('looks a plain value up in the component\'s map', async () => {
        const name = `llk-${++seq}`
        let ctx
        wildflower.component(name, { state: { picked: { red: 'old' }, items: ['red', 'blue'] }, init() { ctx = this } })
        host.innerHTML = `<div data-component="${name}"><ul data-list="items"><template><li><b data-bind="picked[$item]"></b></li></template></ul></div>`
        wildflower.scan(host)
        await settle()
        expect(texts()).toEqual(['old', ''])
        ctx.picked.blue = 'new'
        await settle()
        expect(texts()).toEqual(['old', 'new'])
    })

    for (const csp of [false, true]) {
        for (const [kind, markup, shows] of BINDINGS) {
            it(`${kind}: every lookup follows its field${csp ? ', without eval' : ''}`, async () => {
                if (csp) wildflower.config({ forceCSPMode: true })
                const wrong = []
                for (const [lookup, change, needsEval] of LOOKUPS) {
                    if (csp && needsEval) continue
                    for (const count of [1, 12]) {
                        const ctx = await mount(markup(lookup.replaceAll('"', '&quot;')), { items: items(count) })
                        if (rows().length !== count || !rows().every((li) => shows(li, 'old'))) wrong.push(`${lookup}, ${count} rows: first draw`)
                        change(ctx.items[count - 1])
                        await settle(40)
                        if (!rows().every((li, i) => shows(li, i === count - 1 ? 'new' : 'old'))) wrong.push(`${lookup}, ${count} rows: field changed`)
                    }
                }
                expect(wrong).toEqual([])
            }, 60000)
        }
    }

    for (const [kind, markup, on] of [
        ['show', (e) => `<li><b data-show="${e}">x</b></li>`, (li) => shown(li.querySelector('b'))],
        ['show on the row', (e) => `<li data-show="${e}">x</li>`, (li) => shown(li)],
        ['show, negated', (e) => `<li><b data-show="!${e}">x</b></li>`, (li) => !shown(li.querySelector('b'))],
        ['render', (e) => `<li><i><b data-render="${e}">x</b></i></li>`, (li) => !!li.querySelector('b')],
        ['class', (e) => `<li data-bind-class="{ on: ${e} }"></li>`, (li) => li.classList.contains('on')]
    ]) {
        it(`${kind}: a condition that is a lookup and nothing else`, async () => {
            const wrong = []
            for (const lookup of ['done[0]', 'tasks[0].done', 'flags[col]']) {
                for (const count of [2, 12]) {
                    const row = (id, yes) => ({ id, done: [yes], tasks: [{ done: yes }], flags: { a: yes } })
                    const ctx = await mount(markup(lookup), { items: Array.from({ length: count }, (_, i) => row(i, i % 2 === 0)) })
                    const check = (what) => {
                        const got = rows().map((li) => (on(li) ? 1 : 0)).join('')
                        const want = ctx.items.map((r) => (r.done[0] ? 1 : 0)).join('')
                        if (got !== want) wrong.push(`${lookup}, ${count} rows, ${what}: ${got} for ${want}`)
                    }
                    const set = (r, yes) => { r.done[0] = yes; r.tasks[0].done = yes; r.flags.a = yes }
                    check('first draw')
                    ctx.items.push(row(99, true)); await settle(40); check('row added')
                    set(ctx.items[1], true); await settle(40); check('turned on')
                    set(ctx.items[0], false); await settle(40); check('turned off')
                    ctx.items = [row(1, false), row(2, true)]; await settle(40); check('list replaced')
                }
            }
            expect(wrong).toEqual([])
        }, 30000)
    }

    for (const count of [3, 12]) {
        it(`follows the field through every way a row arrives, ${count} rows`, async () => {
            const ctx = await mount('<li><b data-bind="cells[col]"></b></li>', { items: items(count) })
            const check = async (what) => {
                await settle(40)
                expect(texts(), what).toEqual(ctx.items.map((r) => String(r.cells[ctx.col] ?? '')))
            }
            ctx.items.push(item(100)); await check('row added')
            ctx.items[count].cells.a = 'x1'; await check('its field changes')
            ctx.items[0] = { ...item(1), cells: { a: 'r1' } }; await check('row replaced')
            ctx.items[0].cells.a = 'x2'; await check('its field changes')
            ctx.items[1].cells = { a: 'o1' }; await check('object replaced')
            ctx.items[1].cells.a = 'x3'; await check('its field changes')
            ctx.items.reverse(); await check('list reversed')
            ctx.items[0].cells.a = 'x4'; await check('a field changes')
            ctx.items = items(count); await check('list replaced')
            ctx.items[2].cells.a = 'x5'; await check('a field changes')
        })
    }

    it('follows the key, and then the field the new key finds', async () => {
        const ctx = await mount('<li data-bind-class="{ on: cells[col] === \'new\' }"><b data-bind="cells[key]"></b></li>', { items: items(3) })
        ctx.col = 'b'
        ctx.items[1].key = 'b'
        await settle()
        expect(texts()).toEqual(['old', 'b2', 'old'])
        ctx.items[1].cells.b = 'new'
        await settle()
        expect(texts()).toEqual(['old', 'new', 'old'])
        expect(rows().map((li) => li.classList.contains('on'))).toEqual([false, true, false])
    })

    it('shows a field that did not exist once it is added', async () => {
        const ctx = await mount('<li><b data-bind="cells[col]"></b></li>', { col: 'late', items: items(2) })
        expect(texts()).toEqual(['', ''])
        ctx.items[1].cells.late = 'here'
        await settle()
        expect(texts()).toEqual(['', 'here'])
    })

    it('follows a lookup that only matters once something else changes', async () => {
        const ctx = await mount(`<li data-bind-class="{ on: open && cells[col] === 'new' }"></li>`, { open: false, items: items(3) })
        const on = () => rows().map((li) => li.classList.contains('on'))
        ctx.items[0].cells.a = 'new'
        await settle()
        expect(on()).toEqual([false, false, false])
        ctx.open = true
        await settle()
        expect(on()).toEqual([true, false, false])
        ctx.items[1].cells.a = 'new'
        await settle()
        expect(on()).toEqual([true, true, false])
    })

    it('follows a lookup whose key is in a store', async () => {
        const store = `llks${++seq}`
        wildflower.store(store, { state: { col: 'a' } })
        const ctx = await mount(`<li data-bind-class="{ on: cells[$${store}.col] === 'new' }"><b data-bind="cells[$${store}.col]"></b></li>`, { items: items(3) })
        expect(texts()).toEqual(['old', 'old', 'old'])
        ctx.items[1].cells.a = 'new'
        await settle()
        expect(texts()).toEqual(['old', 'new', 'old'])
        expect(rows().map((li) => li.classList.contains('on'))).toEqual([false, true, false])
        wildflower.getStore(store).col = 'b'
        await settle()
        expect(texts()).toEqual(['b1', 'b2', 'b3'])
        ctx.items[2].cells.b = 'new'
        await settle()
        expect(texts()).toEqual(['b1', 'b2', 'new'])
        expect(rows().map((li) => li.classList.contains('on'))).toEqual([false, false, true])
    })

    it('follows a lookup into what a computed finds in the row', async () => {
        const name = `llk-${++seq}`
        let ctx
        wildflower.component(name, {
            state: { col: 'a', items: [{ ...item(1), cells: null }, item(2), item(3)] },
            computed: { found(row) { return row.cells || {} } },
            init() { ctx = this }
        })
        host.innerHTML = `<div data-component="${name}"><ul data-list="items" data-key="id"><template><li data-bind-class="{ on: cells && cells[col] === 'new' }"><b data-bind="found[col]"></b></li></template></ul></div>`
        wildflower.scan(host)
        await settle()
        expect(texts()).toEqual(['', 'old', 'old'])
        ctx.items[1].cells.a = 'new'
        ctx.items[0].cells = { a: 'late' }
        await settle()
        expect(texts()).toEqual(['late', 'new', 'old'])
        ctx.items[0].cells.a = 'new'
        await settle()
        expect(texts()).toEqual(['new', 'new', 'old'])
        expect(rows().map((li) => li.classList.contains('on'))).toEqual([true, true, false])
    })

    it('follows a map on the component looked up by the row', async () => {
        const ctx = await mount('<li data-bind-class="{ on: picked[id] }"><b data-bind="notes[id]"></b></li>',
            { picked: { 1: true }, notes: { 1: 'one' }, items: items(3) })
        const on = () => rows().map((li) => li.classList.contains('on'))
        expect(texts()).toEqual(['one', '', ''])
        expect(on()).toEqual([true, false, false])
        ctx.picked[3] = true
        ctx.picked[1] = false
        ctx.notes[2] = 'two'
        await settle()
        expect(texts()).toEqual(['one', 'two', ''])
        expect(on()).toEqual([false, false, true])
    })

    it('a nested list and a field read by position', async () => {
        const ctx = await mount('<li><b data-bind="marks[1]"></b><u data-list="groups[0].tags"><template><i data-bind="cells[k]"></i></template></u></li>',
            { items: [1, 2].map((id) => ({ ...item(id), groups: [{ tags: [{ k: 'a', cells: { a: 'n' + id } }] }] })) })
        const inner = () => [...host.querySelectorAll('i')].map((e) => e.textContent)
        expect(texts()).toEqual(['m1', 'm2'])
        expect(inner()).toEqual(['n1', 'n2'])
        ctx.items[1].groups[0].tags[0].cells.a = 'new'
        await settle()
        expect(inner()).toEqual(['n1', 'new'])
    })

    it('an input bound to a position shows it and writes it', async () => {
        const ctx = await mount('<li><input data-model="marks[0]"></li>', { items: items(2) })
        const inputs = () => [...host.querySelectorAll('input')]
        expect(inputs().map((e) => e.value)).toEqual(['old', 'old'])
        inputs()[1].value = 'typed'
        inputs()[1].dispatchEvent(new Event('input', { bubbles: true }))
        await settle()
        expect(ctx.items[1].marks[0]).toBe('typed')
        ctx.items[0].marks[0] = 'set'
        await settle()
        expect(inputs().map((e) => e.value)).toEqual(['set', 'typed'])
    })

    it('an input outside a list bound to a position writes it', async () => {
        const name = `llk-${++seq}`
        let ctx
        wildflower.component(name, { state: { marks: ['old'], tags: [{ name: 'old' }] }, init() { ctx = this } })
        host.innerHTML = `<div data-component="${name}"><input data-model="marks[0]"><input data-model="tags[0].name"><b data-bind="marks[0] + tags[0].name"></b></div>`
        wildflower.scan(host)
        await settle()
        for (const el of host.querySelectorAll('input')) {
            expect(el.value).toBe('old')
            el.value = 'typed'
            el.dispatchEvent(new Event('input', { bubbles: true }))
        }
        await settle()
        expect(wildflower.toRaw(ctx.state)).toEqual({ marks: ['typed'], tags: [{ name: 'typed' }] })
        expect(host.querySelector('b').textContent).toBe('typedtyped')
    })

    it.skipIf(!hasFeature('ssr'))('rows the server sent follow the lookup', async () => {
        const name = `llk-${++seq}`
        let ctx
        wildflower.component(name, { state: { col: 'a' }, init() { ctx = this } })
        host.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="items" data-key="id">
            <template><li><b data-bind="cells[col]"></b><i data-bind="marks[0]"></i></li></template>
            <li data-key="1"><b data-bind="cells[col]">one</b><i data-bind="marks[0]">m1</i></li>
            <li data-key="2"><b data-bind="cells[col]">two</b><i data-bind="marks[0]">m2</i></li></ul></div>`
        wildflower.scan(host)
        await settle(200)
        ctx.items = [{ id: 1, cells: { a: 'one' }, marks: ['m1'] }, { id: 2, cells: { a: 'two' }, marks: ['m2'] }]
        await settle()
        expect(texts()).toEqual(['one', 'two'])
        ctx.items[1].cells.a = 'new'
        ctx.items[0].marks[0] = 'new'
        await settle()
        expect(texts()).toEqual(['one', 'new'])
        expect(rows().map((li) => li.querySelector('i').textContent)).toEqual(['new', 'm2'])
    })

    for (const count of [2, 12]) {
        it(`shows the length of what a lookup finds, in a list of ${count}`, async () => {
            const name = `llk-${++seq}`
            let ctx
            wildflower.component(name, {
                state: { col: 'a', picked: { 1: [1, 2, 3] }, items: Array.from({ length: count }, (_, i) => ({ id: i + 1, cells: { a: [1] }, tags: [1, 2] })) },
                init() { ctx = this }
            })
            const texts4 = ['cells[col].length', '(cells[col] || []).length', 'cells[col] && tags.length', 'picked[id].length', 'tags.length']
            host.innerHTML = `<div data-component="${name}"><ul data-list="items" data-key="id"><template><li>${
                texts4.map((e) => `<b data-bind="${e}"></b>`).join('')}</li></template></ul></div>`
            wildflower.scan(host)
            await settle()
            const seen = (i) => [...rows()[i].querySelectorAll('b')].map((b) => b.textContent)
            expect(rows().length).toBe(count)
            expect(seen(0)).toEqual(['1', '1', '2', '3', '2'])
            expect(seen(1)).toEqual(['1', '1', '2', '', '2'])
            ctx.items[1].cells.a.push(2)
            ctx.items[1].tags.push(3)
            ctx.picked[2] = [1]
            await settle()
            expect(seen(0)).toEqual(['1', '1', '2', '3', '2'])
            expect(seen(1)).toEqual(['2', '2', '3', '1', '3'])
        })
    }

    for (const [kind, markup, value] of [
        ['text', (e) => `<li><b data-bind="${e}"></b></li>`, (li) => li.querySelector('b').textContent],
        ['html', (e) => `<li><b data-bind-html="${e}"></b></li>`, (li) => li.querySelector('b').innerHTML],
        ['attribute', (e) => `<li data-bind-attr="{ title: ${e} }"></li>`, (li) => li.title]
    ]) {
        it(`${kind}: follows a field read behind a guard`, async () => {
            const wrong = []
            for (const [guarded, first, then] of [
                ['(tags || []).length', '1', '2'], ['(tags ?? []).length', '1', '2'], ['tags?.length', '1', '2'],
                ['tags.filter((t) => t.on).length', '0', '1'], ['(user || {}).name', 'Ann', 'Bea'], ['user?.name', 'Ann', 'Bea']
            ]) {
                for (const count of [2, 12]) {
                    const ctx = await mount(markup(guarded), {
                        items: Array.from({ length: count }, (_, i) => ({ id: i + 1, tags: [{ on: false }], user: { name: 'Ann' } }))
                    })
                    if (value(rows()[1]) !== first) wrong.push(`${guarded}, ${count} rows, drawn: ${value(rows()[1])}`)
                    ctx.items[1].tags.push({ on: true })
                    ctx.items[1].user.name = 'Bea'
                    await settle(40)
                    if (value(rows()[1]) !== then) wrong.push(`${guarded}, ${count} rows, changed: ${value(rows()[1])}`)
                    if (value(rows()[0]) !== first) wrong.push(`${guarded}, ${count} rows, the other row: ${value(rows()[0])}`)
                }
            }
            expect(wrong).toEqual([])
        })
    }

    it('shows the length of a field with a hyphen in its name, and of a list in a store', async () => {
        const name = `llk-${++seq}`
        wildflower.store(name, { state: { note: '', lines: [1, 2] } })
        const ctx = await mount(`<li><b data-bind="line-items.length"></b><i data-bind="$${name}.lines.length"></i></li>`, { items: [{ id: 1, 'line-items': [1, 2, 3] }, { id: 2 }] })
        const seen = () => rows().map((li) => [li.querySelector('b').textContent, li.querySelector('i').textContent])
        expect(seen()).toEqual([['3', '2'], ['0', '2']])
        wildflower.getStore(name).note = 'x'
        await settle()
        expect(seen()).toEqual([['3', '2'], ['0', '2']])
        wildflower.getStore(name).lines.push(3)
        ctx.items[0]['line-items'].push(4)
        await settle()
        expect(seen()).toEqual([['4', '3'], ['0', '3']])
    })

    it('draws its rows when a path in them cannot be read', async () => {
        const ctx = await mount(`<li><input data-model="user[name]"><input data-model="cells[col]"><b data-bind="id"></b><ul data-list="cells[col]"><template><i>x</i></template></ul></li>`, { items: [item(1), item(2)] })
        expect(rows().map((li) => li.querySelector('b').textContent)).toEqual(['1', '2'])
        ctx.items.push(item(3))
        await settle()
        expect(rows().length).toBe(3)
    })

    it.skipIf(!hasFeature('ssr'))('rows the server sent keep what a position shows', async () => {
        const name = `llk-${++seq}`
        let ctx
        const inner = (v) => `<b data-bind="marks[0]">${v}</b><u data-bind-html="marks[0]">${v}</u><i data-show="marks[0]">x</i><s><em data-render="tags[0].name">x</em></s>`
        wildflower.component(name, { init() { ctx = this } })
        host.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="items" data-key="id"><template><li>${inner('')}</li></template>${
            [1, 2].map((id) => `<li data-key="${id}" data-seed='{"id":${id},"marks":["V${id}"],"tags":[{"name":"t"}]}'>${inner('V' + id)}</li>`).join('')}</ul></div>`
        wildflower.scan(host)
        await settle(200)
        const seen = () => rows().map((li) => [li.querySelector('b').textContent, li.querySelector('u').innerHTML, shown(li.querySelector('i')), !!li.querySelector('em')])
        expect(seen()).toEqual([['V1', 'V1', true, true], ['V2', 'V2', true, true]])
        ctx.items[1].marks[0] = 'W'
        ctx.items[0].tags[0].name = 'other'
        await settle()
        expect(seen()).toEqual([['V1', 'V1', true, true], ['W', 'W', true, true]])
    })
})