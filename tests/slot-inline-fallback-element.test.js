/**
 * A slot (`data-use-template` with `data-with`) can hold its own fallback
 * content, used when no component above defines the named template. The slot is
 * a <template> or an ordinary element; an ordinary element stays in the page
 * around its fallback. Either way the fallback renders once, follows its data,
 * and is never taken for markup that arrived from outside the framework.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
let seq = 0
const uname = (p) => `sife_${p}_${++seq}`
const suite = hasFeature('configurable-templates') ? describe : describe.skip
// Read bindings in a slot use the list renderer; the list-free tiers show the
// fallback's markup without them.
const reads = hasFeature('lists')
const MAX_COPIES = 10

suite('a slot with inline fallback content', () => {
    let wildflower
    let container
    let guard
    let runaway

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
        // A slot that renders without end does so between tasks, where no
        // timeout can fire. Taking the markup away ends it and fails the test.
        runaway = false
        let copies = 0
        guard = new MutationObserver((records) => {
            for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 8 && n.data.startsWith('slot:')) copies++
            if (copies > MAX_COPIES) {
                runaway = true
                guard.disconnect()
                container.remove()
            }
        })
        guard.observe(container, { childList: true, subtree: true })
    })
    afterEach(() => {
        guard.disconnect()
        container.remove()
    })

    const card = '<p class="card">Default: <strong class="who" data-bind="name"></strong></p>'
    const slot = (tag, inner = card, path = 'item') => `<${tag} data-use-template="missing" data-with="${path}">${inner}</${tag}>`
    const define = (state = {}) => {
        const name = uname('card')
        wildflower.component(name, {
            state: { item: { name: 'Ada' }, other: { name: 'Bob' }, open: true, clicks: 0, ...state },
            inc() { this.clicks++ },
        })
        return name
    }
    const mount = async (inner, state) => {
        const name = define(state)
        container.innerHTML = `<div class="host" data-component="${name}">${inner}</div>`
        wildflower.scan(container)
        await settle()
        expect(runaway).toBe(false)
        const host = container.querySelector('.host')
        return { host, state: wildflower.componentInstances.get(host.dataset.componentId).state }
    }
    const cards = () => container.querySelectorAll('.card').length
    const who = () => [...container.querySelectorAll('.who')].map(e => e.textContent).join()

    for (const tag of ['div', 'section', 'template']) {
        it(`renders once, in a <${tag}>`, async () => {
            await mount(slot(tag))
            expect(cards()).toBe(1)
            if (reads) expect(who()).toBe('Ada')
        })
    }

    it('renders once when the fallback has no bindings', async () => {
        await mount(slot('div', '<p class="card">Nothing here</p>'))
        expect(cards()).toBe(1)
        expect(container.querySelector('.card').textContent).toBe('Nothing here')
    })

    it('renders every root of a fallback that has several', async () => {
        await mount(slot('div', card + card))
        expect(cards()).toBe(2)
        if (reads) expect(who()).toBe('Ada,Ada')
    })

    it('renders each of two slots once, with its own data', async () => {
        await mount(slot('div') + slot('div', card, 'other'))
        expect(cards()).toBe(2)
        if (reads) expect(who()).toBe('Ada,Bob')
    })

    it('renders once when the component is defined after its markup is in the page', async () => {
        const name = uname('late')
        container.innerHTML = `<div data-component="${name}">${slot('div')}</div>`
        await settle()
        wildflower.component(name, { state: { item: { name: 'Ada' } } })
        await settle()
        expect(runaway).toBe(false)
        expect(cards()).toBe(1)
        if (reads) expect(who()).toBe('Ada')
    })

    it('follows its data: replaced, changed, cleared, and set again', async () => {
        const { state } = await mount(slot('div'))
        state.item = { name: 'Eve' }
        await settle(60)
        if (reads) expect(who()).toBe('Eve')
        state.item.name = 'Zed'
        await settle(60)
        if (reads) expect(who()).toBe('Zed')
        state.item = null
        await settle(60)
        expect(cards()).toBe(0)
        state.item = { name: 'Back' }
        await settle(60)
        expect(runaway).toBe(false)
        expect(cards()).toBe(1)
        if (reads) expect(who()).toBe('Back')
    })

    it('renders once each time a data-render section around it opens', async () => {
        const { state } = await mount(`<section data-render="open">${slot('div')}</section>`)
        for (let i = 0; i < 3; i++) {
            state.open = false
            await settle(60)
            expect(cards()).toBe(0)
            state.open = true
            await settle(60)
            expect(runaway).toBe(false)
            expect(cards()).toBe(1)
        }
        if (reads) expect(who()).toBe('Ada')
    })

    it('stays as it is when other markup is inserted into the component', async () => {
        const { host, state } = await mount(slot('div') + '<div class="into"></div>')
        const before = container.querySelector('.card')
        for (let i = 0; i < 3; i++) {
            container.querySelector('.into').innerHTML = '<b class="n" data-bind="clicks">x</b><button class="b" data-action="inc">+</button>'
            await settle(60)
        }
        expect(runaway).toBe(false)
        expect(cards()).toBe(1)
        expect(container.querySelector('.card')).toBe(before)
        container.querySelector('.b').click()
        await settle(60)
        expect(container.querySelector('.n').textContent).toBe('1')
        state.item = { name: 'Eve' }
        await settle(60)
        expect(host.querySelectorAll('.card').length).toBe(1)
        if (reads) expect(who()).toBe('Eve')
    })

    it('renders once when a server fragment brings the slot into a mounted component', async () => {
        await mount('<div class="into"></div>')
        container.querySelector('.into').innerHTML = slot('div')
        await settle()
        expect(runaway).toBe(false)
        expect(cards()).toBe(1)
        if (reads) expect(who()).toBe('Ada')
    })

    it('runs an action in the fallback once per click', async () => {
        const { state } = await mount(slot('div', '<button class="card" data-action="inc">+</button>'))
        container.querySelector('.card').click()
        container.querySelector('.card').click()
        await settle(60)
        expect(state.clicks).toBe(2)
    })

    it.skipIf(!reads)('uses the template of a component above when there is one', async () => {
        const outer = uname('outer')
        const name = define()
        wildflower.component(outer, { state: {} })
        container.innerHTML = `<div data-component="${outer}"><template data-item-template="missing"><i class="above" data-bind="name"></i></template>` +
            `<div data-component="${name}">${slot('div')}</div></div>`
        wildflower.scan(container)
        await settle()
        expect(runaway).toBe(false)
        expect(cards()).toBe(0)
        expect(container.querySelectorAll('.above').length).toBe(1)
        expect(container.querySelector('.above').textContent).toBe('Ada')
    })
})
