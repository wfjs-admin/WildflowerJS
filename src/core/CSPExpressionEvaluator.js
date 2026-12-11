/**
 * CSPExpressionEvaluator - CSP-Safe Expression Parsing and Evaluation
 *
 * Provides Content Security Policy compliant expression evaluation using
 * a JavaScript expression parser (JSEP) and AST interpreter, avoiding
 * the need for `new Function()` or `eval()`.
 *
 * This module enables WildflowerJS to work in environments with strict
 * CSP headers that block `unsafe-eval`.
 *
 * @module CSPExpressionEvaluator
 */

// =============================================================================
// JSEP - JavaScript Expression Parser (Inlined)
// https://github.com/EricSmekens/jsep - MIT License
// Minimal version supporting WildflowerJS expression grammar
// =============================================================================

import { WF_ERRORS, wfError } from './wfUtils.js';

const PERIOD_CODE = 46; // '.'
const COMMA_CODE = 44;  // ','
const SQUOTE_CODE = 39; // '
const DQUOTE_CODE = 34; // "
const OPAREN_CODE = 40; // (
const CPAREN_CODE = 41; // )
const OBRACK_CODE = 91; // [
const CBRACK_CODE = 93; // ]
const QUMARK_CODE = 63; // ?
const COLON_CODE = 58;  // :
const OBRACE_CODE = 123; // {
const CBRACE_CODE = 125; // }

// Binary operation precedences
const binaryPrecedence = {
    '||': 1,
    '&&': 2,
    '|': 3,
    '^': 4,
    '&': 5,
    '==': 6, '!=': 6, '===': 6, '!==': 6,
    '<': 7, '>': 7, '<=': 7, '>=': 7,
    '<<': 8, '>>': 8, '>>>': 8,
    '+': 9, '-': 9,
    '*': 10, '/': 10, '%': 10,
    '**': 11
};

// Unary operators
const unaryOps = { '-': 1, '!': 1, '~': 1, '+': 1 };

// Literals map
const literals = {
    'true': true,
    'false': false,
    'null': null,
    'undefined': undefined
};

// Character classification helpers
function isDecimalDigit(ch) {
    return ch >= 48 && ch <= 57; // 0-9
}

function isIdentifierStart(ch) {
    return (ch === 36) || (ch === 95) || // $ _
           (ch >= 65 && ch <= 90) ||     // A-Z
           (ch >= 97 && ch <= 122);      // a-z
}

function isIdentifierPart(ch) {
    return isIdentifierStart(ch) || isDecimalDigit(ch);
}

/**
 * Parse a JavaScript expression into an AST
 * @param {string} expr - The expression to parse
 * @returns {Object|null} The AST node, or null if parsing failed
 */
function parseExpression(expr) {
    if (!expr || typeof expr !== 'string') {
        return null;
    }

    let index = 0;
    const length = expr.length;

    function throwError(message) {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
            wfError(WF_ERRORS.CSP_SYNTAX, {
                context: `"${expr}", position ${index}: ${message}`,
                suggestion: 'CSP mode supports identifiers, member access, arithmetic, comparisons, logical operators, ternary, array and object literals, and external() calls. Arrow functions, template literals, destructuring, spread, async/await are not supported.'
            });
        }
        return null;
    }

    function charCodeAt(i) {
        return expr.charCodeAt(i);
    }

    function exprAt(i) {
        return expr.charAt(i);
    }

    // Skip whitespace (space, tab, newline, carriage return)
    function gobbleSpaces() {
        let ch;
        while (index < length && ((ch = expr.charCodeAt(index)) === 32 || ch === 9 || ch === 10 || ch === 13)) {
            index++;
        }
    }

    // Main expression parser
    function gobbleExpression() {
        const node = gobbleBinaryExpression();
        gobbleSpaces();

        // Check for ternary
        if (charCodeAt(index) === QUMARK_CODE) {
            index++;
            const consequent = gobbleExpression();
            if (!consequent) {
                return throwError('Expected expression after ?');
            }
            gobbleSpaces();
            if (charCodeAt(index) !== COLON_CODE) {
                return throwError('Expected : in ternary expression');
            }
            index++;
            const alternate = gobbleExpression();
            if (!alternate) {
                return throwError('Expected expression after :');
            }
            return {
                type: 'ConditionalExpression',
                test: node,
                consequent,
                alternate
            };
        }

        return node;
    }

    // Binary expression with precedence climbing
    function gobbleBinaryExpression() {
        let left = gobbleUnaryExpression();
        if (!left) return left;

        let biop = gobbleBinaryOp();
        if (!biop) return left;

        let biopPrec = binaryPrecedence[biop];
        if (!biopPrec) return left;

        let right = gobbleUnaryExpression();
        if (!right) {
            return throwError(`Expected expression after ${biop}`);
        }

        let stack = [left, biop, right];
        let curBiop = gobbleBinaryOp();

        while (curBiop) {
            let curPrec = binaryPrecedence[curBiop];
            if (!curPrec) break;

            // '**' is right-associative: an incoming '**' must NOT reduce a
            // stacked operator of equal precedence (only '**' itself sits at
            // that precedence), so 2 ** 3 ** 2 folds right to 512.
            while (stack.length > 2 && (curPrec < binaryPrecedence[stack[stack.length - 2]] ||
                (curPrec === binaryPrecedence[stack[stack.length - 2]] && curBiop !== '**'))) {
                right = stack.pop();
                biop = stack.pop();
                left = stack.pop();
                const node = {
                    type: biop === '||' || biop === '&&' ? 'LogicalExpression' : 'BinaryExpression',
                    operator: biop,
                    left,
                    right
                };
                stack.push(node);
            }

            let nextRight = gobbleUnaryExpression();
            if (!nextRight) {
                return throwError(`Expected expression after ${curBiop}`);
            }
            stack.push(curBiop, nextRight);
            curBiop = gobbleBinaryOp();
        }

        // Build final tree
        let i = stack.length - 1;
        let node = stack[i];
        while (i > 1) {
            biop = stack[i - 1];
            left = stack[i - 2];
            node = {
                type: biop === '||' || biop === '&&' ? 'LogicalExpression' : 'BinaryExpression',
                operator: biop,
                left,
                right: node
            };
            i -= 2;
        }
        return node;
    }

    // Get binary operator at current position
    function gobbleBinaryOp() {
        gobbleSpaces();
        let toCheck = expr.slice(index, index + 3);

        // Check 3-char operators first, then 2-char, then 1-char
        if (binaryPrecedence[toCheck]) {
            index += 3;
            return toCheck;
        }
        toCheck = toCheck.slice(0, 2);
        if (binaryPrecedence[toCheck]) {
            index += 2;
            return toCheck;
        }
        toCheck = toCheck.charAt(0);
        if (binaryPrecedence[toCheck]) {
            index += 1;
            return toCheck;
        }
        return null;
    }

    // Unary expression
    function gobbleUnaryExpression() {
        gobbleSpaces();
        const ch = charCodeAt(index);
        let arg;

        if (unaryOps[exprAt(index)]) {
            const op = exprAt(index);
            index++;
            arg = gobbleUnaryExpression();
            if (!arg) {
                return throwError(`Expected expression after unary ${op}`);
            }
            return {
                type: 'UnaryExpression',
                operator: op,
                argument: arg,
                prefix: true
            };
        }

        return gobbleCallExpression();
    }

    // Call expression (function calls and member access)
    function gobbleCallExpression() {
        let node = gobbleToken();
        if (!node) return node;

        gobbleSpaces();
        let ch = charCodeAt(index);

        while (ch === OPAREN_CODE || ch === OBRACK_CODE || ch === PERIOD_CODE) {
            if (ch === OPAREN_CODE) {
                // Function call
                index++;
                const args = gobbleArguments(CPAREN_CODE);
                node = {
                    type: 'CallExpression',
                    callee: node,
                    arguments: args
                };
            } else if (ch === OBRACK_CODE) {
                // Computed member access: obj[expr]
                index++;
                const property = gobbleExpression();
                gobbleSpaces();
                if (charCodeAt(index) !== CBRACK_CODE) {
                    return throwError('Expected ]');
                }
                index++;
                node = {
                    type: 'MemberExpression',
                    object: node,
                    property,
                    computed: true
                };
            } else if (ch === PERIOD_CODE) {
                // Dot member access: obj.prop
                index++;
                gobbleSpaces();
                const property = gobbleIdentifier();
                if (!property) {
                    return throwError('Expected property name after .');
                }
                node = {
                    type: 'MemberExpression',
                    object: node,
                    property,
                    computed: false
                };
            }
            gobbleSpaces();
            ch = charCodeAt(index);
        }

        return node;
    }

    // Parse function arguments
    function gobbleArguments(terminator) {
        const args = [];
        let closed = false;

        gobbleSpaces();
        while (index < length) {
            if (charCodeAt(index) === terminator) {
                closed = true;
                index++;
                break;
            }
            const arg = gobbleExpression();
            if (!arg) break;
            args.push(arg);
            gobbleSpaces();
            if (charCodeAt(index) === COMMA_CODE) {
                index++;
                gobbleSpaces();
            }
        }

        if (!closed) {
            return throwError('Expected closing parenthesis');
        }

        return args;
    }

    // Token: identifier, literal, number, string, or grouped expression
    function gobbleToken() {
        gobbleSpaces();
        const ch = charCodeAt(index);

        // Numeric literal
        if (isDecimalDigit(ch) || ch === PERIOD_CODE) {
            return gobbleNumericLiteral();
        }

        // String literal
        if (ch === SQUOTE_CODE || ch === DQUOTE_CODE) {
            return gobbleStringLiteral();
        }

        // Array literal
        if (ch === OBRACK_CODE) {
            return gobbleArrayLiteral();
        }

        // Object literal
        if (ch === OBRACE_CODE) {
            return gobbleObjectLiteral();
        }

        // Grouped expression
        if (ch === OPAREN_CODE) {
            index++;
            const node = gobbleExpression();
            gobbleSpaces();
            if (charCodeAt(index) !== CPAREN_CODE) {
                return throwError('Expected closing parenthesis');
            }
            index++;
            return node;
        }

        // Identifier or literal keyword
        if (isIdentifierStart(ch)) {
            return gobbleIdentifier();
        }

        return null;
    }

    // Numeric literal
    function gobbleNumericLiteral() {
        let number = '';
        while (isDecimalDigit(charCodeAt(index))) {
            number += exprAt(index++);
        }

        if (charCodeAt(index) === PERIOD_CODE) {
            number += exprAt(index++);
            while (isDecimalDigit(charCodeAt(index))) {
                number += exprAt(index++);
            }
        }

        // Handle exponent
        let ch = charCodeAt(index);
        if (ch === 101 || ch === 69) { // e E
            number += exprAt(index++);
            ch = charCodeAt(index);
            if (ch === 43 || ch === 45) { // + -
                number += exprAt(index++);
            }
            while (isDecimalDigit(charCodeAt(index))) {
                number += exprAt(index++);
            }
        }

        return {
            type: 'Literal',
            value: parseFloat(number),
            raw: number
        };
    }

    // String literal
    function gobbleStringLiteral() {
        const quote = exprAt(index);
        index++;
        let str = '';

        while (index < length) {
            let ch = exprAt(index++);
            if (ch === quote) {
                return {
                    type: 'Literal',
                    value: str,
                    raw: quote + str + quote
                };
            }
            if (ch === '\\') {
                ch = exprAt(index++);
                switch (ch) {
                    case 'n': str += '\n'; break;
                    case 'r': str += '\r'; break;
                    case 't': str += '\t'; break;
                    case '\\': str += '\\'; break;
                    case quote: str += quote; break;
                    default: str += ch;
                }
            } else {
                str += ch;
            }
        }

        return throwError('Unterminated string literal');
    }

    // Array literal
    function gobbleArrayLiteral() {
        index++; // Skip [
        gobbleSpaces();

        const elements = [];
        // Each element is an expression, followed by a comma or the closing
        // bracket. An element that is none ends the parse: it may have read
        // nothing, and the loop would then never move past it.
        while (index < length && charCodeAt(index) !== CBRACK_CODE) {
            const element = gobbleExpression();
            if (!element) {
                return throwError('Expected an expression in an array literal');
            }
            elements.push(element);
            gobbleSpaces();
            if (charCodeAt(index) !== COMMA_CODE) break;
            index++;
            gobbleSpaces();
        }

        if (charCodeAt(index) !== CBRACK_CODE) {
            return throwError('Expected ]');
        }
        index++;

        return {
            type: 'ArrayExpression',
            elements
        };
    }

    // Object literal. A key is a name, a whole number or a quoted string
    // (the empty string included); a value is any expression. No shorthand,
    // computed keys, spread or methods.
    function gobbleObjectLiteral() {
        index++; // Skip {
        const properties = [];
        for (;;) {
            gobbleSpaces();
            const ch = charCodeAt(index);
            if (ch === CBRACE_CODE) {
                index++;
                return { type: 'ObjectExpression', properties };
            }
            let key = null;
            if (ch === SQUOTE_CODE || ch === DQUOTE_CODE) {
                const literal = gobbleStringLiteral();
                if (literal) key = literal.value;
            } else {
                const start = index;
                while (index < length && isIdentifierPart(charCodeAt(index))) index++;
                const bare = expr.slice(start, index);
                if (bare && (isIdentifierStart(ch) || /^(0|[1-9]\d*)$/.test(bare))) key = bare;
            }
            gobbleSpaces();
            if (key === null || BLOCKED_PROPERTIES.has(key) || charCodeAt(index) !== COLON_CODE) break;
            index++;
            const value = gobbleExpression();
            if (!value) break;
            properties.push({ key, value });
            gobbleSpaces();
            if (charCodeAt(index) === COMMA_CODE) index++;
            else if (charCodeAt(index) !== CBRACE_CODE) break;
        }
        return throwError('Expected key: value pairs in an object literal');
    }

    // Identifier
    function gobbleIdentifier() {
        let start = index;
        let ch = charCodeAt(index);

        if (!isIdentifierStart(ch)) {
            return null;
        }

        index++;
        while (index < length && isIdentifierPart(charCodeAt(index))) {
            index++;
        }

        const identifier = expr.slice(start, index);

        // Check for literal keywords. Own keys only: `in` also finds
        // Object.prototype's members, which made `constructor` or `toString`
        // a literal holding the inherited function instead of a state read.
        if (Object.prototype.hasOwnProperty.call(literals, identifier)) {
            return {
                type: 'Literal',
                value: literals[identifier],
                raw: identifier
            };
        }

        return {
            type: 'Identifier',
            name: identifier
        };
    }

    // Parse the expression
    try {
        const ast = gobbleExpression();
        gobbleSpaces();

        // Ensure we consumed the entire expression
        if (index < length) {
            return throwError(`Unexpected character at position ${index}`);
        }

        return ast;
    } catch (e) {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
            wfError(WF_ERRORS.CSP_SYNTAX, {
                context: `"${expr}"`,
                cause: e
            });
        }
        return null;
    }
}

// =============================================================================
// Security Blocklists
// =============================================================================

/**
 * Properties that could enable prototype pollution attacks
 */
const BLOCKED_PROPERTIES = new Set([
    '__proto__',
    'prototype',
    'constructor',
    '__defineGetter__',
    '__defineSetter__',
    '__lookupGetter__',
    '__lookupSetter__'
]);

/**
 * Names an expression never reads, whatever its data holds. The default
 * mode refuses the first five too, so a field with one of these names
 * behaves the same in both modes.
 *
 * No other browser global needs a place here: an identifier is read from
 * the data the expression was given (an argument or a property of the
 * context object) and never from the page, so `open`, `location` or
 * `fetch` is the component's own field of that name, or undefined.
 */
const BLOCKED_GLOBALS = new Set([
    'window',
    'document',
    'globalThis',
    'self',
    'frames',
    'eval',
    'Function'
]);

// =============================================================================
// AST Evaluator
// =============================================================================

/**
 * Binary operators implementation
 */
const binops = {
    '||': (a, b) => a || b,
    '&&': (a, b) => a && b,
    '|': (a, b) => a | b,
    '^': (a, b) => a ^ b,
    '&': (a, b) => a & b,
    '==': (a, b) => a == b,
    '!=': (a, b) => a != b,
    '===': (a, b) => a === b,
    '!==': (a, b) => a !== b,
    '<': (a, b) => a < b,
    '>': (a, b) => a > b,
    '<=': (a, b) => a <= b,
    '>=': (a, b) => a >= b,
    '<<': (a, b) => a << b,
    '>>': (a, b) => a >> b,
    '>>>': (a, b) => a >>> b,
    '+': (a, b) => a + b,
    '-': (a, b) => a - b,
    '*': (a, b) => a * b,
    '/': (a, b) => a / b,
    '%': (a, b) => a % b,
    '**': (a, b) => a ** b
};

/**
 * Unary operators implementation
 */
const unops = {
    '-': (a) => -a,
    '+': (a) => +a,
    '!': (a) => !a,
    '~': (a) => ~a
};

/**
 * Evaluate an AST node with the given context
 * @param {Object} node - The AST node to evaluate
 * @param {Object} context - The context object containing variable values
 * @returns {*} The evaluated result
 */
function evaluateAST(node, context) {
    if (!node) return undefined;

    switch (node.type) {
        case 'Literal':
            return node.value;

        case 'Identifier':
            return evaluateIdentifier(node, context);

        case 'MemberExpression':
            return evaluateMember(node, context);

        case 'BinaryExpression':
            return binops[node.operator](
                evaluateAST(node.left, context),
                evaluateAST(node.right, context)
            );

        case 'LogicalExpression':
            // CRITICAL: Short-circuit evaluation
            if (node.operator === '||') {
                const left = evaluateAST(node.left, context);
                return left ? left : evaluateAST(node.right, context);
            }
            if (node.operator === '&&') {
                const left = evaluateAST(node.left, context);
                return left ? evaluateAST(node.right, context) : left;
            }
            return undefined;

        case 'UnaryExpression':
            return unops[node.operator](evaluateAST(node.argument, context));

        case 'ConditionalExpression':
            // CRITICAL: Short-circuit - only evaluate taken branch
            return evaluateAST(node.test, context)
                ? evaluateAST(node.consequent, context)
                : evaluateAST(node.alternate, context);

        case 'CallExpression':
            return evaluateCall(node, context);

        case 'ArrayExpression':
            return node.elements.map(el => evaluateAST(el, context));

        case 'ObjectExpression': {
            const out = {};
            for (const p of node.properties) out[p.key] = evaluateAST(p.value, context);
            return out;
        }

        default:
            if (typeof __DEV__ !== 'undefined' && __DEV__) {
                wfError(WF_ERRORS.CSP_UNSUPPORTED, {
                    context: node.type,
                    suggestion: 'Use a computed property or component method instead.',
                    warn: true
                });
            }
            return undefined;
    }
}

/**
 * Evaluate an identifier node
 * @param {Object} node - The identifier node
 * @param {Object} context - The context object
 * @returns {*} The identifier's value from context
 */
function evaluateIdentifier(node, context) {
    const name = node.name;

    // The refused names read undefined even when the context holds them
    if (BLOCKED_GLOBALS.has(name)) {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
            wfError(WF_ERRORS.CSP_SECURITY, {
                context: `blocked global "${name}"`,
                suggestion: 'Use external() for cross-component data access.',
                warn: true
            });
        }
        return undefined;
    }

    // Only resolve from provided context, never fall back to global scope
    return context[name];
}

/**
 * The key a bracket read uses for a computed value. A read turns an object
 * or a function into a property key (['constructor'] reads 'constructor',
 * and an object may turn into a symbol), so it is turned into that key here,
 * once, and the blocked-property check and the read then see the same key.
 * The conversion is the read's own: the value is used as a key on an empty
 * object and the key is read back. Strings, numbers and symbols pass as
 * given.
 */
function memberKey(value) {
    const kind = typeof value;
    if ((kind !== 'object' || value === null) && kind !== 'function') return value;
    const holder = Object.create(null);
    holder[value] = 0;
    return Reflect.ownKeys(holder)[0];
}

/**
 * Evaluate a member expression (dot or bracket notation)
 * @param {Object} node - The member expression node
 * @param {Object} context - The context object
 * @returns {*} The member value
 */
function evaluateMember(node, context) {
    const obj = evaluateAST(node.object, context);
    if (obj == null) return undefined;

    // Get property name
    const prop = node.computed
        ? memberKey(evaluateAST(node.property, context))  // items[0] or items[variable]
        : node.property.name;                              // user.name

    // Security check for blocked properties
    if (BLOCKED_PROPERTIES.has(prop)) {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
            wfError(WF_ERRORS.CSP_SECURITY, {
                context: `blocked property "${prop}"`,
                warn: true
            });
        }
        return undefined;
    }

    return obj[prop];
}

/**
 * Evaluate a function call expression
 * Only allows whitelisted functions (currently just `external`)
 * @param {Object} node - The call expression node
 * @param {Object} context - The context object
 * @returns {*} The function call result
 */
function evaluateCall(node, context) {
    // Only allow external() calls for cross-component data access
    if (node.callee.type === 'Identifier' && node.callee.name === 'external') {
        const args = node.arguments.map(arg => evaluateAST(arg, context));
        const externalFn = context.external;
        if (typeof externalFn === 'function') {
            return externalFn(...args);
        }
        return undefined;
    }

    // Block arbitrary function calls; only external() is permitted
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
        const calleeName = node.callee.type === 'Identifier'
            ? node.callee.name
            : 'anonymous';
        wfError(WF_ERRORS.CSP_SECURITY, {
            context: `blocked call to "${calleeName}()"`,
            suggestion: 'Only external() is allowed in CSP-mode expressions.',
            warn: true
        });
    }
    return undefined;
}

// =============================================================================
// Closure Compiler
// =============================================================================
//
// The AST never changes after parse, so everything derivable from it alone is
// hoisted out of the per-call path: operator dispatch, the BLOCKED_GLOBALS /
// static BLOCKED_PROPERTIES checks, and identifier resolution all happen once
// here, at compile time. Evaluation is then a tree of plain monomorphic
// closures — no switch, no context-object allocation, no Set lookups per call.
// Dynamic computed-member properties (obj[key]) keep their security check per
// call because the property name isn't known until runtime. Still zero
// new Function — CSP safety is untouched. evaluateAST above remains the
// reference implementation; the two factory functions below compile instead
// of walking, and must stay behavior-identical to it.

const binopCompilers = {
    '===': (l, r) => (v) => l(v) === r(v),
    '!==': (l, r) => (v) => l(v) !== r(v),
    '==':  (l, r) => (v) => l(v) ==  r(v),
    '!=':  (l, r) => (v) => l(v) !=  r(v),
    '<':   (l, r) => (v) => l(v) <   r(v),
    '>':   (l, r) => (v) => l(v) >   r(v),
    '<=':  (l, r) => (v) => l(v) <=  r(v),
    '>=':  (l, r) => (v) => l(v) >=  r(v),
    '+':   (l, r) => (v) => l(v) +   r(v),
    '-':   (l, r) => (v) => l(v) -   r(v),
    '*':   (l, r) => (v) => l(v) *   r(v),
    '/':   (l, r) => (v) => l(v) /   r(v),
    '%':   (l, r) => (v) => l(v) %   r(v),
    '**':  (l, r) => (v) => l(v) **  r(v),
    '|':   (l, r) => (v) => l(v) |   r(v),
    '^':   (l, r) => (v) => l(v) ^   r(v),
    '&':   (l, r) => (v) => l(v) &   r(v),
    '<<':  (l, r) => (v) => l(v) <<  r(v),
    '>>':  (l, r) => (v) => l(v) >>  r(v),
    '>>>': (l, r) => (v) => l(v) >>> r(v)
};

const unopCompilers = {
    '-': (a) => (v) => -a(v),
    '+': (a) => (v) => +a(v),
    '!': (a) => (v) => !a(v),
    '~': (a) => (v) => ~a(v)
};

const _COMPILED_UNDEF = () => undefined;

/**
 * Compile an AST node to a closure. The closure receives one value `v` whose
 * meaning is defined by `resolveIdentifier`: the args array (positional mode)
 * or the merged context object (merged mode).
 *
 * @param {Object} node - AST node
 * @param {Function} resolveIdentifier - (name) => closure | null; null means
 *        the identifier can never resolve (compiles to undefined, matching
 *        the walker's context-only lookup)
 * @returns {Function} closure (v) => value
 */
function compileNode(node, resolveIdentifier) {
    if (!node) return _COMPILED_UNDEF;

    switch (node.type) {
        case 'Literal': {
            const val = node.value;
            return () => val;
        }

        case 'Identifier': {
            // Same check as evaluateIdentifier, moved to compile time —
            // warns once instead of on every call.
            if (BLOCKED_GLOBALS.has(node.name)) {
                if (typeof __DEV__ !== 'undefined' && __DEV__) {
                    wfError(WF_ERRORS.CSP_SECURITY, {
                        context: `blocked global "${node.name}"`,
                        suggestion: 'Use external() for cross-component data access.',
                        warn: true
                    });
                }
                return _COMPILED_UNDEF;
            }
            return resolveIdentifier(node.name) || _COMPILED_UNDEF;
        }

        case 'MemberExpression': {
            const objC = compileNode(node.object, resolveIdentifier);
            if (node.computed) {
                // items[key]: property unknown until runtime — the security
                // check must stay per-call.
                const propC = compileNode(node.property, resolveIdentifier);
                return (v) => {
                    const obj = objC(v);
                    if (obj == null) return undefined;
                    const prop = memberKey(propC(v));
                    if (BLOCKED_PROPERTIES.has(prop)) {
                        if (typeof __DEV__ !== 'undefined' && __DEV__) {
                            wfError(WF_ERRORS.CSP_SECURITY, {
                                context: `blocked property "${prop}"`,
                                warn: true
                            });
                        }
                        return undefined;
                    }
                    return obj[prop];
                };
            }
            const prop = node.property.name;
            if (BLOCKED_PROPERTIES.has(prop)) {
                if (typeof __DEV__ !== 'undefined' && __DEV__) {
                    wfError(WF_ERRORS.CSP_SECURITY, {
                        context: `blocked property "${prop}"`,
                        warn: true
                    });
                }
                return _COMPILED_UNDEF;
            }
            return (v) => {
                const obj = objC(v);
                return obj == null ? undefined : obj[prop];
            };
        }

        case 'BinaryExpression': {
            const compile = binopCompilers[node.operator];
            if (!compile) return _COMPILED_UNDEF;
            return compile(
                compileNode(node.left, resolveIdentifier),
                compileNode(node.right, resolveIdentifier)
            );
        }

        case 'LogicalExpression': {
            const l = compileNode(node.left, resolveIdentifier);
            const r = compileNode(node.right, resolveIdentifier);
            // Short-circuit semantics preserved: right side only runs when taken
            if (node.operator === '||') return (v) => { const a = l(v); return a ? a : r(v); };
            if (node.operator === '&&') return (v) => { const a = l(v); return a ? r(v) : a; };
            return _COMPILED_UNDEF;
        }

        case 'UnaryExpression': {
            const compile = unopCompilers[node.operator];
            if (!compile) return _COMPILED_UNDEF;
            return compile(compileNode(node.argument, resolveIdentifier));
        }

        case 'ConditionalExpression': {
            const test = compileNode(node.test, resolveIdentifier);
            const consequent = compileNode(node.consequent, resolveIdentifier);
            const alternate = compileNode(node.alternate, resolveIdentifier);
            return (v) => (test(v) ? consequent(v) : alternate(v));
        }

        case 'CallExpression': {
            // Only external() is permitted, same as evaluateCall
            if (node.callee.type === 'Identifier' && node.callee.name === 'external') {
                const argCs = node.arguments.map((a) => compileNode(a, resolveIdentifier));
                const extC = resolveIdentifier('external');
                if (!extC) return _COMPILED_UNDEF;
                return (v) => {
                    const fn = extC(v);
                    if (typeof fn !== 'function') return undefined;
                    return fn(...argCs.map((c) => c(v)));
                };
            }
            if (typeof __DEV__ !== 'undefined' && __DEV__) {
                const calleeName = node.callee.type === 'Identifier'
                    ? node.callee.name
                    : 'anonymous';
                wfError(WF_ERRORS.CSP_SECURITY, {
                    context: `blocked call to "${calleeName}()"`,
                    suggestion: 'Only external() is allowed in CSP-mode expressions.',
                    warn: true
                });
            }
            return _COMPILED_UNDEF;
        }

        case 'ArrayExpression': {
            const elems = node.elements.map((el) => compileNode(el, resolveIdentifier));
            return (v) => elems.map((c) => c(v));
        }

        case 'ObjectExpression': {
            const props = node.properties.map((p) => [p.key, compileNode(p.value, resolveIdentifier)]);
            return (v) => {
                const out = {};
                for (const [key, read] of props) out[key] = read(v);
                return out;
            };
        }

        default:
            if (typeof __DEV__ !== 'undefined' && __DEV__) {
                wfError(WF_ERRORS.CSP_UNSUPPORTED, {
                    context: node.type,
                    suggestion: 'Use a computed property or component method instead.',
                    warn: true
                });
            }
            return _COMPILED_UNDEF;
    }
}

// =============================================================================
// Public API for Framework Integration
// =============================================================================

/**
 * Create a CSP-safe evaluator that takes individual arguments (like new Function())
 * This matches the signature expected by the existing expression evaluation code
 *
 * @param {string} expression - The expression to compile
 * @param {string[]} contextKeys - The variable names in order
 * @param {Map} astCache - Cache for storing parsed ASTs
 * @param {string} cachePrefix - Cache key prefix
 * @returns {Function|null} An evaluator function that takes args in order, or null
 */
function getCSPSafeEvaluatorWithArgs(expression, contextKeys, astCache, cachePrefix = 'csp') {
    const cacheKey = `${cachePrefix}::${expression}::${contextKeys.join(',')}`;

    // Check cache first
    if (astCache.has(cacheKey)) {
        return astCache.get(cacheKey);
    }

    // Parse expression to AST
    const ast = parseExpression(expression);
    if (!ast) {
        astCache.set(cacheKey, null);
        return null;
    }

    // Identifiers resolve to argument indices at compile time; a per-call
    // context object is never built. Duplicate keys keep last-wins semantics
    // (Map assignment), matching the walker's context-building loop.
    const keyIndex = new Map();
    for (let i = 0; i < contextKeys.length; i++) keyIndex.set(contextKeys[i], i);
    const root = compileNode(ast, (name) => {
        const idx = keyIndex.get(name);
        return idx === undefined ? null : (v) => v[idx];
    });

    const evaluator = (...args) => root(args);

    if (typeof __DEV__ !== 'undefined' && __DEV__) {
        evaluator._ast = ast;
        evaluator._isCSPSafe = true;
        evaluator._contextKeys = contextKeys;
    }

    astCache.set(cacheKey, evaluator);
    return evaluator;
}

/**
 * Create a CSP-safe evaluator using destructuring context (for merged contexts)
 * This matches the pattern used in TemplateSystem.js compiled evaluators
 *
 * @param {string} expression - The expression to compile
 * @param {string[]} varNames - Variable names to extract from context
 * @param {Map} astCache - Cache for storing parsed ASTs
 * @param {string} cachePrefix - Cache key prefix
 * @returns {Function|null} An evaluator function taking a context object
 */
function getCSPSafeMergedContextEvaluator(expression, varNames, astCache, cachePrefix = 'csp-merged') {
    const cacheKey = `${cachePrefix}::${expression}`;

    if (astCache.has(cacheKey)) {
        return astCache.get(cacheKey);
    }

    const ast = parseExpression(expression);
    if (!ast) {
        astCache.set(cacheKey, null);
        return null;
    }

    // Merged-context pattern: identifiers read straight off the context
    // object per call, but dispatch and security checks are still hoisted
    // to compile time by the closure compiler.
    const root = compileNode(ast, (name) => (ctx) => ctx[name]);
    const evaluator = (ctx) => root(ctx);
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
        evaluator._ast = ast;
        evaluator._isCSPSafe = true;
        evaluator._usesMergedContext = true;
    }

    astCache.set(cacheKey, evaluator);
    return evaluator;
}

/**
 * Collect the identifier names an AST reads. A member expression contributes
 * its base object, so `form.w` yields `form`, and, when the member is in
 * brackets, the names its key reads: `plans[selected]` yields `plans` and
 * `selected`. Lives here rather than
 * with any one consumer because relations, validation rules, and checked
 * facts all need it, and they ship in different build tiers.
 * @param {Object} node - AST node
 * @param {Set<string>} out - accumulator
 * @returns {Set<string>} the accumulator
 */
function extractIdentifiers(node, out) {
    if (!node || typeof node !== 'object') return out;
    if (node.type === 'Identifier') { out.add(node.name); return out; }
    if (node.type === 'MemberExpression') {
        extractIdentifiers(node.object, out);
        if (node.computed) extractIdentifiers(node.property, out);
        return out;
    }
    for (const k of Object.keys(node)) {
        const v = node[k];
        if (Array.isArray(v)) v.forEach(c => extractIdentifiers(c, out));
        else if (v && typeof v === 'object') extractIdentifiers(v, out);
    }
    return out;
}

// =============================================================================
// Exports
// =============================================================================

export {
    parseExpression,
    evaluateAST,
    extractIdentifiers,
    getCSPSafeEvaluatorWithArgs,
    getCSPSafeMergedContextEvaluator,
    BLOCKED_PROPERTIES,
    BLOCKED_GLOBALS
};
