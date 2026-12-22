/**
 * What a server-rendered row gives its data. A query row reads its bindings by
 * the same rule as a component and a data-list row: plain paths only, a final
 * .length is derived unless the row holds an object there, and a component
 * computed bound bare in a row is not a field of the row. Development builds
 * warn when a row shows a field only through data-show, an attribute or class
 * binding, or an expression, since the row starts without it; the field goes
 * in the row's data-seed.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const hasQuery = hasFeature('ssr') && hasFeature('lists') && hasFeature('query')
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `srf_${p}_${++seq}`
const plain = (v) => JSON.parse(JSON.stringify(v))

let wildflower
let container
let realFetch
let lines
let realWarn

const begin = () => {
    resetFramework()
    realFetch = window.fetch
    window.fetch = () => new Promise(() => {})
    lines = []
    realWarn = console.warn
    console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
    container = document.createElement('div')
    container.style.cssText = 'position:absolute;left:-9999px'
    document.body.appendChild(container)
}
const end = () => {
    console.warn = realWarn
    window.fetch = realFetch
    if (container && container.parentNode) container.parentNode.removeChild(container)
}
const mount = async (def, inner) => {
    const c = uname('c')
    wildflower.component(c, def)
    container.innerHTML = `<div data-component="${c}" data-ssr="true">${inner}</div>`
    wildflower.scan(container)
    await settle()
    return c
}
const hits = (code) => lines.filter(l => l.includes(code) && !l.includes('Docs:'))

describe.skipIf(!hasQuery)('a query row reads its bindings as a component does', () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(begin)
    afterEach(end)

    const q = (L, row, tpl = row) => `<ul data-query="${L}"><template><li>${tpl}</li></template><li data-seed='{"id":1}'>${row}</li></ul>`

    it('a final .length is derived, not a field', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, q(L, '<b data-bind="title">P1</b><i data-bind="tags.length">3</i>'))
        expect(plain(wildflower.getStore(L).rows)).toEqual([{ id: 1, title: 'P1' }])
    })

    it('props. and this. paths are not fields', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, q(L, '<b data-bind="title">P1</b><i data-bind="props.label">L</i><i data-bind="this.title">P1</i>'))
        expect(plain(wildflower.getStore(L).rows)).toEqual([{ id: 1, title: 'P1' }])
    })

    it('bracket and numeric indexes and non-ASCII names are fields', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, q(L, '<b data-bind="tags[0]">x</b><b data-bind="tags.1">y</b><b data-bind="café">c</b>'))
        expect(plain(wildflower.getStore(L).rows)).toEqual([{ id: 1, tags: ['x', 'y'], café: 'c' }])
    })

    it('a component computed bound bare in the row is not a field, so the computed runs', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const def = { state: {}, computed: { status(item) { return item ? (item.done ? 'Done' : 'Open') : '' } } }
        const row = `<li data-seed='{"id":1,"done":false}'><b class="st" data-bind="status">Open</b></li>`
        await mount(def, `<ul data-query="${L}"><template><li><b class="st" data-bind="status"></b></li></template>${row}</ul>`)
        expect(plain(wildflower.getStore(L).rows)).toEqual([{ id: 1, done: false }])
        wildflower.getQuery(L).patch([{ id: 1, done: true }])
        await settle()
        expect(container.querySelector('.st').textContent).toBe('Done')
    })

    it('a keyed row whose only binding is a component computed has no key, and is not adopted', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const def = { state: {}, computed: { status(item) { return item && item.done ? 'Done' : 'Open' } } }
        const tpl = '<template><li><b data-bind="status"></b></li></template>'
        await mount(def, `<ul data-query="${L}">${tpl}<li data-seed='{"id":1}'><b data-bind="status">Open</b></li><li><b data-bind="status">Open</b></li></ul>`)
        expect(plain(wildflower.getStore(L).rows)).toEqual([{ id: 1 }])
    })
})

describe.skipIf(!hasQuery || isMinifiedBuild())('development builds warn about a row field the row starts without', () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(begin)
    afterEach(end)

    const query = (L, rowAttrs, rowInner, tplInner = rowInner) =>
        `<ul data-query="${L}"><template><li>${tplInner}</li></template><li data-seed='${rowAttrs}'>${rowInner}</li></ul>`
    const list = (rowAttrs, rowInner) =>
        `<ul data-list="items"><template><li>${rowInner}</li></template><li data-seed='${rowAttrs}'>${rowInner}</li></ul>`

    it('a query row: data-show on a field the row lacks', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, query(L, '{"id":1}', '<b data-bind="title">P1</b><em data-show="done">done</em>'))
        expect(hits('WF-805').length).toBe(1)
        expect(hits('WF-805')[0]).toContain('"done"')
    })

    it('a query row: no warning when the seed gives the field', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, query(L, '{"id":1,"done":true}', '<b data-bind="title">P1</b><em data-show="done">done</em>'))
        expect(hits('WF-805').length).toBe(0)
        expect(container.querySelector('em').style.display).not.toBe('none')
    })

    it('a query row: an attribute binding reading a field the row lacks', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, query(L, '{"id":1}', '<a data-bind-attr="{ href: url }" href="/p/1" data-bind="title">P1</a>'))
        expect(hits('WF-804').length).toBe(1)
        expect(hits('WF-804')[0]).toContain('"url"')
    })

    it('a query row: an expression reading a field the row lacks', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, query(L, '{"id":1}', '<i data-bind="price.toFixed(2)">12.99</i>'))
        expect(hits('WF-804').length).toBe(1)
        expect(hits('WF-804')[0]).toContain('"price"')
    })

    it('a query row: quiet for seeded fields, component state, row names, globals, and string text', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const inner = `<i data-bind="'$' + price.toLocaleString('en-US')">$1,250</i>` +
            `<i data-bind="Math.round(price * rate)">1</i>` +
            `<i data-bind-class="{ active: _index === 0, 'is-sale': sale }">x</i>` +
            `<i data-show="!hidden">y</i>`
        await mount({ state: { rate: 1 } }, query(L, '{"id":1,"price":1250,"sale":false,"hidden":false}', inner))
        expect(hits('WF-804').length + hits('WF-805').length).toBe(0)
    })

    it('a data-list row: data-show, an attribute, and an expression on fields the row lacks', async () => {
        await mount({ state: { items: [] } }, list('{"id":1}',
            '<b data-bind="title">P1</b><em data-show="done">done</em><a data-bind-attr="{ href: url }" href="/p/1">go</a><i data-bind="price.toFixed(2)">12.99</i>'))
        expect(hits('WF-805').length).toBe(1)
        const w = hits('WF-804').join('\n')
        expect(w).toContain('"url"')
        expect(w).toContain('"price"')
    })

    it('a query row: quiet for arrow and function parameters', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const inner = `<i data-bind="tags.map(t => t.name).join(', ')">a</i>` +
            `<i data-bind="tags.filter(function (t) { return t.name }).length">1</i>` +
            `<i data-bind="tags.map((t, i) => i + t.name).join('')">0a</i>`
        await mount({ state: {} }, query(L, '{"id":1,"tags":[{"name":"a"}]}', inner))
        expect(hits('WF-804')).toEqual([])
    })

    it('a query row: quiet for the computed: prefix', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const def = { state: {}, computed: { isOverdue(item) { return !!(item && item.late) } } }
        const inner = `<em data-show="computed:isOverdue">late</em><b data-bind="!computed:isOverdue">false</b>`
        await mount(def, query(L, '{"id":1,"late":true}', inner))
        expect(hits('WF-804').length + hits('WF-805').length).toBe(0)
    })

    it('a query row: field names that are also window properties are the row\'s', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const inner = `<b data-bind="name.toUpperCase()">ADA</b><i data-bind="status === 'active' ? 'on' : 'off'">on</i>`
        await mount({ state: {} }, query(L, '{"id":1}', inner))
        const w = hits('WF-804').join('\n')
        expect(w).toContain('"name"')
        expect(w).toContain('"status"')
    })

    it('a query row: every field a compact ternary reads is checked', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, query(L, '{"id":1,"done":true}', `<i data-bind="done?'a':other">a</i>`))
        expect(hits('WF-804').join('\n')).toContain('"other"')
    })

    it('a query declared late: a nested list reading the component is quiet, and names the component', async () => {
        const L = uname('L')
        const c = await mount({ state: { rate: 1 } },
            `<ul data-query="${L}"><template><li><b data-bind="title"></b><ul data-list="tags"><template><li data-bind-class="{ hot: rate > 1 }" data-bind="name"></li></template></ul></li></template>` +
            `<li data-seed='{"id":1}'><b data-bind="title">P1</b><ul data-list="tags"><li data-bind-class="{ hot: rate > 1 }" data-bind="name">a</li></ul></li></ul>`)
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await settle()
        expect(hits('WF-804').filter(l => l.includes('"rate"'))).toEqual([])
        expect(lines.join('\n')).not.toContain('Component "undefined"')
        expect(c).toBeTruthy()
    })

    it('a query row: quiet for regex literals', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const inner = `<i data-bind-class="{ ok: /^(active|done)$/.test(status) }">x</i>` +
            `<i data-bind="slug.replace(/\\s+/g, '-')">a-b</i>` +
            `<i data-bind="count / 2 / ratio">1</i>`
        await mount({ state: {} }, query(L, '{"id":1,"status":"active","slug":"a b","count":2,"ratio":1}', inner))
        expect(hits('WF-804')).toEqual([])
    })

    it('a query row: a .length of an array the row starts without', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, query(L, '{"id":1}', '<b data-bind="title">P1</b><i data-bind="tags.length">3</i>'))
        expect(hits('WF-804').join('\n')).toContain('"tags"')
    })

    it('a query row: quiet for statements in a function body', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const inner = `<i data-bind="tags.filter(function (t) { if (t.hot) return true; else return false }).length">1</i>`
        await mount({ state: {} }, query(L, '{"id":1,"tags":[{"hot":true}]}', inner))
        expect(hits('WF-804')).toEqual([])
    })

    it('a query row: data-show with a space after ! is checked', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, query(L, '{"id":1,"done":true}', '<b data-bind="title">P1</b><em data-show="! done">open</em>'))
        expect(hits('WF-805').join('\n')).toContain('"done"')
    })

    it('a query row: a spread operand is checked', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, query(L, '{"id":1}', '<i data-bind-class="{ ...flags }">x</i>'))
        expect(hits('WF-804').join('\n')).toContain('"flags"')
    })

    it('a data-list row whose fields the seed gives is quiet', async () => {
        await mount({ state: { items: [] } }, list('{"id":1,"done":true,"url":"/p/1","price":12.99}',
            '<b data-bind="title">P1</b><em data-show="done">done</em><a data-bind-attr="{ href: url }" href="/p/1">go</a><i data-bind="price.toFixed(2)">12.99</i>'))
        expect(hits('WF-804').length + hits('WF-805').length).toBe(0)
    })
})
