/**
 * A morph that changes only text (Datastar, idiomorph and the other morph
 * libraries set a kept text node's value in place): the rows of a
 * server-rendered query list take the server's new values as a new server
 * render, then a catch-up read; anything else the component shows goes back to
 * its state. The framework's own text updates are not taken for a morph. Text is
 * watched on a page with a server-rendered component or a data query, so each
 * test's page has one.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `ftm_${p}_${++seq}`
const kids = (el) => el ? [...el.children].filter(c => c.tagName !== 'TEMPLATE') : []

// A morph as the libraries do it: walk both trees by position, give each kept
// element exactly the server's attributes, set a kept text node's value, and
// add or drop trailing children.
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

describe.skipIf(!hasFeature('ssr'))('a morph that changes only text in a mounted component', () => {
    let wildflower
    let container
    let otherHost
    let realFetch
    let pending
    let sent

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        realFetch = window.fetch
        pending = []
        sent = 0
        window.fetch = (url) => { sent++; return new Promise(res => pending.push({ url: String(url), res })) }
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
        const server = uname('server')
        wildflower.component(server, { state: {} })
        const other = document.createElement('div')
        other.innerHTML = `<div data-component="${server}" data-ssr="true"></div>`
        container.before(other)
        wildflower.scan(other)
        otherHost = other
    })
    afterEach(() => {
        window.fetch = realFetch
        otherHost.remove()
        if (container && container.parentNode) container.parentNode.removeChild(container)
    })

    const respond = (name, data) => {
        const hit = pending.filter(p => p.url.includes(`/api/${name}`))
        pending = pending.filter(p => !p.url.includes(`/api/${name}`))
        for (const p of hit) p.res(new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } }))
        return hit.length
    }
    const host = () => container.querySelector('#host')

    it('a component binding whose text another library changed shows state again', async () => {
        const c = uname('c')
        wildflower.component(c, { state: { clicks: 0 }, inc() { this.clicks++ } })
        const markup = (n) => `<div id="host" data-component="${c}"><span id="clicks" data-bind="clicks">${n}</span><button id="inc" data-action="inc">+1</button></div>`
        container.innerHTML = markup('')
        wildflower.scan(container)
        await settle()
        container.querySelector('#inc').click()
        container.querySelector('#inc').click()
        await settle()
        expect(container.querySelector('#clicks').textContent).toBe('2')
        morph(host(), markup('0'))
        await settle()
        expect(container.querySelector('#clicks').textContent).toBe('2')
        container.querySelector('#inc').click()
        await settle()
        expect(container.querySelector('#clicks').textContent).toBe('3')
    })

    const listIt = hasFeature('lists') ? it : it.skip

    listIt('a row of a list whose text another library changed shows its item again', async () => {
        const c = uname('c')
        wildflower.component(c, { state: { items: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] } })
        container.innerHTML = `<div id="host" data-component="${c}"><ul id="lst" data-list="items" data-key="id"><template><li class="item" data-bind="name"></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        const lis = () => kids(container.querySelector('#lst')).map(li => li.textContent)
        expect(lis()).toEqual(['one', 'two'])
        container.querySelector('#lst li').firstChild.data = 'server one'
        await settle()
        expect(lis()).toEqual(['one', 'two'])
    })

    listIt('text another script keeps changing in a row, outside the row\'s bindings, leaves the list alone', async () => {
        const c = uname('c')
        wildflower.component(c, { state: { items: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] } })
        container.innerHTML = `<div id="host" data-component="${c}"><ul id="lst" data-list="items" data-key="id"><template><li class="item"><span data-bind="name"></span> <span class="ago">0</span></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        const first = kids(container.querySelector('#lst'))[0]
        const ago = first.querySelector('.ago').firstChild
        for (let i = 1; i <= 3; i++) {
            ago.data = i + 's ago'
            await settle(30)
        }
        expect(kids(container.querySelector('#lst'))[0], 'the row is the same node').toBe(first)
        expect(first.querySelector('.ago').textContent).toBe('3s ago')
    })

    const ssrIt = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? it : it.skip

    ssrIt('text another script keeps changing in a server-rendered query list\'s row, outside its bindings, sends no read', async () => {
        const c = uname('c'); const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'sku' })
        wildflower.component(c, { state: {} })
        const row = (r) => `<tr><td class="sku" data-bind="sku">${r.sku}</td><td class="ago">0</td></tr>`
        container.innerHTML = `<div id="host" data-component="${c}" data-ssr="true"><table><tbody id="lst" data-query="${L}"><template><tr><td class="sku" data-bind="sku"></td><td class="ago">0</td></tr></template>${row({ sku: 'A' })}${row({ sku: 'B' })}</tbody></table></div>`
        wildflower.scan(container)
        await settle()
        respond(L, [{ sku: 'A' }, { sku: 'B' }])
        await settle()
        const before = sent
        const ago = container.querySelector('#lst .ago').firstChild
        for (let i = 1; i <= 3; i++) {
            ago.data = i + 's ago'
            await settle(30)
        }
        await settle()
        expect(sent - before).toBe(0)
    })

    const ssrListIt = hasFeature('ssr') && hasFeature('lists') ? it : it.skip

    ssrListIt('a server-rendered list whose row root binds text and holds elements keeps its rows through its own updates', async () => {
        const c = uname('c')
        let comp
        wildflower.component(c, { state: { items: [{ id: 1, label: 'A' }, { id: 2, label: 'B' }] }, init() { comp = this } })
        const li = (r) => `<li data-seed='{"id":${r.id}}' data-bind="label">${r.label}<button class="x">x</button></li>`
        container.innerHTML = `<div id="host" data-component="${c}" data-ssr="true"><ul id="lst" data-list="items" data-key="id"><template><li data-bind="label"><button class="x">x</button></li></template>${li({ id: 1, label: 'A' })}${li({ id: 2, label: 'B' })}</ul></div>`
        wildflower.scan(container)
        await settle()
        const first = kids(container.querySelector('#lst'))[0]
        for (const label of ['A1', 'A2', 'A3']) {
            comp.items[0].label = label
            await settle(40)
        }
        await settle()
        expect(kids(container.querySelector('#lst'))[0], 'the row is the same node').toBe(first)
        expect(first.textContent).toContain('A3')
    })

    ssrIt('a morph of a server-rendered query list whose row root binds text and holds elements sends one catch-up read', async () => {
        const c = uname('c'); const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'label' })
        wildflower.component(c, { state: {} })
        const markup = (labels) => `<div id="host" data-component="${c}" data-ssr="true"><ul id="lst" data-query="${L}"><template><li data-bind="label"><button class="x">x</button></li></template>${labels.map(l => `<li data-bind="label">${l}<button class="x">x</button></li>`).join('')}</ul></div>`
        container.innerHTML = markup(['A', 'B'])
        wildflower.scan(container)
        await settle()
        respond(L, [{ label: 'A' }, { label: 'B' }])
        await settle()
        const before = sent
        morph(host(), markup(['A2', 'B']))
        await settle(400)
        expect(sent - before, 'one catch-up read').toBe(1)
        respond(L, [{ label: 'A2' }, { label: 'B' }])
        await settle(400)
        expect(sent - before, 'and nothing after it').toBe(1)
    })

    // Keyed by a field the row shows, as the server renders it.
    const rows = (items) => items.map(r => `<tr><td class="sku" data-bind="sku">${r.sku}</td><td class="qty" data-bind="qty" data-type="number">${r.qty}</td></tr>`).join('')
    const pageMarkup = (c, L, items) =>
        `<div id="host" data-component="${c}" data-ssr="true">` +
        `<table><tbody id="lst" data-query="${L}"><template><tr><td class="sku" data-bind="sku"></td><td class="qty" data-bind="qty" data-type="number"></td></tr></template>${rows(items)}</tbody></table></div>`
    const qtys = () => kids(container.querySelector('#lst')).map(tr => tr.querySelector('.qty').textContent)
    const OLD = [{ sku: 'A', qty: 5 }, { sku: 'B', qty: 6 }]
    const NEW = [{ sku: 'A', qty: 50 }, { sku: 'B', qty: 60 }]

    const mountQueryPage = async () => {
        const c = uname('c'); const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'sku' })
        wildflower.component(c, { state: {} })
        container.innerHTML = pageMarkup(c, L, OLD)
        wildflower.scan(container)
        await settle()
        respond(L, OLD)
        await settle()
        expect(qtys()).toEqual(['5', '6'])
        return { c, L }
    }

    ssrIt('the rows of a server-rendered query list whose text another library changed are adopted, then one catch-up read', async () => {
        const { c, L } = await mountQueryPage()
        const before = sent
        const first = kids(container.querySelector('#lst'))[0]
        morph(host(), pageMarkup(c, L, NEW))
        await settle()
        expect(qtys()).toEqual(['50', '60'])
        expect(wildflower.getQuery(L).rows.map(r => r.qty)).toEqual([50, 60])
        expect(kids(container.querySelector('#lst'))[0], 'the server rows are kept as the same nodes').toBe(first)
        expect(sent - before, 'one catch-up read').toBe(1)
        respond(L, [{ id: 1, sku: 'A', qty: 51 }, { id: 2, sku: 'B', qty: 60 }])
        await settle()
        expect(qtys()).toEqual(['51', '60'])
        wildflower.getQuery(L).invalidate()
        await settle()
        respond(L, [{ id: 1, sku: 'A', qty: 7 }, { id: 2, sku: 'B', qty: 60 }])
        await settle()
        expect(qtys()).toEqual(['7', '60'])
    })

    ssrIt('the framework\'s own updates to those rows send no read and keep the rows', async () => {
        const { L } = await mountQueryPage()
        const before = sent
        const first = kids(container.querySelector('#lst'))[0]
        wildflower.getQuery(L).invalidate()
        await settle()
        expect(sent - before).toBe(1)
        respond(L, [{ id: 1, sku: 'A', qty: 8 }, { id: 2, sku: 'B', qty: 9 }])
        await settle()
        expect(qtys()).toEqual(['8', '9'])
        await settle()
        expect(sent - before, 'no read after the framework wrote the rows').toBe(1)
        expect(kids(container.querySelector('#lst'))[0]).toBe(first)
    })
})
