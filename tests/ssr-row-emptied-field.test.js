/**
 * An item of a server-rendered list replaced by one whose field is empty shows
 * no text for it. Text the item does not own stays: a nested list's rows, a
 * child component's text, and a store's value.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') ? describe : describe.skip
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('a server-rendered row whose item is replaced by one with an empty field', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const nth = (count) => Array.from({ length: count }, (_, i) => i + 1)
    const mount = async (template, row, count, state = {}) => {
        const c = `ef-${++seq}`
        wildflower.component(c, { state: { items: [], ...state } })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul class="outer" data-list="items" data-key="id"><template>${template}</template>${nth(count).map(row).join('')}</ul></div>`
        wildflower.scan(container)
        await settle(250)
        return wildflower.getComponent(c)
    }
    const texts = (sel) => [...container.querySelectorAll(`ul.outer > li ${sel}`)].map(e => e.textContent)
    const T = '<li><i data-bind="id"></i><b data-bind="name"></b></li>'
    const R = (i) => `<li data-key="${i}"><i data-bind="id">${i}</i><b data-bind="name">n${i}</b></li>`

    for (const count of [3, 6]) for (const [what, make] of [
        ['an empty string', (id) => ({ id, name: '' })],
        ['null', (id) => ({ id, name: null })],
    ]) {
        it(`${what}, in a list of ${count}`, async () => {
            const ctx = await mount(T, R, count)
            ctx.items[1] = make(ctx.items[1].id)
            await settle()
            expect(texts('b')).toEqual(nth(count).map(i => i === 2 ? '' : `n${i}`))
            ctx.items[1] = { id: ctx.items[1].id, name: 'back' }
            await settle()
            expect(texts('b')).toEqual(nth(count).map(i => i === 2 ? 'back' : `n${i}`))
        })
    }

    it('a text on the row element itself', async () => {
        const ctx = await mount('<li data-bind="name"></li>', (i) => `<li data-bind="name">n${i}</li>`, 6)
        ctx.items[1] = { name: '' }
        await settle()
        expect([...container.querySelectorAll('ul.outer > li')].map(e => e.textContent)).toEqual(['n1', '', 'n3', 'n4', 'n5', 'n6'])
    })

    it('a nested list and a child component in the row keep their text', async () => {
        const kid = `ef-kid-${++seq}`
        wildflower.component(kid, { state: { note: 'kid' } })
        const inner = (rows) => `<ul data-list="cells"><template><li><u data-bind="note"></u></li></template>${rows}</ul><div data-component="${kid}"><s data-bind="note">${rows ? 'kid' : ''}</s></div>`
        const ctx = await mount(
            `<li><b data-bind="name"></b><em data-bind="note"></em>${inner('')}</li>`,
            (i) => `<li><b data-bind="name">n${i}</b><em data-bind="note">note${i}</em>${inner(`<li><u data-bind="note">c${i}</u></li>`)}</li>`, 6)
        ctx.items[1] = { name: '', note: '', cells: [{ note: 'c2' }] }
        await settle()
        expect(texts('b')).toEqual(['n1', '', 'n3', 'n4', 'n5', 'n6'])
        expect(texts('em')).toEqual(['note1', '', 'note3', 'note4', 'note5', 'note6'])
        expect(texts('u')).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6'])
        expect(texts('s')).toEqual(['kid', 'kid', 'kid', 'kid', 'kid', 'kid'])
    })

    it('a store\'s value in the row stays', async () => {
        const s = `efs${++seq}`
        wildflower.store(s, { state: { unit: 'kg' } })
        const ctx = await mount(
            `<li><b data-bind="name"></b><u data-bind="$${s}.unit"></u></li>`,
            (i) => `<li><b data-bind="name">n${i}</b><u data-bind="$${s}.unit">kg</u></li>`, 6)
        ctx.items[1] = { name: '' }
        await settle()
        expect(texts('b')).toEqual(['n1', '', 'n3', 'n4', 'n5', 'n6'])
        expect(texts('u')).toEqual(['kg', 'kg', 'kg', 'kg', 'kg', 'kg'])
    })
})
