/**
 * The first read after a server-rendered query list was adopted takes the
 * server's row elements over by key. A key the page shows as text ("1")
 * matches the same key fetched as a number (1), as keys match elsewhere, so
 * the rows stay the same elements and keep what the user did with them.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? describe : describe.skip
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `sqto_${p}_${++seq}`
const kids = (el) => [...el.children].filter(c => c.tagName !== 'TEMPLATE')

describeIf('the takeover after the first read of a server-rendered query list', () => {
    let wildflower, container, realFetch, release

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        realFetch = window.fetch
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => {
        window.fetch = realFetch
        container.remove()
    })

    const respondWith = (data) => {
        window.fetch = () => new Promise(res => {
            release = () => res(new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }))
        })
    }

    it('a key shown as text keeps its row element when the read returns it as a number', async () => {
        const L = uname('L'); const c = uname('c')
        respondWith([{ id: 1, name: 'one' }, { id: 2, name: 'TWO' }, { id: 3, name: 'three' }])
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul class="lst" data-query="${L}">` +
            `<template><li><span data-bind="id"></span> <span data-bind="name"></span><input class="free"></li></template>` +
            `<li><span data-bind="id">1</span> <span data-bind="name">one</span><input class="free"></li>` +
            `<li><span data-bind="id">2</span> <span data-bind="name">two</span><input class="free"></li></ul></div>`
        wildflower.scan(container)
        await settle()
        const list = container.querySelector('.lst')
        const before = kids(list)
        before[0].querySelector('.free').value = 'typed'

        release()
        await settle(200)
        const after = kids(list)
        expect(after.map(li => li.querySelectorAll('span')[1].textContent)).toEqual(['one', 'TWO', 'three'])
        expect(after.slice(0, 2)).toEqual(before)
        expect(after[0].querySelector('.free').value).toBe('typed')
    })

    it('a key read as a number keeps its row element when the read returns it as text', async () => {
        const L = uname('L'); const c = uname('c')
        respondWith([{ id: '1', name: 'one' }, { id: '2', name: 'TWO' }])
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul class="lst" data-query="${L}">` +
            `<template><li><span data-bind="id" data-type="number"></span><span class="nm" data-bind="name"></span><input class="free"></li></template>` +
            `<li><span data-bind="id" data-type="number">1</span><span class="nm" data-bind="name">one</span><input class="free"></li>` +
            `<li><span data-bind="id" data-type="number">2</span><span class="nm" data-bind="name">two</span><input class="free"></li></ul></div>`
        wildflower.scan(container)
        await settle()
        const list = container.querySelector('.lst')
        const before = kids(list)
        before[0].querySelector('.free').value = 'typed'
        release()
        await settle(200)
        const after = kids(list)
        expect(after.map(li => li.querySelector('.nm').textContent)).toEqual(['one', 'TWO'])
        expect(after).toEqual(before)
        expect(after[0].querySelector('.free').value).toBe('typed')
    })

    const mountQuery = async (L, rowsHtml, config) => {
        const c = uname('c')
        wildflower.query(L, { from: `/api/${L}`, ...config })
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul class="lst" data-query="${L}">` +
            `<template><li><span class="nm" data-bind="name"></span><input class="free"></li></template>${rowsHtml}</ul></div>`
        wildflower.scan(container)
        await settle()
        return container.querySelector('.lst')
    }
    const row = (name, extra = '') => `<li${extra}><span class="nm" data-bind="name">${name}</span><input class="free"></li>`

    it('a keyed query whose rows show no key does not hand one item\'s row to another', async () => {
        const L = uname('L')
        respondWith([{ id: 1, name: 'one' }, { id: 2, name: 'TWO' }])
        const list = await mountQuery(L, row('one') + row('two'), { key: 'id' })
        const before = kids(list)
        before[1].querySelector('.free').value = 'typed-two'
        release()
        await settle(200)
        const after = kids(list)
        expect(after.map(li => li.querySelector('.nm').textContent)).toEqual(['one', 'TWO'])
        expect(after[0]).not.toBe(before[1])
        expect(after[0].querySelector('.free').value).not.toBe('typed-two')
    })

    it('a query with no key matches its server rows by position', async () => {
        const L = uname('L')
        respondWith([{ name: 'one' }, { name: 'TWO' }])
        const list = await mountQuery(L, row('one') + row('two'), {})
        const before = kids(list)
        before[0].querySelector('.free').value = 'typed'
        release()
        await settle(200)
        const after = kids(list)
        expect(after.map(li => li.querySelector('.nm').textContent)).toEqual(['one', 'TWO'])
        expect(after).toEqual(before)
        expect(after[0].querySelector('.free').value).toBe('typed')
    })

    it('a row with no key does not take the row of another item whose key is its position as text', async () => {
        const L = uname('L')
        respondWith([{ id: 2, name: 'two' }, { name: 'x' }, { id: 1, name: 'ONE' }])
        const keyed = (id, name) => `<li><span data-bind="id">${id}</span><span class="nm" data-bind="name">${name}</span><input class="free"></li>`
        const c = uname('c')
        wildflower.query(L, { from: `/api/${L}`, key: 'id' })
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul class="lst" data-query="${L}">` +
            `<template><li><span data-bind="id"></span><span class="nm" data-bind="name"></span><input class="free"></li></template>${keyed(1, 'one')}${keyed(2, 'two')}</ul></div>`
        wildflower.scan(container)
        await settle()
        const list = container.querySelector('.lst')
        const before = kids(list)
        release()
        await settle(200)
        const after = kids(list)
        expect(after.map(li => li.querySelector('.nm').textContent)).toEqual(['two', 'x', 'ONE'])
        expect(after[0]).toBe(before[1])
        expect(before.includes(after[1])).toBe(false)
        expect(after[2]).toBe(before[0])
    })
})

describe.skipIf(!hasFeature('ssr') || !hasFeature('lists'))('the takeover of a server-rendered data-list', () => {
    let wildflower, container

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    it('a row with no key does not take the row of an item whose key is its position as text', async () => {
        const c = uname('c')
        wildflower.component(c, { state: { items: [{ id: '0', name: 'zero' }, { name: 'x' }] } })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul class="lst" data-list="items" data-key="id">` +
            `<template><li><span class="nm" data-bind="name"></span></li></template>` +
            `<li data-seed='{"id":"0"}'><span class="nm" data-bind="name">zero</span></li><li><span class="nm" data-bind="name">x</span></li></ul></div>`
        wildflower.scan(container)
        await settle()
        const list = container.querySelector('.lst')
        const before = kids(list)
        const host = container.querySelector(`[data-component="${c}"]`)
        const inst = wildflower.componentInstances.get(host.dataset.componentId)
        inst.state.items = [{ name: 'y' }, { id: '0', name: 'zero' }]
        await settle()
        const after = kids(list)
        expect(after.map(li => li.querySelector('.nm').textContent)).toEqual(['y', 'zero'])
        expect(before.includes(after[0])).toBe(false)
        expect(after[1]).toBe(before[0])
    })
})
