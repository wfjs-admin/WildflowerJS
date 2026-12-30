/**
 * A server may leave out of a row an element the row's template has: a badge
 * printed only when there is one, a button only some users get. Each value
 * still goes to its own element, the row stays the same element with the text
 * typed into it, and what was left out appears.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') ? describe : describe.skip
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('a server-rendered row without one of the template\'s elements', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    const rows = () => [...container.querySelectorAll('ul > li')]
    // The bound elements of a row that are on the page, as name=text.
    const shown = (row) => [...row.querySelectorAll('[data-bind]')].map(el => `${el.getAttribute('data-bind')}=${el.textContent}`).join(' ')
    const mount = async (template, serverRows, definition = {}) => {
        const name = `omits-${++seq}`
        wildflower.component(name, { state: { people: [] }, ...definition })
        container.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="people" data-key="id"><template><li>${template}</li></template>${serverRows.join('')}</ul></div>`
        wildflower.scan(container)
        await settle(250)
        return wildflower.getComponent(name)
    }

    const NAME = '<i data-bind="name"></i>'
    const BADGE = '<b data-bind="badge"></b>'
    const CITY = '<u data-bind="city"></u>'
    const fresh = () => [{ id: 1, name: 'Ada2', badge: 'b1', city: 'Rome2' }, { id: 2, name: 'Bob2', badge: 'b2', city: 'Oslo2' }]
    const ways = {
        'its key bound in the row': { open: () => '<li>', key: (id) => `<s data-bind="id">${id}</s>`, tpl: '<s data-bind="id"></s>' },
        'its key in data-key': { open: (id) => `<li data-key="${id}">`, key: () => '', tpl: '' },
        'no key': { open: () => '<li>', key: () => '', tpl: '' }
    }

    for (const [way, { open, key, tpl }] of Object.entries(ways)) {
        const places = {
            first: [BADGE + NAME + CITY, '<i data-bind="name">Bob</i><u data-bind="city">Oslo</u>', 'badge=b2 name=Bob2 city=Oslo2'],
            middle: [NAME + BADGE + CITY, '<i data-bind="name">Bob</i><u data-bind="city">Oslo</u>', 'name=Bob2 badge=b2 city=Oslo2'],
            last: [NAME + CITY + BADGE, '<i data-bind="name">Bob</i><u data-bind="city">Oslo</u>', 'name=Bob2 city=Oslo2 badge=b2'],
            nested: [`<p>${NAME}<em>${BADGE}</em></p>${CITY}`, '<p><i data-bind="name">Bob</i><em></em></p><u data-bind="city">Oslo</u>', 'name=Bob2 badge=b2 city=Oslo2']
        }
        for (const [place, [template, bob, expected]] of Object.entries(places)) {
            it(`${way}, the ${place} element left out: one item is replaced`, async () => {
                const ada = template.replace('"name">', '"name">Ada').replace('"badge">', '"badge">x').replace('"city">', '"city">Rome')
                const c = await mount(tpl + template + '<input>', [
                    `${open(1)}${key(1)}${ada}<input></li>`,
                    `${open(2)}${key(2)}${bob}<input></li>`
                ])
                const row = rows()[1]
                const input = row.querySelector('input')
                input.value = 'half a wo'
                input.focus()
                c.people[1] = fresh()[1]
                await settle()
                expect(shown(rows()[1]).replace(/^id=2 /, '')).toBe(expected)
                expect(rows()[1]).toBe(row)
                expect(document.activeElement).toBe(input)
                expect(input.value).toBe('half a wo')
                c.people[1].city = 'Bergen'
                c.people[1].badge = 'b3'
                await settle()
                expect(shown(rows()[1])).toContain('city=Bergen')
                expect(shown(rows()[1])).toContain('badge=b3')
            })
        }

        it(`${way}: every item is replaced`, async () => {
            const c = await mount(tpl + NAME + BADGE + CITY, [
                `${open(1)}${key(1)}<i data-bind="name">Ada</i><b data-bind="badge">x</b><u data-bind="city">Rome</u></li>`,
                `${open(2)}${key(2)}<i data-bind="name">Bob</i><u data-bind="city">Oslo</u></li>`
            ])
            c.people = fresh()
            await settle()
            expect(rows().map(shown).map(t => t.replace(/^id=\d /, ''))).toEqual(['name=Ada2 badge=b1 city=Rome2', 'name=Bob2 badge=b2 city=Oslo2'])
        })
    }

    it('a write to another row leaves the typed text and the values', async () => {
        const c = await mount(NAME + BADGE + CITY + '<input>', [
            '<li data-key="1"><i data-bind="name">Ada</i><b data-bind="badge">x</b><u data-bind="city">Rome</u><input></li>',
            '<li data-key="2"><i data-bind="name">Bob</i><u data-bind="city">Oslo</u><input></li>'
        ])
        const input = rows()[1].querySelector('input')
        input.value = 'typing'
        input.focus()
        c.people[0].name = 'Ada2'
        await settle()
        expect(shown(rows()[0])).toBe('name=Ada2 badge=x city=Rome')
        expect(rows()[1].querySelector('[data-bind="name"]').textContent).toBe('Bob')
        expect(rows()[1].querySelector('[data-bind="city"]').textContent).toBe('Oslo')
        expect(document.activeElement).toBe(input)
        expect(input.value).toBe('typing')
    })

    it('a button left out: the others keep their own actions', async () => {
        const calls = []
        const c = await mount(`${NAME}<button data-action="edit">Edit</button><button data-action="remove">Remove</button>`, [
            '<li data-key="1"><i data-bind="name">Ada</i><button data-action="edit">Edit</button><button data-action="remove">Remove</button></li>',
            '<li data-key="2"><i data-bind="name">Bob</i><button data-action="remove">Remove</button></li>'
        ], { edit() { calls.push('edit') }, remove() { calls.push('remove') } })
        c.people[1] = fresh()[1]
        await settle()
        for (const button of rows()[1].querySelectorAll('button')) button.click()
        await settle()
        expect([...rows()[1].querySelectorAll('button')].map(b => b.textContent)).toEqual(['Edit', 'Remove'])
        expect(calls).toEqual(['edit', 'remove'])
    })

    it('a data-render element left out, its condition false: it stays out, then comes', async () => {
        const c = await mount('<i data-bind="name"></i><b data-render="badge" data-bind="badge"></b><u data-bind="city"></u>', [
            '<li data-key="1"><i data-bind="name">Ada</i><b data-render="badge" data-bind="badge">x</b><u data-bind="city">Rome</u></li>',
            '<li data-key="2"><i data-bind="name">Bob</i><u data-bind="city">Oslo</u></li>'
        ])
        const row = rows()[1]
        c.people[1] = { id: 2, name: 'Bob2', badge: '', city: 'Oslo2' }
        await settle()
        expect(shown(rows()[1])).toBe('name=Bob2 city=Oslo2')
        c.people[1].badge = 'new'
        await settle()
        expect(shown(rows()[1])).toBe('name=Bob2 badge=new city=Oslo2')
        expect(rows()[1]).toBe(row)
    })

    it('a second copy of the component, whose template is already compiled', async () => {
        const name = `omits-${++seq}`
        const copies = []
        wildflower.component(name, { state: { people: [] }, init() { copies.push(this) } })
        const copy = () => `<div data-component="${name}" data-ssr="true"><ul data-list="people" data-key="id"><template><li>${NAME}${BADGE}${CITY}</li></template><li data-key="1"><i data-bind="name">Ada</i><b data-bind="badge">x</b><u data-bind="city">Rome</u></li><li data-key="2"><i data-bind="name">Bob</i><u data-bind="city">Oslo</u></li></ul></div>`
        container.innerHTML = copy()
        wildflower.scan(container)
        await settle(250)
        copies[0].people = fresh()
        await settle()
        const second = document.createElement('div')
        second.innerHTML = copy()
        container.appendChild(second)
        wildflower.scan(second)
        await settle(250)
        const last = () => second.querySelectorAll('ul > li')[1]
        expect(last().querySelector('[data-bind="name"]').textContent).toBe('Bob')
        expect(last().querySelector('[data-bind="city"]').textContent).toBe('Oslo')
        copies[1].people[1] = fresh()[1]
        await settle()
        expect(shown(last())).toBe('name=Bob2 badge=b2 city=Oslo2')
    })

    it('an element the template does not have, before a bound one: every value is in its own element', async () => {
        const c = await mount(NAME + CITY, [
            '<li data-key="1"><i data-bind="name">Ada</i><u data-bind="city">Rome</u></li>',
            '<li data-key="2"><i data-bind="name">Bob</i><strong>VIP</strong><u data-bind="city">Oslo</u></li>'
        ])
        c.people[1] = fresh()[1]
        await settle()
        expect(shown(rows()[1])).toBe('name=Bob2 city=Oslo2')
        expect(rows().length).toBe(2)
    })
})
