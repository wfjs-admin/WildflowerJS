/**
 * A rule written as a string that reads a field by a variable in brackets
 * ('plans[selected]'): the variable in the brackets is one of the rule's
 * variables, as the object before them is. The rule gets its value, the
 * input bound to it is marked when the rule fails, and a name there that
 * is no state or computed is refused as any other unknown name is.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, waitForUpdate, isMinifiedBuild } from './helpers/load-framework.js'

function ensureComponentScanning(wildflower) {
  if (wildflower._setupDynamicComponentDetection) {
    wildflower._setupDynamicComponentDetection()
  }
}

let seq = 0

describe('a string rule that reads a field by a variable in brackets', () => {
  let testContainer
  let wildflower
  let warnings
  let realWarn

  beforeAll(async () => {
    await loadFramework()
  })

  beforeEach(() => {
    wildflower = window.wildflower
    resetFramework()
    testContainer = document.createElement('div')
    document.body.appendChild(testContainer)
    warnings = []
    realWarn = console.warn
    console.warn = (...a) => { warnings.push(a.join(' ')); realWarn(...a) }
  })

  afterEach(() => {
    console.warn = realWarn
    if (testContainer && testContainer.parentNode) testContainer.parentNode.removeChild(testContainer)
  })

  const MESSAGE = 'Choose a plan that is open'
  const mount = async (rule) => {
    const name = `rbv-${++seq}`
    const ref = { saved: 0 }
    testContainer.innerHTML = `
      <div data-component="${name}">
        <form data-validate-on="submit" data-action="save" novalidate>
          <input class="plan" type="text" data-model="selected">
          <span class="error" data-error-for="${MESSAGE}"></span>
          <button type="submit">Save</button>
        </form>
      </div>`
    wildflower.component(name, {
      state: { plans: { basic: true, pro: false }, selected: 'pro' },
      rules: { [MESSAGE]: rule },
      save() { ref.saved++ },
    })
    ensureComponentScanning(wildflower)
    await waitForUpdate(100)
    ref.c = wildflower.getComponent(name)
    return ref
  }
  const submit = async () => {
    testContainer.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await waitForUpdate(50)
  }
  const choose = (value) => {
    const input = testContainer.querySelector('.plan')
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  it('the rule reads the variable: it fails for a closed plan and passes for an open one', async () => {
    const ref = await mount('plans[selected]')
    await submit()
    expect(ref.saved, 'pro is closed, so the rule blocks').toBe(0)
    expect(testContainer.querySelector('.error').textContent).toBe(MESSAGE)
    expect(testContainer.querySelector('.plan').classList.contains('invalid'), 'the input bound to the variable in the brackets is marked').toBe(true)

    choose('basic')
    await submit()
    expect(ref.saved, 'basic is open, so the rule passes').toBe(1)
    expect(testContainer.querySelector('.error').textContent).toBe('')
    expect(testContainer.querySelector('.plan').classList.contains('invalid')).toBe(false)
  })

  it('the same inside a longer expression', async () => {
    const ref = await mount('selected == "" || plans[selected] === true')
    await submit()
    expect(ref.saved).toBe(0)
    choose('basic')
    await submit()
    expect(ref.saved).toBe(1)
  })

  it('a name in the brackets that is no state or computed is refused, in a development build with a warning', async () => {
    const ref = await mount('plans[selectd]')
    await submit()
    expect(ref.saved, 'a refused rule gates nothing').toBe(1)
    if (!isMinifiedBuild()) expect(warnings.some((w) => w.includes('selectd'))).toBe(true)
  })

  it('a quoted key in brackets is no variable', async () => {
    const ref = await mount('plans["basic"]')
    await submit()
    expect(ref.saved).toBe(1)
    expect(warnings.some((w) => w.includes('unknown variable'))).toBe(false)
  })
})
