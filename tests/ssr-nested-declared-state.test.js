/**
 * Nested state in a data-ssr component: the page supplies the fields it binds,
 * and every other field of the declared object keeps its declared value.
 * Top-level state behaves this way already; a nested object follows the same
 * rule, one level down or several.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip

async function settle(ms = 80) {
    await new Promise(r => setTimeout(r, ms))
}

describeIfSSR('SSR: nested state keeps its declared fields', () => {
    let container
    let wildflower

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    const mount = async (name, def, html) => {
        wildflower.component(name, def)
        container.innerHTML = html
        wildflower.scan(container)
        await settle()
        return wildflower.getComponentsByType(name)[0]
    }

    it('an edit form bound to two fields of an object keeps the object\'s other fields', async () => {
        const inst = await mount('nested-edit-form', {
            state: { editing: { open: false, id: null, name: '', email: '' } },
            edit() { this.editing.open = true; this.editing.id = 7 },
        }, `
            <div data-component="nested-edit-form" data-ssr="true">
                <button class="edit" data-action="edit">Edit</button>
                <input class="name" data-model="editing.name" value="Ada">
                <input class="email" data-model="editing.email" value="ada@example.com">
                <div class="panel" data-show="editing.open">Editing</div>
            </div>
        `)

        expect(inst.state.editing).toEqual({ open: false, id: null, name: 'Ada', email: 'ada@example.com' })

        container.querySelector('.edit').click()
        await settle()
        expect(container.querySelector('.panel').style.display).not.toBe('none')
        expect(inst.state.editing.id).toBe(7)
    })

    it('empty inputs give empty strings and leave the other fields alone', async () => {
        const inst = await mount('nested-empty-form', {
            state: { editing: { open: false, id: null, name: 'x', email: 'y' } },
        }, `
            <div data-component="nested-empty-form" data-ssr="true">
                <input data-model="editing.name" value="">
                <input data-model="editing.email" value="">
                <div data-show="editing.open">Editing</div>
            </div>
        `)

        expect(inst.state.editing).toEqual({ open: false, id: null, name: '', email: '' })
    })

    it('a bound text field of an object leaves its unbound siblings', async () => {
        const inst = await mount('nested-bound-text', {
            state: { user: { id: 7, name: '', role: 'admin' } },
            computed: { isAdmin() { return this.user.role === 'admin' } },
        }, `
            <div data-component="nested-bound-text" data-ssr="true">
                <span class="name" data-bind="user.name">Ada</span>
                <span class="admin" data-show="isAdmin">Admin</span>
            </div>
        `)

        expect(inst.state.user).toEqual({ id: 7, name: 'Ada', role: 'admin' })
        expect(container.querySelector('.admin').style.display).not.toBe('none')
    })

    it('two levels down, the same rule holds at each level', async () => {
        const inst = await mount('nested-two-deep', {
            state: { a: { b: { c: '', d: 4 }, e: 5 } },
        }, `
            <div data-component="nested-two-deep" data-ssr="true">
                <span data-bind="a.b.c">x</span>
            </div>
        `)

        expect(inst.state.a).toEqual({ b: { c: 'x', d: 4 }, e: 5 })
    })

    it('a data-seed object fills its fields in beside the bound ones', async () => {
        const inst = await mount('nested-seeded', {
            state: { editing: { open: false, id: null, name: '', email: '' } },
        }, `
            <div data-component="nested-seeded" data-ssr="true" data-seed='{"editing":{"id":5}}'>
                <input data-model="editing.name" value="Ada">
            </div>
        `)

        expect(inst.state.editing).toEqual({ open: false, id: 5, name: 'Ada', email: '' })
    })

    it('a data-seed object with nothing bound keeps the declared fields it does not give', async () => {
        const inst = await mount('nested-seed-unbound', {
            state: { filters: { status: 'all', tag: 'x' } },
        }, `
            <div data-component="nested-seed-unbound" data-ssr="true" data-seed='{"filters":{"status":"open"}}'>
                <p>Filters</p>
            </div>
        `)

        expect(inst.state.filters).toEqual({ status: 'open', tag: 'x' })
    })

    it('a data-seed value wins over the page for the same nested field', async () => {
        const inst = await mount('nested-seed-wins', {
            state: { stats: { count: 0, label: '' } },
        }, `
            <div data-component="nested-seed-wins" data-ssr="true" data-seed='{"stats":{"count":250}}'>
                <span data-bind="stats.count">250+</span>
            </div>
        `)

        expect(inst.state.stats).toEqual({ count: 250, label: '' })
    })

    it('two instances of one component each keep their own page values', async () => {
        wildflower.component('nested-two-instances', {
            state: { user: { id: 0, name: '' } },
        })
        container.innerHTML = `
            <div class="one" data-component="nested-two-instances" data-ssr="true"><span data-bind="user.name">Ada</span></div>
            <div class="two" data-component="nested-two-instances" data-ssr="true"><span data-bind="user.name">Grace</span></div>
        `
        wildflower.scan(container)
        await settle()
        const [a, b] = wildflower.getComponentsByType('nested-two-instances')
        expect([a.state.user, b.state.user]).toEqual([{ id: 0, name: 'Ada' }, { id: 0, name: 'Grace' }])

        // A third instance with no page values starts from the declared object.
        const three = document.createElement('div')
        three.setAttribute('data-component', 'nested-two-instances')
        three.innerHTML = '<span data-bind="user.name"></span>'
        container.appendChild(three)
        wildflower.scan(container)
        await settle()
        const c = wildflower.getComponentsByType('nested-two-instances')[2]
        expect(c.state.user).toEqual({ id: 0, name: '' })
    })

    it('an object with nothing bound keeps every field', async () => {
        const inst = await mount('nested-unbound', {
            state: { prefs: { a: 1, b: 2 }, title: '' },
        }, `
            <div data-component="nested-unbound" data-ssr="true">
                <h1 data-bind="title">Hello</h1>
            </div>
        `)

        expect(inst.state.prefs).toEqual({ a: 1, b: 2 })
        expect(inst.state.title).toBe('Hello')
    })
})
