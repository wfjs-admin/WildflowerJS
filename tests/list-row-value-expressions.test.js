/**
 * $item (and $this, its other name) is the row's own value in every binding
 * expression: in a list of plain values, the value; in a list of objects, the
 * object. The rows follow what the expression reads, the row's value included.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { loadFramework, resetFramework, hasFeature, getDistMode } from './helpers/load-framework.js'

const IS_DEV = /-(dev|raw)$/.test(getDistMode()) || getDistMode() === 'source'

const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms))
let seq = 0

const shown = (el) => getComputedStyle(el).display !== 'none'
const text = (li) => li.querySelector('i').textContent
const cls = (li) => li.querySelector('i').className.trim()

// [what it is, the row's markup, how a row is read, a row's expected reading].
// V is the row's value: `$item` in a list of strings, `$item.id` for objects.
const GRID = [
    ['text', '<i data-bind="V"></i>', text, (v) => v],
    ['text in an expression', `<i data-bind="V + '!'"></i>`, text, (v) => v + '!'],
    ['text that compares', `<i data-bind="V === picked ? 'yes' : 'no'"></i>`, text, (v, p) => (v === p ? 'yes' : 'no')],
    ['text from a method of the value', '<i data-bind="V.toUpperCase()"></i>', text, (v) => v.toUpperCase()],
    ['text from an array lookup', `<i data-bind="chosen.includes(V) ? 'in' : 'out'"></i>`, text, (v) => (v === 'red' ? 'in' : 'out')],
    ['html', '<i data-bind-html="V"></i>', text, (v) => v],
    ['html in an expression', `<i data-bind-html="'<b>' + V + '</b>'"></i>`, (li) => li.querySelector('i').innerHTML, (v) => `<b>${v}</b>`],
    ['class named by the value', '<i data-bind-class="V"></i>', cls, (v) => v],
    ['class object', '<i data-bind-class="{ sel: V === picked }"></i>', cls, (v, p) => (v === p ? 'sel' : '')],
    ['class expression', `<i data-bind-class="V === picked ? 'sel' : 'un'"></i>`, cls, (v, p) => (v === p ? 'sel' : 'un')],
    ['class array', `<i data-bind-class="[V, 'x']"></i>`, (li) => cls(li).split(' ').sort().join(' '), (v) => `${v} x`],
    ['attribute', '<i data-bind-attr="{ title: V }"></i>', (li) => li.querySelector('i').title, (v) => v],
    ['style', '<i data-bind-style="{ color: V }"></i>', (li) => li.querySelector('i').style.color, (v) => v],
    ['show', '<i data-show="V === picked"></i>', (li) => shown(li.querySelector('i')), (v, p) => v === p],
    ['show, negated', '<i data-show="!(V === picked)"></i>', (li) => shown(li.querySelector('i')), (v, p) => v !== p],
    ['render', '<i data-render="V === picked">x</i>', (li) => !!li.querySelector('i'), (v, p) => v === p]
]

// The same bindings on the row element itself.
const ROOT_GRID = [
    ['text', 'data-bind="V"', (li) => li.textContent, (v) => v],
    ['text in an expression', `data-bind="V + '!'"`, (li) => li.textContent, (v) => v + '!'],
    ['class object', 'data-bind-class="{ sel: V === picked }"', (li) => li.classList.contains('sel'), (v, p) => v === p],
    ['class named by the value', 'data-bind-class="V"', (li) => li.className.trim(), (v) => v],
    ['attribute', 'data-bind-attr="{ title: V }"', (li) => li.title, (v) => v],
    ['style', 'data-bind-style="{ color: V }"', (li) => li.style.color, (v) => v],
    ['show', 'data-show="V === picked"', shown, (v, p) => v === p]
]

describe.skipIf(!hasFeature('lists'))("$item in a row's binding expressions", () => {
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

    async function mount(def, html) {
        const name = `lrve-${++seq}`
        let ctx
        wildflower.component(name, { ...def, init() { ctx = this } })
        host.innerHTML = `<div data-component="${name}">${html}</div>`
        wildflower.scan(host)
        await settle()
        return ctx
    }
    const list = (li) => `<ul data-list="items"><template>${li}</template></ul>`
    const rows = () => [...host.querySelectorAll('li')]

    const sources = [
        ['a list of strings', (v) => v, ['$item', '$this']],
        ['a list of objects', (id) => ({ id }), ['$item.id', '$this.id']]
    ]

    for (const csp of [false, true]) {
        for (const [source, make, names] of sources) {
            for (const name of names) {
                const run = (grid, wrap) => {
                    for (const [what, markup, read, want] of grid) {
                        // Without eval, an expression calls no methods.
                        if (csp && /V\.\w+\(|includes\(/.test(markup)) continue
                        it(`${what}: ${name}`, async () => {
                            if (csp) wildflower.config({ forceCSPMode: true })
                            const V = (s) => s.replace(/\bV\b/g, () => name)
                            const values = ['red', 'green', 'blue']
                            const ctx = await mount(
                                { state: { items: values.map(make), picked: 'green', chosen: ['red'] } },
                                list(wrap(V(markup))))
                            const check = (vals, picked) =>
                                expect(rows().map(read)).toEqual(vals.map((v) => want(v, picked)))
                            check(values, 'green')

                            ctx.picked = 'blue'
                            await settle()
                            check(values, 'blue')

                            ctx.items[0] = make('teal')
                            await settle()
                            check(['teal', 'green', 'blue'], 'blue')

                            ctx.items.push(make('navy'))
                            await settle()
                            check(['teal', 'green', 'blue', 'navy'], 'blue')

                            ctx.items = ['red', 'blue'].map(make)
                            await settle()
                            check(['red', 'blue'], 'blue')
                        })
                    }
                }
                describe(`${source}${csp ? ', without eval' : ''}`, () => {
                    run(GRID, (m) => `<li>${m}</li>`)
                })
                describe(`${source}, on the row element${csp ? ', without eval' : ''}`, () => {
                    run(ROOT_GRID, (m) => `<li ${m}></li>`)
                })
            }
        }
    }

    it('long lists, and picking another row', async () => {
        const items = Array.from({ length: 300 }, (_, i) => `tag${i}`)
        const ctx = await mount({ state: { items, picked: 'tag5' } }, list(
            `<li data-bind-class="{ sel: $item === picked }"><b data-bind="$item"></b><i data-bind="$item === picked ? 'here' : ''"></i></li>`))
        const sel = () => rows().map((li, i) => (li.classList.contains('sel') && text(li) === 'here' ? i : -1)).filter((i) => i >= 0)
        expect(rows().length).toBe(300)
        expect(sel()).toEqual([5])
        ctx.picked = 'tag299'
        await settle()
        expect(sel()).toEqual([299])
        ctx.items = ['tag299', 'tag1']
        await settle()
        expect(sel()).toEqual([0])
    })

    for (const count of [3, 300]) {
        it(`${count} rows of plain text and a class`, async () => {
            const items = Array.from({ length: count }, (_, i) => `tag${i}`)
            const ctx = await mount({ state: { items, picked: 'tag1' } }, list(
                `<li data-bind-class="{ sel: $item === picked }"><b data-bind="$item"></b></li>`))
            const sel = () => rows().filter((li) => li.classList.contains('sel')).map((li) => li.textContent)
            expect(rows().map((li) => li.textContent)).toEqual(items)
            expect(sel()).toEqual(['tag1'])
            ctx.picked = 'tag2'
            await settle()
            expect(sel()).toEqual(['tag2'])
            ctx.items = [...items, 'tag2']
            await settle()
            expect(sel()).toEqual(['tag2', 'tag2'])
        })

        it(`${count} objects, one picked before they are drawn`, async () => {
            const name = `lrve-${++seq}`
            let ctx
            wildflower.component(name, {
                state: { items: Array.from({ length: count }, (_, id) => ({ id })), picked: null },
                init() { ctx = this; this.picked = this.items[1] }
            })
            host.innerHTML = `<div data-component="${name}">${list(`<li data-bind-class="{ sel: $item === picked }" data-bind-attr="{ title: $item === picked ? 'on' : 'off' }"><b data-bind="id"></b></li>`)}${list(`<li data-bind-class="{ sel: $item === picked }"><b data-bind="id"></b></li>`)}${list(`<li><b data-bind="id"></b><i data-bind="$item === picked ? 'here' : ''"></i><u data-show="$item === picked">x</u></li>`)}</div>`
            wildflower.scan(host)
            await settle()
            const uls = [...host.querySelectorAll('ul')]
            const on = (i, f) => [...uls[i].children].filter((li) => li.matches('li') && f(li)).map((li) => li.querySelector('b').textContent)
            const read = () => [on(0, (li) => li.classList.contains('sel')), on(0, (li) => li.title === 'on'), on(1, (li) => li.classList.contains('sel')),
                on(2, (li) => text(li) === 'here'), on(2, (li) => shown(li.querySelector('u')))]
            expect(read()).toEqual(Array(5).fill(['1']))
            ctx.picked = ctx.items[2]
            await settle()
            expect(read()).toEqual(Array(5).fill(['2']))
            ctx.items.push({ id: count })
            ctx.picked = ctx.items[count]
            await settle()
            expect(read()).toEqual(Array(5).fill([String(count)]))
        })
    }

    it('numbers, 0, an empty string, false, and repeated values', async () => {
        const ctx = await mount({ state: { items: [3, 0, '', false, 3], picked: 0 } }, list(
            `<li data-bind-class="{ sel: $item === picked }"><i data-bind="'[' + $item + ']'"></i><u data-show="$item">x</u><s data-show="!$item">x</s></li>`))
        const sel = () => rows().map((li) => li.classList.contains('sel'))
        expect(rows().map(text)).toEqual(['[3]', '[0]', '[]', '[false]', '[3]'])
        expect(rows().map((li) => shown(li.querySelector('u')))).toEqual([true, false, false, false, true])
        expect(rows().map((li) => shown(li.querySelector('s')))).toEqual([false, true, true, true, false])
        expect(sel()).toEqual([false, true, false, false, false])
        ctx.picked = 3
        await settle()
        expect(sel()).toEqual([true, false, false, false, true])
        ctx.picked = ''
        await settle()
        expect(sel()).toEqual([false, false, true, false, false])
    })

    it("the value's length, for strings and for arrays", async () => {
        await mount({ state: { items: ['red', '', 'green', [1, 2]] } }, list(
            `<li><i data-bind="$item.length"></i><u data-show="$item.length > 2">x</u></li>`))
        expect(rows().map(text)).toEqual(['3', '0', '5', '2'])
        expect(rows().map((li) => shown(li.querySelector('u')))).toEqual([true, false, true, false])
    })

    it('a field of the row changes', async () => {
        const ctx = await mount({ state: { items: [{ name: 'a', on: false, at: { x: 1 } }, { name: 'b', on: true, at: { x: 2 } }], name: 'component' } }, list(
            `<li data-bind-class="{ sel: $item.on }" data-bind-attr="{ title: $item.name }">
                <i data-bind="$item.name"></i><b data-bind="$item.at.x + 1"></b><em data-bind="$item.at.x"></em>
                <u data-show="$item.on">x</u><s data-show="!$item.on">x</s><q data-bind="name"></q>
            </li>`))
        const read = () => rows().map((li) => [
            text(li), li.title, li.querySelector('q').textContent, li.querySelector('b').textContent, li.querySelector('em').textContent,
            li.classList.contains('sel'), shown(li.querySelector('u')), shown(li.querySelector('s'))
        ])
        expect(read()).toEqual([['a', 'a', 'a', '2', '1', false, false, true], ['b', 'b', 'b', '3', '2', true, true, false]])
        ctx.items[0].name = 'c'
        await settle()
        expect(read()[0]).toEqual(['c', 'c', 'c', '2', '1', false, false, true])
        ctx.items[0].on = true
        await settle()
        expect(read()[0]).toEqual(['c', 'c', 'c', '2', '1', true, true, false])
        ctx.items[0].at.x = 9
        await settle()
        expect(read()[0]).toEqual(['c', 'c', 'c', '10', '9', true, true, false])
        expect(read()[1]).toEqual(['b', 'b', 'b', '3', '2', true, true, false])
    })

    it("reads the row's field and never the component's of the same name", async () => {
        await mount({
            state: { items: [{ id: 1 }, { id: 2, label: 'two' }], label: 'component' },
            computed: { total() { return 99 } }
        }, list(`<li><i data-bind="$item.label"></i><b data-bind="($item.label || 'none') + ' of ' + label"></b><u data-bind="$item.total"></u></li>`))
        expect(rows().map(text)).toEqual(['', 'two'])
        expect(rows().map((li) => li.querySelector('b').textContent)).toEqual(['none of component', 'two of two'])
        expect(rows().map((li) => li.querySelector('u').textContent)).toEqual(['', ''])
    })

    it('beside the position names, after rows move', async () => {
        const ctx = await mount({ state: { items: ['a', 'b', 'c'] } }, list(
            `<li><i data-bind="(_index + 1) + '. ' + $item + (_last ? '' : ',')"></i></li>`))
        expect(rows().map(text)).toEqual(['1. a,', '2. b,', '3. c'])
        ctx.items = ['c', 'a']
        await settle()
        expect(rows().map(text)).toEqual(['1. c,', '2. a'])
        ctx.items.reverse()
        await settle()
        expect(rows().map(text)).toEqual(['1. a,', '2. c'])
    })

    it('text that only looks like the name is left alone', async () => {
        await mount({ state: { items: ['red'], item: 'component item' } }, list(
            `<li><i data-bind="'$item is ' + $item"></i><b data-bind="item + '/' + $item"></b></li>`))
        expect(rows().map(text)).toEqual(['$item is red'])
        expect(host.querySelector('b').textContent).toBe('component item/red')
    })

    it('a list inside a row has its own $item', async () => {
        const ctx = await mount({ state: { picked: 'x2', items: [{ name: 'x', tags: ['x1', 'x2'] }, { name: 'y', tags: ['y1'] }] } },
            `<ul data-list="items"><template><li data-bind-attr="{ title: $item.name }"><ol data-list="tags"><template><p data-bind-class="{ sel: $item === picked }"><i data-bind="'#' + $item"></i></p></template></ol></li></template></ul>`)
        const read = () => [...host.querySelectorAll('p')].map((p) => p.textContent + (p.classList.contains('sel') ? '*' : ''))
        expect(rows().map((li) => li.title)).toEqual(['x', 'y'])
        expect(read()).toEqual(['#x1', '#x2*', '#y1'])
        ctx.picked = 'y1'
        await settle()
        expect(read()).toEqual(['#x1', '#x2', '#y1*'])
        ctx.items[1].tags.push('y2')
        await settle()
        expect(read()).toEqual(['#x1', '#x2', '#y1*', '#y2'])
    })

    it('a list whose values come from a computed', async () => {
        const ctx = await mount({
            state: { all: ['red', 'green', 'blue'], min: 4, picked: 'green' },
            computed: { items() { return this.all.filter((v) => v.length >= this.min) } }
        }, list(`<li data-bind-class="{ sel: $item === picked }"><i data-bind="$item.toUpperCase()"></i></li>`))
        const read = () => rows().map((li) => text(li) + (li.classList.contains('sel') ? '*' : ''))
        expect(read()).toEqual(['GREEN*', 'BLUE'])
        ctx.min = 3
        ctx.picked = 'red'
        await settle()
        expect(read()).toEqual(['RED*', 'GREEN', 'BLUE'])
    })

    it('compares the row with an object the component holds', async () => {
        const ctx = await mount({
            state: { items: [{ id: 1 }, { id: 2 }], picked: null },
            choose(i) { this.picked = this.items[i] }
        }, list(`<li data-bind-class="{ sel: $item === picked }"><i data-bind="$item === picked ? 'here' : ''"></i></li>`))
        const read = () => rows().map((li) => text(li) + (li.classList.contains('sel') ? '*' : ''))
        expect(read()).toEqual(['', ''])
        ctx.choose(1)
        await settle()
        expect(read()).toEqual(['', 'here*'])
        ctx.choose(0)
        await settle()
        expect(read()).toEqual(['here*', ''])
    })

    it('an empty entry shows nothing, and does not stop the others', async () => {
        await mount({ state: { items: ['a', null, 'b'], picked: 'b' } }, list(
            `<li data-bind-class="{ sel: $item === picked }"><i data-bind="$item"></i><b data-bind="$item ?? 'none'"></b><u data-show="$item">x</u></li>`))
        expect(rows().map(text)).toEqual(['a', '', 'b'])
        expect(rows().map((li) => li.querySelector('b').textContent)).toEqual(['a', 'none', 'b'])
        expect(rows().map((li) => shown(li.querySelector('u')))).toEqual([true, false, true])
        expect(rows().map((li) => li.classList.contains('sel'))).toEqual([false, false, true])
    })

    describe('a store named item', () => {
        afterEach(() => { wildflower.unregister('item') })

        it('is what $item.field reads, and bare $item is still the row', async () => {
            wildflower.store('item', { state: { id: 'STORE' } })
            const ctx = await mount({ state: { items: ['a', 'b'], picked: 'b' } },
                `<u data-bind="$item.id"></u>` + list(`<li data-bind-class="{ sel: $item === picked }"><i data-bind="$item.id + '/' + $item"></i><b data-bind="$item.id"></b></li>`))
            expect(host.querySelector('u').textContent).toBe('STORE')
            expect(rows().map(text)).toEqual(['STORE/a', 'STORE/b'])
            expect(rows().map((li) => li.querySelector('b').textContent)).toEqual(['STORE', 'STORE'])
            expect(rows().map((li) => li.classList.contains('sel'))).toEqual([false, true])
            wildflower.getStore('item').id = 'NEW'
            ctx.picked = 'a'
            await settle()
            expect(rows().map(text)).toEqual(['NEW/a', 'NEW/b'])
            expect(rows().map((li) => li.classList.contains('sel'))).toEqual([true, false])
        })

        it('defined after the page is drawn, is read outside a list', async () => {
            await mount({ state: { items: [] } }, `<u data-bind="$item.late"></u>`)
            wildflower.store('item', { state: { late: 'arrived' } })
            await settle()
            expect(host.querySelector('u').textContent).toBe('arrived')
        })
    })

    it('rows whose component is named item', async () => {
        wildflower.component('item', { state: { open: false } })
        await mount({ state: { items: [{ id: 'a' }, { id: 'b' }] } }, list(
            `<li><div data-component="item"></div><i data-bind="$item.id + '!'"></i></li>`))
        expect(rows().map(text)).toEqual(['a!', 'b!'])
    })

    it.skipIf(!hasFeature('ssr'))('rows drawn by a server', async () => {
        const name = `lrve-${++seq}`
        let ctx
        wildflower.component(name, { state: { items: ['red', 'green'], picked: 'green' }, init() { ctx = this } })
        const row = (v, sel) => `<li data-bind-class="{ sel: $item === picked }"${sel ? ' class="sel"' : ''}><i data-bind="$item">${v}</i><b data-bind="$item + '!'">${v}!</b><u data-show="$item === picked"${sel ? '' : ' style="display:none"'}>x</u></li>`
        host.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="items"><template>${row('', false)}</template>${row('red', false)}${row('green', true)}</ul></div>`
        wildflower.scan(host)
        await settle(200)
        const read = () => rows().map((li) => `${text(li)} ${li.querySelector('b').textContent} ${li.classList.contains('sel')} ${shown(li.querySelector('u'))}`)
        expect(read()).toEqual(['red red! false false', 'green green! true true'])
        ctx.picked = 'red'
        await settle()
        expect(read()).toEqual(['red red! true true', 'green green! false false'])
        ctx.items.push('blue')
        await settle()
        expect(read()).toEqual(['red red! true true', 'green green! false false', 'blue blue! false false'])
        expect(JSON.parse(JSON.stringify(ctx.items))).toEqual(['red', 'green', 'blue'])
    })

    for (const from of hasFeature('ssr') ? ['a browser', 'a server'] : ['a browser']) {
        it(`a click in a row of each kind of value, drawn by ${from}`, async () => {
            const name = `lrve-${++seq}`
            const picks = []
            let ctx
            wildflower.component(name, { state: { items: ['a', 0, '', 5], picked: null }, init() { ctx = this }, pick(e, el, d) { picks.push(d.item); this.picked = d.item } })
            const row = (v) => `<li data-bind-class="{ sel: $item === picked }"><i data-bind="$item">${v}</i><button data-action="pick">x</button></li>`
            const drawn = from === 'a server'
            host.innerHTML = `<div data-component="${name}"${drawn ? ` data-ssr="true" data-seed='{"items":["a",0,"",5]}'` : ''}><ul data-list="items"><template>${row('')}</template>${drawn ? ['a', '0', '', '5'].map(row).join('') : ''}</ul></div>`
            wildflower.scan(host)
            await settle(200)
            for (const button of host.querySelectorAll('button')) {
                button.click()
                await settle()
                expect(rows().map((li) => li.classList.contains('sel'))).toEqual(ctx.items.map((v) => v === ctx.picked))
            }
            expect(picks).toEqual(['a', 0, '', 5])
        })
    }

    // A row picked in a later moment than the one that added it.
    const objs = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i }))
    const arrivals = [
        ['fetched into an empty list', (n) => ({ state: { items: [] }, go(c) { c.items = objs(0, n) } })],
        ['pushed', (n) => ({ state: { items: objs(0, 2) }, go(c) { c.items.push(...objs(2, n)) } })],
        ['put first', (n) => ({ state: { items: objs(0, 2) }, go(c) { c.items.unshift(...objs(2, n)) } })],
        ['spliced in', (n) => ({ state: { items: objs(0, 2) }, go(c) { c.items.splice(1, 0, ...objs(2, n)) } })],
        ['a new array around the old one', (n) => ({ state: { items: objs(0, 2) }, go(c) { c.items = [...c.items, ...objs(2, n)] } })],
        ['new objects with the same keys', (n) => ({ state: { items: objs(0, n) }, go(c) { c.items = objs(0, n) } })],
        ['copies from a computed', (n) => ({ list: 'copies', state: { items: [] }, computed: { copies() { return this.items.map((x) => ({ ...x })) } }, go(c) { c.items = objs(0, n) } })]
    ]
    for (const csp of [false, true]) {
        for (const [what, make] of arrivals) {
            for (const n of [3, 12]) {
                it(`rows ${what}, then clicked: the clicked one is the picked one (${n}${csp ? ', without eval' : ''})`, async () => {
                    if (csp) wildflower.config({ forceCSPMode: true })
                    const { state, computed = {}, list: path = 'items', go } = make(n)
                    const ctx = await mount({ state: { ...state, picked: null }, computed, pick(e, el, d) { this.picked = d.item } }, `<ul data-list="${path}"><template>
                        <li data-action="pick" data-bind-class="{ sel: $item === picked }"><i data-bind="$item === picked ? 'yes' : 'no'"></i><u data-show="$item === picked">x</u></li></template></ul>`)
                    go(ctx)
                    await settle()
                    for (const at of [0, rows().length - 1]) {
                        rows()[at].click()
                        await settle()
                        const one = rows().map((_, i) => i === at)
                        expect(rows().map((li) => li.classList.contains('sel'))).toEqual(one)
                        expect(rows().map((li) => text(li) === 'yes')).toEqual(one)
                        expect(rows().map((li) => shown(li.querySelector('u')))).toEqual(one)
                    }
                })
            }
        }
    }

    it('a nested list of objects: the clicked one is the picked one', async () => {
        await mount({ state: { groups: [{ id: 1, items: objs(0, 2) }, { id: 2, items: objs(5, 2) }], picked: null }, pick(e, el, d) { this.picked = d.item } },
            '<div data-list="groups"><template><ul data-list="items"><template><li data-action="pick" data-bind-class="{ sel: $item === picked }"><i data-bind="id"></i></li></template></ul></template></div>')
        const all = [...host.querySelectorAll('li')]
        all[2].click()
        await settle()
        expect(all.map((li) => li.classList.contains('sel'))).toEqual([false, false, true, false])
    })

    for (const n of [0, 12]) {
        it(`0, '' and false beside the row's position, ${n ? 'a long list' : 'a short list'}`, async () => {
            const items = [3, 0, '', false, ...Array.from({ length: n }, (_, i) => 'r' + i)]
            const ctx = await mount({ state: { items, picked: 0 } }, list(
                `<li data-bind-class="{ sel: $item === picked, last: _last }" data-bind-attr="{ title: _index + ':' + $item }"><i data-bind="(_index + 1) + '. ' + $item"></i></li>`))
            const check = () => {
                expect(rows().map(text)).toEqual(ctx.items.map((v, i) => `${i + 1}. ${v}`))
                expect(rows().map((li) => li.title)).toEqual(ctx.items.map((v, i) => `${i}:${v}`))
                expect(rows().map((li) => li.classList.contains('sel'))).toEqual(ctx.items.map((v) => v === 0))
            }
            check()
            ctx.items.unshift(0, '')
            await settle()
            check()
            ctx.items.splice(1, 2)
            await settle()
            check()
        })
    }

    it('dates', async () => {
        const at = (y) => new Date(y, 5, 1)
        const ctx = await mount({ state: { items: [at(2020), at(2024)], limit: at(2022) } }, list(
            `<li data-bind-class="{ late: $item > limit }"><i data-bind="$item.getFullYear()"></i></li>`))
        const read = () => rows().map((li) => text(li) + (li.classList.contains('late') ? ' late' : ''))
        expect(read()).toEqual(['2020', '2024 late'])
        ctx.items.push(at(2030))
        await settle()
        expect(read()).toEqual(['2020', '2024 late', '2030 late'])
    })

    it('a name that ends in $item is its own name', async () => {
        await mount({ state: { items: ['a'], my$item: 'mine' } }, list('<li><i data-bind="my$item"></i></li>'))
        expect(rows().map(text)).toEqual(['mine'])
    })

    // What stands beside $item in a server's row: [markup, its text].
    const beside = [
        ["the component's state", '<b data-bind="unit">kg</b>', () => 'kg'],
        ["a computed of the component's", '<b data-bind="tag">#kg</b>', () => '#kg'],
        ['the position', '<b data-bind="_index">N</b>', (v, i) => String(i)],
        ['its length', '<b data-bind="$item.length">L</b>', (v) => String(v.length)],
        ['an input', '<input data-model="note"><b></b>', () => '']
    ]
    for (const [what, other, want] of beside) {
        it.skipIf(!hasFeature('ssr'))(`a server's plain rows with ${what} beside the value`, async () => {
            const row = (v, i) => `<li><i data-bind="$item">${v}</i>${other.replace('N', i).replace('L', v.length)}</li>`
            const name = `lrve-${++seq}`
            let ctx
            wildflower.component(name, { state: { items: [], unit: 'kg', note: '' }, computed: { tag() { return '#' + this.unit } }, init() { ctx = this } })
            host.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="items"><template>${row('', '')}</template>${['red', 'green'].map(row).join('')}</ul></div>`
            wildflower.scan(host)
            await settle(200)
            const read = () => rows().map((li) => [text(li), li.querySelector('b').textContent])
            const wanted = (items) => items.map((v, i) => [v, want(v, i)])
            expect(JSON.parse(JSON.stringify(ctx.items))).toEqual(['red', 'green'])
            expect(read()).toEqual(wanted(['red', 'green']))
            ctx.items.push('blue')
            await settle()
            expect(read()).toEqual(wanted(['red', 'green', 'blue']))
        })
    }

    it.skipIf(!hasFeature('ssr'))("a server's plain rows that show the component's state and not $item", async () => {
        const name = `lrve-${++seq}`
        let ctx
        wildflower.component(name, { state: { items: [], unit: 'kg' }, init() { ctx = this } })
        const row = '<li><b data-bind="unit">kg</b><u data-show="unit">x</u></li>'
        host.innerHTML = `<div data-component="${name}" data-ssr="true" data-seed='{"items":["a","b"]}'><ul data-list="items"><template>${row}</template>${row}${row}</ul></div>`
        wildflower.scan(host)
        await settle(200)
        const read = () => rows().map((li) => li.querySelector('b').textContent + shown(li.querySelector('u')))
        expect(read()).toEqual(['kgtrue', 'kgtrue'])
        ctx.items.push('c')
        await settle()
        expect(read()).toEqual(['kgtrue', 'kgtrue', 'kgtrue'])
    })

    it.skipIf(!hasFeature('ssr') || !IS_DEV)("a server's rows that show $item only in an expression say what to add", async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            for (const [seed, said] of [['', 1], [` data-seed='{"items":["a"]}'`, 0]]) {
                warn.mockClear()
                const name = `lrve-${++seq}`
                wildflower.component(name, { state: { items: [] } })
                host.innerHTML = `<div data-component="${name}" data-ssr="true"${seed}><ul data-list="items"><template><li><i data-bind="$item + '!'"></i></li></template><li><i data-bind="$item + '!'">a!</i></li></ul></div>`
                wildflower.scan(host)
                await settle(200)
                expect(warn.mock.calls.filter((c) => c.join(' ').includes('[WF-804]')).length).toBe(said)
                if (seed) expect(rows().map(text)).toEqual(['a!'])
            }
        } finally {
            warn.mockRestore()
        }
    })

    const server = [
        ['plain text', '<li data-bind="$item">V</li>', ['a', 'b'], ['a', 'b']],
        ['numbers', '<li><i data-bind="$item" data-type="number">V</i></li>', ['1', '0'], [1, 0]],
        ['the other name', '<li><i data-bind="$this">V</i></li>', ['a', ''], ['a', '']],
        ['a field of $item', '<li><i data-bind="$item.name">V</i></li>', ['a', 'b'], [{ name: 'a' }, { name: 'b' }]]
    ]
    for (const [what, row, given, read] of server) {
        it.skipIf(!hasFeature('ssr'))(`rows drawn by a server read back as they were: ${what}`, async () => {
            const name = `lrve-${++seq}`
            let ctx
            wildflower.component(name, { state: { items: [] }, init() { ctx = this } })
            host.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="items"><template>${row.replace('V', '')}</template>${given.map((v) => row.replace('V', v)).join('')}</ul></div>`
            wildflower.scan(host)
            await settle(200)
            expect(JSON.parse(JSON.stringify(ctx.items))).toEqual(read)
            expect(rows().map((li) => li.textContent)).toEqual(given)
        })
    }

    for (const [where, row] of [['inside the row', '<li><input data-model="$item.name"></li>'], ['with the other name', '<li><input data-model="$this.name"></li>']]) {
        it(`a control bound to a field of the row, ${where}`, async () => {
            const ctx = await mount({ state: { items: [{ name: 'a' }, { name: 'b' }] } }, list(row))
            const inputs = [...host.querySelectorAll('input')]
            expect(inputs.map((i) => i.value)).toEqual(['a', 'b'])
            inputs[0].value = 'z'
            inputs[0].dispatchEvent(new Event('input', { bubbles: true }))
            ctx.items[1].name = 'y'
            await settle()
            expect(inputs.map((i) => i.value)).toEqual(['z', 'y'])
            expect(JSON.parse(JSON.stringify(ctx.items))).toEqual([{ name: 'z' }, { name: 'y' }])
        })
    }

    it('a control bound to the row itself: typing changes nothing, and development builds say why', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const errors = []
        const onError = (e) => { errors.push(e.message); e.preventDefault() }
        window.addEventListener('error', onError)
        try {
            const ctx = await mount({ state: { items: ['a', 'b'] } }, list('<li><input data-model="$item"></li>'))
            const input = host.querySelector('input')
            expect(input.value).toBe('a')
            input.value = 'z'
            input.dispatchEvent(new Event('input', { bubbles: true }))
            await settle()
            expect(errors).toEqual([])
            expect([...ctx.items]).toEqual(['a', 'b'])
            const said = warn.mock.calls.filter((c) => c.join(' ').includes('[WF-501]')).length
            expect(said).toBe(IS_DEV ? 1 : 0)
        } finally {
            window.removeEventListener('error', onError)
            warn.mockRestore()
        }
    })
})
