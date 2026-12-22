/**
 * A morph that lays the same server markup over a mounted component. A list's
 * renderer takes the list's <template> out of the DOM, and the server's markup
 * carries it, so a matching morph (idiomorph, or Alpine's with keyed rows, as
 * Livewire uses it) inserts the template in front of the rows and leaves the
 * rows as they are. The list keeps its rows, sends no read, and keeps working;
 * a morph that changes the rows still takes the list back.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? describe : describe.skip

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `fmu_${p}_${++seq}`
const kids = (el) => el ? [...el.children].filter(c => c.tagName !== 'TEMPLATE') : []

// A morph that matches children by tag, as idiomorph does: a kept element gets
// exactly the server's attributes and text; a server child with no match at
// the current place is inserted there; children left over are removed.
function morph(from, toHtml) {
    const t = document.createElement('template')
    t.innerHTML = toHtml
    syncElement(from, t.content.firstElementChild)
}
function syncElement(from, to) {
    for (const a of [...from.attributes]) if (!to.hasAttribute(a.name)) from.removeAttribute(a.name)
    for (const a of [...to.attributes]) if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value)
    if (from.tagName === 'TEMPLATE') return
    let cur = from.firstChild
    for (const tn of [...to.childNodes]) {
        if (cur && cur.nodeType === 3 && tn.nodeType === 3) {
            if (cur.data !== tn.data) cur.data = tn.data
            cur = cur.nextSibling
        } else if (cur && cur.nodeType === 1 && tn.nodeType === 1 && cur.tagName === tn.tagName) {
            syncElement(cur, tn)
            cur = cur.nextSibling
        } else {
            from.insertBefore(tn.cloneNode(true), cur)
        }
    }
    while (cur) { const next = cur.nextSibling; cur.remove(); cur = next }
}

describeIf('a morph with the same server markup leaves a mounted list as it is', () => {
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
    const reads = (name) => pending.filter(p => p.url.includes(`/api/${name}`)).length

    const rows = (items) => items.map(r => `<tr><td class="sku" data-bind="sku">${r.sku}</td><td class="qty" data-bind="qty" data-type="number">${r.qty}</td></tr>`).join('')
    const queryPage = (c, L, items) =>
        `<div id="host" data-component="${c}" data-ssr="true"><table><tbody id="lst" data-query="${L}">` +
        `<template><tr><td class="sku" data-bind="sku"></td><td class="qty" data-bind="qty" data-type="number"></td></tr></template>${rows(items)}</tbody></table></div>`
    const qtys = () => kids(container.querySelector('#lst')).map(tr => tr.querySelector('.qty').textContent)
    const host = () => container.querySelector('#host')

    const OLD = [{ id: 1, sku: 'A', qty: 5 }, { id: 2, sku: 'B', qty: 6 }]

    const mountQuery = async () => {
        const c = uname('c'); const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.component(c, { state: {} })
        container.innerHTML = queryPage(c, L, OLD)
        wildflower.scan(container)
        await settle()
        respond(L, OLD)
        await settle()
        expect(qtys()).toEqual(['5', '6'])
        return { c, L }
    }

    it('a query list sends no read for a morph that changes nothing, twice, and keeps its rows', async () => {
        const { c, L } = await mountQuery()
        const before = kids(container.querySelector('#lst'))
        for (let i = 0; i < 2; i++) {
            morph(host(), queryPage(c, L, OLD))
            await settle()
            expect(reads(L)).toBe(0)
        }
        expect(kids(container.querySelector('#lst'))).toEqual(before)
        expect(container.querySelectorAll('#lst > template').length).toBe(0)
        wildflower.getQuery(L).invalidate()
        await settle()
        respond(L, [{ id: 1, sku: 'A', qty: 9 }, { id: 2, sku: 'B', qty: 6 }])
        await settle()
        expect(qtys()).toEqual(['9', '6'])
    })

    it('a query list morphed with changed text shows the server\'s rows and stays live', async () => {
        const { c, L } = await mountQuery()
        morph(host(), queryPage(c, L, [{ id: 1, sku: 'A', qty: 50 }, { id: 2, sku: 'B', qty: 6 }]))
        await settle()
        expect(qtys()).toEqual(['50', '6'])
        respond(L, [{ id: 1, sku: 'A', qty: 50 }, { id: 2, sku: 'B', qty: 6 }])
        await settle()
        wildflower.getQuery(L).invalidate()
        await settle()
        respond(L, [{ id: 1, sku: 'A', qty: 51 }, { id: 2, sku: 'B', qty: 6 }])
        await settle()
        expect(qtys()).toEqual(['51', '6'])
    })

    it('a query list morphed with an added row shows it and stays live', async () => {
        const { c, L } = await mountQuery()
        const three = [...OLD, { id: 3, sku: 'C', qty: 7 }]
        morph(host(), queryPage(c, L, three))
        await settle()
        expect(qtys()).toEqual(['5', '6', '7'])
        respond(L, three)
        await settle()
        wildflower.getQuery(L).invalidate()
        await settle()
        respond(L, [{ id: 1, sku: 'A', qty: 8 }, { id: 2, sku: 'B', qty: 6 }, { id: 3, sku: 'C', qty: 7 }])
        await settle()
        expect(qtys()).toEqual(['8', '6', '7'])
    })

    it('a list over component state keeps its rows, their components, and typed text through a morph that changes nothing', async () => {
        const c = uname('c'); const row = uname('row')
        let inits = 0; let destroys = 0
        wildflower.component(row, { state: {}, init() { inits++ }, destroy() { destroys++ } })
        wildflower.component(c, {
            state: { items: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }] },
            add() { const id = this.items.length + 1; this.items.push({ id, name: ['one', 'two', 'three', 'four'][id - 1] }) },
        })
        const li = (n) => `<li><span class="nm" data-bind="name">${n}</span><input class="in"><b data-component="${row}"></b></li>`
        const markup = (names) => `<div id="host" data-component="${c}" data-ssr="true"><button class="add" data-action="add">add</button>` +
            `<ul id="names" data-list="items" data-key="id"><template>${li('')}</template>${names.map(li).join('')}</ul></div>`
        container.innerHTML = markup(['one', 'two'])
        wildflower.scan(container)
        await settle()
        host().querySelector('.add').click()
        await settle()
        const ul = container.querySelector('#names')
        const names = () => kids(ul).map(el => el.querySelector('.nm').textContent)
        expect(names()).toEqual(['one', 'two', 'three'])
        const before = kids(ul)
        before[1].querySelector('.in').value = 'typed'
        const counts = [inits, destroys]
        morph(host(), markup(['one', 'two', 'three']))
        await settle()
        expect(kids(ul)).toEqual(before)
        expect(kids(ul)[1].querySelector('.in').value).toBe('typed')
        expect([inits, destroys]).toEqual(counts)
        expect(ul.querySelectorAll(':scope > template').length).toBe(0)
        host().querySelector('.add').click()
        await settle()
        expect(names()).toEqual(['one', 'two', 'three', 'four'])
    })
})
