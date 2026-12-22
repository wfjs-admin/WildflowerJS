/**
 * The structure of a server-rendered list. A script, style, template,
 * noscript, link, or meta child of a list is not a row; every other element
 * child is. Development builds warn when a server row holds none of the
 * template's bindings, as a "No items" message inside the list does (WF-807),
 * when a list on a <table> has rows the HTML parser moved into a <tbody>
 * (WF-808), and when a row's own element has a data-bind and holds other
 * elements, which the binding replaces, as it does on the client (WF-809).
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const describeIfQuery = hasFeature('ssr') && hasFeature('query') ? describe : describe.skip
const describeIfDevSSR = hasFeature('ssr') && !isMinifiedBuild() ? describe : describe.skip
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
let seq = 0
const uname = (p) => `ssr-ls-${p}-${++seq}`

let wildflower
let container

const setup = () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })
}

const adopt = async (name, def, inner) => {
    wildflower.component(name, def)
    container.innerHTML = `<div data-component="${name}" data-ssr="true">${inner}</div>`
    wildflower.scan(container)
    await settle()
    return wildflower.getComponentsByType(name)[0]
}

const names = () => [...container.querySelectorAll('li.r')].map(li => li.textContent)

describeIfSSR('SSR list: children that are not rows', () => {
    setup()

    const LIST = `
        <ul data-list="items">
            <template><li class="r" data-bind="name"></li></template>
            <script type="application/ld+json">{"@type":"ItemList"}</script>
            <style>.r { color: inherit }</style>
            <noscript>Enable JavaScript</noscript>
            <li class="r" data-bind="name">Alpha</li>
            <link rel="prefetch" href="/next">
            <meta itemprop="numberOfItems" content="2">
            <li class="r" data-bind="name">Beta</li>
        </ul>`

    it('a script, style, noscript, link, or meta child is not a row', async () => {
        const inst = await adopt(uname('skip'), { state: { items: [] } }, LIST)
        expect(plain(inst.state.items)).toEqual([{ name: 'Alpha' }, { name: 'Beta' }])
        expect(container.querySelector('script[type="application/ld+json"]')).not.toBeNull()
    })

    it('each row stays bound to its own item', async () => {
        const inst = await adopt(uname('bound'), { state: { items: [] } }, LIST)
        inst.state.items[1].name = 'Bravo'
        await settle()
        expect(names()).toEqual(['Alpha', 'Bravo'])
        inst.state.items.push({ name: 'Gamma' })
        await settle()
        expect(names()).toEqual(['Alpha', 'Bravo', 'Gamma'])
    })
})

describeIfQuery('SSR list: a data-query child that is not a row', () => {
    setup()
    let origFetch
    beforeEach(() => { origFetch = window.fetch; window.fetch = () => new Promise(() => {}) })
    afterEach(() => { window.fetch = origFetch })

    it('a script child of a data-query is not a row', async () => {
        const q = uname('q')
        wildflower.query(q, { from: '/api/items' })
        await adopt(uname('qskip'), { state: {} }, `
            <ul data-query="${q}"><template><li class="r" data-bind="name"></li></template>
              <script type="application/ld+json">{"@type":"ItemList"}</script>
              <li class="r" data-bind="name">Alpha</li><li class="r" data-bind="name">Beta</li></ul>`)
        expect(plain(wildflower.getQuery(q).rows)).toEqual([{ name: 'Alpha' }, { name: 'Beta' }])
    })
})

describeIfDevSSR('WF-807, WF-808, and WF-809: list structure warnings', () => {
    setup()
    let lines, origWarn
    beforeEach(() => {
        lines = []
        origWarn = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
    })
    afterEach(() => { console.warn = origWarn })
    const hits = (code) => lines.filter(l => l.includes(code) && !l.includes('Docs:'))

    it('WF-807: a "No items" message inside the list', async () => {
        await adopt(uname('empty'), { state: { items: [] } }, `
            <ul data-list="items"><template><li data-bind="name"></li></template>
              <li class="empty">No items yet</li></ul>`)
        expect(hits('WF-807').length).toBe(1)
        expect(hits('WF-807')[0]).toContain('items')
    })

    it('WF-807 is quiet for bound rows and for a row with only a data-seed', async () => {
        await adopt(uname('quiet'), { state: { items: [] } }, `
            <ul data-list="items"><template><li data-bind="name"></li></template>
              <li data-bind="name">Alpha</li><li data-seed='{"id":2}'>Beta</li></ul>`)
        expect(hits('WF-807').length).toBe(0)
    })

    it('WF-808: data-list on a <table> whose rows the parser put in a <tbody>', async () => {
        await adopt(uname('table'), { state: { rows: [] } }, `
            <table data-list="rows"><template><tr><td data-bind="name"></td></tr></template>
              <tr><td data-bind="name">A</td></tr><tr><td data-bind="name">B</td></tr></table>`)
        expect(hits('WF-808').length).toBe(1)
        expect(lines.join('\n')).toContain('tbody')
    })

    it('WF-809: a bound row root that holds other elements', async () => {
        await adopt(uname('rootbind'), { state: { items: [] } }, `
            <ul data-list="items"><template><li data-bind="name"><button>x</button></li></template>
              <li data-bind="name">Milk<button>x</button></li><li data-bind="name">Eggs<button>x</button></li></ul>`)
        expect(hits('WF-809').length).toBe(1)
        expect(hits('WF-809')[0]).toContain('button')
        expect(lines.join('\n')).toContain('<span data-bind="name">')
    })

    it('WF-809 is quiet for a bound child and for a bound leaf row root', async () => {
        await adopt(uname('rootok'), { state: { a: [], b: [] } }, `
            <ul data-list="a"><template><li><span data-bind="name"></span><button>x</button></li></template>
              <li><span data-bind="name">Milk</span><button>x</button></li></ul>
            <ul data-list="b"><template><li data-bind="name"></li></template><li data-bind="name">Tea</li></ul>`)
        expect(hits('WF-809').length).toBe(0)
    })

    it('WF-808 is quiet for a table whose items are each a <tbody>', async () => {
        const inst = await adopt(uname('tbodyitems'), { state: { rows: [] } }, `
            <table data-list="rows">
              <template><tbody><tr><td data-bind="name"></td></tr><tr><td data-bind="note"></td></tr></tbody></template>
              <tbody><tr><td data-bind="name">A</td></tr><tr><td data-bind="note">a</td></tr></tbody>
              <tbody><tr><td data-bind="name">B</td></tr><tr><td data-bind="note">b</td></tr></tbody>
            </table>`)
        expect(hits('WF-808').length).toBe(0)
        expect(plain(inst.state.rows)).toEqual([{ name: 'A', note: 'a' }, { name: 'B', note: 'b' }])
    })

    it('WF-808 is quiet for data-list on the <tbody>', async () => {
        const inst = await adopt(uname('tbody'), { state: { rows: [] } }, `
            <table><tbody data-list="rows"><template><tr><td data-bind="name"></td></tr></template>
              <tr><td data-bind="name">A</td></tr><tr><td data-bind="name">B</td></tr></tbody></table>`)
        expect(hits('WF-808').length).toBe(0)
        expect(plain(inst.state.rows)).toEqual([{ name: 'A' }, { name: 'B' }])
    })
})
