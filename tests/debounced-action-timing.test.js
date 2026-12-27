/**
 * A debounced action outside a list row: what concerns the event (prevent,
 * stop, the key, the target) is settled when the event happens, and what
 * concerns the state (data-event-if) when the call is due. The call is made
 * also when its element has left the page during the wait, and not when its
 * component has. Tested on first-rendered content, on content hidden and
 * shown again by data-render, and in a child component inside a list row.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe('A debounced action', () => {
    let wildflower
    let host
    let log
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        log = []
        host = document.createElement('div')
        document.body.appendChild(host)
    })
    afterEach(() => { if (host && host.parentNode) host.parentNode.removeChild(host) })

    const $ = (sel) => host.querySelector(sel)
    const type = (el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })) }
    const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
    const click = (el) => { const e = new MouseEvent('click', { bubbles: true, cancelable: true }); el.dispatchEvent(e); return e }

    const places = ['first shown', 'hidden and shown again']
    if (hasFeature('lists')) places.push('in a child component inside a row')

    const mount = async (place, inner, def = {}) => {
        const c = `da-${++seq}`
        const names = ['go', 'enter', 'search', 'save', 'self', 'outer', 'pick']
        const methods = Object.fromEntries(names.map(n => [n, function (e, el, detail) { log.push(n + (n === 'save' ? ':' + el.value : '')) }]))
        wildflower.component(c, { state: { open: true, q: '', on: true, ...def }, ...methods })
        const own = `<div data-component="${c}"><div class="panel" data-render="open">${inner}</div></div>`
        if (place === 'in a child component inside a row') {
            const p = `da-p-${seq}`
            wildflower.component(p, { state: { rows: [{ id: 1 }, { id: 2 }] } })
            host.innerHTML = `<div data-component="${p}"><ul data-list="rows"><template><li>${own}</li></template></ul></div>`
        } else host.innerHTML = own
        wildflower.scan(host)
        await settle(200)
        const root = host.querySelector(`[data-component="${c}"]`)
        const ctx = wildflower.componentInstances.get(root.dataset.componentId).context
        if (place === 'hidden and shown again') {
            ctx.open = false
            await settle(60)
            expect($('.panel')).toBe(null)
            ctx.open = true
            await settle(60)
        }
        return { ctx, root }
    }

    for (const place of places) describe(place, () => {
        it('data-event-prevent prevents the event itself', async () => {
            await mount(place, '<a class="t" href="#da-gone" data-action="go" data-event-prevent data-event-debounce="40">x</a>')
            expect(click($('.t')).defaultPrevented).toBe(true)
            expect(click($('.t')).defaultPrevented).toBe(true)
            expect(log).toEqual([])
            await settle()
            expect(log).toEqual(['go'])
            expect(window.location.hash).not.toContain('da-gone')
        })

        it('without data-event-prevent the event is left alone: a checkbox is ticked', async () => {
            await mount(place, '<input class="t" type="checkbox" data-action="click:go" data-event-debounce="40">')
            $('.t').click()
            expect($('.t').checked).toBe(true)
            await settle()
            expect($('.t').checked).toBe(true)
            expect(log).toEqual(['go'])
        })

        it('data-event-stop stops the event itself', async () => {
            await mount(place, '<button class="t" data-action="go" data-event-stop data-event-debounce="40">x</button>')
            let seen = 0
            host.addEventListener('click', () => { seen++ })
            click($('.t'))
            await settle()
            expect(seen).toBe(0)
            expect(log).toEqual(['go'])
        })

        it('a key the action does not listen for does not replace one it does', async () => {
            await mount(place, '<input class="t" data-action="keydown:enter" data-event-key-enter data-event-debounce="40">')
            key($('.t'), 'Enter')
            key($('.t'), 'a')
            await settle()
            expect(log).toEqual(['enter'])
        })

        it('an event from a child does not replace one from the element, with data-event-self', async () => {
            await mount(place, '<div class="t" data-action="self" data-event-self data-event-debounce="40"><i>x</i></div>')
            click($('.t'))
            click($('.t i'))
            await settle()
            expect(log).toEqual(['self'])
        })

        it('data-event-if is asked when the call is due', async () => {
            const { ctx } = await mount(place, '<input class="t" data-model="q" data-action="input:search" data-event-if="q.length > 2" data-event-debounce="40">')
            for (const v of ['a', 'ab', 'abc']) type($('.t'), v)
            await settle()
            expect(log).toEqual(['search'])
            type($('.t'), 'abcd')
            type($('.t'), 'ab')
            await settle()
            expect(log).toEqual(['search'])
            type($('.t'), 'x')
            ctx.q = 'set by the app'
            await settle()
            expect(log).toEqual(['search', 'search'])
        })

        it('an event that does not meet data-event-if is not prevented', async () => {
            const { ctx } = await mount(place, '<a class="t" href="javascript:void 0" data-action="go" data-event-prevent data-event-if="on" data-event-debounce="40">x</a>', { on: false })
            expect(click($('.t')).defaultPrevented).toBe(false)
            await settle()
            expect(log).toEqual([])
            ctx.on = true
            expect(click($('.t')).defaultPrevented).toBe(true)
            await settle()
            expect(log).toEqual(['go'])
        })

        it('the call is made when its element is removed during the wait', async () => {
            const { ctx, root } = await mount(place, '<input class="t" data-action="input:save" data-event-debounce="40">')
            type($('.t'), 'last words')
            ctx.open = false
            await settle()
            expect(root.querySelector('.t')).toBe(null)
            expect(log).toEqual(['save:last words'])
        })

        it('the call is not made when its component is gone', async () => {
            const { root } = await mount(place, '<input class="t" data-action="input:save" data-event-debounce="40">')
            type($('.t'), 'x')
            wildflower.destroyComponent(root)
            root.remove()
            await settle()
            expect(log).toEqual([])
        })

        it('an action around it does not run for the same event', async () => {
            await mount(place, '<div data-action="outer"><button class="t" data-action="pick" data-event-debounce="40">x</button></div>')
            click($('.t'))
            await settle()
            expect(log).toEqual(['pick'])
        })
    })

    it('on() with a debounce calls once with the last event, and with a throttle once per window', async () => {
        const b = document.createElement('button')
        host.appendChild(b)
        const seen = []
        wildflower.on('click', b, (e, el) => seen.push(['debounce', e.n, el === b]), { debounce: 40 })
        wildflower.on('click', b, (e, el) => seen.push(['throttle', e.n, el === b]), { throttle: 100 })
        for (const n of [1, 2, 3]) { const e = new MouseEvent('click', { bubbles: true }); e.n = n; b.dispatchEvent(e) }
        expect(seen).toEqual([['throttle', 1, true]])
        await settle()
        expect(seen).toEqual([['throttle', 1, true], ['debounce', 3, true]])
    })

    it('quick events make one call, with the last event, and events apart make one each', async () => {
        const seen = []
        const c = `da-${++seq}`
        wildflower.component(c, { state: {}, save(e, el) { seen.push([e.n, el.value]) } })
        host.innerHTML = `<div data-component="${c}"><input class="t" data-action="input:save" data-event-debounce="60"></div>`
        wildflower.scan(host)
        await settle()
        const send = (n, v) => { const e = new Event('input', { bubbles: true }); e.n = n; $('.t').value = v; $('.t').dispatchEvent(e) }
        send(1, 'a'); send(2, 'ab'); send(3, 'abc')
        await settle(200)
        send(4, 'abcd')
        await settle(200)
        expect(seen).toEqual([[3, 'abc'], [4, 'abcd']])
    })
})
