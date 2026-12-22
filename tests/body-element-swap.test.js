/**
 * A library that replaces the <body> element itself, as Turbo Drive and
 * Livewire's wire:navigate do on every visit, with the framework loaded after
 * the body existed (a deferred script, or one at the end of the body; these
 * tests load it that way too). A component in the new body mounts, and on a
 * copy of an earlier body put back, as Turbo puts back its snapshot on Back,
 * the components mount again and their query lists show what the query reads.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `bes_${p}_${++seq}`

function swapBody(next) {
    document.documentElement.replaceChild(next, document.body)
}
function newBody(html) {
    const body = document.createElement('body')
    body.innerHTML = html
    return body
}

describe('a new <body> element', () => {
    let wildflower
    let original

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        original = document.body
    })

    afterEach(() => {
        if (document.body !== original) swapBody(original)
    })

    it('a component in a body that replaced the first one mounts', async () => {
        const c = uname('c')
        wildflower.component(c, { state: { label: 'mounted' }, rename() { this.label = 'clicked' } })
        swapBody(newBody(`<div id="${c}" data-component="${c}"><span data-bind="label"></span><button data-action="rename">go</button></div>`))
        await settle()
        const root = document.getElementById(c)
        expect(root.dataset.componentId, 'mounted').toBeTruthy()
        expect(root.querySelector('span').textContent).toBe('mounted')
        root.querySelector('button').click()
        await settle(50)
        expect(root.querySelector('span').textContent).toBe('clicked')
    })

    it('a component in a third body mounts too', async () => {
        const c = uname('c')
        wildflower.component(c, { state: { label: 'third' } })
        swapBody(newBody('<p>second</p>'))
        await settle(50)
        swapBody(newBody(`<div id="${c}" data-component="${c}"><span data-bind="label"></span></div>`))
        await settle()
        expect(document.getElementById(c).querySelector('span').textContent).toBe('third')
    })
})

const queryDescribe = hasFeature('query') && hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip

queryDescribe('a copy of an earlier body put back', () => {
    let wildflower
    let original
    let realFetch
    let rows
    let container

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        original = document.body
        realFetch = window.fetch
        rows = [{ sku: 'AX-100', stock: 45 }]
        window.fetch = async () => new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } })
        container = document.createElement('div')
        original.appendChild(container)
    })

    afterEach(() => {
        window.fetch = realFetch
        if (document.body !== original) swapBody(original)
        container.remove()
    })

    it('mounts its components again, and a read reaches the query list on it', async () => {
        const q = uname('q')
        const c = uname('c')
        wildflower.query(q, { from: '/api/stock', key: 'sku' })
        wildflower.component(c, {})
        container.innerHTML = `<div id="${c}" data-component="${c}" data-ssr="true"><table><tbody data-query="${q}"><template><tr><td data-bind="sku"></td><td data-bind="stock" data-type="number"></td></tr></template><tr><td data-bind="sku">AX-100</td><td data-bind="stock" data-type="number">45</td></tr></tbody></table></div>`
        await settle()
        const firstId = document.getElementById(c).dataset.componentId
        expect(firstId, 'mounted on the first body').toBeTruthy()

        // A visit: the page is saved as a copy and a new body replaces it.
        const snapshot = document.body.cloneNode(true)
        swapBody(newBody('<p>another page</p>'))
        await settle()
        // Back: the copy is put back.
        swapBody(snapshot)
        await settle()

        const root = document.getElementById(c)
        expect(root.dataset.componentId, 'mounted again').toBeTruthy()
        expect(root.dataset.componentId, 'a new instance').not.toBe(firstId)

        rows = [{ sku: 'AX-100', stock: 7 }]
        await wildflower.getQuery(q).invalidate()
        await settle()
        expect(root.querySelectorAll('tbody > tr').length).toBe(1)
        expect(root.querySelector('tbody > tr > td:last-child').textContent).toBe('7')
    })
})
