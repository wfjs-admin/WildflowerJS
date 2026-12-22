/**
 * Server-rendered markup in a data-bind-html element is adopted as the
 * field's starting value, so it stays on the page and state matches it.
 *
 * What the page shows only through data-show, data-render, a class or an
 * attribute is not read back: declared state and data-seed decide it.
 * Development builds warn (WF-805) when a data-show or data-render on a plain
 * path disagrees with the starting state, naming the field to put in
 * data-seed.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const describeIfLists = hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
let seq = 0
const uname = (p) => `ssr-hv-${p}-${++seq}`

let wildflower
let container

const setup = () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })
}

const adopt = async (name, def, inner, attrs = '') => {
    wildflower.component(name, def)
    container.innerHTML = `<div data-component="${name}" data-ssr="true" ${attrs}>${inner}</div>`
    wildflower.scan(container)
    await settle()
    return wildflower.getComponentsByType(name)[0]
}

describeIfSSR('SSR: data-bind-html adopts the server markup', () => {
    setup()

    it('the markup stays and state matches it', async () => {
        const inst = await adopt(uname('html'), { state: { body: '' } }, `
            <div class="b" data-bind-html="body"><p>Hello <b>world</b></p></div>
            <p class="empty" data-show="!body">No content yet</p>`)
        expect(inst.state.body).toBe('<p>Hello <b>world</b></p>')
        expect(container.querySelector('.b').innerHTML).toBe('<p>Hello <b>world</b></p>')
        expect(container.querySelector('.empty').style.display).toBe('none')
        inst.state.body = '<i>new</i>'
        await settle(50)
        expect(container.querySelector('.b').innerHTML).toBe('<i>new</i>')
    })

    it('an expression in data-bind-html leaves the declared value', async () => {
        const inst = await adopt(uname('htmlx'), { state: { body: 'x' } },
            `<div data-bind-html="body + '!'"><p>x!</p></div>`)
        expect(inst.state.body).toBe('x')
    })

    it('markup that is only whitespace adopts as empty', async () => {
        const inst = await adopt(uname('htmlws'), { state: { body: 'declared' } }, `
            <div class="b" data-bind-html="body">
            </div>
            <p class="empty" data-show="!body">No content yet</p>`)
        expect(inst.state.body).toBe('')
        expect(container.querySelector('.empty').style.display).not.toBe('none')
    })

    it('a component inside the markup stays mounted until the field changes', async () => {
        const child = uname('inner')
        let inits = 0
        wildflower.component(child, { state: { n: 0 }, init() { inits++ } })
        const inst = await adopt(uname('htmlnest'), { state: { body: '' } }, `
            <div class="b" data-bind-html="body"><div class="inner" data-component="${child}"><span data-bind="n">0</span></div></div>`)
        const node = container.querySelector('.inner')
        await settle()
        expect(inits).toBe(1)
        expect(container.querySelector('.inner')).toBe(node)
        expect(node.isConnected).toBe(true)
        inst.state.body = '<i>new</i>'
        await settle(50)
        expect(container.querySelector('.b').innerHTML).toBe('<i>new</i>')
    })
})

const describeIfQuery = hasFeature('ssr') && hasFeature('query') ? describe : describe.skip

describeIfQuery('SSR: data-bind-html in a data-query record', () => {
    setup()
    let origFetch
    beforeEach(() => { origFetch = window.fetch; window.fetch = () => new Promise(() => {}) })
    afterEach(() => { window.fetch = origFetch })

    it('the record adopts its markup', async () => {
        const q = uname('q')
        wildflower.query(q, { from: '/api/post' })
        await adopt(uname('qhtml'), { state: {} }, `
            <article data-query="${q}"><h2 data-bind="title">Hi</h2><div data-bind-html="body"><em>One</em></div></article>`)
        expect(wildflower.getQuery(q).rows[0]).toEqual({ title: 'Hi', body: '<em>One</em>' })
    })
})

describeIfLists('SSR: data-bind-html in a server row', () => {
    setup()

    it('each row adopts its markup', async () => {
        const inst = await adopt(uname('rowhtml'), { state: { posts: [] } }, `
            <ul data-list="posts"><template><li><div class="b" data-bind-html="body"></div></li></template>
              <li data-seed='{"id":1}'><div class="b" data-bind-html="body"><em>One</em></div></li></ul>`)
        expect(plain(inst.state.posts)).toEqual([{ body: '<em>One</em>', id: 1 }])
        expect(container.querySelector('.b').innerHTML).toBe('<em>One</em>')
    })
})

describeIfSSR('SSR: visibility comes from state and data-seed', () => {
    setup()

    it('a panel the server showed hides when state says so', async () => {
        await adopt(uname('show'), { state: { open: false } }, '<div class="p" data-show="open">Panel</div>')
        expect(container.querySelector('.p').style.display).toBe('none')
    })

    it('a seeded field keeps the panel the server showed', async () => {
        await adopt(uname('seeded'), { state: { open: false } }, '<div class="p" data-show="open">Panel</div>', `data-seed='{"open":true}'`)
        expect(container.querySelector('.p').style.display).not.toBe('none')
    })
})

describe.skipIf(isMinifiedBuild() || !hasFeature('ssr'))('WF-805: the server showed what state hides, or the reverse', () => {
    setup()
    let lines, origWarn
    beforeEach(() => {
        lines = []
        origWarn = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
    })
    afterEach(() => { console.warn = origWarn })
    const hits = () => lines.filter(l => l.includes('WF-805') && !l.includes('Docs:'))

    it('warns for a data-show the server showed and state hides', async () => {
        await adopt(uname('w1'), { state: { open: false } }, '<div data-show="open">Panel</div>')
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain('open')
        expect(lines.join('\n')).toContain('data-seed')
    })

    it('does not say no data-seed gives the value when one does', async () => {
        await adopt(uname('w1s'), { state: { open: true } }, '<div data-show="open">Panel</div>', `data-seed='{"open":false}'`)
        expect(hits().length).toBe(1)
        expect(hits()[0]).not.toContain('no data-seed')
    })

    it('says data-show cannot undo the hidden attribute', async () => {
        await adopt(uname('w4'), { state: { open: true } }, '<div data-show="open" hidden>Panel</div>')
        expect(hits().length).toBe(1)
        expect(lines.join('\n')).toContain('hidden')
        expect(lines.join('\n')).toContain('display:none')
        expect(hits()[0]).not.toContain('activation shows it')
    })

    it('warns for a data-show on the list element itself', async () => {
        await adopt(uname('w5'), { state: { open: false, items: [] } },
            '<ul data-list="items" data-show="open"><template><li data-bind="name"></li></template><li data-bind="name">A</li></ul>')
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain('open')
    })

    it('is quiet for an element under data-cloak', async () => {
        await adopt(uname('q3'), { state: { open: false } }, '<div data-show="open" data-cloak>Panel</div>')
        await adopt(uname('q4'), { state: { open: false } }, '<div data-show="open">Panel</div>', 'data-cloak')
        expect(hits().length).toBe(0)
    })

    it('warns for a negated data-show the server hid and state shows', async () => {
        await adopt(uname('w2'), { state: { busy: false } }, '<div data-show="!busy" style="display:none">Ready</div>')
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain('busy')
    })

    it('warns for a data-render section the server rendered and state removes', async () => {
        await adopt(uname('w3'), { state: { loggedIn: false } }, '<section data-render="loggedIn">Account</section>')
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain('loggedIn')
    })

    it('is quiet when state agrees, through a seed or the declared value', async () => {
        await adopt(uname('q1'), { state: { open: false, busy: false } },
            '<div data-show="open">Panel</div><div data-show="!busy">Ready</div>', `data-seed='{"open":true}'`)
        await adopt(uname('q2'), { state: { open: false } }, '<div data-show="open" style="display:none">Panel</div>')
        expect(hits().length).toBe(0)
    })
})

describe.skipIf(isMinifiedBuild() || !hasFeature('ssr') || !hasFeature('query'))('WF-805 leaves a data-query its own rows', () => {
    setup()
    let lines, origWarn, origFetch
    beforeEach(() => {
        lines = []
        origWarn = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
        origFetch = window.fetch
        window.fetch = () => new Promise(() => {})
    })
    afterEach(() => { console.warn = origWarn; window.fetch = origFetch })

    it('is quiet for a data-show inside a data-query record', async () => {
        const q = uname('q')
        wildflower.query(q, { from: '/api/post' })
        await adopt(uname('q5'), { state: { open: false } },
            `<article data-query="${q}"><h2 data-bind="title">Hi</h2><div data-show="open">Panel</div></article>`)
        expect(lines.filter(l => l.includes('WF-805')).length).toBe(0)
    })
})

describe.skipIf(isMinifiedBuild() || !hasFeature('ssr'))('WF-804 names the attribute the expression is in', () => {
    setup()
    let lines, origWarn
    beforeEach(() => {
        lines = []
        origWarn = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
    })
    afterEach(() => { console.warn = origWarn })

    it('data-bind-html', async () => {
        await adopt(uname('w804'), { state: { title: '' } }, `<div data-bind-html="'<b>' + title + '</b>'"><b>Hi</b></div>`)
        const hit = lines.find(l => l.includes('WF-804') && !l.includes('Docs:'))
        expect(hit).toContain('data-bind-html=')
        expect(hit).not.toContain('data-bind="')
    })
})
