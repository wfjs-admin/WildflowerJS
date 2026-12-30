/**
 * What a form in a list row does when validation fails: `submit-invalid` runs
 * the action declared for it, once, with the row in the details.
 * form-submit-invalid.test.js covers every other place a form can be.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

describe('failed form validation in a list row', () => {
    let host, wildflower
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => { resetFramework(); host = document.createElement('div'); document.body.appendChild(host) })
    afterEach(() => { host.remove() })

    let n = 0
    const submit = async (form) => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        await settle(40)
    }
    const FORM = '<form class="f" data-validate-on="submit" data-action="submit:save submit-invalid:failed" novalidate><input class="in" data-model="v" required></form>'

    // Twelve rows: past the count where rows can be built in bulk.
    const rows = () => Array.from({ length: 12 }, (_, i) => ({ id: 'r' + i, v: '' }))

    for (const [where, template] of [['inside the row', `<div>${FORM}</div>`], ['as the row root', FORM]]) {
        it(`L01 a form ${where}: once, with the row, on the first and the last row`, async () => {
            const calls = []
            const c = 'fsl' + (++n)
            wildflower.component(c, {
                state: { rows: rows() },
                save(e, el, d) { calls.push(['save', d.index]) },
                failed(e, el, d) { calls.push([e.type, el.tagName, d.index, d.item.id, e.detail.fields.length]) }
            })
            host.innerHTML = `<div data-component="${c}"><div class="L" data-list="rows"><template>${template}</template></div></div>`
            wildflower.scan()
            await settle(150)
            const forms = host.querySelectorAll('.f')
            await submit(forms[0])
            await submit(forms[11])
            expect(calls).toEqual([
                ['submit-invalid', 'FORM', 0, 'r0', 1],
                ['submit-invalid', 'FORM', 11, 'r11', 1]
            ])
            expect(forms[11].querySelector('.in').getAttribute('aria-invalid')).toBe('true')
            expect(forms[5].querySelector('.in').hasAttribute('aria-invalid')).toBe(false)
        })
    }

    it('L07 a failed submit in a row moves focus to that row\'s field, also when the handler writes to the row', async () => {
        const c = 'fsl' + (++n)
        wildflower.component(c, {
            state: { rows: rows() },
            save() {},
            failed(e, el, d) { this.rows[d.index].note = 'fix this' }
        })
        host.innerHTML = `<div data-component="${c}"><div class="L" data-list="rows"><template><div><b class="note" data-bind="note"></b>${FORM}</div></template></div></div>`
        wildflower.scan()
        await settle(150)
        await submit(host.querySelectorAll('.f')[7])
        expect(document.activeElement).toBe(host.querySelectorAll('.in')[7])
        expect(host.querySelectorAll('.note')[7].textContent).toBe('fix this')
    })

    it('L02 a child component in a row: its own handler, once', async () => {
        const calls = []
        const kid = 'fslkid' + (++n)
        const c = 'fsl' + n
        wildflower.component(kid, { state: { v: '' }, save() {}, failed(e) { calls.push(['child', e.type]) } })
        wildflower.component(c, { state: { rows: rows() }, save() {}, failed() { calls.push(['parent']) } })
        host.innerHTML = `<div data-component="${c}"><div class="L" data-list="rows"><template><div><div data-component="${kid}">${FORM}</div></div></template></div></div>`
        wildflower.scan()
        await settle(200)
        await submit(host.querySelectorAll('.f')[3])
        expect(calls).toEqual([['child', 'submit-invalid']])
    })

    it('L04 a child component in a row: the submit and the failed submit go to the same component, with the same details', async () => {
        for (const kidHtml of [
            (kid) => `<div data-component="${kid}">${FORM}</div>`,
            (kid) => FORM.replace('class="f"', `class="f" data-component="${kid}"`)
        ]) {
            const calls = []
            const kid = 'fslroot' + (++n)
            const c = 'fsl' + n
            const note = (who, name) => function (e, el, d) { calls.push([who, name, d && d.index, d && d.item && d.item.id]) }
            wildflower.component(kid, { state: { v: '' }, save: note('child', 'save'), failed: note('child', 'failed') })
            wildflower.component(c, { state: { rows: rows() }, save: note('parent', 'save'), failed: note('parent', 'failed') })
            host.innerHTML = `<div data-component="${c}"><div class="L" data-list="rows"><template>${kidHtml(kid)}</template></div></div>`
            wildflower.scan()
            await settle(200)
            const form = host.querySelectorAll('.f')[3]
            await submit(form)
            form.querySelector('.in').value = 'x'
            await submit(form)
            expect(calls).toEqual([['child', 'failed', 3, 'r3'], ['child', 'save', 3, 'r3']])
        }
    })

    it('L05 one form around a list of radio questions: each question keeps its own mark', async () => {
        const c = 'fsl' + (++n)
        wildflower.component(c, { state: { qs: [{ id: 1, a: '' }, { id: 2, a: '' }, { id: 3, a: '' }] }, save() {} })
        host.innerHTML = `<div data-component="${c}"><form class="f" data-validate-on="submit,blur" data-action="save" novalidate><div data-list="qs"><template>
            <fieldset class="g" role="radiogroup"><input class="y" type="radio" data-model="a" data-bind-attr="{ name: 'fsl-q' + id }" value="y" required><input type="radio" data-model="a" data-bind-attr="{ name: 'fsl-q' + id }" value="n" required></fieldset></template></div></form></div>`
        wildflower.scan()
        await settle(200)
        const marks = () => Array.from(host.querySelectorAll('.g')).map((g) => g.getAttribute('aria-invalid'))
        await submit(host.querySelector('.f'))
        expect(marks()).toEqual(['true', 'true', 'true'])
        const ys = host.querySelectorAll('.y')
        ys[0].checked = true
        ys[0].dispatchEvent(new Event('change', { bubbles: true }))
        await settle(60)
        expect(marks()).toEqual([null, 'true', 'true'])
        ys[1].dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
        await settle(60)
        expect(marks()).toEqual([null, 'true', 'true'])
    })

    it('L06 data-event-prevent on a row form is for its submit: typing still works', async () => {
        const calls = []
        const c = 'fsl' + (++n)
        wildflower.component(c, { state: { rows: rows() }, save() {}, key() { calls.push('key') } })
        host.innerHTML = `<div data-component="${c}"><div class="L" data-list="rows"><template><div><form class="f" data-event-prevent data-action="submit:save keydown:key"><input class="in"></form></div></template></div></div>`
        wildflower.scan()
        await settle(150)
        const key = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
        host.querySelectorAll('.in')[1].dispatchEvent(key)
        await settle(30)
        expect(calls).toEqual(['key'])
        expect(key.defaultPrevented).toBe(false)
    })

    it('L03 still once after rebindActions()', async () => {
        const calls = []
        const c = 'fsl' + (++n)
        wildflower.component(c, { state: { rows: rows() }, save() {}, failed(e, el, d) { calls.push(d.index) } })
        host.innerHTML = `<div data-component="${c}"><div class="L" data-list="rows"><template><div>${FORM}</div></template></div></div>`
        wildflower.scan()
        await settle(150)
        const id = host.querySelector(`[data-component="${c}"]`).dataset.componentId
        wildflower.componentInstances.get(id).context.rebindActions()
        await settle(40)
        await submit(host.querySelectorAll('.f')[2])
        expect(calls).toEqual([2])
    })
})
