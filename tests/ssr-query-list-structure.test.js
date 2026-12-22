/**
 * The list structure warnings (WF-807, WF-808, WF-809) for a server-rendered
 * data-query list, as for a data-list: development builds name the markup
 * that the parse cannot read as the rows it shows.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `sqls_${p}_${++seq}`

describe.skipIf(isMinifiedBuild() || !hasFeature('ssr') || !hasFeature('query'))('list structure warnings for a server-rendered data-query list', () => {
    let wildflower, container, realFetch, realWarn, lines

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        realFetch = window.fetch
        window.fetch = () => new Promise(() => {})
        lines = []
        realWarn = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => {
        console.warn = realWarn
        window.fetch = realFetch
        container.remove()
    })

    const mount = async (inner) => {
        const c = uname('c')
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}" data-ssr="true">${inner}</div>`
        wildflower.scan(container)
        await settle()
    }
    const hits = (code) => lines.filter(l => l.includes(code) && !l.includes('Docs:'))

    it('WF-808: data-query on a <table>', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(`<table data-query="${L}"><template><tr><td data-bind="sku"></td></tr></template>` +
            `<tr data-seed='{"id":1}'><td data-bind="sku">AX</td></tr><tr data-seed='{"id":2}'><td data-bind="sku">BX</td></tr></table>`)
        expect(hits('WF-808').length).toBe(1)
        expect(lines.join('\n')).toContain(`data-query="${L}" is on a <table>`)
        expect(lines.join('\n')).toContain('<tbody data-query=')
    })

    it('WF-809: a row\'s own element binds and holds other elements', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(`<ul data-query="${L}"><template><li data-bind="name"></li></template>` +
            `<li data-seed='{"id":1}' data-bind="name">Milk<button>x</button></li></ul>`)
        expect(hits('WF-809').length).toBe(1)
        expect(lines.join('\n')).toContain(`a server row of data-query="${L}"`)
    })

    it('WF-807: a row with none of the template\'s bindings', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(`<ul data-query="${L}"><template><li data-bind="name"></li></template>` +
            `<li data-seed='{"id":1}' data-bind="name">Milk</li><li class="empty">No orders yet</li></ul>`)
        expect(hits('WF-807').length).toBe(1)
        expect(lines.join('\n')).toContain(`a server row of data-query="${L}"`)
        expect(lines.join('\n')).toContain(`$${L}.rows.length`)
    })

    it('quiet for a well-formed query list', async () => {
        const L = uname('L')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        await mount(`<table><tbody data-query="${L}"><template><tr><td data-bind="sku"></td></tr></template>` +
            `<tr data-seed='{"id":1}'><td data-bind="sku">AX</td></tr></tbody></table>`)
        expect(hits('WF-807').length + hits('WF-808').length + hits('WF-809').length).toBe(0)
    })
})
