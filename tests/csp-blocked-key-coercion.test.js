/**
 * CSP-safe mode refuses a bracket read of a blocked member (constructor,
 * __proto__, prototype, ...) whatever kind of value the key is: a key that
 * is not a string is read as the string it turns into, and that string is
 * the one checked. An ordinary key of any kind still reads its member.
 */
import { describe, it, expect } from 'vitest'
import {
    parseExpression,
    evaluateAST,
    getCSPSafeEvaluatorWithArgs,
    getCSPSafeMergedContextEvaluator,
} from '../src/core/CSPExpressionEvaluator.js'

// One expression through the three ways CSP-safe mode evaluates it.
function everyWay(expr, data) {
    const names = Object.keys(data)
    return [
        evaluateAST(parseExpression(expr), data),
        getCSPSafeEvaluatorWithArgs(expr, names, new Map())(...names.map((n) => data[n])),
        getCSPSafeMergedContextEvaluator(expr, names, new Map())(data),
    ]
}

describe('CSP-safe member reads: a key that is not a string', () => {
    const named = (name) => ({ toString() { return name } })

    const BLOCKED = [
        ["obj[['constructor']]", {}],
        ["obj[['__proto__']]", {}],
        ["obj[[['constructor']]]", {}],
        ['obj[k]', { k: ['constructor'] }],
        ['obj[k]', { k: ['__proto__'] }],
        ['obj[k]', { k: named('constructor') }],
        ['obj[k]', { k: named('__lookupGetter__') }],
        ['fn[k]', { k: ['prototype'] }],
    ]
    for (const [expr, extra] of BLOCKED) {
        const label = extra.k ? ` with k = ${Array.isArray(extra.k) ? JSON.stringify(extra.k) : 'an object named ' + extra.k}` : ''
        it(`${expr}${label} reads nothing`, () => {
            const data = Object.assign({ obj: { name: 'Ada' }, fn: function () {} }, extra)
            expect(everyWay(expr, data)).toEqual([undefined, undefined, undefined])
        })
    }

    it('an ordinary key of any kind still reads its member', () => {
        const tag = Symbol('tag')
        const data = { obj: { name: 'Ada', 3: 'three', [tag]: 'tagged' }, list: ['a', 'b'], s: 'name', n: 3, i: 1, a: ['name'], o: named('name'), y: tag }
        expect(everyWay('obj[s]', data)).toEqual(['Ada', 'Ada', 'Ada'])
        expect(everyWay('obj[n]', data)).toEqual(['three', 'three', 'three'])
        expect(everyWay('list[i]', data)).toEqual(['b', 'b', 'b'])
        expect(everyWay('obj[a]', data)).toEqual(['Ada', 'Ada', 'Ada'])
        expect(everyWay('obj[o]', data)).toEqual(['Ada', 'Ada', 'Ada'])
        expect(everyWay('obj[y]', data)).toEqual(['tagged', 'tagged', 'tagged'])
        expect(everyWay("obj[['name']]", data)).toEqual(['Ada', 'Ada', 'Ada'])
    })

    it('a key object that turns into a symbol reads the member under that symbol', () => {
        const tag = Symbol('status')
        const data = { labels: { [tag]: 'ready' }, key: { [Symbol.toPrimitive]() { return tag } } }
        expect(everyWay('labels[key]', data)).toEqual(['ready', 'ready', 'ready'])
    })

    it('a key object that turns into a blocked name through Symbol.toPrimitive reads nothing', () => {
        const data = { obj: { name: 'Ada' }, key: { [Symbol.toPrimitive]() { return 'constructor' } } }
        expect(everyWay('obj[key]', data)).toEqual([undefined, undefined, undefined])
    })

    it('a string key naming a blocked member reads nothing', () => {
        const data = { obj: { name: 'Ada' }, k: 'constructor' }
        expect(everyWay('obj[k]', data)).toEqual([undefined, undefined, undefined])
        expect(everyWay("obj['__proto__']", data)).toEqual([undefined, undefined, undefined])
    })
})
