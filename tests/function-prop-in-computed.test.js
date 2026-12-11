/**
 * A parent method passed to a child as a prop (data-prop-render="label") is
 * the parent's method from the child's first render: a child computed that
 * calls it gets its result at once, and not only after a later write to the
 * parent. The initial scan is run down both mount paths.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'
import { INIT_PATHS } from './helpers/init-paths.js'

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe('a function prop called in a child computed', () => {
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

    const text = (selector) => container.querySelector(selector).textContent

    describe.each(Object.entries(INIT_PATHS))('via %s path', (pathName, run) => {
        const mount = async (childDefinition, childAttrs) => {
            const p = `fpc${++seq}`
            let parent
            wildflower.component(`${p}-parent`, {
                state: { prefix: '#', items: [{ id: 1, name: 'alpha', score: 3 }] },
                label(item) { return this.prefix + item.name + ':' + item.score },
                init() { parent = this }
            })
            wildflower.component(`${p}-child`, childDefinition)
            container.innerHTML = `<div data-component="${p}-parent">
                <div data-component="${p}-child" ${childAttrs}><span class="out" data-bind="text"></span></div>
            </div>`
            run(wildflower)
            await settle(250)
            return () => parent
        }

        it('a computed that calls only the function prop has its result at first render', async () => {
            const parent = await mount({
                props: { render: { type: Function } },
                computed: { text() { const r = this.props.render; return r ? r({ name: 'fixed', score: 1 }) : '(no render prop)' } }
            }, 'data-prop-render="label"')
            expect(text('.out')).toBe('#fixed:1')

            parent().prefix = '>'
            await settle()
            expect(text('.out')).toBe('>fixed:1')
        })

        it('a computed that calls the function prop over an array prop has its result at first render', async () => {
            const parent = await mount({
                props: { render: { type: Function }, items: { type: Array, default: () => [] } },
                computed: { text() { const r = this.props.render; return r ? this.props.items.map(i => r(i)).join(' ') : '(no render prop)' } }
            }, 'data-prop-render="label" data-prop-items="items"')
            expect(text('.out')).toBe('#alpha:3')

            parent().items[0].score = 4
            await settle()
            expect(text('.out')).toBe('#alpha:4')
        })

        it('a method that calls the function prop gets the parent method\'s result', async () => {
            let child
            await mount({
                props: { render: { type: Function } },
                state: { shown: '' },
                init() { child = this },
                show() { this.shown = this.props.render({ name: 'called', score: 2 }) },
                computed: { text() { return this.shown } }
            }, 'data-prop-render="label"')
            child.show()
            await settle()
            expect(text('.out')).toBe('#called:2')
        })
    })
})
