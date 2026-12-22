/**
 * A row action clicked on server-rendered rows after a late
 * wildflower.component() returns and before its first timers run: the
 * state a tap queued during a long script lands in, since browsers dispatch
 * input ahead of timers. The call is queued until init and works out its row
 * when it replays, once the rows are live. An action whose element an earlier
 * replayed action removed does not run (development builds warn, WF-608).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') ? describe : describe.skip
const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('SSR: a row action replayed after a late registration', () => {
    let wildflower, container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    const markup = (name) => `<div data-component="${name}" data-ssr="true">
      <ul data-list="items" data-key="id">
        <template><li><span class="n" data-bind="name"></span><button class="rm" data-action="remove">x</button></li></template>
        <li data-seed='{"id":1}'><span class="n" data-bind="name">A</span><button class="rm" data-action="remove">x</button></li>
        <li data-seed='{"id":2}'><span class="n" data-bind="name">B</span><button class="rm" data-action="remove">x</button></li>
        <li data-seed='{"id":3}'><span class="n" data-bind="name">C</span><button class="rm" data-action="remove">x</button></li>
        <li data-seed='{"id":4}'><span class="n" data-bind="name">D</span><button class="rm" data-action="remove">x</button></li>
      </ul></div>`
    const names = () => [...container.querySelectorAll('li')].map(li => li.querySelector('.n').textContent)

    it('the handler is told the row that was clicked', async () => {
        const name = 'ssr-replay-row-' + (++seq)
        container.innerHTML = markup(name)
        const calls = []
        wildflower.component(name, {
            state: { items: [] },
            remove(e, el, d) {
                calls.push({ item: d.item && d.item.name, index: d.index })
                this.items.splice(d.index, 1)
            }
        })
        // Same task as the registration: no timer has run.
        container.querySelectorAll('.rm')[2].click()
        await settle()
        expect(calls).toEqual([{ item: 'C', index: 2 }])
        expect(names()).toEqual(['A', 'B', 'D'])
    })

    it('a second queued click on a row the first one removed does not run', async () => {
        const name = 'ssr-replay-row-' + (++seq)
        container.innerHTML = markup(name)
        const calls = []
        wildflower.component(name, {
            state: { items: [] },
            remove(e, el, d) {
                calls.push(d.item && d.item.name)
                this.items.splice(d.index, 1)
            }
        })
        const btn = container.querySelectorAll('.rm')[2]
        btn.click()
        btn.click()
        await settle()
        // Without the drop, the second call would remove D, now at C's index.
        expect(calls).toEqual(['C'])
        expect(names()).toEqual(['A', 'B', 'D'])
    })

    it('the same click one task later is told its row too', async () => {
        const name = 'ssr-replay-row-' + (++seq)
        container.innerHTML = markup(name)
        const calls = []
        wildflower.component(name, {
            state: { items: [] },
            remove(e, el, d) { calls.push({ item: d.item && d.item.name, index: d.index }); this.items.splice(d.index, 1) }
        })
        await new Promise(r => setTimeout(r, 0))
        container.querySelectorAll('.rm')[2].click()
        await settle()
        expect(calls).toEqual([{ item: 'C', index: 2 }])
        expect(names()).toEqual(['A', 'B', 'D'])
    })
})

describe.skipIf(!hasFeature('lists'))('A queued row action on a client list', () => {
    let wildflower, container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    // The component subscribes to a store whose init() waits, so its own
    // init() waits too while its rows are drawn: clicks made meanwhile are
    // queued and replay after it.
    const mount = async (def, keyAttr = '') => {
        const name = 'replay-client-' + (++seq)
        let release
        const gate = new Promise(r => { release = r })
        wildflower.store(name + '-store', { state: { ready: false }, async init() { await gate; this.ready = true } })
        wildflower.component(name, {
            subscribe: [name + '-store'],
            state: { items: [{ id: 1, name: 'A', sel: false }, { id: 2, name: 'B', sel: false }, { id: 3, name: 'C', sel: false }] },
            ...def
        })
        container.innerHTML = `<div data-component="${name}"><ul data-list="items" ${keyAttr}>
            <template><li><span class="n" data-bind="name"></span><button class="b" data-action="pick">x</button></li></template></ul></div>`
        wildflower.scan(container)
        await settle(80)
        const inst = wildflower.getComponentsByType(name)[0]
        expect(inst._initReady).toBeFalsy()
        expect(container.querySelectorAll('.b').length).toBe(3)
        return { inst, release }
    }

    it('runs after init() replaced the array with copies', async () => {
        const calls = []
        const { inst, release } = await mount({
            init() { this.items = this.items.map(x => ({ ...x })) },
            pick(e, el, d) { calls.push(d.item.name) }
        })
        container.querySelectorAll('.b')[1].click()
        expect(inst._pendingActions.length).toBe(1)
        release()
        await settle()
        expect(calls).toEqual(['B'])
    })

    it('two queued clicks on different rows both run after init() replaced the items with same-id copies', async () => {
        // A list without data-key is keyed by id, as the renderer keys it.
        const calls = []
        const { inst, release } = await mount({
            init() { this.items = this.items.map(x => ({ ...x })) },
            pick(e, el, d) { calls.push(d.item.name) }
        })
        const btns = container.querySelectorAll('.b')
        btns[1].click()
        btns[2].click()
        expect(inst._pendingActions.length).toBe(2)
        release()
        await settle()
        expect(calls).toEqual(['B', 'C'])
    })

    it('on a keyed list, two queued clicks after a handler that rewrites every row both run', async () => {
        const { inst, release } = await mount({
            pick(e, el, d) { const id = d.item.id; this.items = this.items.map(x => ({ ...x, sel: x.id === id })) }
        }, 'data-key="id"')
        const btns = container.querySelectorAll('.b')
        btns[0].click()
        btns[1].click()
        expect(inst._pendingActions.length).toBe(2)
        release()
        await settle()
        expect(inst.state.items.map(x => x.sel)).toEqual([false, true, false])
    })
})

describe.skipIf(isMinifiedBuild() || !hasFeature('ssr'))('WF-608: a queued action whose element is gone', () => {
    let wildflower, container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    it('warns when it drops the action', async () => {
        const lines = []
        const orig = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
        try {
            const name = 'ssr-replay-gone-' + (++seq)
            container.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="items">
                <template><li><span data-bind="name"></span><button class="rm" data-action="remove">x</button></li></template>
                <li><span data-bind="name">A</span><button class="rm" data-action="remove">x</button></li></ul></div>`
            wildflower.component(name, { state: { items: [] }, remove(e, el, d) { this.items.splice(d.index, 1) } })
            const btn = container.querySelector('.rm')
            btn.click()
            btn.click()
            await settle()
        } finally {
            console.warn = orig
        }
        const hits = lines.filter(l => l.includes('WF-608') && !l.includes('Docs:'))
        expect(hits.length).toBe(1)
        expect(hits[0]).toContain('remove')
    })
})
