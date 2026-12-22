/**
 * Record-shape data-queries (a data-query element with no <template>) and
 * what sits inside them. A data-model control in a record binds the
 * component's state, so a server-rendered one gives its value to that state.
 * A data-list in a record reads the record's field, unless the component
 * declares the name. A list of the query is the query's rows: a record view
 * that adopted first in the same render does not cut them.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('lists') && hasFeature('query') ? describe : describe.skip
const describeSSR = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? describe : describe.skip

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `sqrs_${p}_${++seq}`
const plain = (v) => JSON.parse(JSON.stringify(v))

let wildflower
let container
let realFetch
let pending
let calls

const begin = () => {
    resetFramework()
    realFetch = window.fetch
    pending = []
    calls = []
    // A read the engine cancels is no longer pending; every request sent is
    // in `calls`.
    window.fetch = (url, init) => new Promise((res, rej) => {
        const p = { url: String(url), res }
        calls.push(p.url)
        pending.push(p)
        if (init && init.signal) init.signal.addEventListener('abort', () => {
            pending = pending.filter(x => x !== p)
            rej(new DOMException('Aborted', 'AbortError'))
        })
    })
    container = document.createElement('div')
    container.style.cssText = 'position:absolute;left:-9999px'
    document.body.appendChild(container)
}
const end = () => {
    window.fetch = realFetch
    if (container && container.parentNode) container.parentNode.removeChild(container)
}
const respond = (name, data) => {
    const hit = pending.filter(p => p.url.includes(`/api/${name}`))
    pending = pending.filter(p => !p.url.includes(`/api/${name}`))
    for (const p of hit) p.res(new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } }))
}
const mount = async (def, inner, ssr = true) => {
    const c = uname('c')
    wildflower.component(c, def)
    container.innerHTML = `<div class="host" data-component="${c}"${ssr ? ' data-ssr="true"' : ''}>${inner}</div>`
    wildflower.scan(container)
    await settle()
    return wildflower.getComponent ? wildflower.getComponent(container.querySelector('.host')) : null
}
const stateOf = () => {
    const host = container.querySelector('.host')
    const inst = wildflower.componentInstances.get(host.dataset.componentId)
    return inst.state
}
const texts = (sel) => [...container.querySelectorAll(sel)].map(n => n.textContent)

describeSSR('a data-model control in a server-rendered record', () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(begin)
    afterEach(end)

    it('keeps its value, which the component state it binds takes', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}` })
        await mount({ state: { name: '', agree: false, qty: 0 } },
            `<form data-query="${R}" data-seed='{"id":1}'><h2 class="t" data-bind="title">Profile</h2>` +
            `<input class="nm" data-model="name" value="Ada"><input class="ag" type="checkbox" data-model="agree" checked>` +
            `<input class="qt" type="number" data-model="qty" value="7"></form>`)
        expect(container.querySelector('.nm').value).toBe('Ada')
        expect(container.querySelector('.ag').checked).toBe(true)
        expect(container.querySelector('.qt').value).toBe('7')
        const s = stateOf()
        expect([s.name, s.agree, s.qty]).toEqual(['Ada', true, 7])
        expect(plain(wildflower.getQuery(R).rows)).toEqual([{ id: 1, title: 'Profile' }])
    })

    it('the record\'s fetch does not touch the form', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}` })
        await mount({ state: { name: '' } },
            `<form data-query="${R}" data-seed='{"id":1}'><h2 class="t" data-bind="title">Profile</h2><input class="nm" data-model="name" value="Ada"></form>`)
        respond(R, { id: 1, title: 'Profile 2', name: 'Server' })
        await settle()
        expect(container.querySelector('.t').textContent).toBe('Profile 2')
        expect(container.querySelector('.nm').value).toBe('Ada')
    })
})

describeIf('a data-list in a record', () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(begin)
    afterEach(end)

    const record = (R, rows = '') => `<article data-query="${R}"><h2 class="nm" data-bind="name">${rows ? 'Widget' : ''}</h2>` +
        `<ul data-list="tags"><template><li class="tg" data-bind="label"></li></template>${rows}</ul></article>`

    it('on the client, renders the record\'s field', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}` })
        await mount({ state: {} }, record(R), false)
        respond(R, { name: 'Widget', tags: [{ label: 'red' }, { label: 'blue' }] })
        await settle()
        expect(texts('.nm')).toEqual(['Widget'])
        expect(texts('.tg')).toEqual(['red', 'blue'])
    })

    it('a record inside a list row: a list over a name the component declares reads the component', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}` })
        await mount({ state: { rows: [{ id: 1 }], menu: { items: [{ label: 'menu-a' }] } } },
            `<ul data-list="rows"><template><li><div data-query="${R}"><span class="nm" data-bind="name"></span>` +
            `<ul data-list="menu.items"><template><i class="mi" data-bind="label"></i></template></ul></div></li></template></ul>`, false)
        respond(R, { name: 'x', menu: { items: [{ label: 'rec-a' }] } })
        await settle()
        expect(texts('.mi')).toEqual(['menu-a'])
    })

    it('a list over a name the component declares still reads the component', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}` })
        await mount({ state: { tags: [{ label: 'mine' }] } }, record(R), false)
        respond(R, { name: 'Widget', tags: [{ label: 'red' }] })
        await settle()
        expect(texts('.tg')).toEqual(['mine'])
    })
})

describeSSR('a data-list in a server-rendered record', () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(begin)
    afterEach(end)

    it('its rows are the record\'s field, kept on screen, and follow the fetch', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}` })
        await mount({ state: {} },
            `<article data-query="${R}"><h2 class="nm" data-bind="name">Widget</h2>` +
            `<ul data-list="tags"><template><li class="tg" data-bind="label"></li></template><li class="tg" data-bind="label">red</li><li class="tg" data-bind="label">blue</li></ul></article>`)
        expect(plain(wildflower.getQuery(R).rows)).toEqual([{ name: 'Widget', tags: [{ label: 'red' }, { label: 'blue' }] }])
        expect(texts('.tg')).toEqual(['red', 'blue'])
        expect(stateOf().tags).toBe(undefined)
        respond(R, { name: 'Widget', tags: [{ label: 'green' }] })
        await settle()
        expect(texts('.tg')).toEqual(['green'])
    })

    it('a query declared after the markup: the record keeps its list\'s server rows', async () => {
        const R = uname('R')
        await mount({ state: {} },
            `<article data-query="${R}"><h2 class="nm" data-bind="name">Widget</h2>` +
            `<ul data-list="tags"><template><li class="tg" data-bind="label"></li></template><li class="tg" data-bind="label">red</li><li class="tg" data-bind="label">blue</li></ul></article>`)
        wildflower.query(R, { from: `/api/${R}` })
        await settle()
        expect(plain(wildflower.getQuery(R).rows)).toEqual([{ name: 'Widget', tags: [{ label: 'red' }, { label: 'blue' }] }])
        expect(texts('.tg')).toEqual(['red', 'blue'])
    })
})

describeSSR('a record view before a list of the same query', () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(begin)
    afterEach(end)

    const markup = (L) => `<article data-query="${L}" data-seed='{"id":1}'><h2 data-bind="sku">A</h2><p data-bind="note">first</p></article>` +
        `<ul class="lst" data-query="${L}"><template><li><span data-bind="sku"></span></li></template>` +
        `<li data-seed='{"id":1}'><span data-bind="sku">A</span></li><li data-seed='{"id":2}'><span data-bind="sku">B</span></li></ul>`

    for (const fresh of [false, true]) {
        it(`the list keeps every row, and the record's extra field joins its row${fresh ? ' (a freshness window declared)' : ''}`, async () => {
            const L = uname('L')
            wildflower.query(L, { from: `/api/${L}`, key: 'id', ...(fresh ? { refresh: ['focus', 'fresh:60'] } : {}) })
            await mount({ state: {} }, markup(L))
            expect(plain(wildflower.getQuery(L).rows)).toEqual([{ id: 1, sku: 'A', note: 'first' }, { id: 2, sku: 'B' }])
            expect(texts('.lst > li')).toEqual(['A', 'B'])
        })
    }

    const listThenRecord = (L, record) =>
        `<ul class="lst" data-query="${L}"><template><li><span data-bind="sku"></span></li></template>` +
        `<li data-seed='{"id":1}'><span data-bind="sku">A</span></li><li data-seed='{"id":2}'><span data-bind="sku">B</span></li></ul>` + record

    it('a list before the record view: the record\'s extra field joins its row, and stays on screen', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, listThenRecord(L, `<article data-query="${L}" data-seed='{"id":1}'><h2 data-bind="sku">A</h2><p class="nt" data-bind="note">first</p></article>`))
        expect(plain(wildflower.getQuery(L).rows)).toEqual([{ id: 1, sku: 'A', note: 'first' }, { id: 2, sku: 'B' }])
        expect(texts('.nt')).toEqual(['first'])
    })

    it('a record key read as text matches the list\'s number key', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, listThenRecord(L, `<article data-query="${L}"><b data-bind="id">1</b><p class="nt" data-bind="note">first</p></article>`))
        expect(plain(wildflower.getQuery(L).rows)[0].note).toBe('first')
    })

    it('a record view with no key field joins the first row, which is the one it shows', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, listThenRecord(L, `<article data-query="${L}"><p class="nt" data-bind="note">first</p></article>`))
        expect(plain(wildflower.getQuery(L).rows)[0]).toEqual({ id: 1, sku: 'A', note: 'first' })
    })

    it('a new server render after a sync, record view first: the list adopts the new rows with the record\'s field', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, markup(L))
        respond(L, [{ id: 1, sku: 'A', note: 'fetched' }, { id: 2, sku: 'B' }])
        await settle()

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = `<div class="host" data-component="${c2}" data-ssr="true">` +
            `<article data-query="${L}" data-seed='{"id":1}'><h2 data-bind="sku">A2</h2><p class="nt" data-bind="note">second</p></article>` +
            `<ul class="lst" data-query="${L}"><template><li><span data-bind="sku"></span></li></template>` +
            `<li data-seed='{"id":1}'><span data-bind="sku">A2</span></li><li data-seed='{"id":2}'><span data-bind="sku">B2</span></li><li data-seed='{"id":3}'><span data-bind="sku">C2</span></li></ul></div>`
        await settle()
        expect(plain(wildflower.getQuery(L).rows)).toEqual([{ id: 1, sku: 'A2', note: 'second' }, { id: 2, sku: 'B2' }, { id: 3, sku: 'C2' }])
        expect(texts('.lst > li')).toEqual(['A2', 'B2', 'C2'])
        expect(texts('.nt')).toEqual(['second'])
        expect(pending.filter(p => p.url.includes(`/api/${L}`)).length).toBe(1)
    })

    it('a new server render after a sync, record view first: one request goes out', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount({ state: {} }, markup(L))
        respond(L, [{ id: 1, sku: 'A', note: 'fetched' }, { id: 2, sku: 'B' }])
        await settle()
        calls = []
        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = `<div class="host" data-component="${c2}" data-ssr="true">${markup(L)}</div>`
        await settle()
        expect(calls.filter(u => u.includes(`/api/${L}`)).length).toBe(1)
    })

    it('a new server render after a sync, list first: the record\'s field joins its row and stays on screen', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        const record = (note) => `<article data-query="${L}" data-seed='{"id":1}'><h2 data-bind="sku">A</h2><p class="nt" data-bind="note">${note}</p></article>`
        await mount({ state: {} }, listThenRecord(L, record('first')))
        respond(L, [{ id: 1, sku: 'A' }, { id: 2, sku: 'B' }])
        await settle()

        const c2 = uname('c')
        wildflower.component(c2, { state: {} })
        container.innerHTML = `<div class="host" data-component="${c2}" data-ssr="true">${listThenRecord(L, record('note2'))}</div>`
        await settle()
        expect(plain(wildflower.getQuery(L).rows)[0].note).toBe('note2')
        expect(texts('.nt')).toEqual(['note2'])
    })

    for (const listFirst of [false, true]) {
        it(`a nested field only the record view shows joins its row (${listFirst ? 'list' : 'record'} first)`, async () => {
            const L = uname('L')
            wildflower.query(L, { from: `/api/${L}`, key: 'id' })
            const list = `<ul class="lst" data-query="${L}"><template><li><span data-bind="sku"></span><i data-bind="profile.avatar"></i></li></template>` +
                `<li data-seed='{"id":1}'><span data-bind="sku">A</span><i data-bind="profile.avatar">av1</i></li></ul>`
            const record = `<article data-query="${L}" data-seed='{"id":1}'><b class="ct" data-bind="profile.city">Paris</b></article>`
            await mount({ state: {} }, listFirst ? list + record : record + list)
            expect(plain(wildflower.getQuery(L).rows)[0].profile).toEqual({ avatar: 'av1', city: 'Paris' })
            expect(texts('.ct')).toEqual(['Paris'])
        })
    }

    it('two record views of one query in one render: each view\'s field is in the row', async () => {
        const R = uname('R')
        wildflower.query(R, { from: `/api/${R}` })
        await mount({ state: {} },
            `<header data-query="${R}" data-seed='{"id":1}'><b class="nm" data-bind="name">Ada</b></header>` +
            `<aside data-query="${R}" data-seed='{"id":1}'><i class="em" data-bind="email">ada@example.com</i></aside>`)
        expect(plain(wildflower.getQuery(R).rows)).toEqual([{ id: 1, name: 'Ada', email: 'ada@example.com' }])
        expect(texts('.em')).toEqual(['ada@example.com'])
    })
})

describeSSR('a list in a record declared late that reads another store', () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(begin)
    afterEach(end)

    it('renders when that store arrives, without waiting for the record\'s query', async () => {
        const R = uname('R'); const S = uname('S')
        await mount({ state: {} },
            `<article data-query="${R}"><h2 data-bind="name">Widget</h2>` +
            `<ul data-list="$${S}.items"><template><li class="si" data-bind="label"></li></template><li class="si" data-bind="label">s1</li></ul></article>`)
        wildflower.store(S, { state: { items: [{ label: 'c1' }, { label: 'c2' }] } })
        await settle()
        expect(texts('.si')).toEqual(['c1', 'c2'])
    })
})
