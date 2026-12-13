/**
 * A computed whose first run skips a read (the right side of &&, a branch not
 * taken) follows that value from the run in which it is read. A change to the
 * skipped value alone needs no update while the left side keeps the result
 * fixed; once the left side lets the read happen, every later change to that
 * value reaches the page. No eager reads are needed.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import {
    loadFramework, resetFramework, waitForCompleteRender, createTestContainer
} from '../packages/test-utils/index.js'

describe('a computed whose first run skips a read', () => {
    let testContainer
    let cleanup

    beforeAll(async () => { await loadFramework() })

    beforeEach(() => {
        resetFramework()
        const c = createTestContainer({ visible: true })
        testContainer = c.container
        cleanup = c.cleanup
    })

    afterEach(() => { if (cleanup) cleanup() })

    async function settle(cond, max = 40) {
        for (let i = 0; i < max && !cond(); i++) await waitForCompleteRender()
    }

    it('the right side of && is followed from the run that reads it', async () => {
        wildflower.component('cond-read-plain', {
            state: { enabled: false, label: 'first' },
            computed: {
                shown() { return this.enabled && this.label }
            },
            setLabel(_e, el) { this.label = el.dataset.v },
            enable() { this.enabled = true },
        })
        testContainer.innerHTML = `
            <div data-component="cond-read-plain">
                <span class="out" data-bind="shown"></span>
                <button class="second" data-action="setLabel" data-v="second">2</button>
                <button class="third" data-action="setLabel" data-v="third">3</button>
                <button class="enable" data-action="enable">on</button>
            </div>
        `
        await waitForCompleteRender()
        const out = () => testContainer.querySelector('.out').textContent

        // label is never read while enabled is false.
        expect(out()).toBe('false')
        testContainer.querySelector('.second').click()
        await waitForCompleteRender()
        expect(out()).toBe('false')

        // The run that enabling causes reads label, with its current value.
        testContainer.querySelector('.enable').click()
        await settle(() => out() === 'second')
        expect(out()).toBe('second')

        // A change to label alone now reaches the page.
        testContainer.querySelector('.third').click()
        await settle(() => out() === 'third')
        expect(out()).toBe('third')
    })

    it('a row computed follows the id it skipped once the field is open, when only the id changes', async () => {
        wildflower.component('cond-read-rows', {
            state: {
                rows: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
                openField: null,
                openId: null,
            },
            computed: {
                isOpen(item) {
                    return this.openField === 'status' && this.openId === item.id
                }
            },
            openStatusField() { this.openField = 'status' },
            pick(_e, _el, details) { this.openId = details.item.id },
        })
        testContainer.innerHTML = `
            <div data-component="cond-read-rows">
                <button class="field" data-action="openStatusField">status</button>
                <ul data-list="rows" data-key="id">
                    <template>
                        <li>
                            <button class="pick" data-action="pick"></button>
                            <div class="popover" data-show="isOpen"></div>
                        </li>
                    </template>
                </ul>
            </div>
        `
        await waitForCompleteRender()
        await waitForCompleteRender()
        const shown = () => [...testContainer.querySelectorAll('.popover')].map(p => p.style.display !== 'none')
        const picks = testContainer.querySelectorAll('.pick')

        // openId is skipped on every row while openField is null.
        expect(shown()).toEqual([false, false, false])

        // The field opens with no id picked: every row reads openId now.
        testContainer.querySelector('.field').click()
        await waitForCompleteRender()
        expect(shown()).toEqual([false, false, false])

        // Only openId changes from here.
        picks[1].click()
        await settle(() => shown()[1])
        expect(shown()).toEqual([false, true, false])

        picks[2].click()
        await settle(() => shown()[2] && !shown()[1])
        expect(shown()).toEqual([false, false, true])
    })
})
