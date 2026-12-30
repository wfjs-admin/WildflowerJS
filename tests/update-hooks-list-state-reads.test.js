/**
 * A list row that follows what is inside component state (an entry of an
 * array, a field of an object, a store's object) repaints as part of its
 * component: beforeUpdate sees the rows as they were, onUpdate sees them
 * changed, and the two run once for the frame.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('lists') ? describe : describe.skip
const settle = (ms = 80) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('update hooks around rows that read inside component state', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const KINDS = {
        'a class': [(e) => `<li><i class="r" data-bind-class="{ on: ${e} }" data-bind="name"></i></li>`, (el) => el.classList.contains('on')],
        'text': [(e) => `<li><i class="r" data-bind="${e} ? 'on' : 'off'"></i></li>`, (el) => el.textContent === 'on'],
        'a style': [(e) => `<li><i class="r" data-bind-style="{ color: ${e} ? 'red' : 'blue' }">x</i></li>`, (el) => el.style.color === 'red'],
    }
    const WRITES = {
        'an entry pushed to an array': ['picked.includes(id)', (c) => { c.picked.push(2) }],
        'a field of an object': ['id === ui.sel', (c) => { c.ui.sel = 2 }],
        'a key added to a map': ['flags[id]', (c) => { c.flags[2] = true }],
        'two of them in one turn': ['picked.includes(id) && flags[id]', (c) => { c.picked.push(2); c.flags[2] = true }],
    }

    for (const [kind, [row, on]] of Object.entries(KINDS)) {
        for (const [what, [expression, write]] of Object.entries(WRITES)) {
            it(`${kind}, ${what}: one pair, around the change`, async () => {
                const name = `uhlsr-${++seq}`
                const shown = () => [...container.querySelectorAll('.r')].map((el) => (on(el) ? 1 : 0)).join('')
                const log = []
                wildflower.component(name, {
                    state: {
                        items: [1, 2, 3].map((id) => ({ id, name: `n${id}` })),
                        picked: [], ui: { sel: 0 }, flags: {},
                    },
                    beforeUpdate() { log.push(['before', shown()]) },
                    onUpdate() { log.push(['after', shown()]) },
                })
                container.innerHTML = `<div data-component="${name}"><ul data-list="items" data-key="id"><template>${row(expression)}</template></ul></div>`
                wildflower.scan(container)
                await settle()
                expect(shown()).toBe('000')
                log.length = 0
                write(wildflower.getComponent(name))
                await settle()
                expect(shown()).toBe('010')
                expect(log).toEqual([['before', '000'], ['after', '010']])
            })
        }
    }
})
