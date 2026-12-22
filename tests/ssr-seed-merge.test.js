/**
 * How a server-rendered component's data-seed meets the values the page
 * shows. Lowest to highest: declared state, display text, data-seed, a form
 * control. A seed array merges with the page's array position by position,
 * each field decided the same way: on the component root, on a data-list
 * row, and on a data-query row.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const describeIfQuery = hasFeature('ssr') && hasFeature('query') ? describe : describe.skip
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
let seq = 0
const uname = (p) => `ssr-sm-${p}-${++seq}`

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

const texts = (sel) => [...container.querySelectorAll(sel)].map(n => n.textContent)

describeIfSSR('SSR seed: which value wins', () => {
    setup()

    it('the seed wins over display text', async () => {
        const inst = await adopt(uname('text'), { state: { count: 0 } },
            '<span data-bind="count">250+</span>', `data-seed='{"count":250}'`)
        expect(inst.state.count).toBe(250)
    })

    it('a form control wins over the seed', async () => {
        const inst = await adopt(uname('ctl'), { state: { name: '' } },
            '<input class="n" data-model="name" value="typed">', `data-seed='{"name":"seeded"}'`)
        expect(inst.state.name).toBe('typed')
        expect(container.querySelector('.n').value).toBe('typed')
    })

    it('a control inside a nested object wins over that object in the seed', async () => {
        const inst = await adopt(uname('ctlnest'), { state: { user: { name: '', id: 0 } } },
            '<input data-model="user.name" value="typed">', `data-seed='{"user":{"name":"seeded","id":5}}'`)
        expect(plain(inst.state.user)).toEqual({ name: 'typed', id: 5 })
    })

    it('a deep root seed merges field by field with the text bound beside it', async () => {
        const seed = '{"user":{"id":123,"profile":{"avatar":"/a/john.jpg","preferences":{"notifications":true}}}}'
        const inst = await adopt(uname('deep'), { state: { user: { id: 0, profile: { name: '', avatar: '', preferences: { theme: '', notifications: false } } } } },
            `<img class="av" data-bind-attr="{ src: user.profile.avatar }" src="/a/john.jpg" alt="">
             <h3 data-bind="user.profile.name">John Doe</h3>
             <span data-bind="user.profile.preferences.theme">dark</span>`, `data-seed='${seed}'`)
        expect(plain(inst.state.user)).toEqual({
            id: 123,
            profile: { name: 'John Doe', avatar: '/a/john.jpg', preferences: { theme: 'dark', notifications: true } }
        })
        expect(container.querySelector('.av').getAttribute('src')).toBe('/a/john.jpg')
    })
})

describeIfSSR('SSR seed: an array merges with the page position by position', () => {
    setup()

    it('a field bound by position keeps its text beside the seed array', async () => {
        const inst = await adopt(uname('pos'), { state: { rows: [] } },
            '<span class="l" data-bind="rows.1.label">Beta</span>', `data-seed='{"rows":[{"id":1},{"id":2}]}'`)
        expect(plain(inst.state.rows)).toEqual([{ id: 1 }, { id: 2, label: 'Beta' }])
        expect(container.querySelector('.l').textContent).toBe('Beta')
    })

    it("a root seed array merges into a list's server rows", async () => {
        const inst = await adopt(uname('list'), { state: { users: [] } }, `
            <ul data-list="users"><template><li data-bind="name"></li></template>
              <li data-bind="name">Ada</li><li data-bind="name">Grace</li></ul>`,
            `data-seed='{"users":[{"id":1},{"id":2}]}'`)
        expect(plain(inst.state.users)).toEqual([{ name: 'Ada', id: 1 }, { name: 'Grace', id: 2 }])
        expect(texts('li')).toEqual(['Ada', 'Grace'])
    })

    it("a root seed array keeps the rows' nested lists", async () => {
        const inst = await adopt(uname('nested'), { state: { posts: [] } }, `
            <ul data-list="posts"><template><li><b data-bind="title"></b>
              <i data-list="tags"><template><s data-bind="name"></s></template></i></li></template>
              <li><b data-bind="title">P1</b><i data-list="tags"><template><s data-bind="name"></s></template><s data-bind="name">js</s><s data-bind="name">css</s></i></li>
              <li><b data-bind="title">P2</b><i data-list="tags"><template><s data-bind="name"></s></template><s data-bind="name">go</s></i></li></ul>`,
            `data-seed='{"posts":[{"id":1,"tags":[{"id":10},{"id":11}]},{"id":2}]}'`)
        expect(plain(inst.state.posts)).toEqual([
            { title: 'P1', id: 1, tags: [{ name: 'js', id: 10 }, { name: 'css', id: 11 }] },
            { title: 'P2', id: 2, tags: [{ name: 'go' }] }])
        expect(texts('s')).toEqual(['js', 'css', 'go'])
    })

    it('a row binding that names a computed stays off the row under a root seed', async () => {
        const inst = await adopt(uname('comp'), {
            state: { items: [] },
            computed: { label(item) { return item ? item.id + '!' : '' } }
        }, `<ul data-list="items"><template><li><b data-bind="label"></b></li></template>
              <li><b data-bind="label">1!</b></li></ul>`, `data-seed='{"items":[{"id":1}]}'`)
        expect(plain(inst.state.items)).toEqual([{ id: 1 }])
    })

    it("a control in a list row wins over the root seed's row", async () => {
        const inst = await adopt(uname('rowctlroot'), { state: { todos: [] } }, `
            <ul data-list="todos"><template><li><input data-model="text"></li></template>
              <li><input class="t" data-model="text" value="typed"></li></ul>`,
            `data-seed='{"todos":[{"id":1,"text":"seeded"}]}'`)
        expect(plain(inst.state.todos)).toEqual([{ text: 'typed', id: 1 }])
        expect(container.querySelector('.t').value).toBe('typed')
    })

    it('a seed array beside a field bound by position keeps the declared rows', async () => {
        const inst = await adopt(uname('decl'), {
            state: { rows: [{ id: 0, label: 'A', note: 'nA' }, { id: 0, label: 'B', note: 'nB' }, { id: 0, label: 'C', note: 'nC' }] }
        }, '<span data-bind="rows.1.label">Beta</span>', `data-seed='{"rows":[{"id":1},{"id":2}]}'`)
        expect(plain(inst.state.rows)).toEqual([
            { id: 1, label: 'A', note: 'nA' }, { id: 2, label: 'Beta', note: 'nB' }, { id: 0, label: 'C', note: 'nC' }])
    })

    it('with no array on the page, the seed array is used as it is', async () => {
        const inst = await adopt(uname('whole'), { state: { tags: ['x', 'y', 'z'] } },
            '<p>none</p>', `data-seed='{"tags":["a"]}'`)
        expect(plain(inst.state.tags)).toEqual(['a'])
    })
})

describeIfSSR('SSR seed: a data-list row', () => {
    setup()

    it("a nested list's rows merge into the row seed's array", async () => {
        const inst = await adopt(uname('rowlist'), { state: { posts: [] } }, `
            <ul data-list="posts"><template><li><b data-bind="title"></b>
              <i data-list="tags"><template><s data-bind="name"></s></template></i></li></template>
              <li data-seed='{"id":1,"tags":[{"id":10},{"id":11}]}'><b data-bind="title">P1</b>
                <i data-list="tags"><template><s data-bind="name"></s></template><s data-bind="name">js</s><s data-bind="name">css</s></i></li></ul>`)
        expect(plain(inst.state.posts)).toEqual([{ title: 'P1', id: 1, tags: [{ id: 10, name: 'js' }, { id: 11, name: 'css' }] }])
        expect(texts('s')).toEqual(['js', 'css'])
    })

    it("a control in the row wins over the row's seed", async () => {
        const inst = await adopt(uname('rowctl'), { state: { todos: [] } }, `
            <ul data-list="todos"><template><li><input type="checkbox" data-model="done"></li></template>
              <li data-seed='{"id":1,"done":false}'><input type="checkbox" data-model="done" checked></li></ul>`)
        expect(plain(inst.state.todos)).toEqual([{ id: 1, done: true }])
    })
})

describeIfQuery('SSR seed: a data-query row', () => {
    setup()
    let origFetch
    beforeEach(() => { origFetch = window.fetch; window.fetch = () => new Promise(() => {}) })
    afterEach(() => { window.fetch = origFetch })

    it("a nested list's rows merge into the row seed's array", async () => {
        const q = uname('q')
        wildflower.query(q, { from: '/api/posts' })
        await adopt(uname('qlist'), { state: {} }, `
            <ul data-query="${q}"><template><li><b data-bind="title"></b>
              <i data-list="tags"><template><s data-bind="name"></s></template></i></li></template>
              <li data-seed='{"id":1,"tags":[{"id":10},{"id":11}]}'><b data-bind="title">P1</b>
                <i data-list="tags"><template><s data-bind="name"></s></template><s data-bind="name">js</s><s data-bind="name">css</s></i></li></ul>`)
        expect(plain(wildflower.getQuery(q).rows)).toEqual([{ title: 'P1', id: 1, tags: [{ id: 10, name: 'js' }, { id: 11, name: 'css' }] }])
    })

    it("a control in a record gives its value to the component state it binds, and the form keeps it", async () => {
        const q = uname('q')
        wildflower.query(q, { from: '/api/me' })
        const inst = await adopt(uname('qctl'), { state: { name: '' } }, `
            <form data-query="${q}" data-seed='{"id":1,"name":"seeded"}'><input class="ctl" data-model="name" value="typed"></form>`)
        expect(plain(wildflower.getQuery(q).rows[0])).toEqual({ id: 1, name: 'seeded' })
        expect(inst.state.name).toBe('typed')
        expect(document.querySelector('.ctl').value).toBe('typed')
    })
})
