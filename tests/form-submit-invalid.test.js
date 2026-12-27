/**
 * What a form does when validation fails, everywhere a form can be that is not
 * a list row (form-submit-invalid-rows.test.js covers rows). List-free, so it
 * runs on every build tier.
 *
 *   - The form dispatches `submit-invalid`: once per failed submit, after the
 *     state, the marks and the messages are written.
 *   - A form's other actions (reset:, keydown:, submit-invalid:) are bound as
 *     they are on any element; submit and a bare name are the dispatcher's.
 *   - aria-invalid follows the `invalid` class, and an aria-invalid the app
 *     provides is left alone.
 *   - A field is marked and cleared on blur and change with or without a
 *     data-error-for element.
 *   - A custom element with no `validity` does not stop the form.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

class PlainField extends HTMLElement {
    #current = ''
    get value() { return this.#current }
    set value(v) { this.#current = v }
}
if (!customElements.get('fsi-plain-field')) customElements.define('fsi-plain-field', PlainField)

describe('failed form validation outside lists', () => {
    let host, wildflower
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => { resetFramework(); host = document.createElement('div'); document.body.appendChild(host) })
    afterEach(() => { host.remove(); document.querySelectorAll('.fsi-moved').forEach((e) => e.remove()) })

    let n = 0
    const q = (sel) => host.querySelector(sel)
    const ctxOf = (c) => wildflower.componentInstances.get(q(`[data-component="${c}"]`).dataset.componentId).context
    const mount = async (def, html, rootAttrs = '') => {
        const c = 'fsi' + (++n)
        wildflower.component(c, def)
        host.innerHTML = `<div data-component="${c}" ${rootAttrs}>${html}</div>`
        wildflower.scan()
        await settle(120)
        return c
    }
    const submit = async (form) => {
        const ev = new Event('submit', { bubbles: true, cancelable: true })
        form.dispatchEvent(ev)
        await settle(40)
        return ev
    }
    const type = (input, value) => {
        input.value = value
        input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const leave = async (input) => {
        input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
        await settle(40)
    }
    const change = async (input) => {
        input.dispatchEvent(new Event('change', { bubbles: true }))
        await settle(40)
    }

    const TWO = (action, on = 'submit') =>
        `<form class="f" data-validate-on="${on}" data-action="${action}" novalidate>
            <input class="one" data-model="one" required>
            <input class="two" data-model="two" required>
            <span class="err" data-error-for="two"></span>
        </form>`

    describe('the submit-invalid event', () => {
        it('E01 runs the action declared for it, once per failed submit, and not the submit action', async () => {
            const calls = []
            await mount({
                state: { one: '', two: '' },
                save() { calls.push('save') },
                failed(event, form) { calls.push([event.type, form.className]) }
            }, TWO('submit:save submit-invalid:failed'))
            const ev = await submit(q('.f'))
            expect(calls).toEqual([['submit-invalid', 'f']])
            expect(ev.defaultPrevented).toBe(true)
            await submit(q('.f'))
            expect(calls.length, 'a second failed submit says so again').toBe(2)
        })

        it('E02 does not fire when the form is valid', async () => {
            const calls = []
            await mount({ state: { one: 'a', two: 'b' }, save() { calls.push('save') }, failed() { calls.push('failed') } },
                TWO('submit:save submit-invalid:failed'))
            await submit(q('.f'))
            expect(calls).toEqual(['save'])
        })

        it('E03 carries the messages and the marked fields in document order', async () => {
            let detail = null
            await mount({ state: { one: '', two: '' }, save() {}, failed(e) { detail = e.detail } },
                TWO('submit:save submit-invalid:failed'))
            await submit(q('.f'))
            expect(Object.keys(detail.errors)).toEqual(['one', 'two'])
            expect(detail.errors.one).toBe(q('.one').validationMessage)
            expect(detail.fields).toEqual([q('.one'), q('.two')])
            type(q('.one'), 'x')
            await submit(q('.f'))
            expect(Object.keys(detail.errors)).toEqual(['two'])
            expect(detail.fields).toEqual([q('.two')])
        })

        it('E04 fires after the state, the marks and the messages are written', async () => {
            let seen = null
            await mount({
                state: { one: '', two: '' },
                save() {},
                failed(e, form) {
                    seen = {
                        valid: this.formValid,
                        errors: Object.keys(this.validationErrors),
                        cls: form.querySelector('.one').classList.contains('invalid'),
                        aria: form.querySelector('.one').getAttribute('aria-invalid'),
                        message: form.querySelector('.err').textContent !== ''
                    }
                }
            }, TWO('submit:save submit-invalid:failed'))
            await submit(q('.f'))
            expect(seen).toEqual({ valid: false, errors: ['one', 'two'], cls: true, aria: 'true', message: true })
        })

        it('E05 bubbles, and can be listened for with addEventListener', async () => {
            const heard = []
            await mount({ state: { one: '', two: '' }, save() {} }, TWO('save'))
            const listener = (e) => heard.push([e.target === q('.f'), e.bubbles, e.cancelable, e.detail.fields.length])
            host.addEventListener('submit-invalid', listener)
            await submit(q('.f'))
            expect(heard).toEqual([[true, true, true, 2]])
        })

        it('E06 blur and change do not fire it', async () => {
            const calls = []
            await mount({ state: { one: '', two: '' }, save() {}, failed() { calls.push(1) } },
                TWO('submit:save submit-invalid:failed', 'submit,blur'))
            await leave(q('.one'))
            await change(q('.two'))
            expect(calls).toEqual([])
        })

        it('E07 a failing rule fires it, with the rule and its fields', async () => {
            let detail = null
            await mount({
                state: { a: '', b: '' },
                rules: { contact: { check: 'a != "" || b != ""', message: 'One of them', fields: ['a', 'b'] } },
                save() {},
                failed(e) { detail = e.detail }
            }, `<form class="f" data-validate-on="submit" data-action="submit:save submit-invalid:failed" novalidate>
                    <input class="a" data-model="a"><input class="b" data-model="b"></form>`)
            await submit(q('.f'))
            expect(detail.errors.contact).toBe('One of them')
            expect(detail.fields).toEqual([q('.a'), q('.b')])
            expect(q('.a').getAttribute('aria-invalid')).toBe('true')
            type(q('.b'), 'x')
            await change(q('.b'))
            expect(q('.a').hasAttribute('aria-invalid'), 'released when the rule holds').toBe(false)
            expect(q('.b').hasAttribute('aria-invalid')).toBe(false)
        })

        it('E10 a field two rules share keeps its mark while either fails', async () => {
            let fields = null
            await mount({
                state: { a: 'x', b: '' },
                rules: {
                    'B is needed': { check: 'b != ""', fields: ['a', 'b'] },
                    'A is needed': { check: 'a != ""', fields: ['a'] }
                },
                save() {},
                failed(e) { fields = e.detail.fields }
            }, `<form class="f" data-validate-on="submit" data-action="submit:save submit-invalid:failed" novalidate>
                    <input class="a" data-model="a"><input class="b" data-model="b"></form>`)
            await submit(q('.f'))
            expect(fields).toEqual([q('.a'), q('.b')])
        })

        it('E11 an action for it on an element around the form runs too, after the form\'s, as a submit action does', async () => {
            const calls = []
            await mount({ state: { one: '', two: '' }, save() {}, failed() { calls.push('form') }, outer(e) { calls.push('outer ' + e.type) } },
                `<div data-action="submit-invalid:outer">${TWO('submit:save submit-invalid:failed')}</div>`)
            await submit(q('.f'))
            expect(calls).toEqual(['form', 'outer submit-invalid'])
        })

        it('E08 as the only action on the form, it does not run on a valid submit', async () => {
            const calls = []
            await mount({ state: { one: 'a', two: 'b' }, failed(e) { calls.push(e.type) } }, TWO('submit-invalid:failed'))
            await submit(q('.f'))
            expect(calls).toEqual([])
            type(q('.one'), '')
            await submit(q('.f'))
            expect(calls).toEqual(['submit-invalid'])
        })

        it('E09 arguments reach the handler as they do on a submit action', async () => {
            const seen = []
            await mount({ state: { one: '', two: '' }, save() {}, failed(e, el, details, arg) { seen.push([details.args, arg]) } },
                TWO('submit:save submit-invalid:failed(7)'))
            await submit(q('.f'))
            expect(seen).toEqual([[[7], 7]])
        })
    })

    describe('where the form is', () => {
        it('W01 a child component: its own handler, not the parent\'s', async () => {
            const calls = []
            const kid = 'fsikid' + (++n)
            wildflower.component(kid, { state: { one: '', two: '' }, save() {}, failed() { calls.push('child') } })
            await mount({ state: { one: '', two: '' }, save() {}, failed() { calls.push('parent') } },
                `<div data-component="${kid}">${TWO('submit:save submit-invalid:failed')}</div>`)
            await submit(q('.f'))
            expect(calls).toEqual(['child'])
        })

        it('W02 a form that is the component root', async () => {
            const calls = []
            const c = 'fsi' + (++n)
            wildflower.component(c, { state: { one: '' }, save() {}, failed() { calls.push(1) } })
            host.innerHTML = `<form class="f" data-component="${c}" data-validate-on="submit" data-action="submit:save submit-invalid:failed" novalidate><input data-model="one" required></form>`
            wildflower.scan()
            await settle(120)
            await submit(q('.f'))
            expect(calls).toEqual([1])
        })

        it('W03 a form other code moved out of its component', async () => {
            const calls = []
            await mount({ state: { one: '', two: '' }, save() {}, failed() { calls.push(1) } }, TWO('submit:save submit-invalid:failed'))
            const form = q('.f')
            form.classList.add('fsi-moved')
            document.body.appendChild(form)
            await submit(form)
            expect(calls).toEqual([1])
        })

        it('W04 a form put back by data-render', async () => {
            const calls = []
            const c = await mount({ state: { open: true, one: '', two: '' }, save() {}, failed() { calls.push('failed') }, clear() { calls.push('reset') } },
                `<div data-render="open">${TWO('submit:save submit-invalid:failed reset:clear')}</div>`)
            for (let i = 0; i < 2; i++) {
                ctxOf(c).open = false
                await settle(60)
                ctxOf(c).open = true
                await settle(60)
            }
            await submit(q('.f'))
            expect(calls).toEqual(['failed'])
            q('.f').reset()
            await settle(40)
            expect(calls).toEqual(['failed', 'reset'])
        })

        it('W05 a form that starts out absent under data-render', async () => {
            const calls = []
            const c = await mount({ state: { open: false, one: '', two: '' }, save() {}, failed() { calls.push('failed') } },
                `<div data-render="open">${TWO('submit:save submit-invalid:failed')}</div>`)
            ctxOf(c).open = true
            await settle(80)
            await submit(q('.f'))
            expect(calls).toEqual(['failed'])
        })

        it.skipIf(!hasFeature('portals'))('W06 a portaled form', async () => {
            const calls = []
            await mount({ state: { one: '', two: '' }, save() {}, failed() { calls.push(1) } },
                `<div data-portal="body"><div class="fsi-moved">${TWO('submit:save submit-invalid:failed')}</div></div>`)
            await submit(document.querySelector('.fsi-moved .f'))
            expect(calls).toEqual([1])
        })

        it('W07 a form rendered through data-use-template + data-with: the slot\'s data in the details', async () => {
            const calls = []
            const p = 'fsi' + (++n), c = 'fsi' + (++n)
            wildflower.component(p, { state: {} })
            wildflower.component(c, {
                state: { formData: { name: '' } },
                save() { calls.push('save') },
                failed(e, form, details) { calls.push([e.type, form.tagName, details && details.path, details && details.slotContext]) },
                clear() { calls.push('reset') }
            })
            host.innerHTML = `<div data-component="${p}"><template data-item-template="fsi-t${n}"><form class="f" data-validate-on="submit" data-action="submit:save submit-invalid:failed reset:clear" novalidate><input class="in" data-model="name" required></form></template>
                <div data-component="${c}"><template data-use-template="fsi-t${n}" data-with="formData"></template></div></div>`
            wildflower.scan()
            await settle(150)
            await submit(q('form.f'))
            expect(calls).toEqual([['submit-invalid', 'FORM', 'formData', true]])
            q('form.f').reset()
            await settle(40)
            expect(calls[1]).toBe('reset')
        })

        it('W09 in a slot, the handler is given the item the slot shows now', async () => {
            const seen = []
            const p = 'fsi' + (++n), c = 'fsi' + (++n)
            wildflower.component(p, { state: {} })
            wildflower.component(c, { state: { user: { id: 1, name: '' } }, save() {}, failed(e, form, details) { seen.push(details.item.id) } })
            host.innerHTML = `<div data-component="${p}"><template data-item-template="fsi-u${n}"><form class="f" data-validate-on="submit" data-action="submit:save submit-invalid:failed" novalidate><input class="in" data-model="name" required></form></template>
                <div data-component="${c}"><template data-use-template="fsi-u${n}" data-with="user"></template></div></div>`
            wildflower.scan()
            await settle(150)
            await submit(q('form.f'))
            ctxOf(c).user = { id: 2, name: '' }
            await settle(80)
            await submit(q('form.f'))
            expect(seen).toEqual([1, 2])
        })

        it.skipIf(!hasFeature('ssr'))('W08 a server-rendered form: each action once', async () => {
            const calls = []
            await mount({ state: { one: '', two: '' }, save() {}, failed() { calls.push('failed') }, clear() { calls.push('reset') } },
                TWO('submit:save submit-invalid:failed reset:clear'), 'data-ssr="true"')
            await settle(150)
            await submit(q('.f'))
            q('.f').reset()
            await settle(40)
            expect(calls).toEqual(['failed', 'reset'])
        })
    })

    describe('a form\'s other actions', () => {
        it('A01 reset: and keydown: run, once, also after rebindActions()', async () => {
            const calls = []
            const c = await mount({ state: {}, save() { calls.push('save') }, clear() { calls.push('reset') }, key() { calls.push('key') } },
                '<form class="f" data-action="submit:save reset:clear keydown:key"><input class="in"></form>')
            const all = async () => {
                q('.f').reset()
                q('.in').dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
                await settle(30)
                await submit(q('.f'))
            }
            await all()
            expect(calls).toEqual(['reset', 'key', 'save'])
            ctxOf(c).rebindActions()
            await settle(40)
            ctxOf(c).rebindActions()
            await settle(40)
            calls.length = 0
            await all()
            expect(calls).toEqual(['reset', 'key', 'save'])
        })

        for (const attr of ['save', 'click:save', 'reset:clear save']) {
            it(`A02 data-action="${attr}": a click inside the form does not run save, a submit does, once`, async () => {
                const calls = []
                await mount({ state: {}, save() { calls.push('save') }, clear() { calls.push('reset') } },
                    `<form class="f" data-action="${attr}"><label class="lb">l</label></form>`)
                q('.lb').click()
                await settle(30)
                expect(calls).toEqual([])
                await submit(q('.f'))
                expect(calls).toEqual(['save'])
            })
        }

        it('A04 data-event-prevent on a form is for its submit: typing and reset still work', async () => {
            const calls = []
            await mount({ state: {}, save() { calls.push('save') }, clear() { calls.push('reset') }, key() { calls.push('key') } },
                '<form class="f" data-event-prevent data-action="submit:save reset:clear keydown:key"><input class="in"></form>')
            const key = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
            q('.in').dispatchEvent(key)
            await settle(30)
            expect(key.defaultPrevented).toBe(false)
            q('.in').value = 'typed'
            q('.f').reset()
            await settle(30)
            expect(q('.in').value).toBe('')
            expect((await submit(q('.f'))).defaultPrevented).toBe(true)
            expect(calls).toEqual(['key', 'reset', 'save'])
        })

        it('A03 they stop when the component is destroyed', async () => {
            const calls = []
            const c = await mount({ state: {}, save() {}, clear() { calls.push('reset') } },
                '<form class="f" data-action="submit:save reset:clear"></form>')
            const form = q('.f')
            const id = q(`[data-component="${c}"]`).dataset.componentId
            wildflower.destroyComponent(id)
            await settle(40)
            form.reset()
            await settle(30)
            expect(calls).toEqual([])
        })
    })

    describe('aria-invalid', () => {
        const ONE = (attrs, on = 'submit,blur') =>
            `<form class="f" data-validate-on="${on}" data-action="save" novalidate><input class="in" data-model="v" required ${attrs}></form>`

        it('R01 is absent until a pass fails, "true" while the field fails, and absent again once it passes', async () => {
            await mount({ state: { v: '' }, save() {} }, ONE(''))
            expect(q('.in').hasAttribute('aria-invalid')).toBe(false)
            await submit(q('.f'))
            expect(q('.in').getAttribute('aria-invalid')).toBe('true')
            type(q('.in'), 'x')
            await submit(q('.f'))
            expect(q('.in').hasAttribute('aria-invalid')).toBe(false)
        })

        it('R02 an aria-invalid in the markup is left alone', async () => {
            await mount({ state: { v: '' }, save() {} }, ONE('aria-invalid="false"'))
            await submit(q('.f'))
            expect(q('.in').classList.contains('invalid')).toBe(true)
            expect(q('.in').getAttribute('aria-invalid')).toBe('false')
            type(q('.in'), 'x')
            await leave(q('.in'))
            expect(q('.in').getAttribute('aria-invalid')).toBe('false')
        })

        it('R03 an aria-invalid the app binds is left alone, also while the binding has it off the element', async () => {
            const c = await mount({ state: { v: '', bad: null }, save() {} }, ONE(`data-bind-attr="{ 'aria-invalid': bad }"`))
            await submit(q('.f'))
            expect(q('.in').hasAttribute('aria-invalid')).toBe(false)
            ctxOf(c).bad = 'true'
            await settle(60)
            type(q('.in'), 'x')
            await leave(q('.in'))
            expect(q('.in').getAttribute('aria-invalid')).toBe('true')
        })

        it('R04 radios: on the enclosing radiogroup, not on the radio', async () => {
            await mount({ state: { r: '' }, save() {} },
                `<form class="f" data-validate-on="submit" data-action="save" novalidate><div class="g" role="radiogroup">
                    <input class="r1" type="radio" name="fsi-r" value="x" data-model="r" required>
                    <input class="r2" type="radio" name="fsi-r" value="y" data-model="r" required></div></form>`)
            await submit(q('.f'))
            expect(q('.g').getAttribute('aria-invalid')).toBe('true')
            expect(q('.r1').hasAttribute('aria-invalid')).toBe(false)
            expect(q('.r1').classList.contains('invalid')).toBe(true)
            q('.r2').checked = true
            await change(q('.r2'))
            expect(q('.g').hasAttribute('aria-invalid')).toBe(false)
            expect(q('.r1').classList.contains('invalid'), 'the whole group is cleared').toBe(false)
            expect(q('.r2').classList.contains('invalid')).toBe(false)
        })

        it('R06 radios are a group by name: two child components with the same model path do not touch each other', async () => {
            const kid = 'fsiq' + (++n)
            wildflower.component(kid, { state: { ans: '' } })
            const Q = (i) => `<div class="q${i}" data-component="${kid}"><div class="g" role="radiogroup">
                <input class="y" type="radio" name="fsi-kid${i}" value="y" data-model="ans" required>
                <input class="n" type="radio" name="fsi-kid${i}" value="n" data-model="ans" required></div></div>`
            await mount({ state: {}, save() {} },
                `<form class="f" data-validate-on="submit,blur" data-action="save" novalidate>${Q(1)}${Q(2)}</form>`)
            const marks = (i) => [q(`.q${i} .g`).getAttribute('aria-invalid'), q(`.q${i} .y`).classList.contains('invalid'), q(`.q${i} .n`).classList.contains('invalid')]
            await submit(q('.f'))
            expect([marks(1), marks(2)]).toEqual([['true', true, true], ['true', true, true]])
            q('.q1 .y').checked = true
            await change(q('.q1 .y'))
            expect([marks(1), marks(2)]).toEqual([[null, false, false], ['true', true, true]])
            await leave(q('.q2 .y'))
            expect(marks(1), 'leaving an unanswered question does not mark an answered one').toEqual([null, false, false])
        })

        it('R05 radios with no radiogroup: the class only', async () => {
            await mount({ state: { r: '' }, save() {} },
                `<form class="f" data-validate-on="submit" data-action="save" novalidate>
                    <input class="r1" type="radio" name="fsi-q" value="x" data-model="r" required></form>`)
            await submit(q('.f'))
            expect(q('.r1').classList.contains('invalid')).toBe(true)
            expect(q('.f [aria-invalid]')).toBe(null)
        })
    })

    describe('blur and change, with no data-error-for element', () => {
        const ONE = '<form class="f" data-validate-on="submit,blur" data-action="save" novalidate><input class="in" data-model="v" required></form>'

        it('B01 leaving a failing field marks it', async () => {
            await mount({ state: { v: '' }, save() {} }, ONE)
            await leave(q('.in'))
            expect(q('.in').classList.contains('invalid')).toBe(true)
            expect(q('.in').getAttribute('aria-invalid')).toBe('true')
        })

        it('B02 a field marked at submit is cleared once it is fixed and left', async () => {
            await mount({ state: { v: '' }, save() {} }, ONE)
            await submit(q('.f'))
            type(q('.in'), 'x')
            await leave(q('.in'))
            expect(q('.in').classList.contains('invalid')).toBe(false)
            expect(q('.in').hasAttribute('aria-invalid')).toBe(false)
        })

        for (const where of ['portaled', 'moved out of its component by other code']) {
            it.skipIf(where === 'portaled' && !hasFeature('portals'))(`B04 a form ${where}: leaving a field keeps a failing rule's mark and writes the state`, async () => {
                const form = `<form class="f fsi-moved" data-validate-on="submit,blur" data-action="save" novalidate>
                    <input class="a" data-model="a"><input class="b" data-model="b"></form>`
                const c = await mount({ state: { a: 'x', b: 'y' }, rules: { 'Both match': { check: 'a == b', fields: ['b'] } }, save() {} },
                    where === 'portaled' ? `<div data-portal="body">${form}</div>` : form)
                const f = document.querySelector('.fsi-moved')
                if (where !== 'portaled') document.body.appendChild(f)
                const b = f.querySelector('.b')
                await leave(b)
                expect(b.classList.contains('invalid')).toBe(true)
                expect(ctxOf(c).formValid).toBe(false)
                await submit(f)
                await leave(b)
                expect(b.classList.contains('invalid')).toBe(true)
                expect(b.getAttribute('aria-invalid')).toBe('true')
            })
        }

        it('B03 with data-validate-on="submit", a change clears it and leaving it does nothing', async () => {
            await mount({ state: { v: '' }, save() {} }, ONE.replace('submit,blur', 'submit'))
            await leave(q('.in'))
            expect(q('.in').classList.contains('invalid')).toBe(false)
            await submit(q('.f'))
            type(q('.in'), 'x')
            await change(q('.in'))
            expect(q('.in').classList.contains('invalid')).toBe(false)
        })
    })

    describe('a custom element with data-model and no validity', () => {
        const FORM = (attrs) =>
            `<form class="f" data-validate-on="submit,blur" data-action="submit:save submit-invalid:failed" novalidate>
                <fsi-plain-field class="cf" data-model="c" ${attrs}></fsi-plain-field>
                <input class="in" data-model="v" required></form>`

        it('C01 the form validates its other fields and submits', async () => {
            const calls = []
            await mount({ state: { c: '', v: '' }, save() { calls.push('save') }, failed(e) { calls.push(e.detail.fields.length) } }, FORM(''))
            await submit(q('.f'))
            expect(calls).toEqual([1])
            type(q('.in'), 'x')
            await submit(q('.f'))
            expect(calls).toEqual([1, 'save'])
        })

        it('C02 its data-validate rule still applies, on submit and in formValid, with no aria-invalid on it', async () => {
            const calls = []
            const c = await mount({ state: { c: 'no', v: 'x' }, save() { calls.push('save') }, failed(e) { calls.push(e.detail.fields[0].className) } },
                FORM('data-validate="integer"'))
            await submit(q('.f'))
            expect(calls).toEqual(['cf invalid'])
            expect(q('.cf').hasAttribute('aria-invalid')).toBe(false)
            await leave(q('.in'))
            expect(ctxOf(c).formValid, 'blur agrees with submit').toBe(false)
        })
    })
})
