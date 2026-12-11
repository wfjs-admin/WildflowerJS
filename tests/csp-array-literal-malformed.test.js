/**
 * An array literal the CSP-safe parser cannot read: the parse ends and gives
 * null, as it does for any other expression it cannot read, and a literal
 * that is well formed still gives its elements.
 */
import { describe, it, expect } from 'vitest'
import { parseExpression, evaluateAST } from '../src/core/CSPExpressionEvaluator.js'

describe('CSP-safe parser: array literals', () => {
    const MALFORMED = [
        '[)]',          // an element that is no expression
        '[@]',
        '[}',
        '[1, )',
        '[1, @, 2]',
        'f([)])',
        'a ? [)] : 2',
        '[1 +]',        // an element that stops partway
        '[a.]',
        '[1 2]',        // two elements with no comma between
        '[a b]',
        '[1, 2',        // no closing bracket
        '[',
    ]
    for (const expr of MALFORMED) {
        it(`gives null for ${JSON.stringify(expr)}`, () => {
            expect(parseExpression(expr)).toBe(null)
        })
    }

    const WELL_FORMED = [
        ['[]', []],
        ['[1]', [1]],
        ['[1, 2]', [1, 2]],
        ['[ 1 , 2 ]', [1, 2]],
        ['[1, 2, ]', [1, 2]],
        ['[[1], [2, 3]]', [[1], [2, 3]]],
        ['[a, b ? 1 : 2, c.d]', [5, 1, 7]],
        ['[a + 1, -a]', [6, -5]],
    ]
    for (const [expr, expected] of WELL_FORMED) {
        it(`reads ${JSON.stringify(expr)}`, () => {
            const ast = parseExpression(expr)
            expect(ast && ast.type).toBe('ArrayExpression')
            expect(evaluateAST(ast, { a: 5, b: true, c: { d: 7 } })).toEqual(expected)
        })
    }
})
