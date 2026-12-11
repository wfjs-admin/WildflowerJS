/**
 * WF-523: a prop path on a component inside a list row is read from the
 * component around the list, as it is anywhere else. When the row's item has
 * a field with the path's first name and the parent has a value for the path
 * too, every row's component receives the parent's value and nothing shows
 * that the row's field was passed over. A development build says so, once
 * for each component, prop, and path.
 *
 * Silent cases: a name only the parent has, the row passed whole with ".",
 * a path written with the state. or computed: prefix, and a component that
 * sits in no row. A name only the row has is WF-507's case, and WF-507's
 * suggestion then points to the row.
 *
 * Development builds only; skipped on minified builds.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, isMinifiedBuild, waitForCompleteRender } from './helpers/load-framework.js'

function ensureComponentScanning(wildflower) {
    if (wildflower._setupDynamicComponentDetection) {
        wildflower._setupDynamicComponentDetection()
    }
}

const settle = (ms = 300) => new Promise(r => setTimeout(r, ms))

describe.skipIf(isMinifiedBuild())('a prop path in a list row that names a row field and reads the parent (WF-523)', () => {
    let testContainer
    let warnings
    let originalWarn
    let received

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        resetFramework()
        testContainer = document.createElement('div')
        document.body.appendChild(testContainer)
        warnings = []
        received = []
        originalWarn = console.warn
        console.warn = (...args) => { warnings.push(args.join(' ')) }
        window.wildflower._devPropsSettleMs = 60
    })

    afterEach(() => {
        console.warn = originalWarn
        delete window.wildflower._devPropsSettleMs
        if (testContainer && testContainer.parentNode) {
            testContainer.parentNode.removeChild(testContainer)
        }
        testContainer = null
    })

    const rowFieldWarnings = () => warnings.filter(w => w.includes('[WF-523]'))

    function defineChild(suffix) {
        window.wildflower.component(`rf-child-${suffix}`, {
            props: { value: {} },
            init() { received.push(this.props.value) }
        })
    }

    // A parent with a list named `rows`; each row holds one child component.
    async function mountList(suffix, parentDef, childAttr, extraMarkup = '') {
        let parent
        window.wildflower.component(`rf-parent-${suffix}`, { ...parentDef, init() { parent = this } })
        defineChild(suffix)
        testContainer.innerHTML = `
            <div data-component="rf-parent-${suffix}">
                ${extraMarkup}
                <ul data-list="rows" data-key="id"><template>
                    <li><div data-component="rf-child-${suffix}" ${childAttr}></div></li>
                </template></ul>
            </div>
        `
        ensureComponentScanning(window.wildflower)
        await waitForCompleteRender()
        await settle()
        return parent
    }

    it('warns once when the row and the parent both have the name, and the prop still reads the parent', async () => {
        await mountList('both',
            { state: { n: 777, rows: [{ id: 1, n: 10 }, { id: 2, n: 20 }] } },
            'data-prop-value="n"')

        expect(received).toEqual([777, 777])
        const found = rowFieldWarnings()
        expect(found.length).toBe(1)
        expect(found[0]).toContain("'value'")
        expect(found[0]).toContain('rf-child-both')
        expect(found[0]).toContain('"n"')
        expect(found[0]).toContain('rf-parent-both')
        expect(found[0]).toContain('"rows"')
    })

    it('warns for a longer path whose first name is a row field', async () => {
        await mountList('nested',
            { state: { user: { name: 'Parent' }, rows: [{ id: 1, user: { name: 'Row' } }] } },
            'data-prop-value="user.name"')

        expect(received).toEqual(['Parent'])
        expect(rowFieldWarnings().length).toBe(1)
        expect(rowFieldWarnings()[0]).toContain('"user.name"')
    })

    it('warns for a row added after the list first rendered', async () => {
        const parent = await mountList('later',
            { state: { n: 777, rows: [] } },
            'data-prop-value="n"')
        expect(rowFieldWarnings()).toEqual([])

        parent.rows.push({ id: 1, n: 10 })
        await waitForCompleteRender()
        await settle()

        expect(received).toEqual([777])
        expect(rowFieldWarnings().length).toBe(1)
    })

    it('stays silent for a name only the parent has', async () => {
        await mountList('parent-only',
            { state: { title: 'T', rows: [{ id: 1 }, { id: 2 }] } },
            'data-prop-value="title"')

        expect(received).toEqual(['T', 'T'])
        expect(rowFieldWarnings()).toEqual([])
    })

    it('stays silent for a name only the row has, which WF-507 reports', async () => {
        await mountList('row-only',
            { state: { rows: [{ id: 1, n: 10 }, { id: 2, n: 20 }] } },
            'data-prop-value="n"')

        expect(received).toEqual([undefined, undefined])
        expect(rowFieldWarnings()).toEqual([])
        expect(warnings.filter(w => w.includes('[WF-507]')).length).toBe(1)
    })

    it('WF-507 points to the row when only the row has the name', async () => {
        await mountList('row-hint',
            { state: { rows: [{ id: 1, n: 10 }] } },
            'data-prop-value="n"')

        const all = warnings.join('\n')
        expect(warnings.filter(w => w.includes('[WF-507]')).length).toBe(1)
        expect(all).toContain('this.listItem')
        expect(all).toContain('props.value.n')
    })

    it('WF-507 does not point to the row for a name the row lacks', async () => {
        await mountList('row-typo',
            { state: { rows: [{ id: 1, n: 10 }] } },
            'data-prop-value="nn"')

        expect(warnings.filter(w => w.includes('[WF-507]')).length).toBe(1)
        expect(warnings.join('\n')).not.toContain('this.listItem')
    })

    it('WF-507 does not point to the row for a path written with the state. prefix', async () => {
        await mountList('row-prefixed',
            { state: { rows: [{ id: 1, n: 10 }] } },
            'data-prop-value="state.n"')

        expect(warnings.filter(w => w.includes('[WF-507]')).length).toBe(1)
        expect(warnings.join('\n')).not.toContain('this.listItem')
    })

    it('stays silent when the row is passed whole', async () => {
        await mountList('whole',
            { state: { n: 777, rows: [{ id: 1, n: 10 }] } },
            'data-prop-value="."')

        expect(received.length).toBe(1)
        expect(received[0].n).toBe(10)
        expect(rowFieldWarnings()).toEqual([])
    })

    it('stays silent for a path written with the state. prefix', async () => {
        await mountList('prefixed',
            { state: { n: 777, rows: [{ id: 1, n: 10 }] } },
            'data-prop-value="state.n"')

        expect(received).toEqual([777])
        expect(rowFieldWarnings()).toEqual([])
    })

    it('stays silent for the same component outside the rows', async () => {
        await mountList('outside',
            { state: { n: 777, rows: [] } },
            'data-prop-value="."',
            '<div data-component="rf-child-outside" data-prop-value="n"></div>')

        expect(received).toEqual([777])
        expect(rowFieldWarnings()).toEqual([])
    })
})
