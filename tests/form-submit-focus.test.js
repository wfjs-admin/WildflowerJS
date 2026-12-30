/**
 * Where a failed submit puts the user: focus goes to the first failing field
 * that can take it, once the page has caught up with the handler. On a device
 * whose main input is touch, focus would open the on-screen keyboard, so the
 * field is scrolled to the middle instead, unless the form was submitted from
 * a text field, whose keyboard is open already.
 *
 * It keeps out of the way when the submit-invalid event was cancelled, when
 * focus moved in the meantime, and with config({ focusInvalid: false }).
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))
// An element's class without the mark a failed pass adds
const plain = (el) => el.className.replace(/\s*invalid$/, '')

class FocusInside extends HTMLElement {
    constructor() {
        super()
        this.attachShadow({ mode: 'open' }).innerHTML = '<input>'
    }
    get value() { return '' }
    set value(v) { /* always empty */ }
    get validity() { return { valid: false } }
    get validationMessage() { return 'Needed' }
    focus() { this.shadowRoot.querySelector('input').focus() }
}
if (!customElements.get('fsf-focus-inside')) customElements.define('fsf-focus-inside', FocusInside)

describe('focus after a failed submit', () => {
    let host, wildflower, realMatchMedia, realScroll, scrolled
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        host = document.createElement('div')
        document.body.appendChild(host)
        realMatchMedia = window.matchMedia
        realScroll = Element.prototype.scrollIntoView
        scrolled = []
        Element.prototype.scrollIntoView = function (options) { scrolled.push([plain(this), options && options.block]) }
        pointer('fine')
    })
    afterEach(() => {
        window.matchMedia = realMatchMedia
        Element.prototype.scrollIntoView = realScroll
        wildflower.config({ focusInvalid: true })
        host.remove()
    })

    const pointer = (kind) => {
        window.matchMedia = (query) => /pointer:\s*(\w+)/.test(query)
            ? { matches: RegExp.$1 === kind, media: query, addEventListener() {}, removeEventListener() {} }
            : realMatchMedia.call(window, query)
    }
    let n = 0
    const q = (sel) => host.querySelector(sel)
    const mount = async (def, html) => {
        const c = 'fsf' + (++n)
        wildflower.component(c, { save() {}, ...def, state: { name: 'A', one: '', two: '', open: false, ...def.state } })
        host.innerHTML = `<div data-component="${c}">${html}</div>`
        wildflower.scan()
        await settle(120)
    }
    const submit = async () => {
        q('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        await settle()
    }
    const FORM = (one = '<input class="one" data-model="one" required>', action = 'save') =>
        `<h2 class="sum" tabindex="-1">Problems</h2>
         <form data-validate-on="submit" data-action="${action}" novalidate>
            <input class="name" data-model="name" required>
            ${one}
            <input class="two" data-model="two" required>
            <button class="go">Save</button>
         </form>`
    const start = (sel = '.go') => { q(sel).focus(); expect(document.activeElement).toBe(q(sel)) }
    const focused = () => plain(document.activeElement)

    it('goes to the first failing field in page order', async () => {
        await mount({}, FORM())
        start()
        await submit()
        expect(focused()).toBe('one')
    })

    it('goes there from another field, as when Enter submits', async () => {
        await mount({}, FORM())
        start('.name')
        await submit()
        expect(focused()).toBe('one')
    })

    it('a valid submit moves nothing', async () => {
        await mount({ state: { one: 'x', two: 'y' } }, FORM())
        start()
        await submit()
        expect(focused()).toBe('go')
        expect(scrolled).toEqual([])
    })

    for (const [where, one] of [
        ['display:none', '<div style="display:none"><input class="one" data-model="one" required></div>'],
        ['visibility:hidden', '<div style="visibility:hidden"><input class="one" data-model="one" required></div>'],
        ['a closed details', '<details><summary>More</summary><input class="one" data-model="one" required></details>']
    ]) {
        it(`passes over a field in ${where}`, async () => {
            await mount({}, FORM(one))
            start()
            await submit()
            expect(focused()).toBe('two')
        })
        it(`on touch, passes over a field in ${where}`, async () => {
            pointer('coarse')
            await mount({}, FORM(one))
            start()
            await submit()
            expect(scrolled).toEqual([['two', 'center']])
        })
    }

    it('finds the field in a section the handler opens', async () => {
        await mount({ bad() { this.open = true } },
            FORM('<div data-show="open"><input class="one" data-model="one" required></div>', 'submit:save submit-invalid:bad'))
        start()
        await submit()
        expect(focused()).toBe('one')
    })

    it('leaves focus where the handler put it', async () => {
        await mount({ bad() { q('.sum').focus() } }, FORM(undefined, 'submit:save submit-invalid:bad'))
        start()
        await submit()
        expect(focused()).toBe('sum')
    })

    it('leaves focus where the handler put it after awaiting the update', async () => {
        await mount({ async bad() { this.open = true; await Promise.resolve(); await Promise.resolve(); q('.sum').focus() } },
            FORM(undefined, 'submit:save submit-invalid:bad'))
        start()
        await submit()
        expect(focused()).toBe('sum')
    })

    it('a cancelled submit-invalid moves nothing, on a pointer or on touch', async () => {
        await mount({ bad(event) { event.preventDefault() } }, FORM(undefined, 'submit:save submit-invalid:bad'))
        start()
        await submit()
        expect(focused()).toBe('go')
        pointer('coarse')
        await submit()
        expect(scrolled).toEqual([])
    })

    it('a listener outside the form can cancel it too', async () => {
        await mount({}, FORM())
        host.addEventListener('submit-invalid', (e) => e.preventDefault())
        start()
        await submit()
        expect(focused()).toBe('go')
    })

    it('config({ focusInvalid: false }) turns it off', async () => {
        wildflower.config({ focusInvalid: false })
        await mount({}, FORM())
        start()
        await submit()
        expect(focused()).toBe('go')
        pointer('coarse')
        await submit()
        expect(scrolled).toEqual([])
    })

    it('blur and change move nothing', async () => {
        await mount({}, FORM().replace('"submit"', '"submit,blur,change"'))
        start('.two')
        q('.one').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
        q('.one').dispatchEvent(new Event('change', { bubbles: true }))
        await settle()
        expect(q('.one').classList.contains('invalid')).toBe(true)
        expect(focused()).toBe('two')
        expect(scrolled).toEqual([])
    })

    it('a radio group: its first radio, which stays unchecked', async () => {
        await mount({ state: { pick: '' } }, FORM('<div role="radiogroup"><input type="radio" class="r1" name="p" value="a" data-model="pick" required><input type="radio" class="r2" name="p" value="b" data-model="pick" required></div>'))
        start()
        await submit()
        expect(focused()).toBe('r1')
        expect(q('.r1').checked).toBe(false)
    })

    it('a custom element that focuses an input of its own', async () => {
        await mount({}, FORM('<fsf-focus-inside class="one" data-model="one"></fsf-focus-inside>'))
        start()
        await submit()
        expect(document.activeElement).toBe(q('fsf-focus-inside'))
    })

    it('a field only a rule marks', async () => {
        await mount({ state: { one: 'x', two: 'y' }, rules: { 'Must match': { check: 'one === two', fields: ['two'] } } }, FORM())
        start()
        await submit()
        expect(focused()).toBe('two')
    })

    it('a form removed by the handler moves nothing', async () => {
        await mount({ bad() { q('form').remove() } }, FORM(undefined, 'submit:save submit-invalid:bad'))
        start('.sum')
        await submit()
        expect(focused()).toBe('sum')
    })

    it('on touch, focus stays and the first failing field is scrolled to the middle', async () => {
        pointer('coarse')
        await mount({}, FORM())
        start()
        await submit()
        expect(focused()).toBe('go')
        expect(scrolled).toEqual([['one', 'center']])
    })

    it('on touch, submitted from a text field, whose keyboard is open: focus moves to the first failing field', async () => {
        pointer('coarse')
        await mount({}, FORM('<div style="display:none"><input class="one" data-model="one" required></div>'))
        start('.name')
        await submit()
        expect(focused()).toBe('two')
        expect(scrolled).toEqual([])
    })

    it('on touch, submitted from a checkbox, which has no keyboard: the field is scrolled to', async () => {
        pointer('coarse')
        await mount({}, FORM('<input type="checkbox" class="box"><input class="one" data-model="one" required>'))
        start('.box')
        await submit()
        expect(focused()).toBe('box')
        expect(scrolled).toEqual([['one', 'center']])
    })

    it('on touch, submitted from the failing field itself: focus stays in it', async () => {
        pointer('coarse')
        await mount({}, FORM())
        start('.one')
        await submit()
        expect(focused()).toBe('one')
    })

    it('on touch, a handler that moved focus is left alone', async () => {
        pointer('coarse')
        await mount({ bad() { q('.sum').focus() } }, FORM(undefined, 'submit:save submit-invalid:bad'))
        start()
        await submit()
        expect(focused()).toBe('sum')
        expect(scrolled).toEqual([])
    })

    for (const [what, attr] of [
        ['disabled', 'data-bind-attr="{ disabled: !formValid }"'],
        ['hidden', 'data-show="formValid"']
    ]) {
        const html = () => FORM().replace('class="go"', `class="go" ${attr}`)
        it(`a button the failed submit leaves ${what} does not keep the user from the field`, async () => {
            await mount({ state: { formValid: true } }, html())
            start()
            await submit()
            expect(focused()).toBe('one')
        })
        it(`on touch, a button the failed submit leaves ${what}: the field is scrolled to`, async () => {
            pointer('coarse')
            await mount({ state: { formValid: true } }, html())
            start()
            await submit()
            expect(scrolled).toEqual([['one', 'center']])
        })
    }

    it('a handler that takes focus off the page is left alone', async () => {
        await mount({ bad() { document.activeElement.blur() } }, FORM(undefined, 'submit:save submit-invalid:bad'))
        start('.name')
        await submit()
        expect(document.activeElement).toBe(document.body)
    })
})
