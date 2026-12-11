/**
 * A component removed while one of its data-show transitions is under way:
 * none of the transition's hooks (onLeave, onAfterLeave, onEnter,
 * onAfterEnter) runs for it after it is gone. A component that stays gets
 * every hook of the transition, in order.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suiteRunner = hasFeature('transitions') ? describe : describe.skip
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A fade that takes 120 ms each way, long enough to remove the component in.
function addStyles() {
    if (document.getElementById('tad-styles')) return
    const style = document.createElement('style')
    style.id = 'tad-styles'
    style.textContent = `
        .tad-enter { opacity: 0; }
        .tad-enter-active { transition: opacity 0.12s linear; opacity: 1; }
        .tad-leave { opacity: 1; }
        .tad-leave-active { transition: opacity 0.12s linear; opacity: 0; }
    `
    document.head.appendChild(style)
}

suiteRunner('a component removed during a data-show transition', () => {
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

    afterEach(() => {
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    // A component with one transitioned element and every hook recorded.
    // `attr` is the attribute that shows it (data-show unless given), and
    // `removeIn` the hook, if any, that unregisters the component itself.
    async function mount(visible, attr = 'data-show', removeIn = '') {
        const name = 'tad-' + (++seq)
        const calls = []
        const hook = (label) => function () {
            calls.push(label)
            if (label === removeIn) { wildflower.unregister(name); calls.push('removed') }
        }
        wildflower.component(name, {
            state: { open: visible },
            onBeforeEnter: hook('beforeEnter'),
            onEnter: hook('enter'),
            onAfterEnter: hook('afterEnter'),
            onBeforeLeave: hook('beforeLeave'),
            onLeave: hook('leave'),
            onAfterLeave: hook('afterLeave'),
        })
        container.innerHTML = `<div data-component="${name}"><p ${attr}="open" data-transition="tad">Content</p></div>`
        wildflower.scan(container)
        if (wildflower._forceCompleteRender) await wildflower._forceCompleteRender()
        await wait(60)
        calls.length = 0
        return { name, calls, c: wildflower.getComponent(name) }
    }

    it('removed while leaving: onAfterLeave does not run', async () => {
        const { name, calls, c } = await mount(true)
        c.open = false
        await wait(50)
        expect(calls).toContain('leave')
        wildflower.unregister(name)
        const then = calls.slice()
        await wait(250)
        expect(calls).toEqual(then)
        expect(calls).not.toContain('afterLeave')
    })

    it('removed while entering: onAfterEnter does not run', async () => {
        const { name, calls, c } = await mount(false)
        c.open = true
        await wait(50)
        expect(calls).toContain('enter')
        wildflower.unregister(name)
        const then = calls.slice()
        await wait(250)
        expect(calls).toEqual(then)
        expect(calls).not.toContain('afterEnter')
    })

    it('removed in the same turn as the change: no hook runs after it is gone', async () => {
        const { name, calls, c } = await mount(true)
        c.open = false
        await Promise.resolve()
        wildflower.unregister(name)
        const then = calls.slice()
        await wait(250)
        expect(calls).toEqual(then)
    })

    // The same markup, on the same element, taken up by a new component of
    // the same name whose state says `open`.
    async function remount(name, open) {
        wildflower.component(name, { state: { open } })
        wildflower.scan(container)
        if (wildflower._forceCompleteRender) await wildflower._forceCompleteRender()
        await wait(300)
        return container.querySelector('p')
    }
    const transitionClasses = (el) => Array.from(el.classList).filter((c) => c.startsWith('tad-'))

    it('removed as an enter begins, then mounted again open: the content is visible and no class is left from the old transition', async () => {
        const { name, calls, c } = await mount(false)
        const before = container.querySelector('p')
        c.open = true
        await Promise.resolve()
        wildflower.unregister(name)
        const then = calls.slice()
        const p = await remount(name, true)
        expect(p).toBe(before)
        expect(transitionClasses(p)).toEqual([])
        expect(getComputedStyle(p).display).not.toBe('none')
        expect(getComputedStyle(p).opacity).toBe('1')
        expect(calls).toEqual(then)
    })

    it('removed as a leave begins, then mounted again closed: the content is hidden and no class is left', async () => {
        const { name, calls, c } = await mount(true)
        c.open = false
        await Promise.resolve()
        wildflower.unregister(name)
        const then = calls.slice()
        const p = await remount(name, false)
        expect(transitionClasses(p)).toEqual([])
        expect(getComputedStyle(p).display).toBe('none')
        expect(calls).toEqual(then)
    })

    it('removed part way through an enter, then mounted again open: the content is visible', async () => {
        const { name, c } = await mount(false)
        c.open = true
        await wait(50)
        wildflower.unregister(name)
        const p = await remount(name, true)
        expect(transitionClasses(p)).toEqual([])
        expect(getComputedStyle(p).opacity).toBe('1')
    })

    it('data-render: removed as an enter begins, no hook runs after it is gone', async () => {
        const { name, calls, c } = await mount(false, 'data-render')
        c.open = true
        await Promise.resolve()
        wildflower.unregister(name)
        const then = calls.slice()
        await wait(250)
        expect(calls).toEqual(then)
        expect(calls).not.toContain('enter')
        expect(calls).not.toContain('afterEnter')
    })

    it('data-render: removed part way through an enter, onAfterEnter does not run', async () => {
        const { name, calls, c } = await mount(false, 'data-render')
        c.open = true
        await wait(50)
        expect(calls).toContain('enter')
        wildflower.unregister(name)
        await wait(250)
        expect(calls).not.toContain('afterEnter')
    })

    it('data-render: a component that stays gets every enter hook, and the content is left with no transition class', async () => {
        const { calls, c } = await mount(false, 'data-render')
        c.open = true
        await wait(300)
        expect(calls).toEqual(['beforeEnter', 'enter', 'afterEnter'])
        expect(transitionClasses(container.querySelector('p'))).toEqual([])
    })

    it('a component that unregisters itself in onBeforeEnter: nothing more runs and no class is left', async () => {
        const { calls, c } = await mount(false, 'data-show', 'beforeEnter')
        const p = container.querySelector('p')
        c.open = true
        await wait(300)
        expect(calls).toEqual(['beforeEnter', 'removed'])
        expect(transitionClasses(p)).toEqual([])
    })

    it('a component that unregisters itself in onEnter: onAfterEnter does not run and no class is left', async () => {
        const { calls, c } = await mount(false, 'data-show', 'enter')
        const p = container.querySelector('p')
        c.open = true
        await wait(300)
        expect(calls).toEqual(['beforeEnter', 'enter', 'removed'])
        expect(transitionClasses(p)).toEqual([])
    })

    it('a component that unregisters itself in onBeforeLeave: nothing more runs and no class is left', async () => {
        const { calls, c } = await mount(true, 'data-show', 'beforeLeave')
        const p = container.querySelector('p')
        c.open = false
        await wait(300)
        expect(calls).toEqual(['beforeLeave', 'removed'])
        expect(transitionClasses(p)).toEqual([])
    })

    it('a component that unregisters itself in onLeave: onAfterLeave does not run and the content is not hidden afterward', async () => {
        const { calls, c } = await mount(true, 'data-show', 'leave')
        const p = container.querySelector('p')
        c.open = false
        await wait(300)
        expect(calls).toEqual(['beforeLeave', 'leave', 'removed'])
        expect(transitionClasses(p)).toEqual([])
        expect(p.style.display).not.toBe('none')
    })

    it('a component that stays gets every leave hook, in order', async () => {
        const { calls, c } = await mount(true)
        c.open = false
        await wait(300)
        expect(calls).toEqual(['beforeLeave', 'leave', 'afterLeave'])
    })
})
