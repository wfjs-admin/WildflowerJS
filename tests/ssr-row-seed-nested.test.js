/**
 * A row's data-seed in server-rendered markup, for a list row and for a
 * data-query row or record: where the seed and the page both give an object,
 * the row holds the fields of both. A row binding `user.name` with
 * data-seed='{"user":{"id":5}}' gives `user: { id: 5, name }`, as a
 * component's own data-seed does. For a field both give, the seed wins.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIfLists = hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip
const describeIfQuery = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? describe : describe.skip

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
let seq = 0
const uname = (p) => `srsn-${p}-${++seq}`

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
    afterEach(() => {
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })
}

describeIfLists('SSR list row data-seed: a nested object keeps the page\'s fields', () => {
    setup()

    const mount = async (rowsHtml) => {
        const c = uname('list')
        wildflower.component(c, { state: { people: [] } })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul class="people" data-list="people">` +
            `<template><li><span class="name" data-bind="user.name"></span></li></template>${rowsHtml}</ul></div>`
        wildflower.scan(container)
        await settle()
        return wildflower.getComponentsByType(c)[0]
    }

    it('a row binding user.name with a seed giving user.id holds both', async () => {
        const inst = await mount(
            `<li data-seed='{"user":{"id":5}}'><span class="name" data-bind="user.name">Ada</span></li>` +
            `<li data-seed='{"user":{"id":6}}'><span class="name" data-bind="user.name">Grace</span></li>`)
        expect(plain(inst.state.people)).toEqual([
            { user: { id: 5, name: 'Ada' } },
            { user: { id: 6, name: 'Grace' } },
        ])
        expect([...container.querySelectorAll('.people .name')].map(n => n.textContent)).toEqual(['Ada', 'Grace'])
    })

    it('two levels deep, the same', async () => {
        const c = uname('deep')
        wildflower.component(c, { state: { docs: [] } })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul data-list="docs">` +
            `<template><li><span data-bind="meta.owner.name"></span></li></template>` +
            `<li data-seed='{"meta":{"owner":{"id":3},"rev":2}}'><span data-bind="meta.owner.name">Lin</span></li></ul></div>`
        wildflower.scan(container)
        await settle()
        const inst = wildflower.getComponentsByType(c)[0]
        expect(plain(inst.state.docs)).toEqual([{ meta: { owner: { id: 3, name: 'Lin' }, rev: 2 } }])
    })

    it('for a field both give, the seed wins and the page\'s other fields stay', async () => {
        const inst = await mount(
            `<li data-seed='{"user":{"id":5,"name":"Ada L."}}'><span class="name" data-bind="user.name">Ada</span></li>`)
        expect(plain(inst.state.people)).toEqual([{ user: { id: 5, name: 'Ada L.' } }])
    })
})

describeIfQuery('SSR data-query row data-seed: a nested object keeps the page\'s fields', () => {
    setup()
    let realFetch
    beforeEach(() => {
        realFetch = window.fetch
        // The catch-up fetch never answers, so the store holds what adoption parsed.
        window.fetch = () => new Promise(() => {})
    })
    afterEach(() => { window.fetch = realFetch })

    it('a list query row binding user.name with a seed giving user.id holds both', async () => {
        const q = uname('rows').replace(/-/g, '_'); const c = uname('qhost')
        wildflower.query(q, { from: `/api/${q}.json`, key: 'id' })
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><table><tbody data-query="${q}">` +
            `<template><tr><td class="name" data-bind="user.name"></td></tr></template>` +
            `<tr data-seed='{"id":1,"user":{"id":5}}'><td class="name" data-bind="user.name">Ada</td></tr>` +
            `<tr data-seed='{"id":2,"user":{"id":6}}'><td class="name" data-bind="user.name">Grace</td></tr>` +
            `</tbody></table></div>`
        wildflower.scan(container)
        await settle()
        expect(plain(wildflower.getStore(q).rows)).toEqual([
            { id: 1, user: { id: 5, name: 'Ada' } },
            { id: 2, user: { id: 6, name: 'Grace' } },
        ])
        expect([...container.querySelectorAll('.name')].map(n => n.textContent)).toEqual(['Ada', 'Grace'])
    })

    it('a record query binding author.name with a seed giving author.id holds both', async () => {
        const q = uname('rec').replace(/-/g, '_'); const c = uname('rhost')
        wildflower.query(q, { from: `/api/${q}.json`, key: 'id' })
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}" data-ssr="true">` +
            `<div data-query="${q}" data-seed='{"id":7,"author":{"id":2}}'>` +
            `<h2 data-bind="title">Notes</h2><span class="by" data-bind="author.name">Lin</span></div></div>`
        wildflower.scan(container)
        await settle()
        expect(plain(wildflower.getStore(q).rows)).toEqual([{ id: 7, title: 'Notes', author: { id: 2, name: 'Lin' } }])
        expect(container.querySelector('.by').textContent).toBe('Lin')
    })
})
