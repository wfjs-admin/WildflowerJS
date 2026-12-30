/**
 * Server-rendered text stays on the page while the page becomes active and
 * when something else is written, and a field emptied by the app is emptied
 * on the page.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') ? describe : describe.skip
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('server-rendered text is not blanked', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    // Every text the page shows from the first scan on, blanks included.
    const watch = () => {
        const seen = []
        const look = () => {
            const h = container.querySelector('h1')
            const rows = [...container.querySelectorAll('li b')].map(b => b.textContent)
            seen.push([h ? h.textContent : null, ...rows].join('|'))
        }
        const mo = new MutationObserver(look)
        mo.observe(container, { childList: true, subtree: true, characterData: true })
        return { seen, stop: () => mo.disconnect() }
    }
    const mount = async (state) => {
        const c = `nb-${++seq}`
        wildflower.component(c, { state })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><h1 data-bind="title">Server title</h1><i data-bind="count">4</i><ul data-list="items"><template><li><b data-bind="name"></b></li></template><li data-key="1"><b data-bind="name">One</b></li><li data-key="2"><b data-bind="name">Two</b></li><li data-key="3"><b data-bind="name">Three</b></li></ul></div>`
        const w = watch()
        wildflower.scan(container)
        await settle(250)
        return { c: wildflower.getComponent(c), w }
    }
    const names = () => [...container.querySelectorAll('li b')].map(b => b.textContent)

    it('empty declared state does not blank it while the page becomes active, or when another field is written', async () => {
        const { c, w } = await mount({ title: '', count: 0, items: [] })
        c.count = 5
        await settle()
        w.stop()
        expect(container.querySelector('i').textContent).toBe('5')
        expect(container.querySelector('h1').textContent).toBe('Server title')
        expect(names()).toEqual(['One', 'Two', 'Three'])
        expect(w.seen.filter(s => s !== 'Server title|One|Two|Three')).toEqual([])
    })

    it('a write to one row leaves the text of the others', async () => {
        const { c, w } = await mount({ title: '', count: 0, items: [] })
        c.items[1].name = 'Two!'
        await settle()
        w.stop()
        expect(names()).toEqual(['One', 'Two!', 'Three'])
        expect(w.seen.filter(s => !/^Server title\|One\|Two!?\|Three$/.test(s))).toEqual([])
    })

    it('a field the app empties is emptied on the page', async () => {
        const { c, w } = await mount({ title: '', count: 0, items: [] })
        c.items[1].name = ''
        c.title = ''
        await settle()
        w.stop()
        expect(names()).toEqual(['One', '', 'Three'])
        expect(container.querySelector('h1').textContent).toBe('')
    })

    for (const count of [3, 6]) for (const empty of ['', null]) {
        it(`an item replaced by one whose field is ${empty === '' ? 'an empty string' : 'null'} shows no text, in a list of ${count}`, async () => {
            const c = `nb-${++seq}`
            wildflower.component(c, { state: { items: [] } })
            const li = (i) => `<li data-key="${i}"><i data-bind="id">${i}</i><b data-bind="name">n${i}</b></li>`
            container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul data-list="items" data-key="id"><template><li><i data-bind="id"></i><b data-bind="name"></b></li></template>${Array.from({ length: count }, (_, i) => li(i + 1)).join('')}</ul></div>`
            wildflower.scan(container)
            await settle(250)
            const ctx = wildflower.getComponent(c)
            ctx.items[1] = { id: ctx.items[1].id, name: empty }
            await settle()
            expect(names()).toEqual(Array.from({ length: count }, (_, i) => i === 1 ? '' : `n${i + 1}`))
        })
    }

    it('a hook registered with addBeforeContentUpdateHook is accepted and changes nothing', async () => {
        const { c, w } = await mount({ title: '', count: 0, items: [] })
        w.stop()
        let calls = 0
        wildflower.addBeforeContentUpdateHook(() => { calls++; return true })
        c.title = 'New title'
        c.items[0].name = 'Uno'
        await settle()
        expect(calls).toBe(0)
        expect(container.querySelector('h1').textContent).toBe('New title')
        expect(names()).toEqual(['Uno', 'Two', 'Three'])
    })
})
