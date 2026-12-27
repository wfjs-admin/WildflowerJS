/**
 * An item of a data-template-key list replaced by a new object under the same
 * key, as a refetch does, is painted with the bindings of its row's own
 * template. The templates here differ in shape, so another template's bindings
 * would land on the wrong elements.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled } from './helpers/load-framework.js'

const describeIfLists = hasFeature('lists') ? describe : describe.skip
const settle = (ms = 60) => new Promise(r => setTimeout(r, ms))
let seq = 0

const PLAIN = '<template data-type="plain"><li class="plain"><b data-bind="name"></b></li></template>'
const MARKED = '<template data-type="marked"><li class="marked" data-bind-class="{ sel: id === selected }"><i data-bind="tag"></i><b data-bind="name"></b></li></template>'
const RICH = `<template data-type="rich"><li class="rich"><p data-show="open">more</p><span data-bind-class="{ hot: hot }">
    <a data-bind-attr="{ href: link }" data-bind="name"></a></span><em data-render="tag"><u data-bind="tag"></u></em></li></template>`

describeIfLists('data-template-key: an item replaced under its key', () => {
    let wildflower
    let container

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
        container.remove()
    })

    const items = (n) => ['plain', 'marked', 'rich', 'marked', 'plain'].map((kind, i) => ({
        id: i + 1, kind, name: `${n}${i + 1}`, tag: `t${n}`, open: n === 'b', hot: n === 'b', link: `#${n}`
    }))
    const mount = async (templates, rows) => {
        const name = `tkr-${++seq}`
        let context
        wildflower.component(name, { state: { selected: 2, rows }, init() { context = this } })
        container.innerHTML = `<div data-component="${name}"><ul data-list="rows" data-key="id" data-template-key="kind">${templates}</ul></div>`
        wildflower.scan(container)
        await whenSettled()
        await settle()
        return context
    }
    const shown = () => [...container.querySelectorAll('li')].map(li => {
        const text = (selector) => li.querySelector(selector)?.textContent
        if (li.classList.contains('plain')) return `plain ${text('b')}`
        if (li.classList.contains('marked')) return `marked${li.classList.contains('sel') ? ' sel' : ''} ${text('i')} ${text('b')}`
        return `rich ${li.querySelector('p').style.display === 'none' ? 'shut' : 'open'} ${li.querySelector('span').classList.contains('hot') ? 'hot' : 'cold'} ${text('a')} ${li.querySelector('a').getAttribute('href')} ${text('u')}`
    })
    const A = ['plain a1', 'marked sel ta a2', 'rich shut cold a3 #a ta', 'marked ta a4', 'plain a5']
    const B = ['plain b1', 'marked sel tb b2', 'rich open hot b3 #b tb', 'marked tb b4', 'plain b5']

    for (const [order, templates] of [
        ['the plain template first', PLAIN + MARKED + RICH],
        ['the marked template first', MARKED + RICH + PLAIN],
        ['the rich template first', RICH + PLAIN + MARKED]
    ]) {
        it(`every item, ${order}`, async () => {
            const c = await mount(templates, items('a'))
            expect(shown()).toEqual(A)
            const rows = [...container.querySelectorAll('li')]
            c.rows = items('b')
            await settle()
            expect(shown()).toEqual(B)
            expect([...container.querySelectorAll('li')]).toEqual(rows)
            c.rows = items('a')
            await settle()
            expect(shown()).toEqual(A)
        })

        it(`one item at a time, ${order}`, async () => {
            const c = await mount(templates, items('a'))
            const expected = [...A]
            for (let i = 0; i < 5; i++) {
                c.rows[i] = items('b')[i]
                expected[i] = B[i]
                await settle()
                expect(shown()).toEqual(expected)
            }
        })
    }

    it('a row replaced follows its new item and the selection', async () => {
        const c = await mount(PLAIN + MARKED + RICH, items('a'))
        c.rows = items('b')
        await settle()
        c.rows[3].name = 'new'
        c.rows[2].open = false
        c.selected = 4
        await settle()
        expect(shown()).toEqual(['plain b1', 'marked tb b2', 'rich shut hot b3 #b tb', 'marked sel tb new', 'plain b5'])
    })
})
