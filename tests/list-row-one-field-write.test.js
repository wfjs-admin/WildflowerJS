/**
 * A write to one field of an item repaints every binding of the row that reads
 * that field, whichever kinds share it and whether the binding is on the row's
 * own element or inside it. A binding that does not read the field keeps what
 * it shows, so markup inside it is not rebuilt.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('lists') ? describe : describe.skip
const settle = (ms = 60) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('a write to one field of a list item', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const mount = async (row, state = {}) => {
        const c = `ofw-${++seq}`
        wildflower.component(c, { state: { items: [{ id: 1, word: 'a', on: false, n: 1 }, { id: 2, word: 'b', on: true, n: 2 }], ...state } })
        container.innerHTML = `<div data-component="${c}"><ul data-list="items" data-key="id"><template>${row}</template></ul></div>`
        wildflower.scan(container)
        await settle()
        return wildflower.getComponent(c)
    }
    const row = (i = 0) => container.querySelectorAll('ul > li')[i]
    const at = (sel, i = 0) => row(i).querySelector(sel)
    const shown = (el) => getComputedStyle(el).display !== 'none'

    // Each: the row, the write, and what the first row shows before and after.
    const CASES = [
        ['a class on the row', '<li data-bind-class="{ on: on }"><b data-bind="word"></b></li>', 'on', true, () => row().classList.contains('on'), false, true],
        ['a class on the row beside text that reads the same field', '<li data-bind-class="{ on: word === \'z\' }"><b data-bind="word"></b></li>', 'word', 'z', () => [row().classList.contains('on'), at('b').textContent], [false, 'a'], [true, 'z']],
        ['text on the row', '<li data-bind="word"></li>', 'word', 'z', () => row().textContent, 'a', 'z'],
        ['text on the row beside a class on it', '<li data-bind="word" data-bind-class="{ on: on }"></li>', 'word', 'z', () => row().textContent, 'a', 'z'],
        ['a style on the row', '<li data-bind-style="{ opacity: on ? 1 : 0.5 }"><b data-bind="word"></b></li>', 'on', true, () => row().style.opacity, '0.5', '1'],
        ['an attribute on the row', '<li data-bind-attr="{ title: word }"><b data-bind="word"></b></li>', 'word', 'z', () => [row().title, at('b').textContent], ['a', 'a'], ['z', 'z']],
        ['a show on the row', '<li data-show="on"><b data-bind="word"></b></li>', 'on', true, () => shown(row()), false, true],
        ['a negated show', '<li><b data-bind="word"></b><i data-show="!on">off</i></li>', 'on', true, () => shown(at('i')), true, false],
        ['a show of an expression', '<li><b data-bind="word"></b><i data-show="n > 5">many</i></li>', 'n', 9, () => shown(at('i')), false, true],
        ['a render that reveals text of another field', '<li><b data-bind="n"></b><i data-render="on"><u data-bind="word"></u></i></li>', 'on', true, () => at('u') && at('u').textContent, null, 'a'],
        ['a negated render', '<li><b data-bind="word"></b><i data-render="!on">off</i></li>', 'on', true, () => !!at('i'), true, false],
        ['html', '<li><b data-bind="n"></b><i data-bind-html="word"></i></li>', 'word', '<u>z</u>', () => at('i').innerHTML, 'a', '<u>z</u>'],
        ['a model', '<li><b data-bind="n"></b><input data-model="word"></li>', 'word', 'z', () => at('input').value, 'a', 'z'],
        ['two texts of one field', '<li><b data-bind="word"></b><i data-bind="word"></i></li>', 'word', 'z', () => [at('b').textContent, at('i').textContent], ['a', 'a'], ['z', 'z']],
        ['text, an expression, a class, a style, an attribute, a show, and a model of one field',
            `<li><b data-bind="word"></b><i data-bind="word + '!'"></i><s data-bind-class="{ on: word === 'z' }"></s><u data-bind-style="{ opacity: word === 'z' ? 1 : 0.5 }"></u><a data-bind-attr="{ title: word }"></a><em data-show="word === 'z'">z</em><input data-model="word"></li>`,
            'word', 'z',
            () => [at('b').textContent, at('i').textContent, at('s').classList.contains('on'), at('u').style.opacity, at('a').title, shown(at('em')), at('input').value],
            ['a', 'a!', false, '0.5', 'a', false, 'a'], ['z', 'z!', true, '1', 'z', true, 'z']],
    ]
    for (const [label, html, field, value, read, before, after] of CASES) {
        it(label, async () => {
            const c = await mount(html)
            const other = row(1) ? row(1).outerHTML : ''
            expect(read()).toEqual(before)
            const first = c.items[0][field]
            c.items[0][field] = value
            await settle()
            expect(read()).toEqual(after)
            c.items[0][field] = first
            await settle()
            expect(read()).toEqual(before)
            c.items[0][field] = value
            await settle()
            expect(read()).toEqual(after)
            expect(row(1) ? row(1).outerHTML : '').toBe(other)
        })
    }

    it('markup bound to another field is not rebuilt', async () => {
        const c = await mount('<li><i data-bind-html="word"></i><b data-bind="n + 1"></b><s data-show="on">on</s></li>', {
            items: [{ id: 1, word: '<input class="typed">', on: false, n: 1 }]
        })
        const typed = at('.typed')
        typed.value = 'half a word'
        c.items[0].n = 5
        c.items[0].on = true
        await settle()
        expect(at('b').textContent).toBe('6')
        expect(shown(at('s'))).toBe(true)
        expect(at('.typed')).toBe(typed)
        expect(typed.value).toBe('half a word')
    })
})
