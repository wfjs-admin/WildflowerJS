/**
 * A field that shows an error message is checked again as the user types.
 *
 *   - Its message clears as soon as the value is good, so the page has
 *     settled before the user reaches for the submit button.
 *   - Typing never brings up a message that is not on the page already: a
 *     field without one, and a rule without one, wait for change, blur, or
 *     submit.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, waitForUpdate } from './helpers/load-framework.js'

let seq = 0

describe('an error message clears while the user types', () => {
  let testContainer
  let wildflower

  beforeAll(async () => {
    await loadFramework()
  })

  beforeEach(() => {
    wildflower = window.wildflower
    resetFramework()
    testContainer = document.createElement('div')
    document.body.appendChild(testContainer)
  })

  afterEach(() => {
    testContainer.remove()
  })

  const q = (selector) => testContainer.querySelector(selector)
  const message = (name) => q(`[data-error-for="${name}"]`)
  const type = async (selector, value) => {
    q(selector).value = value
    q(selector).dispatchEvent(new Event('input', { bubbles: true }))
    await waitForUpdate(40)
  }
  const change = async (selector) => {
    q(selector).dispatchEvent(new Event('change', { bubbles: true }))
    await waitForUpdate(40)
  }
  const submit = async () => {
    q('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await waitForUpdate(60)
  }
  const mount = async (fields, definition, triggers = 'submit') => {
    const name = `typing-clears-${++seq}`
    testContainer.innerHTML = `
      <div data-component="${name}">
        <form data-validate-on="${triggers}" data-action="save" novalidate>${fields}<button>Save</button></form>
      </div>`
    let context
    wildflower.component(name, { ...definition, init() { context = this }, save() { this.saves++ } })
    if (wildflower._setupDynamicComponentDetection) wildflower._setupDynamicComponentDetection()
    await waitForUpdate(100)
    return context
  }

  const TWO = `
    <input class="name" required data-model="name"><span data-error-for="name"></span>
    <input class="email" type="email" required data-model="email"><span data-error-for="email"></span>`
  const two = () => ({ state: { name: '', email: '', saves: 0 } })

  it('after a failed submit, a good value clears the message, the class, and the state', async () => {
    const form = await mount(TWO, two())
    await submit()
    expect(message('email').textContent).not.toBe('')

    await type('.name', 'Ada')
    expect(message('name').textContent).toBe('')
    expect(message('name').style.display).toBe('none')
    expect(q('.name').classList.contains('invalid')).toBe(false)
    expect(q('.name').hasAttribute('aria-invalid')).toBe(false)
    expect(Object.keys(form.validationErrors)).toEqual(['email'])
    expect(form.formValid).toBe(false)

    await type('.email', 'a@b.co')
    expect(message('email').textContent).toBe('')
    expect(form.validationErrors).toEqual({})
    expect(form.formValid).toBe(true)
  })

  it('a value that is still bad keeps a message, with the current reason', async () => {
    await mount(TWO, two())
    await submit()
    const required = message('email').textContent

    await type('.email', 'a')
    expect(message('email').textContent).not.toBe('')
    expect(message('email').textContent).not.toBe(required)
    expect(q('.email').classList.contains('invalid')).toBe(true)
  })

  it('a message shown on blur clears while typing too', async () => {
    await mount(TWO, two(), 'blur')
    q('.email').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await waitForUpdate(40)
    expect(message('email').textContent).not.toBe('')

    await type('.email', 'a@b.co')
    expect(message('email').textContent).toBe('')
  })

  it('typing in a field with no message shows none, before and after a failed submit', async () => {
    await mount(TWO, two(), 'submit,blur')
    await type('.email', 'a')
    expect(message('email').textContent).toBe('')

    await type('.email', 'a@b.co')
    await submit()
    expect(message('name').textContent).not.toBe('')
    await type('.email', 'a')
    expect(message('email').textContent, 'waits for the user to leave the field').toBe('')
    expect(q('.email').classList.contains('invalid')).toBe(false)

    await change('.email')
    expect(message('email').textContent).not.toBe('')
  })

  const MATCH = 'Passwords must match'
  const PASSWORDS = `
    <input class="pw" required data-model="pw"><span data-error-for="pw"></span>
    <input class="again" data-model="again"><span data-error-for="again"></span>
    <p data-error-for="${MATCH}"></p>`
  const passwords = (pw, again) => ({
    state: { pw, again, saves: 0 },
    rules: { [MATCH]: 'pw === again' }
  })

  it.each([['.pw', 'two'], ['.again', 'one']])('a rule across two fields clears from %s', async (field, value) => {
    const form = await mount(PASSWORDS, passwords('one', 'two'))
    await submit()
    expect(message(MATCH).textContent).toBe(MATCH)

    await type(field, value)
    expect(message(MATCH).textContent).toBe('')
    expect(message('pw').textContent).toBe('')
    expect(message('again').textContent).toBe('')
    expect(testContainer.querySelectorAll('.invalid').length).toBe(0)
    expect(form.formValid).toBe(true)
  })

  it('typing does not bring up a rule that has no message yet', async () => {
    const form = await mount(PASSWORDS, {
      ...passwords('', ''), rules: { [MATCH]: 'pw === again' }
    })
    await submit()
    expect(message('pw').textContent).not.toBe('')
    expect(message(MATCH).textContent, 'two empty values match').toBe('')

    await type('.pw', 's')
    expect(message('pw').textContent, 'the field has its value').toBe('')
    expect(message(MATCH).textContent).toBe('')
    expect(message('again').textContent).toBe('')
    expect(form.formValid, 'the form is not ready to save').toBe(false)

    await change('.pw')
    expect(message(MATCH).textContent).toBe(MATCH)
  })

  it('a rule that names no field clears from any field', async () => {
    const form = await mount(`
      <input class="from" data-model="from"><input class="to" data-model="to">
      <p data-error-for="Ends before it starts"></p>`, {
      state: { from: '5', to: '3', saves: 0 },
      rules: { 'Ends before it starts': { check() { return Number(this.to) >= Number(this.from) } } }
    })
    await submit()
    expect(message('Ends before it starts').textContent).not.toBe('')

    await type('.to', '9')
    expect(message('Ends before it starts').textContent).toBe('')
    expect(form.formValid).toBe(true)
  })

  it('a message that stays is not written again on each key', async () => {
    await mount(PASSWORDS, passwords('one', 'two'))
    await submit()
    let writes = 0
    const observer = new MutationObserver((records) => { writes += records.length })
    for (const el of testContainer.querySelectorAll('[data-error-for], input')) {
      observer.observe(el, { childList: true, characterData: true, subtree: true, attributes: true })
    }
    await type('.again', 'o')
    await type('.again', 'on')
    observer.disconnect()
    expect(message('again').textContent).toBe(MATCH)
    expect(writes, 'a screen reader would read it out each time').toBe(0)
  })

  it('a data-model-lazy field is checked when it stores its value', async () => {
    await mount(`<input class="name" required data-model="name" data-model-lazy><span data-error-for="name"></span>`, two())
    await submit()
    await type('.name', 'Ada')
    expect(message('name').textContent).not.toBe('')
    await change('.name')
    expect(message('name').textContent).toBe('')
  })
})
