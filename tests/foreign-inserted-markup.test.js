/**
 * Markup another library puts inside a mounted component (an htmx swap of a
 * fragment, a Turbo Frame or Stream, an Unpoly fragment, a Datastar patch) is
 * bound in place, as markup the component started with: its bindings show
 * state, its actions run, its lists render, a data-query list in it is
 * adopted as a server render. Markup taken out again lets go of what it bound.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
// Counts read from framework internals, whose names production builds mangle.
const internals = !isMinifiedBuild()
let seq = 0
const uname = (p) => `fim_${p}_${++seq}`
const kids = (el) => el ? [...el.children].filter(c => c.tagName !== 'TEMPLATE') : []

describe('markup another library inserts into a mounted component', () => {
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

    const mount = async (extraState = {}, ssr = false) => {
        const c = uname('c')
        wildflower.component(c, {
            state: { clicks: 0, name: 'Ada', open: true, ...extraState },
            inc() { this.clicks++ },
            setTo(event, el, detail, n) { this.clicks = n },
        })
        container.innerHTML = `<div id="host" data-component="${c}"${ssr ? ' data-ssr="true"' : ''}>` +
            `<span id="own" data-bind="clicks">0</span><button id="own-inc" data-action="inc">+</button><div id="slot"></div></div>`
        wildflower.scan(container)
        await settle()
        return c
    }
    const slot = () => container.querySelector('#slot')
    const text = (sel) => container.querySelector(sel).textContent

    it('an appended binding shows state and follows it; an appended action runs once per click', async () => {
        await mount()
        container.querySelector('#own-inc').click()
        container.querySelector('#own-inc').click()
        await settle(30)
        slot().insertAdjacentHTML('beforeend', '<p><span class="c" data-bind="clicks">x</span><button class="inc" data-action="inc">+</button></p>')
        await settle()
        expect(text('.c')).toBe('2')
        container.querySelector('.inc').click()
        await settle(30)
        expect(text('#own')).toBe('3')
        expect(text('.c')).toBe('3')
    })

    it('an appended data-model input shows state and writes it', async () => {
        await mount()
        slot().insertAdjacentHTML('beforeend', '<input class="nm" data-model="name"><span class="echo" data-bind="name"></span>')
        await settle()
        const input = container.querySelector('.nm')
        expect(input.value).toBe('Ada')
        input.value = 'Grace'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await settle(30)
        expect(text('.echo')).toBe('Grace')
    })

    it('an appended data-show follows state', async () => {
        const c = await mount()
        slot().insertAdjacentHTML('beforeend', '<p class="panel" data-show="open">panel</p>')
        await settle()
        const panel = container.querySelector('.panel')
        expect(panel.style.display).not.toBe('none')
        const inst = [...wildflower.componentInstances.values()].find(i => i.name === c)
        inst.context.open = false
        await settle(30)
        expect(panel.style.display).toBe('none')
    })

    it('a list appended over component state renders and follows it', async () => {
        const c = await mount({ items: [{ id: 1, n: 'a' }, { id: 2, n: 'b' }] })
        slot().insertAdjacentHTML('beforeend', '<ul class="lst" data-list="items" data-key="id"><template><li data-bind="n"></li></template></ul>')
        await settle()
        expect(kids(container.querySelector('.lst')).map(li => li.textContent)).toEqual(['a', 'b'])
        const inst = [...wildflower.componentInstances.values()].find(i => i.name === c)
        inst.context.items.push({ id: 3, n: 'c' })
        await settle(30)
        expect(kids(container.querySelector('.lst')).map(li => li.textContent)).toEqual(['a', 'b', 'c'])
    })

    describe.skipIf(!(hasFeature('ssr') && hasFeature('query')))('query lists', () => {
        const table = (L, items, id = 'tbl') => `<table id="${id}"><tbody class="q" data-query="${L}"><template><tr><td class="qty" data-bind="qty" data-type="number"></td></tr></template>` +
            items.map(r => `<tr data-seed='{"id":${r.id}}'><td class="qty" data-bind="qty" data-type="number">${r.qty}</td></tr>`).join('') + '</tbody></table>'
        const qtys = () => kids(container.querySelector('.q')).map(tr => tr.querySelector('.qty').textContent)

        it('a table swapped in for another inside a server-rendered component: its rows are adopted and the list stays live', async () => {
            const L = uname('L')
            wildflower.query(L, { from: `/api/${L}`, key: 'id' })
            await mount({}, true)
            slot().innerHTML = table(L, [{ id: 1, qty: 5 }])
            await settle()
            respond(L, [{ id: 1, qty: 5 }])
            await settle()
            expect(qtys()).toEqual(['5'])
            // The server renders the table again with newer rows (an outerHTML swap).
            const t = document.createElement('template')
            t.innerHTML = table(L, [{ id: 1, qty: 50 }, { id: 2, qty: 60 }])
            container.querySelector('#tbl').replaceWith(t.content.firstElementChild)
            await settle()
            expect(qtys()).toEqual(['50', '60'])
            expect(wildflower.getStore(L).rows.map(r => r.qty)).toEqual([50, 60])
            wildflower.getQuery(L).invalidate()
            await settle()
            respond(L, [{ id: 1, qty: 7 }, { id: 2, qty: 60 }])
            await settle()
            expect(qtys()).toEqual(['7', '60'])
        })

        it('a query list appended to a component that is not server-rendered renders the query\'s rows and follows them', async () => {
            const L = uname('L')
            wildflower.query(L, { from: `/api/${L}`, key: 'id' })
            await mount()
            slot().insertAdjacentHTML('beforeend', table(L, []))
            await settle()
            respond(L, [{ id: 1, qty: 3 }])
            await settle()
            expect(qtys()).toEqual(['3'])
        })

        it('a fragment and a server-rendered table inserted in one task: the table\'s rows are adopted as rendered', async () => {
            const L = uname('L')
            wildflower.query(L, { from: `/api/${L}`, key: 'id' })
            await mount({}, true)
            // One swap that lands two pieces (an out-of-band swap, a Turbo
            // Stream with two actions), the ordinary one first.
            slot().insertAdjacentHTML('beforeend', '<p><span class="c" data-bind="clicks">x</span></p>')
            slot().insertAdjacentHTML('beforeend', table(L, [{ id: 1, qty: 5 }, { id: 2, qty: 6 }]))
            await settle()
            expect(text('.c')).toBe('0')
            expect(qtys()).toEqual(['5', '6'])
            expect(wildflower.getStore(L).rows.map(r => r.qty)).toEqual([5, 6])
            respond(L, [{ id: 1, qty: 5 }, { id: 2, qty: 6 }])
            await settle()
            expect(qtys()).toEqual(['5', '6'])
        })

        it('a fragment holding a query list, taken out and the same nodes put back: its binding follows state and the list its query', async () => {
            const L = uname('L')
            wildflower.query(L, { from: `/api/${L}`, key: 'id' })
            await mount()
            slot().insertAdjacentHTML('beforeend', `<div class="frag"><span class="c" data-bind="clicks"></span>${table(L, [])}</div>`)
            await settle()
            respond(L, [{ id: 1, qty: 3 }])
            await settle()
            const frag = container.querySelector('.frag')
            frag.remove()
            await settle()
            slot().appendChild(frag)
            await settle()
            container.querySelector('#own-inc').click()
            await settle(30)
            expect(text('.c')).toBe('1')
            expect(qtys()).toEqual(['3'])
            wildflower.getQuery(L).invalidate()
            await settle()
            respond(L, [{ id: 1, qty: 4 }])
            await settle()
            expect(qtys()).toEqual(['4'])
        })
    })

    it('a fragment holding the component\'s own bindings and a nested component: both are live', async () => {
        const child = uname('child')
        wildflower.component(child, { state: { k: 0 }, bump() { this.k++ } })
        await mount()
        slot().insertAdjacentHTML('beforeend', `<div><span class="c" data-bind="clicks">x</span><button class="inc" data-action="inc">+</button>` +
            `<div data-component="${child}" data-show="open"><span class="k" data-bind="k">x</span><button class="bump" data-action="bump">b</button></div></div>`)
        await settle()
        expect(text('.c')).toBe('0')
        expect(text('.k')).toBe('0')
        container.querySelector('.inc').click()
        await settle(30)
        expect(text('#own')).toBe('1')
        expect(text('.c')).toBe('1')
        container.querySelector('.bump').click()
        await settle(30)
        expect(text('.k')).toBe('1')
        expect(text('#own')).toBe('1')
    })

    it('an appended action with arguments receives them', async () => {
        await mount()
        slot().insertAdjacentHTML('beforeend', '<button class="set" data-action="setTo(5)">5</button>')
        await settle()
        container.querySelector('.set').click()
        await settle(30)
        expect(text('#own')).toBe('5')
    })

    it('an action with arguments in a data-render section that comes back receives them', async () => {
        await mount()
        slot().insertAdjacentHTML('beforeend', '<div class="sec" data-render="open"><button class="set" data-action="setTo(7)">7</button></div>')
        await settle()
        const inst = [...wildflower.componentInstances.values()].find(i => i.element === container.querySelector('#host'))
        inst.context.open = false
        await settle(30)
        inst.context.open = true
        await settle(30)
        container.querySelector('.set').click()
        await settle(30)
        expect(text('#own')).toBe('7')
    })

    it('a fragment holding a list, taken out and the same nodes put back: its binding follows state', async () => {
        await mount({ items: [{ id: 1, n: 'a' }, { id: 2, n: 'b' }] })
        slot().insertAdjacentHTML('beforeend', '<div class="frag"><span class="c" data-bind="clicks"></span>' +
            '<ul class="lst" data-list="items" data-key="id"><template><li data-bind="n"></li></template></ul></div>')
        await settle()
        const frag = container.querySelector('.frag')
        frag.remove()
        await settle()
        slot().appendChild(frag)
        await settle()
        container.querySelector('#own-inc').click()
        await settle(30)
        expect(text('.c')).toBe('1')
        expect(kids(container.querySelector('.lst')).map(li => li.textContent)).toEqual(['a', 'b'])
    })

    it.skipIf(!internals)('the same nodes taken out, put back, and taken out again leave no listener behind', async () => {
        const c = await mount()
        const inst = wildflower.getComponentsByType(c)[0]
        const handlers = () => [...wildflower.eventHandlers.values()].filter(h => h && h.componentId === inst.id).length
        const before = handlers()
        slot().insertAdjacentHTML('beforeend', '<p class="frag"><button class="inc" data-action="inc">+</button></p>')
        await settle()
        const frag = container.querySelector('.frag')
        for (let i = 0; i < 2; i++) {
            frag.remove()
            await settle()
            expect(handlers()).toBe(before)
            slot().appendChild(frag)
            await settle()
        }
        container.querySelector('.inc').click()
        await settle(30)
        expect(text('#own')).toBe('1')
    })

    // Bindings inside a scoped slot need the list render cluster.
    it.skipIf(!hasFeature('lists'))('an appended slot usage renders', async () => {
        const parent = uname('parent')
        const child = uname('child')
        const card = uname('card')
        wildflower.component(parent, { state: {} })
        wildflower.component(child, { state: { user: { name: 'Alice' } } })
        container.innerHTML = `<div data-component="${parent}"><template data-item-template="${card}">` +
            `<div class="card"><span class="who" data-bind="name"></span></div></template>` +
            `<div data-component="${child}"><div id="slot"></div></div></div>`
        wildflower.scan(container)
        await settle()
        slot().insertAdjacentHTML('beforeend', `<template data-use-template="${card}" data-with="user"></template>`)
        await settle()
        expect(container.querySelector('.who') && text('.who')).toBe('Alice')
    })

    it('markup taken out and the same nodes put back: its binding follows state and its action runs once per click', async () => {
        await mount()
        slot().insertAdjacentHTML('beforeend', '<p class="frag"><span class="c" data-bind="clicks"></span><button class="inc" data-action="inc">+</button></p>')
        await settle()
        const frag = container.querySelector('.frag')
        frag.remove()
        await settle()
        slot().appendChild(frag)
        await settle()
        container.querySelector('#own-inc').click()
        await settle(30)
        expect(text('.c')).toBe('1')
        container.querySelector('.inc').click()
        await settle(30)
        expect(text('#own')).toBe('2')
        expect(text('.c')).toBe('2')
    })

    it.skipIf(!hasFeature('portals'))('content a component portals into a target inside another component stays the portaling component\'s', async () => {
        const outer = uname('outer')
        const inner = uname('inner')
        const target = uname('mroot')
        wildflower.component(outer, { state: { msg: 'outer' } })
        wildflower.component(inner, { state: { msg: 'inner', n: 0 }, hit() { this.n++ } })
        container.innerHTML = `<div data-component="${outer}"><div id="${target}"></div>` +
            `<div data-component="${inner}"><span class="n" data-bind="n">0</span>` +
            `<div data-portal="#${target}"><p class="pp"><span class="pc" data-bind="msg"></span></p><button class="pb" data-action="hit">x</button></div></div></div>`
        wildflower.scan(container)
        await settle()
        expect(container.querySelector(`#${target} .pc`)).not.toBeNull()
        expect(text('.pc')).toBe('inner')
        wildflower.getComponentsByType(outer)[0].context.msg = 'changed'
        await settle(30)
        expect(text('.pc')).toBe('inner')
        container.querySelector('.pb').click()
        await settle(30)
        expect(text('.n')).toBe('1')
    })

    it.skipIf(!internals)('a button another library replaces outright leaves no listener behind', async () => {
        const c = await mount()
        const inst = wildflower.getComponentsByType(c)[0]
        const handlers = () => [...wildflower.eventHandlers.values()].filter(h => h && h.componentId === inst.id).length
        slot().insertAdjacentHTML('beforeend', '<button class="inc" data-action="inc">+</button>')
        await settle()
        const before = handlers()
        for (let i = 0; i < 3; i++) {
            const t = document.createElement('template')
            t.innerHTML = '<button class="inc" data-action="inc">+</button>'
            container.querySelector('.inc').replaceWith(t.content.firstElementChild)
            await settle()
        }
        expect(handlers()).toBe(before)
        container.querySelector('.inc').click()
        await settle(30)
        expect(text('#own')).toBe('1')
    })

    it.skipIf(!internals)('several fragments inserted in one task are bound with one pass over the component', async () => {
        await mount()
        const orig = wildflower._collectComponentBindingMeta
        let passes = 0
        wildflower._collectComponentBindingMeta = function (...args) { passes++; return orig.apply(this, args) }
        try {
            for (let i = 0; i < 5; i++) slot().insertAdjacentHTML('beforeend', `<p><span class="c${i}" data-bind="clicks">x</span></p>`)
            await settle()
        } finally {
            wildflower._collectComponentBindingMeta = orig
        }
        expect(passes).toBe(1)
        for (let i = 0; i < 5; i++) expect(text(`.c${i}`)).toBe('0')
    })

    it('markup taken out lets go: put back, its action runs once per click and its binding follows state', async () => {
        await mount()
        slot().insertAdjacentHTML('beforeend', '<p class="frag"><span class="c" data-bind="clicks"></span><button class="inc" data-action="inc">+</button></p>')
        await settle()
        const frag = container.querySelector('.frag')
        frag.remove()
        await settle()
        container.querySelector('#own-inc').click()
        await settle(30)
        expect(text('#own')).toBe('1')
        // The library brings the same markup back (a new render of it).
        slot().insertAdjacentHTML('beforeend', '<p class="frag"><span class="c" data-bind="clicks"></span><button class="inc" data-action="inc">+</button></p>')
        await settle()
        expect(text('.c')).toBe('1')
        container.querySelector('.inc').click()
        await settle(30)
        expect(text('#own')).toBe('2')
    })

    it('new markup a library routes through a wrapper of its own (removed in the same task) is bound where it lands', async () => {
        await mount()
        container.querySelector('#own-inc').click()
        await settle(30)
        const wrapper = document.createElement('up-wrapper')
        wrapper.innerHTML = '<p class="w"><span class="c" data-bind="clicks">0</span><button class="inc" data-action="inc">+</button></p>'
        slot().appendChild(wrapper)
        slot().appendChild(wrapper.firstElementChild)
        wrapper.remove()
        await settle()
        expect(text('.c')).toBe('1')
        container.querySelector('.inc').click()
        await settle(30)
        expect(text('#own')).toBe('2')
    })

    it('an element moved within the component keeps one handler', async () => {
        await mount()
        const btn = container.querySelector('#own-inc')
        slot().appendChild(btn)
        await settle()
        btn.click()
        await settle(30)
        expect(text('#own')).toBe('1')
    })
})
