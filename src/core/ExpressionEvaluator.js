/**
 * ExpressionEvaluator - Expression parsing and evaluation
 *
 * @module
 */

// Import CSP-safe evaluation functions
import { getCSPSafeEvaluatorWithArgs } from './CSPExpressionEvaluator.js';
import { dotFixedKeys, WF_ERRORS, wfError } from './wfUtils.js';

/**
 * Regex patterns for store shorthand syntax ($store.path)
 * - STORE_SHORTHAND_REGEX: Matches simple standalone expressions like "$user.name"
 *   Only matches when the entire expression is just $store.path with no operators
 * - STORE_SHORTHAND_INLINE_REGEX: Matches inline usages like "$expr.count > 3"
 *   Used for complex expressions with operators
 * $this is a list row's own value (see nameRow), so it is never a store.
 */
const STORE_SHORTHAND_REGEX = /^\$(?!this\.)([a-zA-Z_][a-zA-Z0-9_-]*)\.([a-zA-Z0-9_.]+)$/;
const STORE_SHORTHAND_INLINE_REGEX = /\$(?!this\.)([a-zA-Z_][a-zA-Z0-9_-]*)\.([a-zA-Z0-9_.]+)/g;

// Text in quotes, a longer name (my$item), then $item or $this, with the dot
// of a field when one follows. `$item-list.x` names a store called item-list.
const ROW_NAME_REGEX = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\w\$\w+|\$(?:item|this)(?![\w$]|-[\w-]*\.)(\s*\??\.)?/g;

/**
 * A row binding's expression with the row's own value under one name: $item
 * and $this both become $this, which every row evaluator resolves to the
 * row's value. `$item.field` is left for the store lookup when a store or
 * plugin is named item.
 * @param {Object} wf - The framework instance
 * @param {string|null} expression - The attribute's text
 * @returns {string|null}
 */
export function nameRow(wf, expression) {
    if (!__FEATURE_LISTS__ || !expression || !expression.includes('$')) return expression;
    return expression.replace(ROW_NAME_REGEX, (match, field) =>
        match[0] !== '$' || (field && match[1] === 'i'
            && (wf.storeManager?.getStoreComponentByName('item') || wf._pluginStates?.has('item')))
            ? match
            : '$this' + (field || ''));
}

/** A path without the `$this.` that says it starts at the row. */
export const rowPath = (path) => (path.startsWith('$this.') ? path.slice(6) : path);

// Shared frozen empty array returned by _extractExpressionPaths for expressions
// with no dotted member chains; avoids per-call allocation in the compile path.
const _EMPTY_PATHS = Object.freeze([]);

// NOT a security boundary — trivially bypassable by design, verified against
// the real payloads: `''.constructor.constructor('return this')()`, `top`,
// `parent.location`, and `fetch(...)` all compile and run past this regex,
// since only bracket-form `['constructor']` and a handful of bare global
// names are denylisted, and the expression compiles into `new Function`,
// which has no sandbox of its own. Markup being code is the standard posture
// for template frameworks (Vue: never compile untrusted templates; Angular
// removed its own expression sandbox in 1.6, stating it was never a
// boundary) — the actual boundary here is `data-csp-safe`, a genuinely
// closed-grammar interpreter that this regex has nothing to do with.
// What this regex actually is: a footgun catcher. It catches the obvious
// mistake of writing `eval(...)`, `Function(...)`, `document`, `window`, or
// similar directly in a bound expression, and rejects it with a silent
// compile failure (the binding renders empty) rather than running it. A
// legitimate expression that merely mentions `document` fails the same way,
// with no message.
// Exported for use by TemplateSystem, ListExpressionEval, ListRenderer
export const _EXPR_FOOTGUN_RE = /\beval\s*\(|\bFunction\s*\(|\bimport\s*\(|\[\s*['"]constructor['"]\s*\]|\[\s*['"]__proto__['"]\s*\]|__defineGetter__|__defineSetter__|\bglobalThis\b|\bwindow\b|\bself\b|\bframes\b|\bdocument\b/;

/**
 * Development builds, WF-522: $cart.ids.includes(id) and $cart.total() render
 * nothing, since $cart.path reads a value and the call loses what it belongs
 * to. A function the store holds as a value, one a computed returns, is called
 * as written and is left alone. Said once for an expression.
 */
const _storeCallsSaid = new Set();
const _isBuiltInMethod = (name) => [Array, String, Number, Date, Map, Set]
    .some((type) => name !== 'constructor' && typeof Object.getOwnPropertyDescriptor(type.prototype, name)?.value === 'function');
function warnStoreCall(framework, expression) {
    if (_storeCallsSaid.has(expression)) return;
    for (const [, store, path] of expression.matchAll(/\$(?!this\.)([a-zA-Z_][\w-]*)\.([\w.]+)\s*\(/g)) {
        const method = path.slice(path.lastIndexOf('.') + 1);
        const entity = framework.storeManager?.getStoreComponentByName(store);
        const ofField = method !== path;
        if (ofField ? !_isBuiltInMethod(method)
            : !entity || typeof entity.context?.[path] !== 'function' || path in entity.state || entity.stateManager.computed?.[path]) continue;
        _storeCallsSaid.add(expression);
        wfError(WF_ERRORS.BINDING_METHOD, {
            warn: true,
            context: `"${expression}" calls ${path}() on the store "${store}", which renders nothing`,
            suggestion: `Declare a computed that returns the value and bind its name.${ofField && method === 'includes'
                ? ` To ask whether a row is in a set, a map works too: $${store}.picked[id].` : ''}`
        });
    }
}

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const ExpressionEvaluatorMethods = {
    /**
     * Normalize $store.path shorthand syntax to external('store', 'path')
     *
     * Examples:
     *   "$user.name"           → "external('user', 'name')"
     *   "$kanban.columns"      → "external('kanban', 'columns')"
     *   "$app.user.profile"    → "external('app', 'user.profile')"
     *   "$expr.count > 3"      → "external('expr', 'count') > 3"
     *
     * @param {string} expression - The expression that may contain $store.path syntax
     * @returns {string} The normalized expression with external() calls
     * @public
     */
    _normalizeStoreShorthands(expression) {
        if (!expression || typeof expression !== 'string') {
            return expression;
        }

        // Quick check: if no $ prefix, return as-is
        if (!expression.includes('$')) {
            return expression;
        }

        // Check for standalone store shorthand (entire expression is $store.path)
        const standaloneMatch = expression.match(STORE_SHORTHAND_REGEX);
        if (standaloneMatch) {
            const storeName = standaloneMatch[1];
            const path = standaloneMatch[2];
            // A $name.path reference is a query observer edge if `name` names
            // a registered query (no-op for stores/components/plugins). See
            // QuerySystem.js's _queryTouchByShorthand for why this lives here.
            if (__FEATURE_QUERY__ && this._queryTouchByShorthand) this._queryTouchByShorthand(storeName);
            return `external('${storeName}', '${path}')`;
        }

        if (__DEV__) warnStoreCall(this, expression);

        // Replace inline store shorthands within complex expressions
        // e.g., "$expr.count > 3" → "external('expr', 'count') > 3"
        return expression.replace(STORE_SHORTHAND_INLINE_REGEX, (match, storeName, path) => {
            if (__FEATURE_QUERY__ && this._queryTouchByShorthand) this._queryTouchByShorthand(storeName);
            return `external('${storeName}', '${path}')`;
        });
    },

/**
     * Extract unique variable names from a JavaScript expression.
     * Strips string literals, matches identifiers, filters reserved words.
     * @param {string} expression - The expression to extract variables from
     * @returns {string[]} Deduplicated array of variable names
     * @private
     */
    // Cache for extracted expression variables; expressions are static template strings.
    // Initialized per-instance in WildflowerCore constructor (NOT a prototype-level Map,
    // which would be shared across instances and cause cross-instance contamination).
    _extractExpressionVars(expression) {
        const cached = this._expressionVarsCache.get(expression);
        if (cached) return cached;

        const stripped = expression.replace(/'[^']*'|"[^"]*"/g, '');
        const varNames = Array.from(stripped.matchAll(/\$this\b|\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g))
            .map(m => m[0])
            .filter(name => !this._expressionReservedWords.has(name));
        const result = [...new Set(varNames)];
        this._expressionVarsCache.set(expression, result);
        return result;
    },

    /**
     * Extract dotted member-access PATHS from an expression (e.g. "user.active",
     * "user.profile.name"). Complements _extractExpressionVars, which returns only
     * ROOT identifiers. Used by the list per-item effect's first-run dependency
     * registration so a nested item prop read ONLY by an expression/class binding
     * (with no sibling text binding registering the full path) still wakes the
     * effect when it mutates. Returns only chains with at least one dot; single
     * identifiers are already covered by the root-var path. Cached per-instance.
     * @param {string} expression
     * @returns {string[]} deduplicated dotted member paths
     * @private
     */
    _extractExpressionPaths(expression) {
        if (!expression || typeof expression !== 'string') return _EMPTY_PATHS;
        const cache = this._expressionPathsCache || (this._expressionPathsCache = new Map());
        const cached = cache.get(expression);
        if (cached) return cached;
        // Strip string literals first so dots inside strings aren't read as member access.
        const stripped = (__FEATURE_LISTS__ ? dotFixedKeys(expression) : expression).replace(/'[^']*'|"[^"]*"/g, '');
        // Member chains: an identifier followed by one or more `.identifier` segments.
        const matches = stripped.match(/[A-Za-z_$][\w$]*(?:\.[\w$]+)+/g) || _EMPTY_PATHS;
        const result = matches.length ? [...new Set(matches.map(rowPath))] : _EMPTY_PATHS;
        cache.set(expression, result);
        return result;
    },

    /**
     * Get or create a compiled expression function from cache
     * This is the low-level caching mechanism used by both evaluateExpression and _getOrCreateEvaluator
     *
     * When CSP mode is enabled (_useCSPSafeEvaluation), uses JSEP parser and AST evaluator
     * instead of `new Function()` to comply with strict Content Security Policy.
     *
     * @param {string} expression - The JavaScript expression to compile
     * @param {string[]} contextKeys - The variable names the function will accept as parameters
     * @param {string} cachePrefix - Cache key prefix (default: 'compiled')
     * @returns {Function|null} The compiled function, or null if compilation failed
     * @private
     */
    _getCompiledExpression(expression, contextKeys, cachePrefix = 'compiled') {
        // CSP-safe path: use AST-based evaluation
        if (this._useCSPSafeEvaluation) {
            return getCSPSafeEvaluatorWithArgs(
                expression,
                contextKeys,
                this._astCache,
                cachePrefix
            );
        }

        // Standard path: use new Function() for best performance
        const cacheKey = `${cachePrefix}::${expression}::${contextKeys.join(',')}`;

        // Return cached function if available
        if (this._expressionEvaluator.has(cacheKey)) {
            return this._expressionEvaluator.get(cacheKey);
        }

        // Block expressions that could reach eval or construct functions
        // via indirect patterns that bypass variable shadowing
        if (_EXPR_FOOTGUN_RE.test(expression)) {
            this._expressionEvaluator.set(cacheKey, null);
            return null;
        }

        // Auto-wrap object-literal expressions in parens. JavaScript ASI parses
        // `return { x: y }` as `return; { x: y }` (block statement) returning
        // undefined. Parens force object-literal interpretation. Wrapping any
        // expression in parens is semantically a no-op for non-object cases,
        // so this is safe to apply universally to expressions that look like
        // object literals.
        const trimmed = expression.trim();
        const exprForFn = (trimmed.startsWith('{') && trimmed.endsWith('}'))
            ? `(${trimmed})`
            : expression;

        // Compile and cache new function
        try {
            const fn = new Function(...contextKeys, `"use strict"; return ${exprForFn}`);
            this._expressionEvaluator.set(cacheKey, fn);
            return fn;
        } catch (e) {
            // Cache null to avoid repeated compilation attempts
            this._expressionEvaluator.set(cacheKey, null);
            return null;
        }
    },
    /**
     * Shared expression evaluation utility - extracts variables, compiles, caches, and evaluates expressions
     * @param {string} expression - The JavaScript expression to evaluate
     * @param {Object} state - The state object containing variable values
     * @param {Object} options - Optional configuration
     * @param {string} options.cacheKey - Custom cache key prefix (default: 'expr')
     * @param {Object} options.additionalContext - Extra context variables to include (e.g., external function)
     * @returns {*} The evaluated result, or undefined on error
     * @public
     */
    evaluateExpression(expression, state, options = {}) {
        const uniqueVars = this._extractExpressionVars(expression);

        // Build context values directly into array (avoids Object.entries/map/join allocations)
        const sm = options.stateManager;
        const computed = sm?.computed;
        const hasAdditional = options.additionalContext;

        const contextValues = new Array(uniqueVars.length);
        for (let i = 0; i < uniqueVars.length; i++) {
            const varName = uniqueVars[i];
            if (state && varName in state) {
                contextValues[i] = state[varName];
            } else if (computed && varName in computed) {
                try {
                    contextValues[i] = sm.evaluateComputed(varName);
                } catch (e) {
                    contextValues[i] = undefined;
                }
            } else if (hasAdditional && varName in options.additionalContext) {
                contextValues[i] = options.additionalContext[varName];
            } else {
                contextValues[i] = undefined;
            }
        }

        // Get or create cached compiled function
        // Use uniqueVars directly as stable context keys (from cache, always same order)
        const cachePrefix = options.cacheKey || 'expr';
        const fn = this._getCompiledExpression(expression, uniqueVars, cachePrefix);

        if (!fn) {
            return undefined; // Compilation failed
        }

        // Execute the function
        try {
            return fn(...contextValues);
        } catch (e) {
            // Runtime error during evaluation
            return undefined;
        }
    },
    /**
     * Check if a string contains expression operators (for detection purposes)
     * @param {string} str - The string to check
     * @returns {boolean} True if the string contains expression operators
     * @public
     */
    isExpression(str) {
        if (!str || typeof str !== 'string') return false;

        // Exclude computed property paths (computed:propName or !computed:propName)
        if (str.startsWith('computed:') || str.startsWith('!computed:')) return false;

        // Exclude props paths (props:propName)
        if (str.startsWith('props:')) return false;

        // Exclude simple negation at start (e.g., "!isVisible" is not a complex expression)
        const simpleNegation = /^![\w.]+$/.test(str);
        if (simpleNegation) return false;

        // Anything a property path cannot hold makes it an expression:
        // - a comparison, logical or arithmetic operator;
        // - `?` (a ternary, `??`, `?.`);
        // - `(` (a call such as a.toFixed(2), or grouping) and `{`;
        // - a bracket with anything but a number in it (arr[idx], obj['x']);
        // - a space between two tokens (typeof n, 'x' in obj).
        return /[><=!&|+\-*/%?({]|\[(?!\d+\])|\S\s+\S/.test(str);
    }
};
