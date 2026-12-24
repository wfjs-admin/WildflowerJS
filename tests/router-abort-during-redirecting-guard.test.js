/**
 * A navigation aborted while a guard is still deciding stays where it was,
 * whatever the guard then answers: a redirect it returns is not followed.
 *
 * Hash mode, so the test page's own address is left alone.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, hasFeature } from './helpers/load-framework.js'

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))
const describeIfRouter = hasFeature('router') ? describe : describe.skip

describeIfRouter('a navigation aborted while its guard is deciding on a redirect', () => {
    let router

    beforeAll(async () => { await loadFramework() })
    beforeEach(() => { window.location.hash = '' })
    afterEach(() => {
        if (router) router.destroy()
        router = null
        window.location.hash = ''
    })

    // On /before, sent to /account, whose guard waits and then answers
    // `answer`. `where` says which guard it is.
    async function run(where, answer, abort) {
        const ran = []
        let entered, release
        const deciding = new Promise((resolve) => { entered = resolve })
        const held = new Promise((resolve) => { release = resolve })
        const guard = async () => { entered(); await held; return answer }
        router = new RouteManager({ mode: 'hash' })
        router.onRoute('/before', {
            handler: () => { ran.push('/before') },
            ...(where === 'beforeLeave' && { beforeLeave: ({ to }) => to.path === '/account' ? guard() : true }),
        })
        router.onRoute('/login', { handler: () => { ran.push('/login') } })
        router.onRoute('/account', {
            handler: () => { ran.push('/account') },
            ...(where === 'beforeEnter' && { beforeEnter: guard }),
        })
        router.init()
        await wait(100)
        await router.navigate('/before')
        await wait()
        if (where === 'beforeEach') router.beforeEach(({ to }) => to.path === '/account' ? guard() : true)
        ran.length = 0
        const going = router.navigate('/account')
        await deciding
        if (abort) router.abortNavigation()
        release()
        await going
        await wait()
        return ran
    }

    for (const where of ['beforeLeave', 'beforeEach', 'beforeEnter']) {
        for (const [shape, answer] of [['a path', '/login'], ['an object', { path: '/login' }]]) {
            it(`${where} answering with ${shape}: the redirect is not followed`, async () => {
                expect(await run(where, answer, true)).toEqual([])
                expect(router.getCurrentRoute().path).toBe('/before')
                expect(window.location.hash).toContain('/before')
                // The abort is spent: the next navigation goes through.
                await router.navigate('/login')
                await wait()
                expect(router.getCurrentRoute().path).toBe('/login')
            })
        }

        it(`${where}, not aborted: the redirect is followed`, async () => {
            expect(await run(where, '/login', false)).toEqual(['/login'])
            expect(router.getCurrentRoute().path).toBe('/login')
        })
    }
})
