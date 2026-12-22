/**
 * Libraries that change a mounted component's DOM by putting the server's
 * attributes back. A morph (Livewire, Turbo 8, idiomorph, LiveView, Datastar,
 * Blazor) keeps the nodes and resets each element's attributes and text to
 * the server's copy; htmx 4, after any swap, resets the attributes of a new
 * element whose id matches an old one. Either way the attributes the server
 * did not send are removed. A component and its lists keep working, and the
 * component's mount marker comes back.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? describe : describe.skip

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `fas_${p}_${++seq}`
const kids = (el) => el ? [...el.children].filter(c => c.tagName !== 'TEMPLATE') : []

// A morph as the libraries do it: walk both trees by position, give each kept
// element exactly the server's attributes, replace text that differs, and add
// or drop trailing children.
function morph(from, toHtml) {
    const t = document.createElement('template')
    t.innerHTML = toHtml
    syncElement(from, t.content.firstElementChild)
}
function syncElement(from, to) {
    for (const a of [...from.attributes]) if (!to.hasAttribute(a.name)) from.removeAttribute(a.name)
    for (const a of [...to.attributes]) if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value)
    if (from.tagName === 'TEMPLATE') return
    const fk = [...from.childNodes]
    const tk = [...to.childNodes]
    tk.forEach((tn, i) => {
        const fn = fk[i]
        if (!fn) { from.appendChild(tn.cloneNode(true)); return }
        if (fn.nodeType === 1 && tn.nodeType === 1 && fn.tagName === tn.tagName) syncElement(fn, tn)
        else if (fn.nodeType === 3 && tn.nodeType === 3) { if (fn.data !== tn.data) fn.data = tn.data }
        else fn.replaceWith(tn.cloneNode(true))
    })
    for (let i = fk.length - 1; i >= tk.length; i--) fk[i].remove()
}

// htmx 4's settle: each element of the new content whose id matches gets
// exactly the attributes the server sent.
function resetAttributesById(root, serverHtml) {
    const t = document.createElement('template')
    t.innerHTML = serverHtml
    for (const server of t.content.querySelectorAll('[id]')) {
        const el = root.id === server.id ? root : root.querySelector('#' + CSS.escape(server.id))
        if (!el) continue
        for (const a of [...el.attributes]) if (!server.hasAttribute(a.name)) el.removeAttribute(a.name)
        for (const a of [...server.attributes]) el.setAttribute(a.name, a.value)
    }
}

describeIf('a library resets a mounted component\'s attributes to the server\'s', () => {
    let wildflower
    let container
    let realFetch
    let pending

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        realFetch = window.fetch
        pending = []
        window.fetch = (url) => new Promise(res => pending.push({ url: String(url), res }))
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => {
        window.fetch = realFetch
        if (container && container.parentNode) container.parentNode.removeChild(container)
    })

    const respond = (name, data) => {
        const hit = pending.filter(p => p.url.includes(`/api/${name}`))
        pending = pending.filter(p => !p.url.includes(`/api/${name}`))
        for (const p of hit) p.res(new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        return hit.length
    }

    const rows = (items) => items.map(r => `<tr data-seed='{"id":${r.id}}'><td class="sku" data-bind="sku">${r.sku}</td><td class="qty" data-bind="qty" data-type="number">${r.qty}</td></tr>`).join('')
    const listMarkup = (L, items) => `<tbody id="lst" data-query="${L}"><template><tr><td class="sku" data-bind="sku"></td><td class="qty" data-bind="qty" data-type="number"></td></tr></template>${rows(items)}</tbody>`
    const recordMarkup = (R, title) => `<article id="rec" data-query="${R}" data-seed='{"id":7}'><h2 class="title" data-bind="title">${title}</h2></article>`
    const pageMarkup = (c, L, R, items, title, clicks = 0) =>
        `<div id="host" class="host" data-component="${c}" data-ssr="true">` +
        `<p><span class="clicks" data-bind="clicks" data-type="number">${clicks}</span><button class="inc" data-action="inc">+1</button></p>` +
        `<table>${listMarkup(L, items)}</table>${R ? recordMarkup(R, title) : ''}</div>`
    const qtys = () => kids(container.querySelector('#lst')).map(tr => tr.querySelector('.qty').textContent)
    const host = () => container.querySelector('#host')
    const instancesOn = (el) => [...wildflower.componentInstances.values()].filter(i => i.element === el).length

    const OLD = [{ id: 1, sku: 'A', qty: 5 }, { id: 2, sku: 'B', qty: 6 }]
    const NEW = [{ id: 1, sku: 'A', qty: 50 }, { id: 2, sku: 'B', qty: 60 }]

    const mount = async (withRecord) => {
        const c = uname('c'); const L = uname('L'); const R = withRecord ? uname('R') : null
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        if (R) wildflower.query(R, { from: `/api/${R}` })
        wildflower.component(c, { state: { clicks: 0 }, inc() { this.clicks++ } })
        container.innerHTML = pageMarkup(c, L, R, OLD, 'Old title')
        wildflower.scan(container)
        await settle()
        respond(L, OLD)
        if (R) respond(R, { id: 7, title: 'Old title' })
        await settle()
        expect(qtys()).toEqual(['5', '6'])
        return { c, L, R }
    }

    // A later read reaches the page.
    const expectListLive = async (L, items) => {
        wildflower.getQuery(L).invalidate()
        await settle()
        respond(L, items)
        await settle()
        expect(qtys()).toEqual(items.map(r => String(r.qty)))
    }

    it('a morph with the same server markup right after mount (a LiveView joining) leaves the list live', async () => {
        const { c, L } = await mount(false)
        morph(host(), pageMarkup(c, L, null, OLD))
        await settle()
        await expectListLive(L, [{ id: 1, sku: 'A', qty: 7 }, { id: 2, sku: 'B', qty: 6 }])
    })

    it('a morph with new server rows leaves the list live, and a later read reaches the page', async () => {
        const { c, L } = await mount(false)
        morph(host(), pageMarkup(c, L, null, NEW))
        await settle()
        expect(qtys()).toEqual(['50', '60'])
        await expectListLive(L, [{ id: 1, sku: 'A', qty: 51 }, { id: 2, sku: 'B', qty: 60 }])
    })

    it('a record query in a morphed component keeps reading the record', async () => {
        const { c, L, R } = await mount(true)
        morph(host(), pageMarkup(c, L, R, OLD, 'Old title'))
        await settle()
        wildflower.getQuery(R).invalidate()
        await settle()
        respond(R, { id: 7, title: 'Renamed' })
        await settle()
        expect(container.querySelector('.title').textContent).toBe('Renamed')
    })

    it('a morphed component keeps its actions and gets its mount marker back, with one instance', async () => {
        const { c, L } = await mount(false)
        const el = host()
        el.querySelector('.inc').click()
        await settle(30)
        morph(el, pageMarkup(c, L, null, OLD, '', 1))
        await settle()
        expect(el.getAttribute('data-component-id')).toBeTruthy()
        wildflower.scan(container)
        await settle()
        expect(instancesOn(el)).toBe(1)
        el.querySelector('.inc').click()
        await settle(30)
        expect(el.querySelector('.clicks').textContent).toBe('2')
    })

    it('a list over component state, morphed with the server\'s rows, shows state again and keeps updating', async () => {
        const c = uname('c')
        wildflower.component(c, { state: { items: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] }, add() { this.items.push({ id: 3, name: 'three' }) } })
        const markup = (names) => `<div id="host" data-component="${c}" data-ssr="true"><button class="add" data-action="add">add</button>` +
            `<ul id="names" data-list="items" data-key="id"><template><li class="nm" data-bind="name"></li></template>${names.map(n => `<li class="nm" data-bind="name">${n}</li>`).join('')}</ul></div>`
        container.innerHTML = markup(['one', 'two'])
        wildflower.scan(container)
        await settle()
        const names = () => kids(container.querySelector('#names')).map(li => li.textContent)
        expect(names()).toEqual(['one', 'two'])
        // The server rendered the list from older data.
        morph(host(), markup(['one']))
        await settle()
        expect(names()).toEqual(['one', 'two'])
        host().querySelector('.add').click()
        await settle()
        expect(names()).toEqual(['one', 'two', 'three'])
    })

    it('a query list in a component that is not server-rendered, morphed, renders from its rows and takes later reads', async () => {
        const c = uname('c'); const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.component(c, { state: {} })
        const markup = (items) => `<div id="host" data-component="${c}"><table>${listMarkup(L, items)}</table></div>`
        container.innerHTML = markup([])
        wildflower.scan(container)
        await settle()
        respond(L, OLD)
        await settle()
        expect(qtys()).toEqual(['5', '6'])
        morph(host(), markup(NEW))
        await settle()
        expect(qtys()).toEqual(['5', '6'])
        await expectListLive(L, [{ id: 1, sku: 'A', qty: 8 }, { id: 2, sku: 'B', qty: 6 }])
    })

    it('components in the rows of a morphed list are destroyed with the rows, not left running', async () => {
        const c = uname('c'); const row = uname('row')
        const S = uname('S')
        wildflower.store(S, { state: { tick: 0 } })
        let destroyed = 0
        wildflower.component(row, { subscribe: [S], state: {}, destroy() { destroyed++ } })
        wildflower.component(c, { state: { items: [{ id: 1 }, { id: 2 }] } })
        const markup = () => `<div id="host" data-component="${c}"><ul id="rows" data-list="items" data-key="id">` +
            `<template><li data-component="${row}"><span class="t" data-bind="$${S}.tick"></span></li></template></ul></div>`
        container.innerHTML = markup()
        wildflower.scan(container)
        await settle()
        const before = wildflower.componentInstances.size
        for (let i = 0; i < 3; i++) {
            morph(host(), markup())
            await settle()
        }
        await settle(300)
        expect(wildflower.componentInstances.size).toBe(before)
        expect(destroyed).toBe(6)
        expect(kids(container.querySelector('#rows')).length).toBe(2)
    })

    it('a row that app code removes by hand from a rendered list is not treated as a morph', async () => {
        const c = uname('c')
        wildflower.component(c, { state: { items: [{ id: 1, n: 'a' }, { id: 2, n: 'b' }, { id: 3, n: 'c' }] } })
        container.innerHTML = `<div id="host" data-component="${c}"><ul id="rows" data-list="items" data-key="id"><template><li data-bind="n"></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        const ul = container.querySelector('#rows')
        const [first, second] = kids(ul)
        second.remove()
        await settle()
        expect(kids(ul).map(li => li.textContent)).toEqual(['a', 'c'])
        expect(kids(ul)[0]).toBe(first)
    })

    it('a second morph while the first one\'s catch-up read runs shows and keeps its own rows', async () => {
        const { c, L } = await mount(false)
        morph(host(), pageMarkup(c, L, null, NEW))
        await settle()
        expect(qtys()).toEqual(['50', '60'])
        const NEWER = [{ id: 1, sku: 'A', qty: 500 }, { id: 2, sku: 'B', qty: 600 }]
        morph(host(), pageMarkup(c, L, null, NEWER))
        await settle()
        expect(qtys()).toEqual(['500', '600'])
        expect(wildflower.getStore(L).rows.map(r => r.qty)).toEqual([500, 600])
    })

    it('a morph before the query\'s first read answers is adopted', async () => {
        const c = uname('c'); const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.component(c, { state: { clicks: 0 } })
        container.innerHTML = pageMarkup(c, L, null, OLD)
        wildflower.scan(container)
        await settle()
        // The first read is still out when the library morphs: the server's
        // newer render has one row fewer.
        morph(host(), pageMarkup(c, L, null, [{ id: 1, sku: 'A', qty: 50 }]))
        await settle()
        expect(qtys()).toEqual(['50'])
        expect(wildflower.getStore(L).rows.map(r => r.qty)).toEqual([50])
    })

    for (const templateLast of [false, true]) {
        it(`nested lists with component rows, morphed (template ${templateLast ? 'last' : 'first'} in the server markup), leave no component behind`, async () => {
            const c = uname('c'); const task = uname('task'); const S = uname('S')
            wildflower.store(S, { state: { tick: 0 } })
            const inits = new Set(); const destroys = []
            wildflower.component(task, {
                subscribe: [S], state: {},
                init() { inits.add(this.id) },
                destroy() { destroys.push(this.id) },
            })
            const groups = [{ id: 1, name: 'g1', tasks: [{ id: 11 }, { id: 12 }] }, { id: 2, name: 'g2', tasks: [{ id: 21 }, { id: 22 }] }]
            wildflower.component(c, { state: { groups } })
            const tpl = (inner) => `<template>${inner}</template>`
            const taskRow = `<li data-component="${task}"><span data-bind="$${S}.tick">0</span></li>`
            const groupRow = (g) => `<li><span data-bind="name">${g.name}</span><ul class="tasks" data-list="tasks" data-key="id">` +
                (templateLast ? '' : tpl(taskRow)) + g.tasks.map(() => taskRow).join('') + (templateLast ? tpl(taskRow) : '') + '</ul></li>'
            const outerTpl = tpl(`<li><span data-bind="name"></span><ul class="tasks" data-list="tasks" data-key="id">${tpl(taskRow)}</ul></li>`)
            const markup = (gs) => `<div id="host" data-component="${c}"><ul id="groups" data-list="groups" data-key="id">` +
                (templateLast ? '' : outerTpl) + gs.map(groupRow).join('') + (templateLast ? outerTpl : '') + '</ul></div>'
            container.innerHTML = `<div id="host" data-component="${c}"><ul id="groups" data-list="groups" data-key="id">${outerTpl}</ul></div>`
            wildflower.scan(container)
            await settle()
            const taskInstances = () => [...wildflower.componentInstances.values()].filter(i => i.name === task)
            expect(taskInstances().length).toBe(4)
            // The server's render drops a task the client still has.
            morph(host(), markup([groups[0], { ...groups[1], tasks: [{ id: 21 }] }]))
            await settle(300)
            const live = taskInstances()
            expect(live.every(i => i.element && i.element.isConnected)).toBe(true)
            expect(live.length).toBe(4)
            expect(destroys.every(id => inits.has(id))).toBe(true)
        })
    }

    it('an htmx 4 style reset after a whole-component swap with the same ids leaves the new list live', async () => {
        const { c, L } = await mount(false)
        // The server renders the component again; the swap inserts it, the
        // framework mounts it, then the settle resets attributes by id.
        const html = pageMarkup(c, L, null, NEW)
        const t = document.createElement('template')
        t.innerHTML = html
        const fresh = t.content.firstElementChild
        host().replaceWith(fresh)
        await settle(20)
        resetAttributesById(fresh, html)
        await settle()
        expect(qtys()).toEqual(['50', '60'])
        await expectListLive(L, [{ id: 1, sku: 'A', qty: 52 }, { id: 2, sku: 'B', qty: 60 }])
    })
})
