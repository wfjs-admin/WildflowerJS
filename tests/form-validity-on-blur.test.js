/**
 * Validation on blur and on change writes the component's formValid and
 * validationErrors, as validation on submit does.
 *
 *   - formValid is the validity of the whole form: every data-model input and
 *     every rule, checked without marking a field the user has not reached.
 *   - validationErrors holds the fields that are failing and are marked (the
 *     field that was just left, and any field already marked), and the rules
 *     that are failing.
 *
 * So a submit button bound to formValid follows the form as it is filled in,
 * and a form whose submit failed can be submitted once its fields are fixed.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, waitForUpdate } from './helpers/load-framework.js'

function ensureComponentScanning(wildflower) {
  if (wildflower._setupDynamicComponentDetection) {
    wildflower._setupDynamicComponentDetection()
  }
}

let seq = 0

describe('validation on blur and change writes formValid and validationErrors', () => {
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
    if (testContainer && testContainer.parentNode) testContainer.parentNode.removeChild(testContainer)
  })

  const q = (selector) => testContainer.querySelector(selector)
  const type = (input, value) => {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const leave = async (input) => {
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await waitForUpdate(60)
  }
  const submit = async () => {
    q('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await waitForUpdate(60)
  }

  // One form: a required email, a required name, and a submit button bound to
  // formValid.
  const mount = async (state, extra = {}) => {
    const name = `fvb-${++seq}`
    const ref = { saved: 0, c: null }
    testContainer.innerHTML = `
      <div data-component="${name}">
        <form data-validate-on="submit,blur" data-action="save" novalidate>
          <input class="email" type="email" required data-model="form.email">
          <span class="email-error" data-error-for="form.email"></span>
          <input class="name" type="text" required data-model="form.name">
          <span class="name-error" data-error-for="form.name"></span>
          <button class="send" type="submit" data-bind-attr="{ disabled: !formValid }">Send</button>
        </form>
      </div>`
    wildflower.component(name, {
      state: Object.assign({ form: { email: '', name: '' } }, state),
      init() { ref.c = this },
      save() { ref.saved++ },
      ...extra
    })
    ensureComponentScanning(wildflower)
    await waitForUpdate(100)
    return ref
  }

  it('a button bound to formValid enables once every field is valid, with formValid not declared', async () => {
    const ref = await mount({})
    expect(q('.send').disabled).toBe(true)

    type(q('.email'), 'a@b.co')
    await leave(q('.email'))
    expect(ref.c.formValid, 'the name is still empty').toBe(false)
    expect(q('.send').disabled).toBe(true)

    type(q('.name'), 'Ada')
    await leave(q('.name'))
    expect(ref.c.formValid).toBe(true)
    expect(ref.c.validationErrors).toEqual({})
    expect(q('.send').disabled).toBe(false)

    await submit()
    expect(ref.saved).toBe(1)
  })

  it('after a failed submit, fixing the fields and leaving them makes the form valid again', async () => {
    const ref = await mount({ formValid: true })
    expect(q('.send').disabled).toBe(false)

    type(q('.email'), 'not-an-email')
    type(q('.name'), 'Ada')
    await submit()
    expect(ref.saved).toBe(0)
    expect(ref.c.formValid).toBe(false)
    expect(Object.keys(ref.c.validationErrors)).toEqual(['form.email'])
    expect(q('.send').disabled).toBe(true)

    type(q('.email'), 'a@b.co')
    await leave(q('.email'))
    expect(ref.c.formValid).toBe(true)
    expect(ref.c.validationErrors).toEqual({})
    expect(q('.send').disabled).toBe(false)

    await submit()
    expect(ref.saved).toBe(1)
  })

  it('leaving a field with a bad value records its message and makes the form invalid', async () => {
    const ref = await mount({ formValid: true })
    type(q('.email'), 'not-an-email')
    await leave(q('.email'))
    expect(ref.c.formValid).toBe(false)
    expect(Object.keys(ref.c.validationErrors)).toEqual(['form.email'])
    expect(ref.c.validationErrors['form.email']).toBe(q('.email-error').textContent)
    expect(q('.email').classList.contains('invalid')).toBe(true)
  })

  it('a field the user has not reached counts toward formValid and is neither marked nor listed', async () => {
    const ref = await mount({})
    type(q('.email'), 'a@b.co')
    await leave(q('.email'))
    expect(ref.c.formValid).toBe(false)
    expect(ref.c.validationErrors).toEqual({})
    expect(q('.name').classList.contains('invalid')).toBe(false)
    expect(q('.name-error').textContent).toBe('')
  })

  it('a field already marked by a failed submit stays listed until it is fixed', async () => {
    const ref = await mount({})
    await submit()
    expect(Object.keys(ref.c.validationErrors).sort()).toEqual(['form.email', 'form.name'])

    type(q('.email'), 'a@b.co')
    await leave(q('.email'))
    expect(ref.c.formValid).toBe(false)
    expect(Object.keys(ref.c.validationErrors)).toEqual(['form.name'])
    expect(q('.name').classList.contains('invalid')).toBe(true)
  })

  it('a change event writes both, as a blur does', async () => {
    const name = `fvb-${++seq}`
    let c
    testContainer.innerHTML = `
      <div data-component="${name}">
        <form data-validate-on="submit" data-action="save" novalidate>
          <select class="plan" required data-model="plan"><option value="">Choose</option><option value="pro">Pro</option></select>
          <span data-error-for="plan"></span>
          <button class="send" type="submit" data-bind-attr="{ disabled: !formValid }">Send</button>
        </form>
      </div>`
    wildflower.component(name, { state: { plan: '' }, init() { c = this }, save() {} })
    ensureComponentScanning(wildflower)
    await waitForUpdate(100)
    expect(q('.send').disabled).toBe(true)

    q('.plan').value = 'pro'
    q('.plan').dispatchEvent(new Event('change', { bubbles: true }))
    await waitForUpdate(60)
    expect(c.formValid).toBe(true)
    expect(c.validationErrors).toEqual({})
    expect(q('.send').disabled).toBe(false)

    q('.plan').value = ''
    q('.plan').dispatchEvent(new Event('change', { bubbles: true }))
    await waitForUpdate(60)
    expect(c.formValid).toBe(false)
    expect(Object.keys(c.validationErrors)).toEqual(['plan'])
    expect(q('.send').disabled).toBe(true)
  })

  it('a rule that fails on blur makes the form invalid and is listed by its name', async () => {
    const ref = await mount({}, {
      rules: { 'Name and email must differ': 'form.name == "" || form.name != form.email' }
    })
    type(q('.email'), 'a@b.co')
    await leave(q('.email'))
    type(q('.name'), 'a@b.co')
    await leave(q('.name'))
    expect(ref.c.formValid).toBe(false)
    expect(ref.c.validationErrors['Name and email must differ']).toBe('Name and email must differ')

    type(q('.name'), 'Ada')
    await leave(q('.name'))
    expect(ref.c.formValid).toBe(true)
    expect(ref.c.validationErrors).toEqual({})
  })
})
