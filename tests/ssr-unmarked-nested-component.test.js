/**
 * Each component adopts its own server-rendered content: a component inside a
 * data-ssr="true" component, with no data-ssr of its own, starts from its
 * declared state, so markup text is a default its state replaces. When the
 * text or the rows such a component showed at load are gone once the page has
 * settled, a development build says so and names the attribute (WF-810).
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const describeIfDevSSR = hasFeature('ssr') && !isMinifiedBuild() ? describe : describe.skip
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
const SETTLED = 1800
let seq = 0
const uname = (p) => `ssr-un-${p}-${++seq}`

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

// A server-rendered page component around one child component.
const page = (child, inner, { attr = '', def = {}, around = (html) => html } = {}) => {
    const outer = uname('page')
    wildflower.component(child, def)
    wildflower.component(outer, { state: { title: '' } })
    container.innerHTML = `<div data-component="${outer}" data-ssr="true"><h1 data-bind="title">Server title</h1>` +
        around(`<div class="child" data-component="${child}" ${attr}>${inner}</div>`) + '</div>'
    wildflower.scan(container)
}

const ROWS = '<ul data-list="items"><template><li data-bind="name"></li></template>' +
    '<li data-bind="name">Alpha</li><li data-bind="name">Beta</li></ul>'
const texts = (sel) => [...container.querySelectorAll(sel)].map(el => el.textContent)

describeIfSSR('a component inside a server-rendered one', () => {
    setup()

    it('with data-ssr="true" of its own, adopts its text and rows', async () => {
        page(uname('own'), `<b data-bind="name">Server name</b>${ROWS}`,
            { attr: 'data-ssr="true"', def: { state: { name: '', items: [] } } })
        await settle()
        expect(texts('.child b')).toEqual(['Server name'])
        expect(texts('.child li')).toEqual(['Alpha', 'Beta'])
    })

    it('without one, starts from its declared state', async () => {
        page(uname('default'), `<b data-bind="count">0</b>${ROWS}`,
            { def: { state: { count: 5, items: [{ name: 'Client' }] } } })
        await settle()
        expect(texts('.child b')).toEqual(['5'])
        expect(texts('.child li')).toEqual(['Client'])
        expect(texts('h1')).toEqual(['Server title'])
    })
})

describeIfDevSSR('WF-810: a nested component loses server content for want of data-ssr', () => {
    setup()
    let lines, origWarn
    beforeEach(() => {
        lines = []
        origWarn = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
    })
    afterEach(() => { console.warn = origWarn })
    const hits = () => lines.filter(l => l.includes('WF-810') && !l.includes('Docs:'))

    it('names the component and the text it lost', async () => {
        const c = uname('text')
        page(c, '<b data-bind="name">Server name</b>', { def: { state: { name: '' } } })
        await settle(SETTLED)
        expect(texts('.child b')).toEqual([''])
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain(c)
        expect(hits()[0]).toContain('Server name')
        expect(lines.join('\n')).toContain('data-ssr="true"')
    })

    it('names the list whose rows it lost', async () => {
        page(uname('rows'), ROWS, { def: { state: { items: [] } } })
        await settle(SETTLED)
        expect(texts('.child li')).toEqual([])
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain('data-list="items"')
    })

    it('speaks once per component name', async () => {
        const c = uname('many')
        page(c, '<b data-bind="name">One</b>', {
            def: { state: { name: '' } },
            around: (html) => html + html
        })
        await settle(SETTLED)
        expect(hits().length).toBe(1)
    })

    it('hears a component registered after the page was scanned', async () => {
        const c = uname('late'), outer = uname('page')
        container.innerHTML = `<div data-component="${outer}" data-ssr="true">
            <div class="child" data-component="${c}"><b data-bind="name">Server name</b></div></div>`
        wildflower.scan(container)
        wildflower.component(outer, { state: {} })
        wildflower.component(c, { state: { name: '' } })
        await settle(SETTLED)
        expect(texts('.child b')).toEqual([''])
        expect(hits().length).toBe(1)
    })

    it('is quiet for a default its state replaces, and for a placeholder filled in later', async () => {
        page(uname('default'), '<b data-bind="count">0</b><i data-bind="user">Loading…</i>', {
            def: { state: { count: 5, user: '' }, init() { setTimeout(() => { this.user = 'Ada' }, 300) } }
        })
        await settle(SETTLED)
        expect(texts('.child b, .child i')).toEqual(['5', 'Ada'])
        expect(hits()).toEqual([])
    })

    it('is quiet with data-ssr="true" or data-ssr="false" on the component', async () => {
        page(uname('true'), `<b data-bind="name">Server name</b>${ROWS}`,
            { attr: 'data-ssr="true"', def: { state: { name: '', items: [] } } })
        page(uname('false'), `<b data-bind="name">Server name</b>${ROWS}`,
            { attr: 'data-ssr="false"', def: { state: { name: '', items: [] } } })
        await settle(SETTLED)
        expect(hits()).toEqual([])
    })

    it('is quiet for a component outside server-rendered markup', async () => {
        const c = uname('client')
        wildflower.component(c, { state: { name: '', items: [] } })
        container.innerHTML = `<div class="child" data-component="${c}"><b data-bind="name">Text</b>${ROWS}</div>`
        wildflower.scan(container)
        await settle(SETTLED)
        expect(hits()).toEqual([])
    })

    it('is quiet for a component the client puts in after the page is live', async () => {
        const c = uname('added')
        page(uname('first'), '<b data-bind="n">1</b>', { def: { state: { n: 1 } } })
        await settle()
        wildflower.component(c, { state: { name: '' } })
        const el = document.createElement('div')
        el.setAttribute('data-component', c)
        el.innerHTML = '<b data-bind="name">Text</b>'
        container.firstElementChild.appendChild(el)
        wildflower.scan(container)
        await settle(SETTLED)
        expect(hits()).toEqual([])
    })

    it('is quiet for text the component took away on purpose, or a component that has gone', async () => {
        page(uname('gone'), '<b data-bind="name">Server name</b>', { def: { state: { name: '' } } })
        await settle()
        container.querySelector('.child').remove()
        await settle(SETTLED)
        expect(hits()).toEqual([])
    })

    it('reports its own content only, not a component\'s inside it', async () => {
        const inner = uname('inner'), c = uname('mid')
        wildflower.component(inner, { state: { name: '' } })
        page(c, `<div data-component="${inner}" data-ssr="true"><b data-bind="name">Server name</b></div>`, { def: { state: { name: '' } } })
        await settle(SETTLED)
        expect(texts('.child b')).toEqual(['Server name'])
        expect(hits()).toEqual([])
    })
})
