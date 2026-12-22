/**
 * Server-rendered list rows whose bindings read a store that registers after
 * the scan keep their server state until the store arrives, as bindings
 * outside a list do (ssr-late-store-bindings.test.js): text, HTML, an
 * attribute, a class, a style, data-show and data-render in the row. A
 * binding that names the missing store is not painted, an expression that
 * also reads the row's own fields included, so nothing empties, hides, or is
 * removed for want of the store. The row's own bindings follow the row.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('SSR list rows over a store that registers late', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const cells = (s, server) => {
        const [cur, html, title, cls, color, shown, rendered] = server
        return `<b class="n" data-bind="name">${server.name || ''}</b>` +
            `<span class="cur" data-bind="$${s}.cur">${cur}</span>` +
            `<span class="expr" data-bind="name + ' ' + $${s}.cur">${server.name || ''} ${cur}</span>` +
            `<span class="html" data-bind-html="$${s}.html">${html}</span>` +
            `<a class="attr" ${title ? `title="${title}"` : ''} data-bind-attr="{ title: $${s}.cur }">a</a>` +
            `<i class="cls${cls ? ' on' : ''}" data-bind-class="{ on: $${s}.admin }">c</i>` +
            `<u class="sty" ${color ? `style="color: ${color};"` : ''} data-bind-style="{ color: $${s}.color }">s</u>` +
            `<em class="show" data-show="$${s}.admin"${shown ? '' : ' style="display: none;"'}>edit</em>` +
            (rendered === false ? '' : `<strong class="rend" data-render="$${s}.admin">admin</strong>`)
    }
    const view = () => [...container.querySelectorAll('li')].map(li => ({
        n: li.querySelector('.n').textContent,
        cur: li.querySelector('.cur').textContent,
        expr: li.querySelector('.expr').textContent,
        html: li.querySelector('.html').innerHTML,
        title: li.querySelector('.attr').getAttribute('title'),
        on: li.querySelector('.cls').classList.contains('on'),
        color: li.querySelector('.sty').style.color,
        shown: li.querySelector('.show').style.display !== 'none',
        rendered: !!li.querySelector('.rend'),
    }))
    const row = (n, cur, html, on) => ({ n, cur, expr: `${n} ${cur}`, html, title: cur, on, color: on ? 'red' : 'blue', shown: on, rendered: on })
    const markup = (c, s) => {
        const server = (name) => Object.assign(['USD', '<b>srv</b>', 'USD', true, 'red', true, true], { name })
        const tpl = Object.assign(['', '', '', false, '', true, true], { name: '' })
        return `<div class="host" data-component="${c}" data-ssr="true"><ul data-list="items" data-key="id">` +
            `<template><li>${cells(s, tpl)}</li></template>` +
            `<li data-seed='{"id":1}'>${cells(s, server('A'))}</li><li data-seed='{"id":2}'>${cells(s, server('B'))}</li></ul></div>`
    }

    it('rows keep their server state until the store registers, then follow it', async () => {
        const c = `slsr-${++seq}`; const s = `slsrstore${seq}`
        wildflower.component(c, { state: { items: [] } })
        container.innerHTML = markup(c, s)
        const nodes = [...container.querySelectorAll('li')]
        wildflower.scan(container)
        await settle()
        expect(view()).toEqual([row('A', 'USD', '<b>srv</b>', true), row('B', 'USD', '<b>srv</b>', true)])
        wildflower.store(s, { state: { cur: 'EUR', html: '<i>st</i>', admin: false, color: 'blue' } })
        await settle()
        expect(view()).toEqual([row('A', 'EUR', '<i>st</i>', false), row('B', 'EUR', '<i>st</i>', false)])
        expect([...container.querySelectorAll('li')].map(li => nodes.indexOf(li))).toEqual([0, 1])
        const store = wildflower.getStore(s)
        store.cur = 'GBP'; store.admin = true; store.color = 'red'
        await settle()
        expect(view()).toEqual([row('A', 'GBP', '<i>st</i>', true), row('B', 'GBP', '<i>st</i>', true)])
    })

    it('rows over a store that is registered at scan are bound at once (control)', async () => {
        const c = `slsr-${++seq}`; const s = `slsrstore${seq}`
        wildflower.store(s, { state: { cur: 'EUR', html: '<i>st</i>', admin: false, color: 'blue' } })
        wildflower.component(c, { state: { items: [] } })
        container.innerHTML = markup(c, s)
        wildflower.scan(container)
        await settle()
        expect(view()).toEqual([row('A', 'EUR', '<i>st</i>', false), row('B', 'EUR', '<i>st</i>', false)])
    })

    it('a row field written before the store registers updates that row and keeps the rest of the server state', async () => {
        const c = `slsr-${++seq}`; const s = `slsrstore${seq}`
        wildflower.component(c, { state: { items: [] } })
        container.innerHTML = markup(c, s)
        wildflower.scan(container)
        await settle()
        wildflower.getComponent(c).items[0].name = 'A2'
        await settle()
        // The expression over both the row and the store cannot be worked out
        // yet, so it keeps the server's text.
        expect(view()).toEqual([{ ...row('A2', 'USD', '<b>srv</b>', true), expr: 'A USD' }, row('B', 'USD', '<b>srv</b>', true)])
        wildflower.store(s, { state: { cur: 'EUR', html: '<i>st</i>', admin: false, color: 'blue' } })
        await settle()
        expect(view()).toEqual([row('A2', 'EUR', '<i>st</i>', false), row('B', 'EUR', '<i>st</i>', false)])
    })

    const mount = async (rowHtml, serverRows, definition = {}) => {
        const c = `slsr-${++seq}`; const s = `slsrstore${seq}`
        wildflower.component(c, { state: { items: [] }, ...definition })
        const fill = (t) => t.replaceAll('$S', `$${s}`)
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul data-list="items" data-key="id">` +
            `<template>${fill(rowHtml)}</template>${fill(serverRows)}</ul></div>`
        wildflower.scan(container)
        await settle()
        return { s, inst: wildflower.getComponent(c) }
    }
    const texts = (sel) => [...container.querySelectorAll(sel)].map(el => el.textContent)

    it('a row replaced under the same key keeps what the missing store owns', async () => {
        const { s, inst } = await mount(
            '<li><b data-bind="name"></b><i data-bind="$S.cur"></i></li>',
            `<li data-seed='{"id":1}'><b data-bind="name">A</b><i data-bind="$S.cur">USD</i></li>`)
        inst.items = [{ id: 1, name: 'A2' }]
        await settle()
        expect([texts('b'), texts('i')]).toEqual([['A2'], ['USD']])
        wildflower.store(s, { state: { cur: 'EUR' } })
        await settle()
        expect(texts('i')).toEqual(['EUR'])
    })

    it('a row added, removed, or moved leaves the server rows as they are; the added row shows nothing for the store', async () => {
        const li = (id, n) => `<li data-seed='{"id":${id}}'><b data-bind="name">${n}</b><i data-bind="$S.cur">USD</i><u data-bind="_index + ':' + $S.cur">${id - 1}:USD</u></li>`
        const { s, inst } = await mount(
            `<li><b data-bind="name"></b><i data-bind="$S.cur"></i><u data-bind="_index + ':' + $S.cur"></u></li>`,
            li(1, 'A') + li(2, 'B') + li(3, 'C'))
        inst.items.push({ id: 4, name: 'D' })
        await settle()
        expect(texts('i')).toEqual(['USD', 'USD', 'USD', ''])
        inst.items.splice(0, 1)
        await settle()
        expect([texts('b'), texts('i')]).toEqual([['B', 'C', 'D'], ['USD', 'USD', '']])
        expect(texts('u').slice(0, 2)).toEqual(['1:USD', '2:USD'])
        wildflower.store(s, { state: { cur: 'EUR' } })
        await settle()
        expect(texts('i')).toEqual(['EUR', 'EUR', 'EUR'])
        expect(texts('u')).toEqual(['0:EUR', '1:EUR', '2:EUR'])
    })

    it('the row element itself: data-show and data-bind-class over the missing store', async () => {
        const tag = `data-show="$S.admin" data-bind-class="{ on: $S.admin }"`
        const { s } = await mount(
            `<li ${tag}><b data-bind="name"></b></li>`,
            `<li ${tag} class="on" data-seed='{"id":1}'><b data-bind="name">A</b></li>` +
            `<li ${tag} style="display: none;" data-seed='{"id":2}'><b data-bind="name">B</b></li>`)
        const rows = () => [...container.querySelectorAll('li')].map(li => [li.style.display !== 'none', li.classList.contains('on')])
        expect(rows()).toEqual([[true, true], [false, false]])
        wildflower.store(s, { state: { admin: true } })
        await settle()
        expect(rows()).toEqual([[true, true], [true, true]])
    })

    it('two stores: each binding updates when its own store arrives', async () => {
        const { s } = await mount(
            '<li><i data-bind="$S.cur"></i><u data-bind="$S-b.rate"></u></li>',
            `<li data-seed='{"id":1}'><i data-bind="$S.cur">USD</i><u data-bind="$S-b.rate">1.5</u></li>`)
        expect([texts('i'), texts('u')]).toEqual([['USD'], ['1.5']])
        wildflower.store(s, { state: { cur: 'EUR' } })
        await settle()
        expect([texts('i'), texts('u')]).toEqual([['EUR'], ['1.5']])
        wildflower.store(`${s}-b`, { state: { rate: 2 } })
        await settle()
        expect([texts('i'), texts('u')]).toEqual([['EUR'], ['2']])
    })

    it('a class over the component leaves the store\'s class alone when the component changes', async () => {
        const row = `<b data-bind="name">A</b><i class="on" data-bind-class="{ on: $S.admin }">x</i><u data-bind-class="{ sel: id === selected }">y</u>`
        const { s, inst } = await mount(
            `<li>${row}</li>`, `<li data-seed='{"id":1}'>${row}</li>`, { state: { items: [], selected: 0 } })
        inst.selected = 1
        await settle()
        const cls = () => [container.querySelector('li i').className, container.querySelector('li u').className]
        expect(cls()).toEqual(['on', 'sel'])
        wildflower.store(s, { state: { admin: false } })
        await settle()
        expect(cls()).toEqual(['', 'sel'])
    })

    it('a list inside a row keeps its server content too', async () => {
        const inner = `<ul data-list="tags" data-key="id"><template><span><i data-bind="label"></i><u data-bind="$S.cur"></u></span></template>`
        const { s } = await mount(
            `<li><b data-bind="name"></b>${inner}</ul></li>`,
            `<li data-seed='{"id":1}'><b data-bind="name">A</b>${inner}<span data-seed='{"id":7}'><i data-bind="label">t</i><u data-bind="$S.cur">USD</u></span></ul></li>`)
        expect([texts('li i'), texts('li u')]).toEqual([['t'], ['USD']])
        wildflower.store(s, { state: { cur: 'EUR' } })
        await settle()
        expect([texts('li i'), texts('li u')]).toEqual([['t'], ['EUR']])
    })
})
