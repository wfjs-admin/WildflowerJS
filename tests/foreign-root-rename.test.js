/**
 * A library that morphs one page into the next keeps the same root element and
 * gives it the next page's attributes (Blazor's enhanced navigation does this
 * on every link): the element that held one component now names another. The
 * first component is destroyed, the second mounts on the element as it is now,
 * and a server-rendered one starts from the server's values. A root that loses
 * its component name is destroyed; an element that gains one mounts.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `frr_${p}_${++seq}`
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

describe('a mounted root given another component\'s name', () => {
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
    const root = () => container.querySelector('#page')
    const instancesOn = (el) => [...wildflower.componentInstances.values()].filter(i => i.element === el)

    // Two pages with the same root element, as a navigation morph sees them.
    const two = () => {
        const log = []
        const A = uname('inventory'); const B = uname('orders')
        wildflower.component(A, {
            state: { note: 'first' },
            init() { log.push('A init') },
            destroy() { log.push('A destroy') },
        })
        wildflower.component(B, {
            state: { open: 3 },
            init() { log.push('B init') },
            destroy() { log.push('B destroy') },
            inc() { this.open++ },
        })
        const pageA = `<div id="page" data-component="${A}"><span id="out" data-bind="note"></span></div>`
        const pageB = `<div id="page" data-component="${B}"><span id="out" data-bind="open" data-type="number"></span><button id="inc" data-action="inc">+1</button></div>`
        return { log, A, B, pageA, pageB }
    }

    it('a morph that gives the root another component\'s name destroys the first and mounts the second', async () => {
        const { log, B, pageA, pageB } = two()
        container.innerHTML = pageA
        wildflower.scan(container)
        await settle()
        expect(container.querySelector('#out').textContent).toBe('first')

        morph(root(), pageB)
        await settle()
        expect(log).toEqual(['A init', 'A destroy', 'B init'])
        const now = instancesOn(root())
        expect(now.length).toBe(1)
        expect(now[0].name).toBe(B)
        expect(root().getAttribute('data-component-id')).toBe(now[0].id)
        expect(container.querySelector('#out').textContent).toBe('3')
        container.querySelector('#inc').click()
        await settle()
        expect(container.querySelector('#out').textContent).toBe('4')
    })

    it('a morph back to the first page mounts the first component again', async () => {
        const { log, pageA, pageB } = two()
        container.innerHTML = pageA
        wildflower.scan(container)
        await settle()
        morph(root(), pageB)
        await settle()
        morph(root(), pageA)
        await settle()
        expect(log).toEqual(['A init', 'A destroy', 'B init', 'B destroy', 'A init'])
        expect(instancesOn(root()).length).toBe(1)
        expect(container.querySelector('#out').textContent).toBe('first')
    })

    it('a root whose component name is removed is destroyed', async () => {
        const { log, pageA } = two()
        container.innerHTML = pageA
        wildflower.scan(container)
        await settle()
        morph(root(), '<div id="page"><span id="out">plain</span></div>')
        await settle()
        expect(log).toEqual(['A init', 'A destroy'])
        expect(instancesOn(root()).length).toBe(0)
        expect(root().hasAttribute('data-component-id')).toBe(false)
    })

    it('an element given a component name mounts', async () => {
        const { log, pageA } = two()
        container.innerHTML = '<div id="page"><span id="out">plain</span></div>'
        await settle()
        morph(root(), pageA)
        await settle()
        expect(log).toEqual(['A init'])
        expect(container.querySelector('#out').textContent).toBe('first')
    })

    const ssrIt = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? it : it.skip

    ssrIt('a server-rendered page morphed into the next: the new component adopts the server\'s values and its query list', async () => {
        const A = uname('inventory'); const B = uname('orders'); const L = uname('L')
        const log = []
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.component(A, { state: { note: '' }, destroy() { log.push('A destroy') } })
        wildflower.component(B, { state: { open: 0 }, inc() { this.open++ } })
        const rows = (items) => items.map(r => `<tr data-seed='{"id":${r.id}}'><td class="qty" data-bind="qty" data-type="number">${r.qty}</td></tr>`).join('')
        const pageA = `<div id="page" data-component="${A}" data-ssr="true"><span id="out" data-bind="note">server note</span></div>`
        const pageB = `<div id="page" data-component="${B}" data-ssr="true"><span id="out" data-bind="open" data-type="number">7</span><button id="inc" data-action="inc">+1</button>` +
            `<table><tbody id="lst" data-query="${L}"><template><tr><td class="qty" data-bind="qty" data-type="number"></td></tr></template>${rows([{ id: 1, qty: 5 }, { id: 2, qty: 6 }])}</tbody></table></div>`
        container.innerHTML = pageA
        wildflower.scan(container)
        await settle()
        expect(container.querySelector('#out').textContent).toBe('server note')

        morph(root(), pageB)
        await settle()
        expect(log).toEqual(['A destroy'])
        expect(container.querySelector('#out').textContent).toBe('7')
        container.querySelector('#inc').click()
        await settle()
        expect(container.querySelector('#out').textContent).toBe('8')
        // The server's rows are the query's; its catch-up read is out.
        expect(wildflower.getQuery(L).rows.map(r => r.qty)).toEqual([5, 6])
        expect(respond(L, [{ id: 1, qty: 9 }, { id: 2, qty: 6 }])).toBe(1)
        await settle()
        expect(kids(container.querySelector('#lst')).map(tr => tr.textContent)).toEqual(['9', '6'])
    })
})
