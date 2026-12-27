/**
 * ListExpressionEval - Expression evaluation in list context
 *
 * Extracted from ListRenderer.js for code organization.
 * These methods handle evaluating expressions (class bindings, style bindings,
 * attribute bindings) within list item contexts, including computed property
 * evaluation, property change propagation, and evaluator caching.
 *
 * @module
 */

import { getCSPSafeEvaluatorWithArgs } from '../core/CSPExpressionEvaluator.js';
import { _EXPR_FOOTGUN_RE } from '../core/ExpressionEvaluator.js';
import { applyAttrObj, applyStyleObj } from '../core/BindingWriters.js';
import { wfError, WF_ERRORS, COMPUTED_EVAL, rowFields } from '../core/wfUtils.js';

// WF-214 dedupe: one warning per (component name, computed name) per page life.
// Dev-only storage; the emitting block below is __DEV__-gated, so production
// builds strip the reads and this Set holds nothing.
const _wf214Warned = new Set();

// WF-235 dedupe: same scheme as WF-214.
const _wf235Warned = new Set();

// WF-237 dedupe: same scheme as WF-214.
const _wf237Warned = new Set();
// Binding attributes whose values are evaluated per row (data-bind and its
// -class/-style/-attr/-html family, data-show, data-render), with or without
// the data-wf- prefix.
const _ROW_EXPR_ATTR = /^data-(?:wf-)?(?:bind|show|render)/;

// WF-237 (dev-only): a list-row binding CALLS an item-level computed, as in
// data-bind="spent(item) + 1". In a row the name already resolves to that
// computed's value for the row, so the call throws inside the evaluator and
// the binding renders nothing, with no other sign. Scans the list's
// template(s) once, before the first render; one warning per
// (component, computed).
// WF-516 dedupe: one warning per (component, method).
const _wf516Warned = new Set();

/**
 * How many parameters a function declares. `fn.length` stops at the first
 * parameter with a default value and never counts a rest parameter, so
 * `place(item, index = 0, info = {})` and `place(item, ...rest)` both report
 * 1; the parameter list in the source is counted instead when `length` is
 * under 2. (Only "does it declare an index" is asked, see _positionReaders.)
 * @param {Function} fn
 * @returns {number}
 */
function _declaredParams(fn) {
    if (fn.length >= 2) return fn.length;
    let src;
    try { src = Function.prototype.toString.call(fn); } catch (e) { return fn.length; }
    const open = src.indexOf('(');
    const arrow = src.indexOf('=>');
    // `item => ...`: one parameter, and the first "(" belongs to the body.
    if (open === -1 || (arrow !== -1 && arrow < open)) return fn.length;
    let depth = 0, commas = 0, seen = false, quote = null, closed = false;
    for (let i = open + 1; i < src.length; i++) {
        const ch = src[i];
        if (quote !== null) {
            if (ch === '\\') i++;
            else if (ch === quote) quote = null;
            continue;
        }
        // Comments in the parameter list (an apostrophe in one would
        // otherwise open a string that runs to the end of the source).
        if (ch === '/' && src[i + 1] === '/') {
            const nl = src.indexOf('\n', i);
            if (nl === -1) break;
            i = nl;
            continue;
        }
        if (ch === '/' && src[i + 1] === '*') {
            const end = src.indexOf('*/', i + 2);
            if (end === -1) break;
            i = end + 1;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; seen = true; continue; }
        if (ch === '(' || ch === '[' || ch === '{') { depth++; seen = true; continue; }
        if (ch === ')' || ch === ']' || ch === '}') {
            if (depth === 0) { closed = true; break; }
            depth--;
            continue;
        }
        if (ch === ',' && depth === 0) { commas++; continue; }
        if (ch > ' ') seen = true;
    }
    // The end of the parameter list was never found (a regex literal in a
    // default value, source this scan cannot read): say yes. A wrong yes
    // costs a repaint that changes nothing; a wrong no leaves text stale.
    if (!closed) return 2;
    return Math.max(fn.length, seen ? commas + 1 : 0);
}
// Definition functions the framework calls itself: never "a method named in
// a binding" even when a binding happens to use the same word.
const _LIFECYCLE = new Set(['init', 'beforeInit', 'destroy', 'beforeDestroy', 'onUpdate', 'beforeUpdate',
    'onError', 'tick', 'onStoreUpdate', 'onPropsChange']);
const _escapeName = (n) => n.replace(/[$]/g, '\\$');

// WF-517 (dev-only): data-render on a row's ROOT element. Hiding swaps the
// row for a placeholder the list's bookkeeping does not follow: the row does
// not come back (or comes back stale), and removing or reordering it while
// hidden leaves the placeholder behind or shows the row twice. Not currently supported;
// data-render on an element INSIDE the row is. One warning per (component,
// list); nested lists' templates are checked through their parent template.
const _wf517Warned = new Set();
function _warnRowRootRender(listEl, instance) {
    // Read through the prefix-mode helpers: a plain data-render the mode
    // leaves to another library is not this list's.
    const wf = window.wildflower;
    if (!wf) return;
    const listPath = wf._getAttr(listEl, 'list') || '';
    for (const tpl of listEl.querySelectorAll(':scope > template')) {
        const content = tpl.content;
        if (!content) continue;
        const roots = content.children;
        for (let i = 0; i < roots.length; i++) {
            const cond = wf._getAttr(roots[i], 'render');
            if (cond === null) continue;
            const key = ((instance && instance.name) || '?') + ':' + listPath;
            if (_wf517Warned.has(key)) continue;
            _wf517Warned.add(key);
            wfError(WF_ERRORS.ROW_ROOT_RENDER, {
                warn: true,
                context: `component "${instance && instance.name}": list "${listPath}" has data-render="${cond}" on its row root <${roots[i].localName}>`,
                suggestion: `To hide whole rows, put data-show="${cond}" on the row, or bind the list to a computed that filters the array. data-render works on an element inside the row.`
            });
        }
        // Lists nested in this template arrive in rows without their own
        // <template> (it is extracted with the parent's), so check them here.
        for (const nested of content.querySelectorAll(wf._attrSelector('list'))) {
            _warnRowRootRender(nested, instance);
        }
    }
}

// Also dev-only, in the same pass: WF-516, a row binding that names a
// component METHOD (bare or called). Bindings read state and computeds, never
// methods; outside lists WF-509 says so, inside rows it rendered nothing
// silently. A name that is state, a computed, or a field of the list's first
// item is not a mistake and is skipped; string literals are ignored.
export function warnItemComputedCalls(listEl, instance, data) {
    _warnRowRootRender(listEl, instance);
    const sm = instance && instance.stateManager;
    const origs = sm && sm._originalComputedFunctions;
    const itemLevel = [];
    if (origs) origs.forEach((fn, name) => { if (typeof fn === 'function' && fn.length > 0) itemLevel.push(name); });
    const def = instance && instance.definition;
    const first = Array.isArray(data) && data.length && data[0] && typeof data[0] === 'object' ? data[0] : null;
    const methods = [];
    if (def) {
        for (const k of Object.keys(def)) {
            if (typeof def[k] !== 'function' || _LIFECYCLE.has(k)) continue;
            if ((origs && origs.has(k)) || (instance.state && k in instance.state)) continue;
            if (first && Object.prototype.hasOwnProperty.call(first, k)) continue;
            methods.push(k);
        }
    }
    if (!itemLevel.length && !methods.length) return;
    const call = itemLevel.length ? new RegExp('(?:^|[^\\w$.])(' + itemLevel.map(_escapeName).join('|') + ')\\s*\\(') : null;
    // With no first row, a bare name may be an item field, so only calls are checked.
    const named = methods.length && first ? new RegExp('(?:^|[^\\w$.])(' + methods.map(_escapeName).join('|') + ')(?![\\w$])') : null;
    for (const tpl of listEl.querySelectorAll(':scope > template')) {
        for (const el of tpl.content.querySelectorAll('*')) {
            for (const attr of el.attributes) {
                if (!_ROW_EXPR_ATTR.test(attr.name)) continue;
                const code = attr.value.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '""');
                const m = call && call.exec(code);
                if (m) {
                    const key = (instance.name || '?') + ':' + m[1];
                    if (!_wf237Warned.has(key)) {
                        _wf237Warned.add(key);
                        wfError(WF_ERRORS.ITEM_COMPUTED_CALLED, {
                            warn: true,
                            context: `component "${instance.name}": ${attr.name}="${attr.value}" calls the item-level computed "${m[1]}"`,
                            suggestion: `Name it instead: ${attr.name}="${m[1]}". For arithmetic on it, add another item-level computed, e.g. ${m[1]}Plus(item) { return this.${m[1]}(item) + 1; }.`
                        });
                    }
                }
                // An object's keys ({ open: isOpen }) are class, attribute or style names.
                const n = named && named.exec(code.replace(/([{,]\s*)[\w$-]+\s*:/g, '$1'));
                if (n) {
                    const key = (instance.name || '?') + ':' + n[1];
                    if (!_wf516Warned.has(key)) {
                        _wf516Warned.add(key);
                        wfError(WF_ERRORS.ROW_BINDING_METHOD, {
                            warn: true,
                            context: `component "${instance.name}": ${attr.name}="${attr.value}" names the method "${n[1]}"`,
                            suggestion: `A method can't feed a binding. For a per-row value, declare an item-level computed, computed: { ${n[1]}(item) { ... } }, and bind its name: ${attr.name}="${n[1]}".`
                        });
                    }
                }
            }
        }
    }
}

// WF-235 (dev-only): an item-level computed (fn.length > 0) returned a
// thenable. Async computeds live in the entity facade (component/store/plugin
// scope) — one coordinated request per entity. Item-level computeds run through
// this separate per-row machinery, where a returned promise would mean one
// uncoordinated request per row and the raw Promise object binding as text, so
// they are excluded by design.
function _warnItemComputedAsync(instance, computedName) {
    const key = ((instance && instance.name) || '?') + ':' + computedName;
    if (_wf235Warned.has(key)) return;
    _wf235Warned.add(key);
    wfError(WF_ERRORS.ITEM_COMPUTED_ASYNC, {
        warn: true,
        context: `item-level computed "${computedName}" on component "${instance && instance.name}" returned a Promise`,
        suggestion: `Item-level computeds must be synchronous (a promise per row would issue one request per row). Fetch the collection in a component-level computed, derive the row array from it in a second computed, and bind the list to the derived array.`
    });
}

// WF-214 (dev-only): a zero-arg computed evaluated for a list-row binding runs
// at component scope, so `this.<prop>` reads of ITEM fields silently resolve
// undefined. Static-scan the function source for `this.<prop>` and flag props
// that are NOT resolvable on the component (state or computed) but ARE present
// on the current item: that miss+hit conjunction is the authoring error, and
// legitimate component-scope computeds referenced in rows never trigger it.
// The scan runs once per (component, computed) and only in dev builds.
function _warnItemComputedThisMiss(instance, computedName, originalFn, item) {
    const key = (instance.name || '?') + ':' + computedName;
    if (_wf214Warned.has(key)) return;
    const src = String(originalFn);
    const re = /\bthis\.([A-Za-z_$][\w$]*)/g;
    let m;
    while ((m = re.exec(src)) !== null) {
        const prop = m[1];
        const onComponent =
            (instance.state && prop in instance.state) ||
            !!(instance.stateManager && instance.stateManager.computed && instance.stateManager.computed[prop]);
        if (!onComponent && Object.prototype.hasOwnProperty.call(item, prop)) {
            _wf214Warned.add(key);
            wfError(WF_ERRORS.ITEM_COMPUTED_THIS_MISS, {
                warn: true,
                context: `computed "${computedName}" on component "${instance.name}" reads this.${prop}`,
                suggestion: `Declare the item parameter: ${computedName}(item) { ... item.${prop} ... }`
            });
            return;
        }
    }
}

/**
 * Methods to be mixed into ListRendererMethods (and ultimately WildflowerJS.prototype)
 */
export const ListExpressionMethods = {
    // List context variable names for expression evaluation
    _listContextVars: new Set(['_index', '_length', '_first', '_last']),

    // _reusableListContext: initialized per-instance in FrameworkInit._initialize()
    // to avoid prototype sharing across multiple WildflowerJS instances.

    _processOptimizedClassBinding(element, item, expression, itemIndex, context = null) {
        // PERF: Determine if list item once, avoiding repeated DOM queries
        // If context is provided, we're in a list item context
        const isListItem = context !== null;

        // Strategy 1: Computed property reference (must check BEFORE static property)
        // computed:xxx doesn't have spaces or ? but needs special handling
        if (expression.startsWith('computed:')) {
            const computedName = expression.slice(9);

            // If we're in a list item context, evaluate immediately with item data
            if (isListItem && context && context.componentInstance) {
                try {
                    const value = this._evaluateComputedInListContext(
                        context.componentInstance,
                        computedName,
                        item,
                        itemIndex,
                        context
                    );
                    if (value !== null && value !== undefined) {
                        this._toggleBoundClass(element, String(value));
                    } else {
                        this._toggleBoundClass(element, '');
                    }
                    return;
                } catch (e) {
                    if (__DEV__) console.error(`Error evaluating computed class binding "${computedName}" in list context:`, e);
                    return;
                }
            }

            // Standalone (non-list) computed class is painted by the component
            // render effect (_executeClassBindForEffect), not here.
            return;
        }

        // An unquoted hyphenated class key ({ is-big: up }) gets its quotes.
        expression = this._quoteHyphenKeys(expression);

        // Normalize $store.path shorthand to external() calls early,
        // so all downstream external() detection and handling works correctly
        if (expression.includes('$') && this._normalizeStoreShorthands) {
            expression = this._normalizeStoreShorthands(expression);
        }

        // Handle external() function calls (standalone only; list items fall through
        // to _applyCompiledClassBinding which merges item data + external function)
        if (expression.includes('external(') && !isListItem) {
            // Get component instance - try context first, then DOM lookup
            let componentInstance = context?.componentInstance;
            if (!componentInstance) {
                const componentElement = element.closest(this._attrSelector('component'));
                const componentId = componentElement?.dataset.componentId || componentElement?.dataset.wfComponentId;
                componentInstance = componentId ? this.componentInstances.get(componentId) : null;
            }
            if (componentInstance) {
                try {
                    const desc = this._classifyBinding(expression);
                    const value = this._lookupFromComponent(desc, componentInstance);
                    this._toggleBoundClass(element, value ? String(value) : '');
                } catch (e) {
                    if (__DEV__) console.error('Error evaluating external() in class binding:', e);
                    this._toggleBoundClass(element, '');
                }
            }
            return;
        }

        // Strategy 2: Static property binding (fastest)
        //
        // Documented contract (llms.txt:776 / ai-assistant.html:1788):
        //   "The framework first reads item[path] and falls back to evaluating
        //    a computed of the same name when the field is undefined."
        //
        // Item field MUST be checked first when in a list context. Previously
        // this checked the computed registry first and the row's field was
        // silently shadowed when a same-name component-level computed existed;
        // sibling bug to the data-bind-style precedence violation fixed
        // alongside this in _processObjectBinding.
        if (!expression.includes(' ') && !expression.includes('?')) {
            let value;
            const componentInstance = context?.componentInstance;

            if (item && Object.prototype.hasOwnProperty.call(item, expression)) {
                // List item context with a matching field: row data wins.
                value = this._getValueFromItem(item, expression);
            } else if (componentInstance?.stateManager?.computed?.[expression]) {
                // Implicit computed property (no computed: prefix)
                value = this._evaluateComputedInListContext(
                    componentInstance,
                    expression,
                    item,
                    itemIndex,
                    context
                );
            } else if (item) {
                // List item context without a same-name computed: get from item
                // (returns undefined if the item also lacks the field, matching
                // the documented "fall back to undefined" behavior).
                value = this._getValueFromItem(item, expression);
            } else if (componentInstance?.state) {
                // Standalone context (data-render, data-show) - get from component state
                value = componentInstance.state[expression];
            }
            this._toggleBoundClass(element, value ? String(value) : '');
            // Don't remove attribute for list items - needed for re-evaluation on updates
            if (!isListItem) {
                element.removeAttribute('data-bind-class');
                element.removeAttribute('data-wf-bind-class');
            }
            return;
        }

        // Strategy 3 & 4: Use cached expression analysis for performance
        // Cache key based on expression to avoid re-parsing
        const cacheKey = `classBinding:${expression}`;
        let bindingInfo = this._expressionCache?.get(cacheKey);

        if (!bindingInfo) {
            bindingInfo = { vars: this._extractExpressionVars(expression) };
            this._expressionCache.set(cacheKey, bindingInfo);
        }

        const uniqueVars = bindingInfo.vars;

        // Check if expression uses list context variables (_index, _length, _first, _last)
        const usesListContext = uniqueVars.some(v => this._listContextVars.has(v));

        // Check if any variables are NOT in the item and NOT list context vars - these must come from component state
        const fields = rowFields(item);
        const needsComponentState = uniqueVars.some(v => !(v in fields) && !this._listContextVars.has(v));

        // Strategy 3: Expression with component state dependency or list context (detected dynamically)
        if (needsComponentState || usesListContext || expression.includes('state.')) {
            // These need component state or list context - defer or use evaluator
            // Use pre-compiled evaluator that can access item, component state, and list context
            this._applyCompiledClassBinding(element, item, expression, itemIndex, context);
            return;
        }

        // Strategy 4: Item-only expressions (can evaluate immediately)
        const compiledFn = this._getOrCreateEvaluator(expression, uniqueVars);
        try {
            // Build arguments array from item properties
            const args = uniqueVars.map(v => item[v]);
            const className = compiledFn(...args);
            this._toggleBoundClass(element, className ? String(className) : '');
        } catch (e) {
            // Fallback - remove any previously bound classes
            this._toggleBoundClass(element, '');
        }

        // Don't remove attribute for list items - needed for re-evaluation on updates
        // PERF: Use already-computed isListItem (context !== null) instead of DOM query
        if (!isListItem) {
            element.removeAttribute('data-bind-class');
            element.removeAttribute('data-wf-bind-class');
        }
    },
    /**
     * Process data-bind-style attribute for dynamic inline style binding
     * Evaluates object expression and applies styles to element
     *
     * Syntax: data-bind-style="{ backgroundColor: bgColor, opacity: fadeLevel }"
     *
     * Features:
     * - Object syntax for multiple style properties
     * - Supports camelCase (backgroundColor) and kebab-case ('background-color')
    /**
     * Unified object binding processor for data-bind-style and data-bind-attr
     * @param {string} type - 'style' or 'attr'
     * @param {HTMLElement} element - Target element
     * @param {Object} item - List item data (null for standalone bindings)
     * @param {string} expression - Object expression (e.g., "{ color: textColor }")
     * @param {number} itemIndex - Index in list (0 for standalone)
     * @param {Object} context - List/binding context
     * @private
     */
    _processObjectBinding(type, element, item, expression, itemIndex, context = null) {
        if (!expression) return;

        // Quote unquoted hyphenated keys so the object is valid JS:
        // { data-item-id: id } → { 'data-item-id': id },
        // { background-color: c } → { 'background-color': c }.
        expression = this._quoteHyphenKeys(expression);

        // Normalize $store.path shorthand to external() calls early
        if (expression.includes('$') && this._normalizeStoreShorthands) {
            expression = this._normalizeStoreShorthands(expression);
        }

        const cacheKey = type === 'style' ? 'bindStyle' : 'bindAttr';
        const errorPrefix = type === 'style' ? 'data-bind-style' : 'data-bind-attr';

        // Get component instance for state/computed access
        // First try from context (for list items that may not be in DOM yet)
        // Then fall back to DOM lookup
        let instance = context?.componentInstance;
        if (!instance) {
            const componentElement = element.closest(this._attrSelector('component'));
            const componentId = componentElement?.dataset.componentId || componentElement?.dataset.wfComponentId;
            instance = componentId ? this.componentInstances.get(componentId) : null;
        }

        // Handle computed:propName - for both standalone and list contexts
        if (expression.startsWith('computed:') && instance) {
            const computedName = expression.slice(9);
            let resultObject;

            if (item) {
                // List context - evaluate computed with item context
                resultObject = this._evaluateComputedInListContext(instance, computedName, item, itemIndex, context);
            } else {
                // Standalone context (including inside data-show/data-render) - evaluate computed directly
                resultObject = instance.stateManager?.evaluateComputed(computedName);
            }

            if (resultObject && typeof resultObject === 'object') {
                this._applyObjectBinding(type, element, resultObject);
            }
            return;
        }

        // Handle implicit computed property (simple name, no braces/dots/operators)
        // Same logic as explicit computed: prefix but without requiring the prefix.
        //
        // Documented contract (llms.txt:776 / ai-assistant.html:1788):
        //   "The framework first reads item[path] and falls back to evaluating
        //    a computed of the same name when the field is undefined."
        //
        // The framework previously checked the computed registry FIRST and
        // returned its value without ever consulting the item, so a row
        // field whose name happened to match a component-level computed would
        // be silently shadowed (initial render AND reactive updates). The
        // PM-demo team page hit this: a project-row chip bound to
        // data-bind-style="iconStyle" rendered the parent team's color
        // because the component had a leftover iconStyle() component computed
        // shadowing the item field.
        if (instance && item && !expression.includes('{') && !expression.includes('.') && !expression.includes(' ')) {
            const itemHasField = Object.prototype.hasOwnProperty.call(item, expression);
            if (itemHasField) {
                // Per the documented contract, item[path] wins. The row's
                // field is an object literal directly applicable as a style
                // / attr binding; no need to walk the computed registry.
                const resultObject = item[expression];
                if (resultObject && typeof resultObject === 'object') {
                    this._applyObjectBinding(type, element, resultObject);
                }
                return;
            }
            const computed = instance.stateManager?.computed;
            if (computed && expression in computed) {
                const resultObject = this._evaluateComputedInListContext(instance, expression, item, itemIndex, context);
                if (resultObject && typeof resultObject === 'object') {
                    this._applyObjectBinding(type, element, resultObject);
                }
                return;
            }
        }

        // Build merged state with lazy computed evaluation
        const listLength = context?.listLength ?? context?._length ?? 0;
        const mergedState = this._getMergedState(instance, item, itemIndex, listLength);

        // Evaluate the expression to get the object
        let resultObject;
        try {
            const options = { cacheKey };

            // Handle external() function calls - provide external function in context
            if (expression.includes('external(') && instance) {
                options.additionalContext = { external: this._getExternalFn(instance) };
            }

            resultObject = this.evaluateExpression(expression, mergedState, options);
        } catch (e) {
            // Expression evaluation failed - log and return
            if (__DEV__) console.warn(`[WF] ${errorPrefix} evaluation error:`, e.message);
            return;
        }

        // Apply the object (handles null check and all property types)
        this._applyObjectBinding(type, element, resultObject);
    },

    /**
     * Process style binding for an element
     * Delegates to unified _processObjectBinding for consistency
     * @param {HTMLElement} element - Target element
     * @param {Object} item - List item data (null for standalone)
     * @param {string} expression - Style expression
     * @param {number} itemIndex - Index in list
     * @param {Object} context - List/binding context
     * @private
     */
    _processStyleBinding(element, item, expression, itemIndex, context = null) {
        this._processObjectBinding('style', element, item, expression, itemIndex, context);
    },

    /**
     * Process attribute binding for an element
     * Delegates to unified _processObjectBinding for consistency
     * @param {HTMLElement} element - Target element
     * @param {Object} item - List item data (null for standalone)
     * @param {string} expression - Attr expression
     * @param {number} itemIndex - Index in list
     * @param {Object} context - List/binding context
     * @private
     */
    _processAttrBinding(element, item, expression, itemIndex, context = null) {
        this._processObjectBinding('attr', element, item, expression, itemIndex, context);
    },
    /**
     * Evaluate a computed property in list item context
     * Creates an enhanced context that includes item properties and list context variables
     * @param {Object} instance - Component instance
     * @param {string} computedName - Name of the computed property
     * @param {Object} item - List item data
     * @param {number} itemIndex - Index in the list
     * @param {Object} context - List context
     * @returns {any} - The computed result
     * @private
     */
    _evaluateComputedInListContext(instance, computedName, item, itemIndex, context) {
        // Use the original function stored before wrapping, not the wrapper
        const originalFn = instance?.stateManager?._originalComputedFunctions?.get(computedName);
        if (!originalFn || typeof originalFn !== 'function') {
            return null;
        }

        // REACTIVE METHODS: Check if this is a parameterized (item-level) computed
        // If fn.length > 0, call with (item, index) instead of enhanced context
        // This matches JS array method conventions (map, forEach, filter)
        const isItemLevelComputed = originalFn.length > 0;

        // Only truly item-level computeds (fn.length > 0) belong in
        // _itemLevelComputedProperties. Zero-arg computeds referenced
        // inside list templates are still component-level (same value
        // for every row) and must remain in the component-level flush
        // queue so cross-store cascades re-evaluate them. Marking them
        // item-level would cause _flushComputedEvaluationQueue to
        // permanently skip them, stranding stale cached values whenever
        // an upstream store mutates (e.g. ui.currentTeamId nav).
        if (isItemLevelComputed && instance?.stateManager) {
            if (!instance.stateManager._itemLevelComputedProperties) {
                instance.stateManager._itemLevelComputedProperties = new Set();
            }
            instance.stateManager._itemLevelComputedProperties.add(computedName);
        }

        if (isItemLevelComputed) {
            // Item-level computed: call with (item, index) as arguments
            // 'this' is the component instance for access to this.state, this.computed

            // Set tracking context so getStore() calls inside the
            // computed register the component as a store dependent.
            const previousTrackingContext = this._computedTrackingContext;
            // V8 OPT: Canonical shape; all fields always present
            this._computedTrackingContext = {
                componentId: instance.id,
                computedName: computedName,
                stateManager: instance.stateManager,
                isItemLevelComputed: true,
                itemIndex: itemIndex
            };

            // Record (on the state manager) every component-state path this item-level
            // computed reads, so a later change to one re-runs the per-item
            // effects. Item-level computeds don't participate in
            // computedDependencies (no activeComputation), and the per-item
            // effect's own subscription is unreliable: a path hidden behind a
            // short-circuit is never registered, and _stableDeps then freezes
            // the dep set. Recording at eval time closes both gaps.
            const _recSm = instance && instance.stateManager;
            const _prevRecItemReads = _recSm ? _recSm._recordItemReads : false;

            try {
                const self = this;
                // Build the explicit-access surface (this.state, this.props, etc.)
                // alongside the legacy this.computed.X pattern. The outer Proxy
                // below adds the bare-name shortcut (this.saved, this.savedCount)
                // so item-level computeds resolve property names the same way
                // component methods and zero-arg computeds do via ContextProxy.
                const baseContext = {
                    state: instance.state,
                    props: instance.props,
                    stores: instance.context?.stores || {},
                    // Proxy for computed that allows calling other item-level computeds
                    computed: new Proxy({}, {
                        get: (target, prop) => {
                            // Ignore Symbol properties (used by Vitest/internal frameworks)
                            if (typeof prop === 'symbol') {
                                return undefined;
                            }
                            // Check if the target computed is also item-level
                            const targetFn = instance?.stateManager?._originalComputedFunctions?.get(prop);
                            if (targetFn && targetFn.length > 0) {
                                // Return a function that can be called with item argument
                                return (itemArg, indexArg) => {
                                    return self._evaluateComputedInListContext(
                                        instance, prop, itemArg,
                                        indexArg !== undefined ? indexArg : itemIndex,
                                        context
                                    );
                                };
                            }
                            // Non-parameterized: evaluate at component level
                            return instance.stateManager.evaluateComputed(prop);
                        }
                    }),
                    // Access to getStore for store dependencies
                    getStore: (name) => self.getStore(name)
                };

                // Outer proxy: routes bare names (this.X) the same way ContextProxy
                // does for component methods and zero-arg computeds. Resolution
                // order matches ContextProxy: own props (state/props/stores/computed/
                // getStore) → computed (precedence over state) → state.
                const componentContext = new Proxy(baseContext, {
                    get(target, prop, receiver) {
                        if (typeof prop === 'symbol') return Reflect.get(target, prop, receiver);
                        // 1. Explicit-access escape hatches first
                        if (prop in target) return target[prop];
                        // 2. Computed (precedence over state; matches ContextProxy)
                        //    Item-level computeds return a curried (item) => value fn,
                        //    zero-arg computeds return the evaluated value, both
                        //    via the existing target.computed proxy logic.
                        if (typeof prop === 'string' &&
                            instance.stateManager?.computed?.[prop]) {
                            return target.computed[prop];
                        }
                        // 3. State (skip underscore-prefixed internal properties)
                        if (typeof prop === 'string' && !prop.startsWith('_') &&
                            instance.state && prop in instance.state) {
                            return instance.state[prop];
                        }
                        // 4. Component METHODS. Without this an item-level
                        //    computed that factors a predicate into a method
                        //    threw "this.X is not a function", the row binding
                        //    silently rendered empty, and only a dev-build
                        //    console line said why. Resolved off instance.context
                        //    so the wrapped form is returned, keeping the `this`
                        //    binding and error routing every other caller gets.
                        //    Looked up on the definition first so an arbitrary
                        //    name never probes the context proxy.
                        if (typeof prop === 'string' && !prop.startsWith('_') &&
                            instance.definition && typeof instance.definition[prop] === 'function' &&
                            instance.context) {
                            return instance.context[prop];
                        }
                        return undefined;
                    },
                    has(target, prop) {
                        if (prop in target) return true;
                        if (typeof prop === 'string') {
                            if (instance.stateManager?.computed?.[prop]) return true;
                            if (!prop.startsWith('_') && instance.state && prop in instance.state) return true;
                            if (!prop.startsWith('_') && instance.definition &&
                                typeof instance.definition[prop] === 'function') return true;
                        }
                        return false;
                    }
                });

                // Pass list-context info as third arg. Functions ignore extra
                // args, so existing fn(item) and fn(item, index) signatures
                // keep working. New code can opt in: fn(item, index, info) where
                // info = { first, last, length }.
                const _listLen = context?.listLength ?? context?._length ?? context?.data?.length ?? 0;
                const info = {
                    first: itemIndex === 0,
                    last: _listLen > 0 ? itemIndex === _listLen - 1 : false,
                    length: _listLen
                };
                // Record state reads only across the user computed body (not the
                // framework's listLen/info setup above), keeping the union precise.
                if (_recSm) _recSm._recordItemReads = true;
                // A method called from inside the computed body must run NOW
                // and return its value, rather than being queued as a pre-init
                // action and answering undefined. Owner-scoped:
                // the bypass is owed only to this component's own methods.
                // See COMPUTED_EVAL in wfUtils.
                COMPUTED_EVAL.depth++;
                COMPUTED_EVAL.owners.push((instance && instance.id) || null);
                let result;
                try {
                    result = originalFn.call(componentContext, item, itemIndex, info);
                } finally {
                    COMPUTED_EVAL.depth--;
                    COMPUTED_EVAL.owners.pop();
                }
                if (__DEV__ && result !== null && typeof result === 'object' && typeof result.then === 'function') {
                    _warnItemComputedAsync(instance, computedName);
                }
                return result;
            } catch (e) {
                if (__DEV__) console.warn(`[WF] Error evaluating computed "${computedName}" in list context:`, e.message);
                return null;
            } finally {
                // Restore previous tracking context
                this._computedTrackingContext = previousTrackingContext;
                if (_recSm) _recSm._recordItemReads = _prevRecItemReads;
            }
        }

        // Zero-arg computed: evaluate at component scope. Per the docs,
        // fn(item, ...) is item-level; fn() is component-level. A zero-arg
        // computed referenced inside a list-template binding is treated as
        // component-level, the same value for every row. Legitimate
        // component-level computeds get referenced inside list templates all
        // the time (options arrays for dropdowns, modal-form computeds), so a
        // blanket zero-arg warning would be noise; WF-214 below fires only on
        // the miss-on-this + hit-on-item conjunction, which those legitimate
        // uses never produce.
        if (__DEV__ && item !== null && typeof item === 'object') {
            _warnItemComputedThisMiss(instance, computedName, originalFn, item);
        }
        try {
            return instance.stateManager.evaluateComputed(computedName);
        } catch (e) {
            return null;
        }
    },
    /**
     * Build list context variables object for use in expression evaluation
     * @param {number} itemIndex - Zero-based index of the item
     * @param {number} listLength - Total number of items in the list
     * @returns {Object} Object with _index, _length, _first, _last properties
     * @private
     */
    _buildListContextVars(itemIndex, listLength) {
        return {
            _index: itemIndex,
            _length: listLength,
            _first: itemIndex === 0,
            _last: itemIndex === listLength - 1
        };
    },
    // =========================================================================
    // UNIFIED OBJECT BINDING SYSTEM
    // Handles both data-bind-style and data-bind-attr with shared logic
    // =========================================================================


    /**
     * Unified object binding application
     * Handles both style and attr bindings with type-specific handlers
     * @param {string} type - 'style' or 'attr'
     * @param {HTMLElement} element - Target element
     * @param {Object} object - Object with properties/attributes and values
     * @private
     */
    /**
     * @private
     */
    _applyObjectBinding(type, element, object) {
        if (object == null) return; // null/undefined is intentional no-op
        if (typeof object !== 'object') {
            this._warnObjectBindingShape(type, element, object);
            return;
        }

        if (type === 'attr') {
            // Canonical attr-object writer (blocklist, sanitize, boolean-attr semantics,
            // stale-key cleanup), shared with the component effect path.
            applyAttrObj(element, object, this._attrWriterHelpers || (this._attrWriterHelpers = {
                isBlocklisted: (prop) => this._isBlocklistedAttr && this._isBlocklistedAttr(prop),
                sanitize: (prop, value) => this._sanitizeAttrValue ? this._sanitizeAttrValue(prop, value) : value
            }));
            return;
        }

        // Canonical style-object writer (prev-clear, !important parsing, custom props,
        // stale-key cleanup), shared with the component effect path.
        applyStyleObj(element, object);
    },

    /**
     * Get or create an optimized evaluator function
     * Uses shared _getCompiledExpression for compilation and caching
     */
    _getOrCreateEvaluator(expression, contextKeys) {
        // Use shared compilation with 'eval' prefix to distinguish from other caches
        const fn = this._getCompiledExpression(expression, contextKeys, 'eval');

        if (!fn) {
            // Return noop for invalid expressions
            return () => '';
        }

        // For small argument counts, create specialized wrapper versions for better performance
        if (contextKeys.length <= 3) {
            const wrapperKey = `evalWrapper::${expression}::${contextKeys.join(',')}`;
            if (this._expressionEvaluator.has(wrapperKey)) {
                return this._expressionEvaluator.get(wrapperKey);
            }

            const evaluator = contextKeys.length === 1
                ? (a) => fn(a)
                : contextKeys.length === 2
                    ? (a, b) => fn(a, b)
                    : (a, b, c) => fn(a, b, c);

            this._expressionEvaluator.set(wrapperKey, evaluator);
            return evaluator;
        }

        return fn;
    },
    // REMOVED: _updateListClassBindingsForProperty, _updateObjectBindingsForProperty,
    // _updateStyleBindingsForProperty, _updateAttrBindingsForProperty, _updateHtmlBindingsForProperty
    // Per-item effects now handle ALL list-item binding updates (class, style, attr, HTML)
    // via _bindWithCompiledMetadata in effect re-runs. These methods were only called from
    // EntitySystem gated blocks that have been removed.
    /**
     * Re-evaluate bindings that use list context variables (_index, _length, _first, _last)
     * Called after list structure changes (add, remove, reorder)
     * Handles: data-bind-class, data-bind, data-show, data-render
     * @param {HTMLElement} listElement - The data-list element
     * @param {Array} data - The current list data
     * @param {Object} context - The list context
     */
    _updateListContextClassBindings(listElement, data, context, instance, startIndex = 0, componentState = null) {
        if (!listElement) return;

        const listLength = data?.length ?? 0;
        const items = this._getListItems(listElement);

        // OPTIMIZATION: Hoist helper outside loop (listElement is constant for all items)
        const listSel = this._attrSelector('list');
        const isInNestedList = (el) => {
            const closestList = el.closest(listSel);
            return closestList !== listElement;
        };

        // OPTIMIZATION: Pre-create enriched context once (avoids object spread per item)
        const enrichedContext = { ...context, listLength };

        // Reusable resolution scope for the applier-engine passes that repaint the
        // row's position-frame text/show/render (itemIndex is set per row; the
        // object is consumed synchronously). Mirrors _bindWithCompiledMetadata's
        // reusable ctx.
        const computed = instance?.stateManager?.computed || null;
        const sweepCtx = {
            componentState: instance?.state || {},
            componentInstance: instance,
            itemIndex: 0,
            listLength,
            listContext: context,
            propsData: instance?._propsData
        };

        // PERF: Skip items before startIndex - their indices haven't changed
        // For single removal at index 500, this skips processing 500 items
        const itemCount = items.length;
        for (let index = startIndex; index < itemCount; index++) {
            const itemEl = items[index];
            const item = itemEl._itemData || {};

            // Use compiled metadata for class bindings since the source
            // attributes may have been stripped during compile. Such rows
            // carry (or build on first need) their binding-element array;
            // attribute rows keep whatever array they have and fall back to
            // querySelectorAll below.
            const itemMetadata = itemEl._compiledMetadata;
            const cachedElements = itemMetadata
                ? this._rowElements(itemEl)
                : (itemEl._cachedElementsArray || itemEl._bindingElements);
            if (itemMetadata && itemMetadata.classBindings && cachedElements) {
                // A compiled row: its class, style and attribute bindings
                // that read position, on the row and on its children,
                // through the evaluators the first paint and a same-key
                // replace use. (This branch used to re-apply classes and the
                // row's own attribute only, so a child's attribute and every
                // style kept the position they were first painted with.)
                const pos = this._positionReaders(itemMetadata, instance);
                if (pos !== null && pos.decor) {
                    // (onComplete builds the component state whenever there
                    // are decor readers; the plain copy is a last resort.)
                    const cs = componentState || (componentState = { ...(instance?.state || {}) });
                    // enrichedContext carries the current length: a class
                    // that also reads a store goes through the attribute
                    // resolver, which takes its length from the context.
                    if (pos.cls) this._applyClassBindingsToRow(itemEl, item, index, listLength, pos.cls, cs, instance, enrichedContext, null, pos.clsComputeds);
                    if (pos.sty) this._applyStyleBindingsToRow(itemEl, item, index, listLength, pos.sty, cs, instance, enrichedContext);
                    if (pos.att) this._applyAttrBindingsToRow(itemEl, item, index, listLength, pos.att, cs, instance, enrichedContext);
                }
            } else {
                // FALLBACK: Use attributes (for cloneNode path or missing metadata)
                // Re-evaluate data-bind-class on item element (support both prefixes)
                if (this._hasAttr(itemEl, 'bind-class')) {
                    const expr = this._getAttr(itemEl, 'bind-class');
                    if (this._expressionUsesListContext(expr)) {
                        this._applyCompiledClassBinding(itemEl, item, expr, index, enrichedContext);
                    }
                }
                // Re-evaluate data-bind-attr on item element (support both prefixes)
                if (this._hasAttr(itemEl, 'bind-attr')) {
                    const expr = this._getAttr(itemEl, 'bind-attr');
                    if (this._expressionUsesListContext(expr)) {
                        this._processObjectBinding('attr', itemEl, item, expr, index, enrichedContext);
                    }
                }

                // Re-evaluate data-bind-class on child elements
                if (cachedElements) {
                    // FAST PATH: iterate cached elements
                    for (let i = 0; i < cachedElements.length; i++) {
                        const el = cachedElements[i];
                        if (!el || !this._hasAttr(el, 'bind-class')) continue;
                        if (isInNestedList(el)) continue;
                        const expr = this._getAttr(el, 'bind-class');
                        if (this._expressionUsesListContext(expr)) {
                            this._applyCompiledClassBinding(el, item, expr, index, enrichedContext);
                        }
                    }
                } else {
                    // FALLBACK: querySelectorAll
                    itemEl.querySelectorAll('[data-bind-class],[data-wf-bind-class]').forEach(el => {
                        if (isInNestedList(el)) return;
                        const expr = this._getAttr(el, 'bind-class');
                        if (this._expressionUsesListContext(expr)) {
                            this._applyCompiledClassBinding(el, item, expr, index, enrichedContext);
                        }
                    });
                }

                // Re-evaluate data-bind-attr on child elements
                if (cachedElements) {
                    // FAST PATH: iterate cached elements
                    for (let i = 0; i < cachedElements.length; i++) {
                        const el = cachedElements[i];
                        if (!el || !this._hasAttr(el, 'bind-attr')) continue;
                        if (isInNestedList(el)) continue;
                        const expr = this._getAttr(el, 'bind-attr');
                        if (this._expressionUsesListContext(expr)) {
                            this._processObjectBinding('attr', el, item, expr, index, enrichedContext);
                        }
                    }
                } else {
                    // FALLBACK: querySelectorAll
                    itemEl.querySelectorAll('[data-bind-attr],[data-wf-bind-attr]').forEach(el => {
                        if (isInNestedList(el)) return;
                        const expr = this._getAttr(el, 'bind-attr');
                        if (this._expressionUsesListContext(expr)) {
                            this._processObjectBinding('attr', el, item, expr, index, enrichedContext);
                        }
                    });
                }
            }

            // Position-frame text/show + data-render conditionals re-eval through
            // the applier engine (FILTER_INDEX): _runAppliersIndexed repaints
            // TEXT/SHOW records that read a position token (SHOW also: a computed
            // that can read the frame), _runRenderContextsIndexed toggles render
            // conditionals. This replaces the former per-attribute _reEval sweep
            // bodies and folds in the item-computed conditional pass — one owner,
            // one loop, resolving through the canonical engine path.
            sweepCtx.itemIndex = index;
            if (itemMetadata) this._positionReaders(itemMetadata, instance);   // stamps the program's records
            this._runAppliersIndexed(cachedElements, item, itemMetadata?._appProgram, sweepCtx, computed);
            this._runRenderContextsIndexed(itemEl._renderContexts, item, sweepCtx, computed);
        }
    },
    /**
     * Which bindings of a compiled row template read the row's position, so
     * the sweep above re-applies those and nothing else.
     *
     * A binding reads position when its expression holds a position token
     * (_index, _first, _last, _length), or names an item-level computed that
     * declares its index parameter: `place(item, index, info)`. Declaring it
     * is what marks the computed: one that takes the item alone and gets at
     * position some other way (by calling another computed, say) is not
     * followed, and its text or class is not kept current. A data-show keeps
     * its wider rule, any computed at all, as before.
     *
     * Worked out once per compiled template and kept on it: the applier
     * program's records get a `_pos` flag, and the class, style and
     * attribute evaluators that read position are listed, with the names of
     * the item-level computeds the class evaluators use.
     * @param {Object} metadata - compiled row template metadata
     * @param {Object} instance - the list's component
     * @returns {{any: boolean, decor: boolean, cls: Array|null, sty: Array|null, att: Array|null, clsComputeds: string[]}|null}
     * @private
     */
    _positionReaders(metadata, instance) {
        if (!metadata) return null;
        if (metadata._pos !== undefined) return metadata._pos;

        const sm = instance?.stateManager;
        // Not answerable (and not cached) without the component's computeds.
        if (!sm) return null;
        const original = sm._originalComputedFunctions || null;
        const computed = sm.computed || null;
        const tokens = this._listContextVars;
        const takesIndex = (name) => {
            if (!original || typeof name !== 'string') return false;
            const fn = original.get(name);
            return typeof fn === 'function' && _declaredParams(fn) >= 2;
        };
        // expr: the expression or path; vars: its identifiers when known.
        const reads = (expr, vars, computedName, isExpression) => {
            if (!expr) return false;
            if (tokens && tokens.has(expr)) return true;                       // a bare token
            if (isExpression !== false && this._expressionUsesListContext(expr)) return true;
            if (takesIndex(computedName) || takesIndex(expr)) return true;
            if (vars) {
                for (let i = 0; i < vars.length; i++) if (takesIndex(vars[i])) return true;
            }
            return false;
        };

        let any = false;
        const program = metadata._appProgram;
        if (program) {
            for (let i = 0; i < program.length; i++) {
                const rec = program[i];
                const spec = rec.spec;
                let flag = false;
                if (rec.kind === 'TEXT' || rec.kind === 'HTML') {
                    flag = reads(spec.path, spec.expressionVars, spec.computedName, !!spec.isExpression);
                } else if (rec.kind === 'SHOW') {
                    flag = this._expressionUsesListContext(spec.path)
                        || !!(computed && this._conditionalRefsComputed(spec, computed));
                }
                rec._pos = flag;
                if (flag) any = true;
            }
        }
        const pick = (evaluators) => {
            if (!evaluators || evaluators.length === 0) return null;
            let out = null;
            for (let i = 0; i < evaluators.length; i++) {
                const ev = evaluators[i];
                const expr = ev.expression;
                if (reads(expr, expr ? this._extractExpressionVars(expr) : null, ev.computedName, true)) {
                    (out || (out = [])).push(ev);
                }
            }
            return out;
        };
        const cls = pick(metadata.classEvaluators);
        const sty = pick(metadata.styleEvaluators);
        const att = pick(metadata.attrEvaluators);
        const decor = !!(cls || sty || att);
        // The item-level computeds those class evaluators name: the only ones
        // the class pass has to evaluate for a row (it otherwise evaluates
        // every item-level computed the component has, once per row).
        const clsComputeds = [];
        if (cls && original) {
            for (let i = 0; i < cls.length; i++) {
                const expr = cls[i].expression;
                const vars = expr ? this._extractExpressionVars(expr) : null;
                if (!vars) continue;
                for (let v = 0; v < vars.length; v++) {
                    const fn = original.get(vars[v]);
                    if (typeof fn === 'function' && fn.length > 0 && clsComputeds.indexOf(vars[v]) === -1) clsComputeds.push(vars[v]);
                }
            }
        }
        const renders = metadata.renders;
        if (renders) {
            for (let i = 0; i < renders.length && !any; i++) {
                if (reads(renders[i].path, renders[i].expressionVars, renders[i].computedName, true)) any = true;
            }
        }
        return (metadata._pos = { any: any || decor, decor, cls, sty, att, clsComputeds });
    },
    /**
     * Does a compiled show/render binding resolve through an item-level computed?
     * Such a binding can read the position frame (info.first/last/length) inside
     * the computed body, so it must be re-evaluated on a structural change even
     * though its path carries no literal _index/_last token. Used to gate the
     * structural re-eval below.
     * @private
     */
    _conditionalRefsComputed(binding, computed) {
        if (!binding || !computed) return false;
        if (binding.isComputed) return true;
        const path = binding.path;
        if (path && path.indexOf('.') === -1 && computed[path]) return true;
        if (binding.expressionVars) {
            for (let i = 0; i < binding.expressionVars.length; i++) {
                if (computed[binding.expressionVars[i]]) return true;
            }
        }
        return false;
    },
    /**
     * Lazily determine (and cache on the metadata) whether a list template has
     * any data-show / data-render that resolves through an item-level computed.
     * @private
     */
    _listHasComputedConditional(metadata, instance) {
        if (!metadata) return false;
        if (metadata._hasComputedConditional !== undefined) return metadata._hasComputedConditional;
        const computed = instance?.stateManager?.computed;
        let result = false;
        if (computed) {
            const shows = metadata.shows || [];
            const renders = metadata.renders || [];
            for (let i = 0; i < shows.length && !result; i++) result = this._conditionalRefsComputed(shows[i], computed);
            for (let i = 0; i < renders.length && !result; i++) result = this._conditionalRefsComputed(renders[i], computed);
        }
        metadata._hasComputedConditional = result;
        return result;
    },
    /**
     * Check if an expression uses list context variables
     * @param {string} expression - The expression to check
     * @returns {boolean} True if expression uses _index, _length, _first, or _last
     */
    _expressionUsesListContext(expression) {
        if (!expression) return false;
        // Check cache first
        const cacheKey = `usesListCtx:${expression}`;
        const cached = this._expressionCache?.get(cacheKey);
        if (cached !== undefined) return cached;

        // Check for list context variables
        const usesListContext = this._listContextVars &&
            Array.from(this._listContextVars).some(v => expression.includes(v));

        // Cache result
        if (this._expressionCache) {
            this._expressionCache.set(cacheKey, usesListContext);
        }
        return usesListContext;
    },
    /**
     * Apply compiled class binding for expressions needing component state
     * OPTIMIZED: Uses cached compiled functions with dual-source lookup (item + state)
     * to avoid expensive object spread merging on every item
     */
    _applyCompiledClassBinding(element, item, expression, itemIndex, context = null) {
        // An unquoted hyphenated class key ({ is-big: up }) gets its quotes.
        expression = this._quoteHyphenKeys(expression);

        // Normalize $store.path shorthand to external() calls early
        if (expression.includes('$') && this._normalizeStoreShorthands) {
            expression = this._normalizeStoreShorthands(expression);
        }

        // Get component instance from context
        const component = context?.componentInstance;
        let listLength = context?.listLength;

        // CRITICAL: Build componentState as a plain object, NOT the reactive proxy.
        // If we pass the proxy and later access it (e.g., componentState[varName]),
        // that triggers the proxy's get trap which registers dependencies.
        // Since this function is called during item effect execution, those dependencies
        // would be registered for EVERY item effect, causing all items to re-render
        // when any state property changes.
        //
        // We use untrack() to ensure the spread operation doesn't register dependencies
        // for the currently active effect.
        let componentState = null;
        if (component?.state) {
            const sm = component.stateManager;
            if (sm?.untrack) {
                componentState = sm.untrack(() => {
                    // Spread state into plain object
                    const state = { ...component.state };
                    // Add computed property values
                    if (sm.computed) {
                        for (const key of Object.keys(sm.computed)) {
                            try {
                                state[key] = sm.evaluateComputed(key);
                            } catch (e) {
                                // Skip computed properties that error
                            }
                        }
                    }
                    return state;
                });
            } else {
                // Fallback if untrack not available
                componentState = component.state;
            }
        }

        // Inject external() function into componentState if expression uses it
        if (expression.includes('external(') && componentState && component) {
            componentState.external = this._getExternalFn(component);
        }

        // Not provided directly: the list's current length (kept on its
        // context as the array is read), else the context's data array,
        // which a list over a computed or a store does not keep current.
        if (listLength === undefined) {
            if (typeof context?._length === 'number') listLength = context._length;
            else if (Array.isArray(context?.data)) listLength = context.data.length;
        }

        if (!component) {
            // Fallback to DOM traversal for backwards compatibility
            const listEl = element.closest(this._attrSelector('list'));
            const componentEl = listEl?.closest(this._attrSelector('component'));
            if (!componentEl?._wfComponent) {
                // Don't clear existing classes if we can't find the component.
                // The classes were set correctly during initial render and should be preserved.
                // Clearing them here causes cross-contamination in nested lists.
                return;
            }
            // Try to get list length from DOM or list context if not provided
            let length = listLength;
            if (length === undefined) {
                // Check for _listContext on the list element
                const listContext = listEl._listContext;
                if (typeof listContext?._length === 'number') {
                    length = listContext._length;
                } else if (Array.isArray(listContext?.data)) {
                    length = listContext.data.length;
                } else if (listEl) {
                    length = this._getListItems(listEl).length;
                }
            }
            // Recurse with found component and list length
            return this._applyCompiledClassBinding(element, item, expression, itemIndex, {
                componentInstance: componentEl._wfComponent,
                listLength: length
            });
        }

        // OPTIMIZATION: Reuse single listContext object instead of creating new one per item
        // This avoids 10,000 object allocations for 10,000 items
        const listContext = this._reusableListContext;
        listContext._index = itemIndex;
        listContext._length = listLength ?? 0;
        listContext._first = itemIndex === 0;
        listContext._last = listLength !== undefined ? itemIndex === listLength - 1 : false;

        // Get or create cached evaluator for this expression
        const cacheKey = `classBindingFn::${expression}`;
        let evaluator = this._expressionEvaluator.get(cacheKey);

        if (!evaluator) {
            const uniqueVars = this._extractExpressionVars(expression);

            // Compile function that takes all variables as arguments.
            // Object-literal auto-wrap is handled centrally in _getCompiledExpression
            // (used via getCSPSafeEvaluatorWithArgs CSP path or new Function path).
            try {
                let fn;
                if (this._useCSPSafeEvaluation) {
                    fn = getCSPSafeEvaluatorWithArgs(
                        expression,
                        uniqueVars,
                        this._astCache,
                        'list-class-binding'
                    );
                    if (!fn) {
                        evaluator = () => '';
                        this._expressionEvaluator.set(cacheKey, evaluator);
                        return;
                    }
                } else if (!_EXPR_FOOTGUN_RE.test(expression)) {
                    // Auto-wrap object-literal expressions in parens to defeat JS ASI
                    // ambiguity (`return {x: y}` parses as `return; {x: y}` → undefined).
                    const trimmed = expression.trim();
                    const exprForFn = (trimmed.startsWith('{') && trimmed.endsWith('}'))
                        ? `(${trimmed})`
                        : expression;
                    fn = new Function(...uniqueVars, `"use strict"; return ${exprForFn}`);
                }

                // OPTIMIZATION: Pre-allocate args array to avoid allocation per item
                const argsLength = uniqueVars.length;
                const args = new Array(argsLength);

                // Create evaluator that resolves vars from: listContext, item,
                // item-level computeds (both parameterised and bare-form),
                // then componentState. The wrapped accessor at
                // `itemComputeds[v]` always has fn.length === 0, so we use
                // `_originalComputedFunctions` to detect computed names and
                // route through _evaluateComputedInListContext (which handles
                // both forms with the right `this` binding).
                const self = this;
                evaluator = (item, componentState, listContext, component) => {
                    const itemComputeds = component?.stateManager?.computed;
                    const origs = component?.stateManager?._originalComputedFunctions;
                    const fields = rowFields(item);
                    for (let i = 0; i < argsLength; i++) {
                        const v = uniqueVars[i];
                        if (v in listContext) args[i] = listContext[v];
                        else if (v in fields) args[i] = fields[v];
                        else if (itemComputeds && itemComputeds[v] && origs && typeof origs.get(v) === 'function') {
                            try {
                                args[i] = self._evaluateComputedInListContext(component, v, item, listContext._index, listContext);
                            } catch (e) { args[i] = undefined; }
                        }
                        else args[i] = componentState ? componentState[v] : undefined;
                    }
                    return fn(...args);
                };

                this._expressionEvaluator.set(cacheKey, evaluator);
            } catch (e) {
                evaluator = () => '';
                this._expressionEvaluator.set(cacheKey, evaluator);
            }
        }

        // Evaluate with list context
        let result;
        try {
            result = evaluator(item, componentState, listContext, component);
        } catch (e) {
            result = '';
        }

        // An object goes to the writer as it is: the writer owns the classes
        // an object names (its first write clears a false key's class the
        // markup carried), which a class string cannot tell it. A string or
        // an array becomes a class string.
        this._toggleBoundClass(element,
            result && typeof result === 'object' && !Array.isArray(result) ? result : this._classResultToString(result));
    },

    /**
     * Convert a class-binding expression result to a class string.
     * Supports:
     *   - String: 'foo bar'                  → 'foo bar'
     *   - Array:  ['foo', 'bar']             → 'foo bar' (falsy entries dropped)
     *   - Object: { foo: true, bar: false }  → 'foo'     (truthy keys joined)
     * Without this, `String(obj)` produced literal "[object Object]" as a class.
     * Used by every code path that evaluates a data-bind-class expression result.
     * @private
     */
    _classResultToString(result) {
        if (!result) return '';
        if (typeof result === 'string') return result;
        if (Array.isArray(result)) return result.filter(Boolean).join(' ');
        if (typeof result === 'object') {
            const parts = [];
            for (const key in result) {
                if (result[key]) parts.push(key);
            }
            return parts.join(' ');
        }
        return String(result);
    },
};
