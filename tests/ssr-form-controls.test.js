/**
 * A form control in server-rendered markup gives the value the client reads
 * from it when the user changes it: a checkbox its checked state, a radio
 * group the checked radio's value (none checked leaves the declared value), a
 * multiple select its selected values, a number or range input a number, and
 * data-model-number / data-model-trim apply. The control is not changed by
 * adopting it. An explicit data-type decides the value. A
 * data-query row reads its bindings the same way.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const describeIfLists = hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip
const describeIfQuery = hasFeature('ssr') && hasFeature('lists') && hasFeature('query') ? describe : describe.skip
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
let seq = 0
const uname = (p) => `ssr-ctl-${p}-${++seq}`

let wildflower
let container
let realFetch

const setup = () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        realFetch = window.fetch
        window.fetch = () => new Promise(() => {})
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => { window.fetch = realFetch; container.remove() })
}

const adopt = async (name, def, inner) => {
    wildflower.component(name, def)
    container.innerHTML = `<div data-component="${name}" data-ssr="true">${inner}</div>`
    wildflower.scan(container)
    await settle()
    return wildflower.getComponentsByType(name)[0]
}

describeIfSSR('SSR: a form control gives the value the client reads from it', () => {
    setup()

    it('an unchecked checkbox gives false and stays unchecked', async () => {
        const inst = await adopt(uname('cb'), { state: { agree: true } }, `
            <input class="cb" type="checkbox" data-model="agree">
            <p class="thanks" data-show="agree">Thanks</p>`)
        expect(inst.state.agree).toBe(false)
        expect(container.querySelector('.cb').checked).toBe(false)
        expect(container.querySelector('.thanks').style.display).toBe('none')
    })

    it('a checked checkbox with a value gives true', async () => {
        const inst = await adopt(uname('cbv'), { state: { news: false } },
            '<input type="checkbox" data-model="news" value="yes" checked>')
        expect(inst.state.news).toBe(true)
    })

    it('a radio group gives the checked radio, and the checked radio stays', async () => {
        const inst = await adopt(uname('radio'), { state: { size: 's' } }, `
            <input type="radio" name="sz" data-model="size" value="s">
            <input class="m" type="radio" name="sz" data-model="size" value="m" checked>
            <input class="l" type="radio" name="sz" data-model="size" value="l">`)
        expect(inst.state.size).toBe('m')
        expect(container.querySelector('.m').checked).toBe(true)
        expect(container.querySelector('.l').checked).toBe(false)
    })

    it('a radio group with none checked leaves the declared value', async () => {
        const inst = await adopt(uname('radio0'), { state: { plan: '' } }, `
            <input type="radio" name="pl" data-model="plan" value="free">
            <input type="radio" name="pl" data-model="plan" value="pro">`)
        expect(inst.state.plan).toBe('')
    })

    it('a multiple select gives its selected values and keeps them selected', async () => {
        const inst = await adopt(uname('multi'), { state: { tags: [] } }, `
            <select class="s" multiple data-model="tags">
              <option value="a" selected>A</option><option value="b">B</option><option value="c" selected>C</option>
            </select>`)
        expect(plain(inst.state.tags)).toEqual(['a', 'c'])
        expect([...container.querySelector('.s').options].map(o => o.selected)).toEqual([true, false, true])
    })

    it('number and range inputs give numbers', async () => {
        const inst = await adopt(uname('num'), { state: { qty: 0, vol: 0 } }, `
            <input type="number" data-model="qty" value="3"><input type="range" data-model="vol" value="40">
            <span class="t" data-bind="qty + 1">4</span>`)
        expect(inst.state.qty).toBe(3)
        expect(inst.state.vol).toBe(40)
        expect(container.querySelector('.t').textContent).toBe('4')
    })

    it('an empty number input gives an empty string, as the client reads it', async () => {
        const inst = await adopt(uname('num0'), { state: { qty: 1 } }, '<input type="number" data-model="qty" value="">')
        expect(inst.state.qty).toBe('')
    })

    it('data-model-number and data-model-trim apply', async () => {
        const inst = await adopt(uname('mods'), { state: { price: 0, nick: '' } }, `
            <input data-model="price" data-model-number value="3.50">
            <input data-model="nick" data-model-trim value="  ada  ">`)
        expect(inst.state.price).toBe(3.5)
        expect(inst.state.nick).toBe('ada')
    })

    it('an explicit data-type still decides the value', async () => {
        const inst = await adopt(uname('typed'), { state: { n: 5, ok: false } }, `
            <input data-model="n" data-type="number" value="">
            <input type="checkbox" data-model="ok" data-type="boolean" checked>`)
        expect(inst.state.n).toBe(0)
        expect(inst.state.ok).toBe(true)
    })

    it('a number or trimmed control keeps the text the server wrote', async () => {
        const inst = await adopt(uname('keep'), { state: { price: 0, nick: '' } }, `
            <input class="p" type="number" data-model="price" value="3.50">
            <input class="n" data-model="nick" data-model-trim value="  ada  ">`)
        expect(inst.state.price).toBe(3.5)
        expect(container.querySelector('.p').value).toBe('3.50')
        expect(container.querySelector('.n').value).toBe('  ada  ')
        inst.state.price = 4
        await settle(50)
        expect(container.querySelector('.p').value).toBe('4')
    })

    it('data-bind on a checkbox binds its value and leaves the control as served', async () => {
        const inst = await adopt(uname('bindcb'), { state: { flag: '' } },
            '<input class="f" type="checkbox" data-bind="flag" value="yes" checked>')
        expect(inst.state.flag).toBe('yes')
        expect(container.querySelector('.f').value).toBe('yes')
        expect(container.querySelector('.f').checked).toBe(true)
    })

    it('an untyped checkbox with a typed text echo gives the box\'s state', async () => {
        const inst = await adopt(uname('echo'), { state: { agree: false } },
            '<input type="checkbox" data-model="agree" checked><span data-bind="agree" data-type="boolean">true</span>')
        expect(inst.state.agree).toBe(true)
    })
})

describeIfLists('SSR: controls in server rows', () => {
    setup()

    it('row checkboxes give each row its own state', async () => {
        const inst = await adopt(uname('rows'), { state: { todos: [] } }, `
            <ul data-list="todos"><template><li><input type="checkbox" data-model="done"><span data-bind="text"></span></li></template>
              <li><input type="checkbox" data-model="done"><span data-bind="text">Write</span></li>
              <li><input type="checkbox" data-model="done" checked><span data-bind="text">Ship</span></li></ul>`)
        expect(plain(inst.state.todos)).toEqual([{ done: false, text: 'Write' }, { done: true, text: 'Ship' }])
    })
})

describeIfQuery('SSR: a data-query row reads its bindings as a component does', () => {
    setup()

    const mountRow = async (rowInner, tplInner) => {
        const q = uname('q').replace(/-/g, '_'); const c = uname('h')
        wildflower.query(q, { from: `/api/${q}.json`, key: 'id' })
        wildflower.component(c, { state: {} })
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul data-query="${q}">` +
            `<template><li>${tplInner}</li></template><li data-seed='{"id":1}'>${rowInner}</li></ul></div>`
        wildflower.scan(container)
        await settle()
        return wildflower.getStore(q).rows[0]
    }

    it('data-type="json" gives an object', async () => {
        const row = await mountRow('<b data-bind="cfg" data-type="json">{"a":1}</b>', '<b data-bind="cfg"></b>')
        expect(plain(row.cfg)).toEqual({ a: 1 })
    })

    it('a checked checkbox gives true', async () => {
        const row = await mountRow('<input type="checkbox" data-bind="done" data-type="boolean" checked>', '<input type="checkbox" data-bind="done">')
        expect(row.done).toBe(true)
    })

    it('a data-model checkbox is read and stays checked', async () => {
        const row = await mountRow('<input class="d" type="checkbox" data-model="done" checked><span data-bind="text">Ship</span>',
            '<input type="checkbox" data-model="done"><span data-bind="text"></span>')
        expect(row.done).toBe(true)
        expect(row.text).toBe('Ship')
        expect(container.querySelector('.d').checked).toBe(true)
    })
})
