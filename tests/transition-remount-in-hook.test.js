/**
 * A component replaced from inside one of its own transition hooks: the hook
 * unregisters the component, registers the name again, and scans, so a new
 * component takes the same element. The transition belonged to the component
 * that is gone: none of its later hooks run, and the element shows what the
 * new component's state says, with no transition class left on it.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suiteRunner = hasFeature('transitions') ? describe : describe.skip
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function addStyles() {
    if (document.getElementById('trh-styles')) return
    const style = document.createElement('style')
    style.id = 'trh-styles'
    style.textContent = `
        .trh-enter { opacity: 0; }
        .trh-enter-active { transition: opacity 0.1s linear; opacity: 1; }
        .trh-leave { opacity: 1; }
        .trh-leave-active { transition: opacity 0.1s linear; opacity: 0; }
    `
    document.head.appendChild(style)
}

suiteRunner('a component replaced from inside its own transition hook', () => {
    let wildflower
    let container
    let seq = 0

    beforeAll(async () => {
        await loadFramework()
        addStyles()
    })
    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    // Runs one transition to `to` and replaces the component in `replaceIn`
    // with one whose state says `reopen`. Returns the old component's hook
    // calls and the element, once everything has had time to settle.
    async function run(attr, to, replaceIn, reopen) {
        const name = 'trh-' + (++seq)
        const calls = []
        const hook = (label) => function () {
            calls.push(label)
            if (label !== replaceIn) return
            wildflower.unregister(name)
            wildflower.component(name, { state: { open: reopen } })
            wildflower.scan(container)
            calls.push('replaced')
        }
        wildflower.component(name, {
            state: { open: !to },
            onBeforeEnter: hook('beforeEnter'),
            onEnter: hook('enter'),
            onAfterEnter: hook('afterEnter'),
            onBeforeLeave: hook('beforeLeave'),
            onLeave: hook('leave'),
            onAfterLeave: hook('afterLeave'),
        })
        container.innerHTML = `<div data-component="${name}"><p ${attr}="open" data-transition="trh">Content</p></div>`
        wildflower.scan(container)
        await wait(80)
        calls.length = 0
        wildflower.getComponent(name).open = to
        await wait(500)
        return { calls, p: container.querySelector('p') }
    }
    const classes = (el) => [...el.classList].filter((c) => c.startsWith('trh-'))
    const shown = (el) => !!el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).opacity === '1'

    for (const attr of ['data-show', 'data-render']) {
        for (const [to, hooks] of [[true, ['beforeEnter', 'enter', 'afterEnter']], [false, ['beforeLeave', 'leave', 'afterLeave']]]) {
            for (const hook of hooks) {
                for (const reopen of [true, false]) {
                    // Content that data-render holds out of the page left with
                    // the old component, so there is nothing for a new one on
                    // the same element to show, with a transition or without.
                    const held = attr === 'data-render' && (hook === 'beforeEnter' || hook === 'afterLeave')
                    it(`${attr}, replaced in ${hook} by one that is ${reopen ? 'open' : 'closed'}`, async () => {
                        const { calls, p } = await run(attr, to, hook, reopen)
                        expect(calls).toEqual([...hooks.slice(0, hooks.indexOf(hook) + 1), 'replaced'])
                        if (held) return
                        expect(shown(p)).toBe(reopen)
                        if (reopen) expect(classes(p)).toEqual([])
                    })
                }
            }
        }
    }
})
