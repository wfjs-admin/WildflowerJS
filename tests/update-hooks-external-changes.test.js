/**
 * beforeUpdate and onUpdate run when what a component shows changes because
 * of something outside its own state: a store it reads, a prop its parent
 * passes, or another component it reads. beforeUpdate sees the DOM before
 * the change and onUpdate sees it after, as they do for a write to the
 * component's own state.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const itIfLists = hasFeature('lists') ? it : it.skip

function ensureComponentScanning(wildflower) {
    if (wildflower._setupDynamicComponentDetection) wildflower._setupDynamicComponentDetection()
}

const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe('update hooks and changes from outside the component', () => {
    let wildflower
    let container

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        container.remove()
    })

    // A component whose two hooks record what the element with the given id
    // shows at the moment each one runs.
    function recorder(id, extra) {
        const log = []
        const read = () => {
            const el = document.getElementById(id)
            return el ? el.textContent.trim() : null
        }
        const def = Object.assign({
            beforeUpdate() { log.push(['before', read()]) },
            onUpdate() { log.push(['after', read()]) }
        }, extra)
        return { log, def }
    }

    async function mount(html) {
        container.innerHTML = html
        ensureComponentScanning(wildflower)
        await settle()
    }

    it('a store value shown with $store.path', async () => {
        const n = ++seq
        const store = `uhStoreA${n}`
        const id = `uh-a-${n}`
        wildflower.store(store, { state: { label: 'one' } })
        const { log, def } = recorder(id, { state: { own: 0 } })
        wildflower.component(`uh-a-${n}`, def)
        await mount(`<div data-component="uh-a-${n}"><span id="${id}" data-bind="$${store}.label"></span></div>`)
        expect(document.getElementById(id).textContent).toBe('one')
        expect(log).toEqual([])

        wildflower.getStore(store).label = 'two'
        await settle()
        expect(document.getElementById(id).textContent).toBe('two')
        expect(log).toEqual([['before', 'one'], ['after', 'two']])
    })

    it('a store value shown with $store.path by a component that subscribes to the path', async () => {
        const n = ++seq
        const store = `uhStoreB${n}`
        const id = `uh-b-${n}`
        wildflower.store(store, { state: { label: 'one', other: 0 } })
        const { log, def } = recorder(id, { subscribe: { [store]: ['label'] } })
        wildflower.component(`uh-b-${n}`, def)
        await mount(`<div data-component="uh-b-${n}"><span id="${id}" data-bind="$${store}.label"></span></div>`)
        expect(log).toEqual([])

        wildflower.getStore(store).label = 'two'
        await settle()
        expect(log).toEqual([['before', 'one'], ['after', 'two']])
    })

    it('a computed over this.stores', async () => {
        const n = ++seq
        const store = `uhStoreC${n}`
        const id = `uh-c-${n}`
        wildflower.store(store, { state: { label: 'one' } })
        const { log, def } = recorder(id, {
            subscribe: { [store]: ['label'] },
            computed: { shown() { return this.stores[store].label.toUpperCase() } }
        })
        wildflower.component(`uh-c-${n}`, def)
        await mount(`<div data-component="uh-c-${n}"><span id="${id}" data-bind="shown"></span></div>`)
        expect(document.getElementById(id).textContent).toBe('ONE')
        expect(log).toEqual([])

        wildflower.getStore(store).label = 'two'
        await settle()
        expect(log).toEqual([['before', 'ONE'], ['after', 'TWO']])
    })

    it('a computed over getStore()', async () => {
        const n = ++seq
        const store = `uhStoreD${n}`
        const id = `uh-d-${n}`
        wildflower.store(store, { state: { label: 'one' } })
        const { log, def } = recorder(id, {
            computed: { shown() { return wildflower.getStore(store).label.toUpperCase() } }
        })
        wildflower.component(`uh-d-${n}`, def)
        await mount(`<div data-component="uh-d-${n}"><span id="${id}" data-bind="shown"></span></div>`)
        expect(document.getElementById(id).textContent).toBe('ONE')
        expect(log).toEqual([])

        wildflower.getStore(store).label = 'two'
        await settle()
        expect(log).toEqual([['before', 'ONE'], ['after', 'TWO']])
    })

    itIfLists('a row added to a list over a store', async () => {
        const n = ++seq
        const store = `uhStoreE${n}`
        const id = `uh-e-${n}`
        wildflower.store(store, { state: { items: [{ id: 1, t: 'a' }] } })
        const log = []
        const count = () => document.querySelectorAll(`#${id} > li`).length
        wildflower.component(`uh-e-${n}`, {
            beforeUpdate() { log.push(['before', count()]) },
            onUpdate() { log.push(['after', count()]) }
        })
        await mount(`<div data-component="uh-e-${n}"><ul id="${id}" data-list="$${store}.items" data-key="id"><template><li data-bind="t"></li></template></ul></div>`)
        expect(count()).toBe(1)
        expect(log).toEqual([])

        wildflower.getStore(store).items.push({ id: 2, t: 'b' })
        await settle()
        expect(count()).toBe(2)
        expect(log).toEqual([['before', 1], ['after', 2]])
    })

    itIfLists('a field of a row in a list over a store', async () => {
        const n = ++seq
        const store = `uhStoreJ${n}`
        const id = `uh-j-${n}`
        wildflower.store(store, { state: { items: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }] } })
        const { log, def } = recorder(id, {})
        wildflower.component(`uh-j-${n}`, def)
        await mount(`<div data-component="uh-j-${n}"><ul id="${id}" data-list="$${store}.items" data-key="id"><template><li data-bind="t"></li></template></ul></div>`)
        expect(document.getElementById(id).textContent.trim()).toBe('ab')
        expect(log).toEqual([])

        // A row's own field is written to the DOM with the write, and
        // beforeUpdate runs ahead of it.
        wildflower.getStore(store).items[1].t = 'c'
        await settle()
        expect(document.getElementById(id).textContent.trim()).toBe('ac')
        expect(log).toEqual([['before', 'ab'], ['after', 'ac']])
    })

    it('a store value that shows and hides an element, with focus moved in onUpdate', async () => {
        const n = ++seq
        const store = `uhStoreK${n}`
        const id = `uh-k-${n}`
        wildflower.store(store, { state: { open: false } })
        let focused = null
        wildflower.component(`uh-k-${n}`, {
            onUpdate() {
                const field = document.getElementById(id)
                if (field && field.offsetParent !== null) { field.focus(); focused = document.activeElement === field }
            }
        })
        await mount(`<div data-component="uh-k-${n}"><div data-show="$${store}.open"><input id="${id}"></div></div>`)
        expect(document.getElementById(id).offsetParent).toBe(null)

        wildflower.getStore(store).open = true
        await settle()
        expect(focused).toBe(true)
    })

    it('a component that subscribes to one path and shows another with $store.path', async () => {
        const n = ++seq
        const store = `uhStoreL${n}`
        const id = `uh-l-${n}`
        wildflower.store(store, { state: { label: 'one', other: 'x' } })
        const { log, def } = recorder(id, { subscribe: { [store]: ['label'] } })
        wildflower.component(`uh-l-${n}`, def)
        await mount(`<div data-component="uh-l-${n}"><span id="${id}" data-bind="$${store}.other"></span></div>`)
        expect(document.getElementById(id).textContent).toBe('x')

        wildflower.getStore(store).other = 'y'
        await settle()
        expect(document.getElementById(id).textContent).toBe('y')
        expect(log).toEqual([['before', 'x'], ['after', 'y']])
    })

    it('a prop bound to a store value', async () => {
        const n = ++seq
        const store = `uhStoreM${n}`
        const id = `uh-m-${n}`
        wildflower.store(store, { state: { label: 'one' } })
        wildflower.component(`uh-m-parent-${n}`, {})
        const { log, def } = recorder(id, { props: { title: { type: String, default: '' } } })
        wildflower.component(`uh-m-child-${n}`, def)
        await mount(`<div data-component="uh-m-parent-${n}"><div data-component="uh-m-child-${n}" data-prop-title="$${store}.label"><span id="${id}" data-bind="props.title"></span></div></div>`)
        expect(document.getElementById(id).textContent).toBe('one')
        expect(log).toEqual([])

        wildflower.getStore(store).label = 'two'
        await settle()
        expect(document.getElementById(id).textContent).toBe('two')
        expect(log).toEqual([['before', 'one'], ['after', 'two']])
    })

    it('a store value passed down as a prop through the parent\'s computed', async () => {
        const n = ++seq
        const store = `uhStoreN${n}`
        const id = `uh-n-${n}`
        wildflower.store(store, { state: { label: 'one' } })
        const parentLog = []
        wildflower.component(`uh-n-parent-${n}`, {
            subscribe: { [store]: ['label'] },
            computed: { title() { return this.stores[store].label } },
            beforeUpdate() { parentLog.push('before') },
            onUpdate() { parentLog.push('after') }
        })
        const { log, def } = recorder(id, { props: { title: { type: String, default: '' } } })
        wildflower.component(`uh-n-child-${n}`, def)
        await mount(`<div data-component="uh-n-parent-${n}"><div data-component="uh-n-child-${n}" data-prop-title="title"><span id="${id}" data-bind="props.title"></span></div></div>`)
        expect(document.getElementById(id).textContent).toBe('one')

        wildflower.getStore(store).label = 'two'
        await settle()
        expect(document.getElementById(id).textContent).toBe('two')
        expect(parentLog).toEqual(['before', 'after'])
        expect(log).toEqual([['before', 'one'], ['after', 'two']])
    })

    it('two writes to a store in one turn run the hooks for each', async () => {
        const n = ++seq
        const store = `uhStoreO${n}`
        const id = `uh-o-${n}`
        wildflower.store(store, { state: { a: 1, b: 1 } })
        const { log, def } = recorder(id, {
            computed: { sum() { const s = wildflower.getStore(store); return s.a + s.b } }
        })
        wildflower.component(`uh-o-${n}`, def)
        await mount(`<div data-component="uh-o-${n}"><span id="${id}" data-bind="sum"></span></div>`)
        expect(document.getElementById(id).textContent).toBe('2')

        const s = wildflower.getStore(store)
        s.a = 2
        s.b = 2
        await settle()
        expect(document.getElementById(id).textContent).toBe('4')
        expect(log).toEqual([['before', '2'], ['before', '2'], ['after', '4'], ['after', '4']])
    })

    it('a component removed before the next frame does not get onUpdate', async () => {
        const n = ++seq
        const store = `uhStoreP${n}`
        const id = `uh-p-${n}`
        wildflower.store(store, { state: { label: 'one' } })
        const { log, def } = recorder(id, {})
        wildflower.component(`uh-p-${n}`, def)
        await mount(`<div data-component="uh-p-${n}" id="uh-p-c-${n}"><span id="${id}" data-bind="$${store}.label"></span></div>`)

        wildflower.getStore(store).label = 'two'
        document.getElementById(`uh-p-c-${n}`).remove()
        await settle()
        expect(log.filter(e => e[0] === 'after')).toEqual([])
    })

    it('a hook that throws is reported to onError and the next change still runs the hooks', async () => {
        const n = ++seq
        const store = `uhStoreQ${n}`
        const id = `uh-q-${n}`
        wildflower.store(store, { state: { label: 'one' } })
        const errors = []
        let calls = 0
        wildflower.component(`uh-q-${n}`, {
            onUpdate() { calls++; if (calls === 1) throw new Error('first') },
            onError(error) { errors.push(error.message); return true }
        })
        await mount(`<div data-component="uh-q-${n}"><span id="${id}" data-bind="$${store}.label"></span></div>`)

        wildflower.getStore(store).label = 'two'
        await settle()
        wildflower.getStore(store).label = 'three'
        await settle()
        expect(calls).toBe(2)
        expect(errors).toEqual(['first'])
        expect(document.getElementById(id).textContent).toBe('three')
    })

    it('a prop the parent changes', async () => {
        const n = ++seq
        const id = `uh-f-${n}`
        const parentLog = []
        wildflower.component(`uh-f-parent-${n}`, {
            state: { title: 'one' },
            beforeUpdate() { parentLog.push('before') },
            onUpdate() { parentLog.push('after') },
            rename() { this.title = 'two' }
        })
        const { log, def } = recorder(id, { props: { title: { type: String, default: '' } } })
        wildflower.component(`uh-f-child-${n}`, def)
        await mount(`<div data-component="uh-f-parent-${n}" id="uh-f-p-${n}"><div data-component="uh-f-child-${n}" data-prop-title="title"><span id="${id}" data-bind="props.title"></span></div></div>`)
        expect(document.getElementById(id).textContent).toBe('one')
        expect(log).toEqual([])

        wildflower.getComponent(`uh-f-parent-${n}`).rename()
        await settle()
        expect(document.getElementById(id).textContent).toBe('two')
        expect(parentLog).toEqual(['before', 'after'])
        expect(log).toEqual([['before', 'one'], ['after', 'two']])
    })

    it('onUpdate is passed nothing for a store change and for a prop change', async () => {
        const n = ++seq
        const store = `uhStoreN${n}`
        wildflower.store(store, { state: { label: 'one' } })
        const storeArgs = []
        wildflower.component(`uh-n-reader-${n}`, {
            onUpdate(...args) { storeArgs.push(args.length) }
        })
        const propArgs = []
        wildflower.component(`uh-n-parent-${n}`, {
            state: { title: 'one' },
            rename() { this.title = 'two' }
        })
        wildflower.component(`uh-n-child-${n}`, {
            props: { title: { type: String, default: '' } },
            onUpdate(...args) { propArgs.push(args.length) }
        })
        await mount(
            `<div data-component="uh-n-reader-${n}"><span data-bind="$${store}.label"></span></div>` +
            `<div data-component="uh-n-parent-${n}"><div data-component="uh-n-child-${n}" data-prop-title="title"><span data-bind="props.title"></span></div></div>`
        )

        wildflower.getStore(store).label = 'two'
        wildflower.getComponent(`uh-n-parent-${n}`).rename()
        await settle()
        expect(storeArgs).toEqual([0])
        expect(propArgs).toEqual([0])
    })

    it('another component read with $name.path', async () => {
        const n = ++seq
        const id = `uh-g-${n}`
        const source = `uhSourceG${n}`
        wildflower.component(source, { state: { label: 'one' }, rename() { this.label = 'two' } })
        const { log, def } = recorder(id, {})
        wildflower.component(`uh-g-reader-${n}`, def)
        await mount(`<div data-component="${source}" id="uh-g-s-${n}"></div><div data-component="uh-g-reader-${n}"><span id="${id}" data-bind="$${source}.label"></span></div>`)
        expect(document.getElementById(id).textContent).toBe('one')
        expect(log).toEqual([])

        wildflower.getComponent(source).rename()
        await settle()
        expect(document.getElementById(id).textContent).toBe('two')
        expect(log).toEqual([['before', 'one'], ['after', 'two']])
    })

    it('another component read with getComponent() in a computed', async () => {
        const n = ++seq
        const id = `uh-r-${n}`
        const source = `uhSourceR${n}`
        wildflower.component(source, { state: { label: 'one' }, rename() { this.label = 'two' } })
        const { log, def } = recorder(id, {
            computed: { shown() { const c = wildflower.getComponent(source); return c ? c.label.toUpperCase() : '' } }
        })
        wildflower.component(`uh-r-reader-${n}`, def)
        await mount(`<div data-component="${source}"></div><div data-component="uh-r-reader-${n}"><span id="${id}" data-bind="shown"></span></div>`)
        expect(document.getElementById(id).textContent).toBe('ONE')
        expect(log).toEqual([])

        wildflower.getComponent(source).rename()
        await settle()
        expect(document.getElementById(id).textContent).toBe('TWO')
        expect(log).toEqual([['before', 'ONE'], ['after', 'TWO']])
    })

    it('a store the component does not read leaves its hooks alone', async () => {
        const n = ++seq
        const store = `uhStoreH${n}`
        const id = `uh-h-${n}`
        wildflower.store(store, { state: { label: 'one' } })
        const { log, def } = recorder(id, { state: { own: 'x' } })
        wildflower.component(`uh-h-${n}`, def)
        await mount(`<div data-component="uh-h-${n}"><span id="${id}" data-bind="own"></span></div>`)

        wildflower.getStore(store).label = 'two'
        await settle()
        expect(log).toEqual([])
    })

    it('a subscribed component is not told about a path it does not subscribe to', async () => {
        const n = ++seq
        const store = `uhStoreI${n}`
        const id = `uh-i-${n}`
        wildflower.store(store, { state: { label: 'one', other: 0 } })
        const { log, def } = recorder(id, {
            subscribe: { [store]: ['label'] },
            computed: { shown() { return this.stores[store].label } }
        })
        wildflower.component(`uh-i-${n}`, def)
        await mount(`<div data-component="uh-i-${n}"><span id="${id}" data-bind="shown"></span></div>`)

        wildflower.getStore(store).other = 1
        await settle()
        expect(log).toEqual([])
    })

    it('a write to the component\'s own state runs each hook once', async () => {
        const n = ++seq
        const id = `uh-z-${n}`
        const { log, def } = recorder(id, { state: { label: 'one' }, rename() { this.label = 'two' } })
        wildflower.component(`uh-z-${n}`, def)
        await mount(`<div data-component="uh-z-${n}" id="uh-z-c-${n}"><span id="${id}" data-bind="label"></span></div>`)
        expect(log).toEqual([])

        wildflower.getComponent(`uh-z-${n}`).rename()
        await settle()
        expect(log).toEqual([['before', 'one'], ['after', 'two']])
    })
})
