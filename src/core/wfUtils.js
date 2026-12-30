/**
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * WILDFLOWERJS UTILITIES - Shared Foundation Module
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 * This file must be loaded FIRST before all other framework modules.
 * Provides foundational utilities used across the entire framework.
 *
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * MODULE CONTENTS
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 * ERROR SYSTEM:
 * ─────────────
 * - WF_ERRORS    : Structured error code definitions, WF-001 through WF-999,
 *                  allocated in per-subsystem blocks (see CODE ALLOCATION below)
 * - wfError()    : Error reporting with context and suggestions
 * - wfWarn()     : Runtime warnings (survives production builds)
 *
 * PATH RESOLUTION:
 * ────────────────
 * - PathResolver : Class for dot-notation path operations
 * - pathResolver : Singleton instance for framework-wide use
 *
 * OBJECT UTILITIES:
 * ─────────────────
 * - objectUtils.deepClone() : Deep clone with circular reference handling
 * - objectUtils.isEqual()   : Deep equality comparison
 *
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * DEPENDENCY GRAPH
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 *   wfUtils.js (this file) ─────────────────────────────────────────┐
 *         │                                                         │
 *         │ MUST LOAD FIRST                                         │
 *         ▼                                                         ▼
 *   ┌─────────────┐    ┌──────────────────┐    ┌─────────────────┐
 *   │ contextMgr  │    │ reactiveStateMgr │    │  wildflowerJS   │
 *   │             │    │                  │    │                 │
 *   │ Uses:       │    │ Uses:            │    │ Uses:           │
 *   │ • wfError   │    │ • pathResolver   │    │ • all utilities │
 *   │ • wfWarn    │    │ • objectUtils    │    │ • WF_ERRORS     │
 *   └─────────────┘    │ • arrayDetector  │    └─────────────────┘
 *         │            └──────────────────┘             │
 *         │                     │                       │
 *         └─────────────────────┼───────────────────────┘
 *                               ▼
 *                    ┌─────────────────────┐
 *                    │    storeManager     │
 *                    │    SSRManager       │
 *                    │    RouteManager     │
 *                    └─────────────────────┘
 *
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * USAGE EXAMPLES
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 * @example Error Reporting:
 * ```javascript
 * wfError(WF_ERRORS.COMPONENT_NOT_FOUND, {
 *     context: 'my-component',
 *     suggestion: 'Check component registration'
 * });
 * // Output: [WF-102] Component instance not found: my-component
 * //         ↳ Suggestion: Check component registration
 * ```
 *
 * @example Path Resolution:
 * ```javascript
 * const value = pathResolver.get(state, 'user.profile.name');
 * pathResolver.set(state, 'user.profile.email', 'new@email.com');
 * const parts = pathResolver.split('a.b.c'); // ['a', 'b', 'c'] (cached)
 * ```
 *
 * @example Object Utilities:
 * ```javascript
 * const clone = objectUtils.deepClone(complexObject);
 * const areEqual = objectUtils.isEqual(obj1, obj2);
 * ```
 *
 * @module wfUtils
 */

// ============================================================================
// ERROR SYSTEM
// ============================================================================

/**
 * WildflowerJS Error System
 *
 * Provides structured error codes and a global error reporting function
 * that all framework modules can use.
 *
 * Error codes provide a stable reference for debugging production issues.
 * Format: WF-NNN where NNN is a 3-digit number
 *
 * Ranges:
 * - 001-099: Core/initialization errors
 * - 100-199: Component lifecycle errors
 * - 200-299: State/reactivity errors
 * - 300-399: Context system errors
 * - 400-499: List rendering errors
 * - 500-599: Binding errors
 * - 600-699: Action/event errors
 * - 700-799: Router errors
 * - 800-899: SSR errors
 * - 900-999: Store errors
 * - WF-CSP-* / WF-EFFECT: non-numeric category codes (CSP-safe evaluator, render effect)
 *
 * See: https://www.wildflowerjs.com/docs/error-codes
 * Deep-link a specific code: https://www.wildflowerjs.com/docs/error-codes?code=WF-505
 */

/**
 * Shared text-binding primitives. These are the single source of truth for how
 * a bound value becomes text and how it lands on an element, so the generic
 * render path, the directWriter, and any future compiled row updater all
 * produce byte-identical DOM. Coercion matches the historical inline form
 * (`'' + num` is a faster path than String(num) but produces the same string).
 */
export function __wf_str(v) {
    return v == null ? '' : (typeof v === 'number' ? '' + v : String(v));
}

/**
 * What a row binds to when its entry in the array is null or undefined: an
 * object with no fields, which prints as nothing. The row is made from the
 * template with every binding empty.
 */
export const NO_ITEM = /*#__PURE__*/ Object.freeze(/*#__PURE__*/ Object.create({ toString() { return ''; } }));

/**
 * What a row's expression reads its item's fields from: the item, or the empty
 * stand-in for a string, number or boolean, which has none (`in` throws on one).
 */
export function rowFields(item) {
    return item !== null && typeof item === 'object' ? item : NO_ITEM;
}

/**
 * What $item is in a row's expression: the value, or the object as the
 * component reads it (`$item === picked` compares two reads of one object).
 * A row can hold a proxy made before the component first read the object, so
 * the component's own is looked up from the raw one. The row of an empty
 * entry has null.
 */
export function rowValue(item, instance) {
    if (item === NO_ITEM) return null;
    const sm = instance && instance.stateManager;
    return sm && sm.reactive ? sm.reactive(sm.toRaw(item)) : item;
}

/**
 * What a list files a row under: its item (raw), so a write to the item finds
 * the row. Several rows can show one plain value or be empty, and nothing
 * writes to those, so such a row is filed under its element.
 */
export function rowId(raw, rowEl) {
    return rowFields(raw) === NO_ITEM ? rowEl : raw;
}

// The framework's own in-place text writes to nodes in the page since the
// document observer last ran. Each makes a characterData record, as another
// library's morph does; the observer takes a batch with no more such records
// than this count for the framework's own. Counted only once the observer
// watches text (_watchText).
export const ownTextWrites = { n: 0, counted: false };

export function __wf_txt(el, s) {
    // Fast path: a single text-node child (the common bound-element shape after
    // first render) is mutated in place via its .data, preserving node identity.
    // Setting el.textContent instead destroys all children and allocates a fresh
    // text node on every write; measurably more script/DOM churn on updates
    // (vs the in-place set nodeValue that fine-grained frameworks use). Empty,
    // multi-child, or element-child cases fall back to textContent (unchanged).
    const fc = el.firstChild;
    if (fc !== null && fc.nodeType === 3 && fc.nextSibling === null) {
        if (fc.data !== s) {
            fc.data = s;
            if (__FEATURE_SSR__ && ownTextWrites.counted && fc.isConnected) ownTextWrites.n++;
        }
    } else if (el.textContent !== s) {
        el.textContent = s;
    }
}

/**
 * Element.moveBefore (Chrome 133+, WHATWG atomic move): relocates an
 * already-connected node WITHOUT disconnect/reconnect, preserving focus,
 * selection, iframe documents, playing media, and running CSS animations
 * across the move. Callers must guard on same-parent (which guarantees the
 * same shadow-including root, the spec's throw condition) and fall back to
 * insertBefore/appendChild — moves only, never initial insertion.
 */
export const HAS_MOVE_BEFORE = typeof Element !== 'undefined' && typeof Element.prototype.moveBefore === 'function';

/**
 * Whether a condition is "!" before one plain path (!done, !$store.on,
 * !computed:name), which is that path negated. Anything else that starts
 * with "!" (!a && b, !!a) is an expression and is evaluated whole: lifting
 * its "!" into a negate flag would negate the whole expression. The one
 * rule for data-show and data-render, in a component and in a list row.
 */
export const isNegatedPath = (s) => /^![\w$.:]+$/.test(s);

/**
 * Whether an action belongs to the submit dispatcher
 * (FormHandling._handleFormSubmit) and is not bound or delegated anywhere
 * else: a form's submit action, a bare name on a form (it parses as a click),
 * and its action for a failed submit.
 */
export const isFormDispatched = (el, type) => el.tagName === 'FORM' &&
    (type === 'submit' || type === 'click' || type === 'submit-invalid');

/**
 * Whether a string is one or more ASCII digits: an array index as a state
 * path's segment. A loop, not a regular expression, because the callers run
 * on every array write.
 */
export const isDigits = (s) => {
    let i = s.length;
    if (i === 0) return false;
    while (i-- > 0) {
        const c = s.charCodeAt(i);
        if (c < 48 || c > 57) return false;
    }
    return true;
};

/**
 * The prefix mode a data-wf-prefix value, setWfPrefixMode() argument, or
 * config({ wfPrefixNames }) value asks for. "true" or true: every attribute
 * data-wf- only. A list of base names, as an array or a string separated by
 * commas or spaces: only those names. "false" or "": neither. Any other value
 * counts as a boolean. Development builds warn on a name written with data-
 * or capitals, which matches no attribute.
 * @returns {{ only: boolean, names: string[]|null }}
 */
export function parseWfPrefix(value) {
    if (typeof value === 'string') {
        value = value.trim();
        if (value === 'true') return { only: true, names: null };
        value = value === 'false' ? [] : value.split(/[\s,]+/).filter(Boolean);
    }
    if (!Array.isArray(value)) return { only: !!value, names: null };
    const names = value.slice();
    if (__DEV__) {
        for (const n of names) {
            if (typeof n === 'string' && (n.startsWith('data-') || n !== n.toLowerCase())) {
                wfError(WF_ERRORS.CONFIG_INVALID, {
                    warn: true,
                    context: `data-wf-prefix name "${n}" matches no attribute`,
                    suggestion: `Write the name without data- and in lowercase: "${n.replace(/^data-(wf-)?/i, '').toLowerCase()}"`
                });
            }
        }
    }
    return { only: false, names: names.length ? names : null };
}

/**
 * The page's localStorage, or null when there is none or it cannot be read.
 * A browser that blocks site data throws a SecurityError on the read of
 * window.localStorage itself, which `typeof localStorage` does not catch
 * (typeof forgives a missing name, not a getter that throws). Asked at each
 * use: a page's storage access can change while it is open.
 */
export function wfLocalStorage() {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch (_) {
        return null;
    }
}

/**
 * Cooperative yield for chunked page-load work: pause so pending input and
 * paint are serviced, then resume PROMPTLY. Prefers scheduler.yield
 * (Chrome 129+, Firefox 142+; continuation priority), then a user-visible
 * scheduler.postTask (Chrome 94+), then setTimeout (Safari — matches the
 * previous shim's cadence). Deliberately NOT requestIdleCallback: idle
 * priority starves under main-thread contention. A 240-component page-load
 * init measures 418 ms through requestIdleCallback against 90 ms through
 * postTask while an animation runs, and the same when idle; the caller's
 * chunk budget bounds the worst-case input wait.
 */
export const wfYield = (() => {
    const sch = typeof scheduler !== 'undefined' ? scheduler : null;
    if (sch && typeof sch.yield === 'function') {
        return () => sch.yield();
    }
    if (sch && typeof sch.postTask === 'function') {
        const noop = () => {};
        return () => sch.postTask(noop, { priority: 'user-visible' });
    }
    return () => new Promise(resolve => setTimeout(resolve, 0));
})();

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CODE ALLOCATION
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Codes are grouped by subsystem, one hundred per block, and allocated in
 * order within a block. 143 of the 999 are in use, so the range is nowhere
 * near full — but a BLOCK can fill while the range is mostly empty, which is
 * what happened to queries, and the shape is not visible without counting.
 * Hence this map. Update it when a block is claimed or exhausted.
 *
 *   block  owner                       used            free
 *   ─────  ──────────────────────────  ──────────────  ─────────────────────
 *   000s   core, initialization        001-003         004-099
 *   100s   components                  101-108         109-199
 *   200s   state, computed, watch      201-238         239-299
 *   300s   context                     301-304         305-399
 *   400s   templates, lists            401-418         419-499
 *   500s   bindings, forms             501-521         522-599
 *   600s   actions, events             601-607         608-699
 *   700s   routing                     701-712         713-799
 *   800s   SSR                         801-802         803-899
 *   900s   stores    901-911           queries 940-942,950-999  912-939 (shared), 943-949
 *
 * The 900s hold two owners and are the one block to think about before
 * allocating. Stores grew up from 901 and queries were given 950-999, which
 * filled. Queries then claimed 940-949 and fill it UPWARD from 940; the next
 * exhausted block is claimed the same way, backward in tens (930-939, then
 * 920-929). Stores continue upward from 911. The two therefore approach each
 * other across 911-939, and whichever needs the space first should take it —
 * but the one that does should say so here, because after that the other one
 * needs a home somewhere else and there is no way to tell from the numbers.
 *
 * A retired code is never reused: its number stays commented in place below
 * and keeps its entry on the error-codes page, so a reader who meets the code
 * in an old console log or an old post can still find out what it was.
 * Every code that can fire needs an entry on that page — it is the surface
 * the printed docs URL points at.
 */
// The codes the reactive graph's facade (entity-handle.js) raises, hoisted
// out of the table so a headless bundle of the graph (the thread extension's
// worker half) imports these definitions and not the whole registry: any
// import of the table ships every code in it. The entries below point at
// these same objects; the ledger check reads codes textually and sees them
// either way.
export const WF_ERR_CIRCULAR_DEPENDENCY = { code: 'WF-202', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Circular dependency detected' }) };
export const WF_ERR_HOT_LOOP_FACADE_READS = { code: 'WF-216', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A state property is read thousands of times per frame through the reactive facade (sustained hot loop)' }) };
export const WF_ERR_WATCHER_LOOP = { code: 'WF-240', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A watcher on a computed keeps triggering itself' }) };

// The table is two objects. WF_ERRORS_PROD holds the entries production code
// raises; WF_ERRORS_DEV_ONLY holds the rest, which only __DEV__-folded
// diagnostics raise, and a production build drops it. WF_ERRORS (and so
// window.WF_ERRORS, see wfGlobals.js) is the full table in development builds
// and WF_ERRORS_PROD alone in production. A wfError call that moves out of a
// __DEV__ block takes its entry with it into WF_ERRORS_PROD: a build check
// (npm run check:wf-errors) fails when a production bundle references a key
// its table does not carry.
const WF_ERRORS_PROD = {
    // Component lifecycle (100-199)
    DOM_OWNERSHIP: { code: 'WF-105', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Manual DOM write on a node the engine keeps current' }) },

    // Action/event errors (600-699)
    EMIT_NO_INSTANCE: { code: 'WF-603', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Cannot emit - component instance not found' }) },

    // Router errors (700-799), and the circular-dependency code the router
    // raises through the table (the graph imports WF_ERR_CIRCULAR_DEPENDENCY
    // directly). Production code raises them only in the router tiers, so a
    // production bundle of any other tier leaves them out.
    ...((typeof __TIER__ === 'undefined' || typeof __DEV__ === 'undefined' || __DEV__ || __TIER__ === 'spa' || __TIER__ === 'full') && {
    CIRCULAR_DEPENDENCY: WF_ERR_CIRCULAR_DEPENDENCY,
    ROUTE_ALIAS_ERROR: { code: 'WF-702', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Target route not found for alias' }) },
    ROUTE_GUARD_ERROR: { code: 'WF-703', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in route guard' }) },
    ROUTE_NAVIGATION_ERROR: { code: 'WF-704', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Navigation queue exceeded retry limit' }) },
    NAMED_ROUTE_NOT_FOUND: { code: 'WF-705', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Named route not found' }) },
    ROUTE_HANDLER_ERROR: { code: 'WF-709', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in route handler' }) },
    ROUTE_COMPONENT_ERROR: { code: 'WF-710', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error loading route component' }) },
    ROUTE_SCROLL_ERROR: { code: 'WF-711', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in scroll behavior' }) },
    ROUTE_HOOK_ERROR: { code: 'WF-712', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in route lifecycle hook' }) },
    ROUTE_PARAM_REFUSED: { code: 'WF-713', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A route param holds a value no URL can carry; no URL was built' }) },
    }),

    // Store errors (900-999)
    STORE_NAME_INVALID: { code: 'WF-901', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Store component name must be a string' }) },
    STORE_DEF_INVALID: { code: 'WF-902', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Store component definition must be an object' }) },
    STORE_INIT_ERROR: { code: 'WF-903', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in store init hook' }) },
    STORE_CREATE_ERROR: { code: 'WF-904', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error creating store component' }) },
    STORE_DEFAULT_ERROR: { code: 'WF-907', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Failed to create default app-store' }) },

    // Query diagnostics (the query block of the store century; see the
    // comment above the query entries in WF_ERRORS_DEV_ONLY). Production code
    // raises this one only where the build has queries, so a production
    // bundle of any other tier leaves it out; a development build of every
    // tier holds the whole table.
    ...((typeof __FEATURE_QUERY__ === 'undefined' || typeof __DEV__ === 'undefined' || __DEV__ || __FEATURE_QUERY__) && {
    QUERY_TO_INVALID: { code: 'WF-964', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'write() needs a `to` function declared on the query' }) },
    }),
};

const WF_ERRORS_DEV_ONLY = {
    // Core/initialization (001-099)
    ROOT_NOT_FOUND: { code: 'WF-001', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Root element not found' }) },
    CONFIG_INVALID: { code: 'WF-002', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Invalid configuration value' }) },
    FEATURE_NOT_IN_BUILD: { code: 'WF-003', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A defined capability is excluded from this build tier' }) },

    // Component lifecycle (100-199)
    COMPONENT_INIT_FAILED: { code: 'WF-101', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error initializing component' }) },
    COMPONENT_NOT_FOUND: { code: 'WF-102', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Component instance not found' }) },
    COMPONENT_CONTEXT_MISSING: { code: 'WF-103', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Component context not available' }) },
    PARENT_HANDLER_ERROR: { code: 'WF-104', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in parent event handler' }) },
    DESTROY_RESURRECT: { code: 'WF-106', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'destroy() called with the component element still in the document' }) },
    PROVIDER_MISSING: { code: 'WF-107', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A declared provider was never provided' }) },
    REGISTRATION_OVERWRITTEN: { code: 'WF-108', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A directive or plugin registration was overwritten' }) },
    PLUGIN_EXPOSES_NOTHING: { code: 'WF-109', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A named plugin declares no state, computed, methods, or top-level functions' }) },

    // State/reactivity (200-299)
    COMPUTED_EVAL_ERROR: { code: 'WF-201', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error evaluating computed property' }) },
    STATE_SET_ERROR: { code: 'WF-203', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error setting state value' }) },
    STATE_DELETE_ERROR: { code: 'WF-204', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error deleting state value' }) },
    STATE_LOAD_ERROR: { code: 'WF-205', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error loading state from storage' }) },
    STATE_SAVE_ERROR: { code: 'WF-206', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error saving state to storage' }) },
    STATE_UPDATE_INVALID: { code: 'WF-207', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Invalid parameter for state update' }) },
    // WF-208 (COMPUTED_NOT_FOUND) is retired: no code path raises it, and a
    // misspelled computed reference is caught by binding validation. Do not
    // reuse the code number.
    COMPUTED_NOT_FUNCTION: { code: 'WF-209', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Computed property must be a function' }) },
    PATH_INVALID: { code: 'WF-210', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Invalid path segment' }) },
    SUBSCRIPTION_ERROR: { code: 'WF-211', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in subscription callback' }) },
    // WF-212 (POOL_AGGREGATE_NONREACTIVE) is retired: pool.length and .size
    // are reactive on demand, so the warning has nothing to guard. Do not
    // reuse the code number.
    INDEXED_PATH_OBSERVER: { code: 'WF-213', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Watch/subscribe path targets a list item by numeric index; index paths reflect the item\'s position when first observed and go stale after splice/reorder' }) },
    ITEM_COMPUTED_THIS_MISS: { code: 'WF-214', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Zero-arg computed referenced in a list row reads a property via `this` that is undefined on the component but present on the list item; item-level computeds receive the item as their first argument' }) },
    DUPLICATE_REGISTRATION_CONFLICT: { code: 'WF-215', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A component or store is being re-registered under a name that already exists with a DIFFERENT definition; the new definition is ignored and the original is kept. Unregister the existing one first (wildflower.unregister(name)) or use a distinct name' }) },
    HOT_LOOP_FACADE_READS: WF_ERR_HOT_LOOP_FACADE_READS,
    WATCHER_LOOP: WF_ERR_WATCHER_LOOP,
    COMPUTED_WRITE_IN_EVAL: { code: 'WF-217', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Computed wrote to reactive state during its own evaluation' }) },
    NAME_COLLISION: { code: 'WF-218', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'The same name is defined in more than one definition bucket' }) },
    DEFINITION_KEY_IGNORED: { code: 'WF-219', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Definition key is not part of the contract and was ignored' }) },
    COMPUTED_ASSIGNMENT: { code: 'WF-220', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Assignment to a computed property was ignored (computeds are read-only)' }) },
    BATCH_ARG_INVALID: { code: 'WF-221', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'wildflower.batch(fn) requires a function argument' }) },
    RULE_CONFIG: { code: 'WF-228', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Validation rule declaration invalid; rule disabled' }) },
    RULE_EVAL_ERROR: { code: 'WF-229', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Validation rule check threw; rule skipped for this pass' }) },
    RULE_VERDICT_INVALID: { code: 'WF-234', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Validation rule check returned something that is not a verdict; rule skipped' }) },
    ITEM_COMPUTED_ASYNC: { code: 'WF-235', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Item-level list computed returned a Promise; async computeds are component/store/plugin-level only' }) },
    STATE_UNDERSCORE_KEY: { code: 'WF-236', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'An underscore key in state is not reachable as this._name (underscore names are raw instance fields)' }) },
    ITEM_COMPUTED_CALLED: { code: 'WF-237', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A list-row binding calls an item-level computed; in a row the name is already that computed\'s value, so the call renders nothing' }) },
    // Printed by the reactive graph itself (core.js imports nothing); listed for the registry.
    FLUSH_LOOP_BREAKER: { code: 'WF-238', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Reactive updates did not settle: one flush ran a million updates, so it stopped' }) },
    STATE_ACCESSOR: { code: 'WF-239', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A getter or setter in state is read once when state is copied, so it never updates' }) },

    // Context system (300-399)
    CONTEXT_RESOLVE_ERROR: { code: 'WF-301', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error resolving data in context' }) },
    CONTEXT_MISSING_INSTANCE: { code: 'WF-302', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Missing component instance in context' }) },
    CONTEXT_UPDATE_ERROR: { code: 'WF-303', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error updating context' }) },
    CONTEXT_DEPENDENCY_ERROR: { code: 'WF-304', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in context dependency notification' }) },

    // List rendering (400-499)
    TEMPLATE_NOT_FOUND: { code: 'WF-401', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Template not found for list' }) },
    LIST_RENDER_ERROR: { code: 'WF-402', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error rendering list' }) },
    LIST_ITEM_UPDATE_ERROR: { code: 'WF-403', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error updating list item' }) },
    LIST_ITEM_REMOVE_ERROR: { code: 'WF-404', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error removing list item' }) },
    LIST_APPEND_ERROR: { code: 'WF-405', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in append optimization' }) },
    LIST_SWAP_ERROR: { code: 'WF-406', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in swap optimization' }) },
    LIST_SPARSE_ERROR: { code: 'WF-407', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in sparse update optimization' }) },
    POOL_CONTAINER_UNDECLARED: { code: 'WF-408', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'data-pool container references a pool name that is not in the component\'s pools block' }) },
    POOL_NEVER_POPULATED: { code: 'WF-409', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Pool has a data-pool container but nothing has been added yet (expected if it fills later)' }) },
    POOL_MIXED_ENTITY_SHAPES: { code: 'WF-410', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Entity spawns in this pool produce different shapes (fields or field order), which breaks V8\'s hidden-class optimization for every entity in the pool' }) },
    POOL_COMPUTED_FRAME_BUDGET: { code: 'WF-411', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Pool with entity.computed reached a size where per-flush computed evaluation threatens the frame budget' }) },
    TEMPLATE_LOOKUP_MISS: { code: 'WF-412', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A named or typed template never resolved' }) },
    POOL_ARRAY_MISUSE: { code: 'WF-414', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Index-dependent array method or direct items mutation on pool storage' }) },
    POOL_ENTITY_KEY: { code: 'WF-415', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Pool entity key missing or duplicate' }) },
    POOL_DECLARED_NO_CONTAINER: { code: 'WF-416', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A pool declared in a component\'s pools block has no data-pool container, so there is no handle for it' }) },
    POOL_KEY_MISMATCH: { code: 'WF-417', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A pool\'s data-key attribute and the key in its pools block disagree; data-key is used' }) },
    POOL_KEY_INVALID: { code: 'WF-418', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A pool\'s key in its pools block is not a non-empty string, so it is ignored' }) },
    LIST_DUPLICATE_KEY: { code: 'WF-419', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Two items in a list have the same key' }) },

    // Binding errors (500-599)
    BINDING_EVAL_ERROR: { code: 'WF-501', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error evaluating binding expression' }) },
    // Shares WF-501 with BINDING_EVAL_ERROR (docs entry covers both shapes);
    // distinct here so the dev-mode message matches the specific case.
    MODEL_STORE_SHORTHAND: { code: 'WF-501', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: '$store.path cannot be used in data-model (store paths are read-only)' }) },
    MODEL_ROW_VALUE: { code: 'WF-501', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'data-model cannot write to $item itself, only to a field of it' }) },
    CLASS_BINDING_ERROR: { code: 'WF-502', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error evaluating class binding' }) },
    HTML_BINDING_ERROR: { code: 'WF-503', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Failed to create HTML binding context' }) },
    CONDITIONAL_UPDATE_ERROR: { code: 'WF-504', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error updating conditional context' }) },
    CLASS_BINDING_SHAPE: { code: 'WF-505', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Class binding shape mismatch (coerced)' }) },
    // WF-506 is retired: a $ path in a prop is a supported feature. Do not
    // reuse the number.
    PROP_PATH_UNRESOLVED: { code: 'WF-507', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A data-prop path resolved to undefined and is still unresolvable in the parent after init settled' }) },
    PROP_ATTR_UNDECLARED: { code: 'WF-508', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A data-prop-*/data-props value names a prop the component never declared, so it is ignored' }) },
    BINDING_VALIDATION: { code: 'WF-509', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Binding validation' }) },
    PROPS_PARSE_FAILED: { code: 'WF-510', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Failed to parse the data-props attribute as JSON' }) },
    // WF-511 briefly held the query external-write diagnostic pre-release;
    // renumbered to WF-950 (query block, store century) before shipping.
    MODEL_STORE_SHADOW: { code: 'WF-512', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A data-model root names both a component state key and a store; component state wins' }) },
    BINDING_ORPHAN: { code: 'WF-513', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A binding attribute has no component ancestor, so it never initializes' }) },
    MODIFIER_FALSY_VALUE: { code: 'WF-514', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A presence-only modifier carries a falsy-looking value; presence alone turns it on' }) },
    LATE_INIT_CHUNKED: { code: 'WF-515', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A component registered after the page-load scan matched more elements than fit its synchronous budget; the rest are initializing in chunks' }) },
    ROW_BINDING_METHOD: { code: 'WF-516', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A list-row binding names a component method; bindings read state and computeds, so it renders nothing' }) },
    COMPONENT_IS_CONTAINER: { code: 'WF-518', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A component element cannot also be a list or pool container' }) },
    ROW_LIST_PATH: { code: 'WF-519', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A dotted data-list path inside a list row reads the component when the component declares its first segment, and the row item otherwise' }) },
    ROOT_BLOCK_CONFLICT: { code: 'WF-520', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A component\'s tag and its root: block set the same attribute, style property or directive; the tag\'s value is used' }) },
    ROOT_BINDING_CHILD_SCOPE: { code: 'WF-521', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A binding on a nested component\'s root element reads the component around it, and names a value only the nested component has' }) },
    BINDING_METHOD: { code: 'WF-522', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A binding names a component method, calls a method on a store, calls a computed, or shows a function; bindings read state and computeds' }) },
    PROP_PATH_ROW_FIELD: { code: 'WF-523', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A data-prop path on a component in a list row is read from the parent, and the row has a field with that name too' }) },
    NAME_SHADOWS_STORE: { code: 'WF-524', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A $name reference reads a component, and a store or data-query has the same name' }) },
    COMPONENT_NOT_REGISTERED: { code: 'WF-525', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'An element inside a data-component was used, and no component of that name is registered' }) },

    // Action/event errors (600-699)
    ACTION_HANDLER_ERROR: { code: 'WF-601', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in action handler' }) },
    METHOD_ERROR: { code: 'WF-602', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in component method' }) },
    LIFECYCLE_NAME_ACTION: { code: 'WF-604', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'data-action targets a reserved lifecycle name' }) },
    REPLAY_STALE_EVENT: { code: 'WF-605', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Stale event API called in an action replayed after init' }) },
    ACTION_STORE_SHORTHAND: { code: 'WF-606', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: '$entity.path cannot name an action handler' }) },
    ROW_ACTION_CAPTURE: { code: 'WF-607', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'data-event-capture has no effect on this action: it is dispatched by a listener it shares (a list\'s, for an action in a list row), which runs after the capture phase' }) },
    REPLAY_TARGET_GONE: { code: 'WF-608', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'An action queued before init does not run: when it replayed, its element was gone or its row held another item' }) },

    // Router errors (700-799)
    ROUTE_NOT_FOUND: { code: 'WF-701', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Route not found' }) },
    ROUTE_CONFIG_INVALID: { code: 'WF-706', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Invalid route configuration' }) },
    ROUTE_ALREADY_INIT: { code: 'WF-707', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Router already initialized' }) },
    ROUTE_NO_MATCH: { code: 'WF-708', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'No route matched for path' }) },

    // SSR errors (800-899)
    // WF-801 and WF-802 are reserved: no code path raises them, and no other
    // error takes those numbers.
    SSR_ENTITY_NOT_REGISTERED: { code: 'WF-803', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A binding in server-rendered markup reads a store, plugin or query that is not registered, so it keeps its server content and does not update' }) },
    SSR_FIELD_NO_SOURCE: { code: 'WF-804', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'An expression in server-rendered markup reads a state field that nothing on the page fills, so the field starts from its declared value' }) },
    SSR_VISIBILITY_MISMATCH: { code: 'WF-805', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A data-show or data-render in server-rendered markup disagrees with the starting state, so activation changes what the server showed' }) },
    SSR_NUMBER_UNREADABLE: { code: 'WF-806', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A data-type="number" element in server-rendered markup shows text that is not a number, so it gives no starting value' }) },
    SSR_ROW_NO_BINDINGS: { code: 'WF-807', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A server-rendered list row holds none of the template\'s bindings, so it is not read as the row it shows' }) },
    SSR_LIST_ON_TABLE: { code: 'WF-808', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'data-list or data-query is on a <table>, so the HTML parser put the server\'s rows in a <tbody> that adopts as one row' }) },
    SSR_ROW_ROOT_BIND_CHILDREN: { code: 'WF-809', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A server-rendered list row has data-bind on its own element and holds other elements, which the binding replaces' }) },
    SSR_NESTED_UNMARKED: { code: 'WF-810', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A component inside a data-ssr="true" component has no data-ssr of its own, and content it showed at load is gone' }) },

    // Store errors (900-999)
    STORE_EXTERNAL_ERROR: { code: 'WF-905', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in external() accessing store' }) },
    STORE_SUBSCRIPTION_ERROR: { code: 'WF-906', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error in store subscription callback' }) },
    STORE_REENTRANT_WRITE: { code: 'WF-908', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Store path written from inside its own change notification' }) },
    STORE_NEVER_REGISTERED: { code: 'WF-909', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A subscribed or watched store never registered' }) },
    STORE_WAIT_TIMEOUT: { code: 'WF-910', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Timed out waiting for a subscribed store to become ready' }) },
    STORE_POOLS_NOT_PERSISTED: { code: 'WF-911', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A store with storageKey also declares pools; storageKey persists state only, so pool entities are not saved or restored' }) },

    // Query diagnostics: queries are stores with a source, so their codes
    // live in the store century, in their own block. 950-999 filled, so the
    // block was extended backward to 940-949, which fills upward from here.
    // (966 is not a query code; FACADE_IN_RAW sits inside the run.)
    QUERY_CONFIRM_NOT_INHERITED: { code: 'WF-940', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A query-level `confirmation` reaches update and create only, so this named operation discarded its response body and refetched the whole collection instead' }) },
    QUERY_ATTR_ON_TEMPLATE: { code: 'WF-941', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'data-query is on the <template> element itself; its content is inert light DOM, so nothing was bound' }) },
    QUERY_UNKNOWN_KEY: { code: 'WF-942', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A query config key that queries do not read, so it was ignored' }) },
    QUERY_PARAM_OBJECT: { code: 'WF-943', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A query param holds an object, which is sent as the text [object Object]' }) },

    QUERY_STORE_EXTERNAL_WRITE: { code: 'WF-950', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'External write to a query-owned store' }) },
    QUERY_DUPLICATE: { code: 'WF-951', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Query name already registered; second registration ignored' }) },
    QUERY_NAME_COLLISION: { code: 'WF-952', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Query name collides with an existing store; registration ignored' }) },
    QUERY_FROM_INVALID: { code: 'WF-953', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Query `from` must be a URL string or a function' }) },
    QUERY_POLL_SUBSECOND: { code: 'WF-954', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Query poll rung is sub-second' }) },
    // Shares one code across getQuery() and data-query markup (docs entry covers both shapes)
    QUERY_UNKNOWN: { code: 'WF-955', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'No such query is registered' }) },
    QUERY_SEED_INVALID: { code: 'WF-956', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'data-seed attribute is not valid JSON; ignored' }) },
    QUERY_SSE_NO_URL: { code: 'WF-957', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'The sse rung needs a URL; rung skipped' }) },
    QUERY_SSE_NON_JSON: { code: 'WF-958', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'SSE message was not valid JSON; treated as an invalidation signal' }) },
    QUERY_NULL_RECORD: { code: 'WF-959', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Record query resolved null/undefined; bound fields render empty' }) },
    QUERY_APPEND_UNKEYED: { code: 'WF-960', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Append received rows without the declared key; applied as a replace' }) },
    QUERY_REFRESH_SHAPE: { code: 'WF-961', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'refresh() received unexpected options; request parameters belong inside params' }) },
    QUERY_EXPECT_DRIFT: { code: 'WF-962', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Incoming rows drifted from the data-expect declaration' }) },
    QUERY_ORPHAN: { code: 'WF-963', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'data-query element has no component ancestor, so nothing will ever process it' }) },
    QUERY_WRITE_KEYLESS_RESULT: { code: 'WF-965', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'write() resolved with an object lacking the query key; treated as resolve-with-nothing (the query invalidates)' }) },
    FACADE_IN_RAW: { code: 'WF-966', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A container written to reactive state holds facade-wrapped elements; unwrap with wildflower.toRaw before writing' }) },
    QUERY_RUNG_UNKNOWN: { code: 'WF-967', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Unrecognized refresh rung token; token ignored' }) },
    QUERY_PERSIST_INVALID: { code: 'WF-968', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Query `persist` must be true or a storage-key string; persistence disabled' }) },
    QUERY_WRITE_KEYLESS: { code: 'WF-969', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'write() was called without the query key field; a keyless item has no row to target' }) },
    QUERY_PARAMS_THREW: { code: 'WF-970', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'The query `params` function threw; the request proceeds with no declared params' }) },
    QUERY_TO_SHAPE: { code: 'WF-971', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A `to` or `create` declaration is not a URL string, an operation entry, or a function' }) },
    QUERY_URL_TOKEN_UNRESOLVED: { code: 'WF-972', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A :token in the request URL had no value on the item or in params; no request was sent' }) },
    QUERY_URL_TOKEN_UNDECLARED: { code: 'WF-973', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A :token in a declared URL names nothing the query can supply' }) },
    QUERY_OP_UNKNOWN: { code: 'WF-974', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'write() or create() named an operation this query does not declare' }) },
    QUERY_DELETE_SHAPE: { code: 'WF-975', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'The delete operation and the declared `deleted` field disagree' }) },
    QUERY_OP_NO_FIELDS: { code: 'WF-976', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'The written item merges no fields onto its row, so nothing can roll back' }) },
    QUERY_BODY_MISSING: { code: 'WF-977', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'An update or create carries fields but declares no `body`, so the request is sent empty' }) },
    QUERY_OPTION_IGNORED: { code: 'WF-978', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A declarative option cannot be honored beside a function `from`' }) },
    QUERY_PARAMS_MIXED: { code: 'WF-979', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'An engine refetch dropped values the last one-shot refresh({ params }) had applied' }) },
    QUERY_SELECT_SHAPE: { code: 'WF-980', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'The read response did not arrive as an array of rows' }) },
    QUERY_HEADERS_INVALID: { code: 'WF-981', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A `headers` declaration is not an object or a function, or it threw' }) },
    QUERY_CREATE_ON_RECORD: { code: 'WF-982', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'create() was called on a record-shaped query, which holds one record and has no second to create' }) },
    QUERY_RETRY_SHAPE: { code: 'WF-983', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Query `retry` must be a number; a non-number coerces silently, usually to 0 (retry disabled)' }) },
    QUERY_STREAM_HEADERS: { code: 'WF-984', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Declared headers cannot apply to the sse stream; EventSource carries no headers' }) },
    QUERY_INITIAL_SHAPE: { code: 'WF-985', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Query `initial` must be an array of rows; a non-array seed is ignored' }) },
    QUERY_REDIRECT_CROSS_ORIGIN: { code: 'WF-986', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A request with declared headers was redirected to another origin; the platform strips only Authorization on the hop' }) },
    QUERY_WRITE_UNDEFINED_FIELD: { code: 'WF-987', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'write() received an undefined-valued field; undefined is not a value (null clears, absent leaves alone), so the field is treated as absent' }) },
    QUERY_SAVE_AFTER_CLEAR: { code: 'WF-988', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A persist save landed inside the clearPersisted() window and was suppressed; a real logout navigates, reloads, or tears the query down' }) },
    QUERY_SSE_JSON_ENDPOINT: { code: 'WF-989', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'The sse stream on the read URL keeps being refused without ever delivering a message; the endpoint likely answers JSON, not text/event-stream' }) },
    QUERY_WRITE_UNHANDLED: { code: 'WF-990', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A write() rejection reached no handler; rollback and syncError already applied, but the rejection is part of the contract' }) },
    QUERY_WRITE_PENDING: { code: 'WF-991', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A write has been pending far longer than a request should take; its claims and the paused refresh machinery hold until it settles' }) },
    QUERY_PERSIST_SHAPE: { code: 'WF-992', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A persisted row carries a value JSON cannot round-trip (Date, Map, or Set); it restores different after a reload' }) },
    QUERY_HEADERS_ORIGIN_MISS: { code: 'WF-993', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A request origin matched no config({ headers }) key, but a declared key differs only in scheme or port; origins compare exactly, so those headers never ship' }) },
    QUERY_PERSIST_SAVE_FAILED: { code: 'WF-994', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A persist save failed and was dropped along with the stored snapshot; nothing persists for this query until a save succeeds' }) },
    QUERY_WRITE_EXTRA_ARG: { code: 'WF-995', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'write(item, ...) received a second argument, which this form does not take; it was ignored' }) },
    QUERY_WRITE_NO_ITEM: { code: 'WF-996', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'write() was called with no item, so the operation carries no fields and nothing can roll back' }) },
    QUERY_RECORD_FIELD_MISSING: { code: 'WF-997', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A binding inside a record-shape query subtree names something the row and the component both lack, so it renders empty' }) },
    QUERY_CONFIRMATION_THREW: { code: 'WF-998', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A confirmation: callback threw, so the write rejected and rolled back even though the server answered ok; confirmation receives the parsed response body, not the Response' }) },
    QUERY_WRITE_BODY_UNPARSED: { code: 'WF-999', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'A write succeeded but its response body is not JSON, so there was nothing to apply and the query refetched; an empty body is normal and says nothing here' }) },
    // 950-999 is full. Queries claimed 940-949 and fill it UPWARD from the
    // top of this block, so the next query code is WF-944 (940-943 are taken,
    // and are declared up there in numeric order, not down here). See CODE
    // ALLOCATION at the top of this
    // file before claiming another block: 911-939 is shared headroom that
    // stores also grow into.

    // CSP-safe expression evaluator (non-numeric codes: separate category
    // from the 1xx-9xx ranges because they describe parser / security
    // policy outcomes, not framework-internal errors).
    CSP_SYNTAX: { code: 'WF-CSP-SYNTAX', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Cannot parse expression' }) },
    CSP_UNSUPPORTED: { code: 'WF-CSP-UNSUPPORTED', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Expression uses unsupported syntax' }) },
    CSP_SECURITY: { code: 'WF-CSP-SECURITY', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Blocked access to restricted API' }) },

    // Security policy outcomes (non-numeric, like the CSP set): the engine
    // blocked or flagged something by design, not an internal error.
    SEC_BLOCKED: { code: 'WF-SEC-BLOCKED', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Blocked a dangerous attribute or URL value' }) },
    SEC_SANITIZER: { code: 'WF-SEC-SANITIZER', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'HTML is rendered without a configured sanitizer' }) },

    // Render-effect path resolution failures
    EFFECT_PATH: { code: 'WF-EFFECT', ...((typeof __DEV__ !== 'undefined' && __DEV__) && { message: 'Error resolving path in render effect' }) }
};

export const WF_ERRORS = (typeof __DEV__ !== 'undefined' && __DEV__) ? { ...WF_ERRORS_PROD, ...WF_ERRORS_DEV_ONLY } : WF_ERRORS_PROD;

/**
 * Marker for query-engine writes to query-owned stores. The engine bumps
 * depth around its synchronous write blocks; the ContextProxy set trap
 * treats depth 0 as an external write and emits WF-950 in dev builds.
 * A shared mutable object (not a boolean export) so both modules see the
 * same cell.
 */
export const QUERY_ENGINE_WRITE = { depth: 0 };

/**
 * Synthetic computed name for a pending-entity dependency that has no computed
 * behind it. An external() miss inside a computed registers under that
 * computed's name and the drain re-evaluates it; a miss from a plain binding
 * (data-list, data-bind, class/attr expressions) has no such name, and this
 * stands in so the same drain can wake it. Shared rather than written as a
 * literal at each site: a marker that must match across modules and fails
 * silently when it does not is exactly the kind of string to name once.
 * Sibling of the older '_subscribe_' marker in the same registry.
 */
export const PENDING_BINDING = '_binding_';
// Pending key for 'store:' watchers waiting on a store registered again.
export const PENDING_STORE_WATCH = '_watch_';

/**
 * Depth marker for "a computed is currently evaluating".
 *
 * `_wrapMethod` queues a method call and returns undefined while a component
 * is not init-ready, so an action fired before init() replays afterwards
 * rather than being lost. Everything the framework evaluates to produce the
 * FIRST paint runs before that flag is set, so a computed that delegates to a
 * method received `undefined`, computed a wrong result, and cached it, while
 * the queued call replayed for real afterwards and looked innocent.
 *
 * A computed evaluation is a synchronous read that needs its value now and
 * cannot be meaningfully replayed later, which is the same reason the wrapper
 * already exempts re-entrant calls ("already inside a known execution
 * frame"). This cell is how the two ends of that decision see each other, and
 * a shared mutable object rather than a boolean export so every module reads
 * the same cell. Depth, not a flag, because computeds nest.
 */
// depth: how many computed evaluations are on the stack (any entity).
// owners: the component instance evaluating at each level (null for stores
// and plugins). The pre-init action queue is bypassed only for a method
// call landing on the instance whose OWN computed is evaluating (review
// R16): the global depth alone lifted every component's queue while any
// computed anywhere evaluated, so a computed on A reaching a method on
// not-yet-initialized B ran it early instead of queueing it for replay.
export const COMPUTED_EVAL = { depth: 0, owners: [] };

/**
 * Build the canonical doc URL for an error code.
 * @param {string} code - Error code (e.g., 'WF-505')
 * @returns {string} Full URL to the error-codes page deep-linked to the code
 */
export function errorDocUrl(code) {
    return `https://www.wildflowerjs.com/docs/error-codes?code=${code}`;
}

/**
 * Development builds keep each coded diagnostic as data as well as printing
 * it, so code that checks a page (a test, a dev overlay, an agent) can read
 * what the console shows: `wildflower.diagnostics` is this array (the newest
 * DIAGNOSTIC_LIMIT, cleared with `length = 0`), and each entry is also
 * dispatched as a `wildflower:diagnostic` event on document. Null in
 * production builds.
 */
export const diagnosticLog = (typeof __DEV__ !== 'undefined' && __DEV__) ? [] : null;
const DIAGNOSTIC_LIMIT = 200;

/**
 * Print a coded diagnostic and record it (development builds only). Both
 * wfError and the public wildflower.diagnostic() come through here, so the
 * framework's lines and an extension's lines have one format:
 * `[CODE] message: context`, then the Suggestion, Data, Caused-by and Docs
 * lines. The docs link is always derived from the code. Returns the frozen
 * entry pushed to wildflower.diagnostics.
 *
 * @param {Object} d
 * @param {string} d.code - 'WF-505', 'KN-141'; the code carries its prefix
 * @param {string} [d.severity='warning'] - 'warning' (console.warn) or 'error' (console.error)
 * @param {string} [d.message]
 * @param {string} [d.context]
 * @param {string} [d.suggestion]
 * @param {*} [d.data]
 * @param {Error|string} [d.cause]
 * @returns {Object} the frozen entry
 */
export function reportDiagnostic(d) {
    const { code, message, context, suggestion, data, cause } = d || {};
    const severity = d && d.severity === 'error' ? 'error' : 'warning';
    const docs = errorDocUrl(code);
    const line = '[' + code + ']' + (message ? ' ' + message : '') + (context ? ': ' + context : '');
    if (severity === 'error') console.error(line); else console.warn(line);
    if (suggestion) console.warn(`  ↳ Suggestion: ${suggestion}`);
    if (data) console.warn(`  ↳ Data:`, data);
    if (cause) console.warn(`  ↳ Caused by:`, cause.message || cause);
    console.warn(`  ↳ Docs: ${docs}`);

    const entry = Object.freeze({
        code,
        severity,
        message: message || '',
        context: context || null,
        suggestion: suggestion || null,
        cause: cause ? String(cause.message || cause) : null,
        docs,
        time: Date.now()
    });
    diagnosticLog.push(entry);
    if (diagnosticLog.length > DIAGNOSTIC_LIMIT) diagnosticLog.shift();
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('wildflower:diagnostic', { detail: entry }));
    }
    return entry;
}

/**
 * Log an error with structured error code, context, and suggestions.
 *
 * In production builds (__DEV__ = false), outputs compact error with code + doc link.
 * In development builds (__DEV__ = true), outputs full context and suggestions
 * followed by the same doc link so devs can jump to the canonical reference.
 *
 * @param {Object} errorDef - Error definition from WF_ERRORS
 * @param {Object} options - Additional error context
 * @param {string} [options.context] - What was being attempted
 * @param {string} [options.suggestion] - How to fix the issue
 * @param {Error} [options.cause] - Original error object
 * @param {Object} [options.data] - Additional data for debugging
 * @param {boolean} [options.warn=false] - Emit via console.warn instead of
 *   console.error. Use for diagnostic-but-recoverable conditions (coerced
 *   bindings, blocked CSP-mode globals, etc.) that ship with a code but
 *   shouldn't trip error-tracking pipelines.
 */
export function wfError(errorDef, options = {}) {
    const { context, suggestion, cause, data, warn } = options;

    // Page code reusing window.WF_ERRORS with a key this file leaves out
    // (production files carry only the entries they raise) gets a line, not a throw.
    if (!errorDef) {
        (warn ? console.warn : console.error).call(console, '[WF]', context || '');
        if (cause) console.error(cause);
        return;
    }

    if (typeof __DEV__ !== 'undefined' && __DEV__) {
        reportDiagnostic({
            code: errorDef.code,
            severity: warn ? 'warning' : 'error',
            message: errorDef.message,
            context, suggestion, data, cause
        });
    } else {
        const log = warn ? console.warn.bind(console) : console.error.bind(console);
        // Production: compact error code + doc link. A `cause` is the
        // exception the framework caught from the author's own code (an
        // init(), a store definition), and that reaches the console in every
        // build: the framework's diagnostics are stripped, an app's own error
        // is not.
        log(`[${errorDef.code}] ${errorDocUrl(errorDef.code)}`);
        if (cause) log(cause);
    }
}

/**
 * Development builds: an action queued before init replays after it, when
 * the browser has long since processed its event's default action, so
 * preventDefault() and the stopPropagation() pair do nothing then. They are
 * stubbed on the queued event to say so (WF-605); data-event-prevent on the
 * element is the reliable tool.
 */
export function stubReplayedEvents(name, methodName, args) {
    if (!__DEV__) return;
    for (const a of args) {
        if (a && typeof a.preventDefault === 'function' && typeof a.type === 'string') {
            for (const m of ['preventDefault', 'stopPropagation', 'stopImmediatePropagation']) {
                if (typeof a[m] === 'function') {
                    a[m] = () => wfError(WF_ERRORS.REPLAY_STALE_EVENT, {
                        warn: true,
                        context: `Component '${name}': action '${methodName}' was queued before init and replayed after it; ${m}() at replay time is a no-op (the browser already processed the ${a.type} event)`,
                        suggestion: 'Put data-event-prevent on the element to block the default reliably.'
                    });
                }
            }
        }
    }
}

/**
 * Log a runtime warning. Survives production builds intentionally;
 * these are user-facing diagnostics (e.g., misconfigured bindings,
 * deprecated usage) that should be visible regardless of build mode.
 *
 * @param {string} message - Warning message
 * @param {Object} [data] - Additional data for debugging
 */
export function wfWarn(message, data) {
    console.warn(`[WF] ${message}`);
    if (data) {
        console.warn(`  ↳ Data:`, data);
    }
}

// Dev-only definition-contract check. Entity definitions (component / store /
// plugin / pool entity block) consume a fixed set of named keys, bind
// function-valued keys as methods, and silently ignore everything else — which
// reads as data loss to the author (state written at the top level instead of
// inside `state: {}` is THE recurring mistake). Warn for each ignored key.
// `_`-prefixed keys are the documented deliberate-stash escape and stay
// silent. Only called inside __DEV__ blocks, so it never runs in production.
const _warnedDefContracts = new Set();
export function validateEntityDefinition(kind, name, definition, allowedKeys) {
    if (!definition || typeof definition !== 'object') return;
    const guard = kind + ':' + name;
    if (_warnedDefContracts.has(guard)) return; // one batch per definition, not per instance
    _warnedDefContracts.add(guard);
    for (const key of Object.keys(definition)) {
        if (key.charCodeAt(0) === 95) continue;              // '_' prefix: deliberate stash
        if (typeof definition[key] === 'function') continue; // functions bind as methods
        if (allowedKeys.indexOf(key) !== -1) continue;
        let hint;
        if (key === 'methods' || key === 'actions') {
            hint = `Methods live at the top level of the definition, not in a '${key}' block.`;
        } else if (kind === 'Component' && (key === 'storageKey' || key === 'autoSave')) {
            hint = 'Components read persistence config from element attributes (data-storage-key), not the definition.';
        } else {
            hint = "State values belong inside 'state: {}'; only methods live at the top level.";
        }
        wfError(WF_ERRORS.DEFINITION_KEY_IGNORED, {
            warn: true,
            context: `${kind} '${name}': top-level key '${key}' is not a function and is not part of the ${kind.toLowerCase()} contract, so it was ignored`,
            suggestion: hint
        });
    }
}

// Dev-only cross-bucket name-collision check (A5). Duplicate keys WITHIN one
// object literal are invisible at runtime (JS collapses them at parse time —
// lint territory), but the same name living in DIFFERENT buckets is visible
// and silently shadows: a method vs a state/computed name means one of them
// is unreachable; state vs computed resolves by documented precedence
// (computed wins) which is a trap when unintentional. Only called inside
// __DEV__ blocks, so it never runs in production.
export function warnDefinitionCollisions(kind, name, definition) {
    if (!definition || typeof definition !== 'object') return;
    const guard = 'collide:' + kind + ':' + name;
    if (_warnedDefContracts.has(guard)) return;
    _warnedDefContracts.add(guard);
    const state = (definition.state && typeof definition.state === 'object') ? definition.state : null;
    const computed = (definition.computed && typeof definition.computed === 'object') ? definition.computed : null;
    // An underscore name on `this` is a raw instance field: the context proxy
    // routes it past state, so a declared state._x is never what this._x reads.
    if (state) {
        for (const key of Object.keys(state)) {
            if (key.charCodeAt(0) !== 95) continue;
            wfError(WF_ERRORS.STATE_UNDERSCORE_KEY, {
                warn: true,
                context: `${kind} '${name}': state.${key} is declared in state, but this.${key} reads a raw instance field (only this.state.${key} reaches the state value), so this.${key} starts undefined`,
                suggestion: `Drop the underscore to make it ordinary state, or set this.${key} in init() for a non-reactive field.`
            });
        }
        // State is copied when the entity is created, and the copy reads a getter
        // once and keeps its value. Own accessors only: a class's prototype getter
        // survives the copy, which keeps the prototype.
        const seen = new Set();
        const walk = (obj, path, depth) => {
            if (depth > 6 || seen.has(obj)) return;
            seen.add(obj);
            const proto = Object.getPrototypeOf(obj);
            if (!Array.isArray(obj) && proto !== Object.prototype && proto !== null) return;
            for (const key of Object.keys(obj)) {
                const d = Object.getOwnPropertyDescriptor(obj, key);
                const at = path + '.' + key;
                if (d.get || d.set) {
                    wfError(WF_ERRORS.STATE_ACCESSOR, {
                        warn: true,
                        context: `${kind} '${name}': ${at} is a ${d.get ? 'getter, read once' : 'setter, dropped'} when the ${kind.toLowerCase()} was created`,
                        suggestion: `Declare it as a computed (computed: { ${key}() { ... } }), which updates when the state it reads changes.`
                    });
                } else if (d.value && typeof d.value === 'object') {
                    walk(d.value, at, depth + 1);
                }
            }
        };
        walk(state, 'state', 0);
    }
    for (const key of Object.keys(definition)) {
        if (typeof definition[key] !== 'function') continue;
        if (state && key in state) {
            wfError(WF_ERRORS.NAME_COLLISION, {
                warn: true,
                context: `${kind} '${name}': method '${key}()' collides with state.${key}; one of them is shadowed wherever the bare name resolves`,
                suggestion: 'Rename one.'
            });
        }
        if (computed && key in computed) {
            wfError(WF_ERRORS.NAME_COLLISION, {
                warn: true,
                context: `${kind} '${name}': method '${key}()' collides with computed '${key}'; one of them is shadowed wherever the bare name resolves`,
                suggestion: 'Rename one.'
            });
        }
    }
    if (state && computed) {
        for (const key of Object.keys(computed)) {
            if (key in state) {
                wfError(WF_ERRORS.NAME_COLLISION, {
                    warn: true,
                    context: `${kind} '${name}': '${key}' is defined in both state and computed. The computed wins everywhere except explicit this.state.${key} reads`,
                    suggestion: 'Rename one if this is unintentional.'
                });
            }
        }
    }
}

/**
 * Dev-only structural + source signature of an entity definition, used by
 * WF-215 to decide whether a re-registration under an existing name carries a
 * DIFFERENT definition. Function-valued keys contribute a hash of their source
 * (arity alone is not enough: two demos can share method names and signatures
 * yet differ only in a method body, which is exactly the collision WF-215 must
 * catch). Only called inside __DEV__ blocks, so it never runs in production.
 *
 * @param {Object} def - Component or store definition object
 * @returns {string} A comparable signature string
 */
export function definitionSignature(def) {
    if (!def || typeof def !== 'object') return String(def);
    const parts = [];
    const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h; };
    const walk = (obj, prefix, depth) => {
        if (!obj || typeof obj !== 'object' || depth > 4) return;
        for (const k of Object.keys(obj).sort()) {
            const v = obj[k];
            if (typeof v === 'function') parts.push(prefix + k + '=fn:' + v.length + ':' + hash(v.toString()));
            else if (v && typeof v === 'object') { parts.push(prefix + k + '{'); walk(v, prefix + k + '.', depth + 1); }
            else parts.push(prefix + k + '=' + typeof v);
        }
    };
    walk(def, '', 0);
    return parts.join('|');
}


// ============================================================================
// PATH RESOLVER
// ============================================================================

/**
 * PathResolver - Unified path resolution utility for WildflowerJS
 *
 * Consolidates path splitting and nested property access patterns
 * used across wildflowerJS.js, reactiveStateManager.js, storeManager.js, and SSRManager.js
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURPOSE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Provides a single, optimized implementation for dot-notation path operations
 * that were previously duplicated across multiple framework files.
 *
 * Features:
 * - LRU-cached path splitting for performance (500 entry limit)
 * - Safe nested property access (get) - returns undefined for invalid paths
 * - Safe nested property setting (set) - creates intermediate objects
 * - Path normalization (handles bracket notation: items[0] → items.0)
 * - Path manipulation (getBase, getNested)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CACHING STRATEGY
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Path splitting results are cached using LRU eviction:
 *
 *   split("user.profile.name")
 *         │
 *         ▼ Cache check
 *   ┌─────────────────────┐
 *   │ _pathSplitCache Map │
 *   │ "user.profile.name" │──────▶ ["user", "profile", "name"]
 *   └─────────────────────┘        (cached result returned)
 *
 * When cache exceeds maxCacheSize (default 500), oldest entries are evicted.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * USAGE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @example
 * ```javascript
 * // Use singleton instance
 * const value = pathResolver.get(state, 'user.profile.name');
 * pathResolver.set(state, 'user.profile.email', 'test@example.com');
 *
 * // Path manipulation
 * pathResolver.getBase('a.b.c');    // 'a'
 * pathResolver.getNested('a.b.c');  // 'b.c'
 *
 * // Normalize bracket notation
 * pathResolver.normalize('items[0].name'); // 'items.0.name'
 * ```
 *
 * @class PathResolver
 */
export class PathResolver {
    constructor(options = {}) {
        this._maxCacheSize = options.maxCacheSize || 500;
        this._pathSplitCache = new Map();
    }

    /**
     * Split a dot-notation path into parts (cached)
     * @param {string} path - The path to split (e.g., "user.profile.name")
     * @returns {string[]} Array of path parts
     */
    split(path) {
        if (!path || typeof path !== 'string') {
            return [];
        }

        let parts = this._pathSplitCache.get(path);
        if (parts) {
            return parts;
        }

        parts = this.normalize(path).split('.');

        // FIFO eviction (oldest inserted entry removed)
        if (this._pathSplitCache.size >= this._maxCacheSize) {
            const firstKey = this._pathSplitCache.keys().next().value;
            this._pathSplitCache.delete(firstKey);
        }

        this._pathSplitCache.set(path, parts);
        return parts;
    }

    /**
     * Get a value from an object using dot-notation path
     * @param {Object} obj - The source object
     * @param {string} path - The dot-notation path (e.g., "user.profile.name")
     * @returns {*} The value at the path, or undefined if not found
     */
    get(obj, path) {
        if (!obj || !path) {
            return undefined;
        }

        // Fast path for simple properties
        if (!path.includes('.')) {
            const value = obj[path];
            if (value !== undefined || !path.includes('[')) return value;
            const dotted = this.normalize(path);
            return dotted === path ? undefined : this.get(obj, dotted);
        }

        const parts = this.split(path);
        let value = obj;
        for (let i = 0; i < parts.length; i++) {
            if (value === undefined || value === null) {
                return undefined;
            }
            value = value[parts[i]];
        }
        return value;
    }

    /**
     * Set a value on an object using dot-notation path
     * Creates intermediate objects as needed
     * @param {Object} obj - The target object
     * @param {string} path - The dot-notation path
     * @param {*} value - The value to set
     * @returns {boolean} True if successful
     */
    set(obj, path, value) {
        if (!obj || !path) {
            return false;
        }

        path = this.normalize(path);
        if (!path.includes('.')) {
            obj[path] = value;
            return true;
        }

        const parts = this.split(path);
        const lastIndex = parts.length - 1;
        let current = obj;

        for (let i = 0; i < lastIndex; i++) {
            const part = parts[i];
            // `__proto__.x` would walk into Object.prototype and write there.
            if (part === '__proto__') return false;
            if (current[part] === undefined || current[part] === null) {
                const nextPart = parts[i + 1];
                current[part] = /^\d+$/.test(nextPart) ? [] : {};
            }
            current = current[part];
            if (typeof current !== 'object') {
                return false;
            }
        }

        current[parts[lastIndex]] = value;
        return true;
    }

    /**
     * Normalize a path by converting bracket notation to dot notation.
     * One with anything but positions in its brackets, items[0][name], is a
     * name and stays as written.
     * @param {string} path - The path to normalize (e.g., "items[0].name")
     * @returns {string} Normalized path (e.g., "items.0.name")
     */
    normalize(path) {
        if (!path || typeof path !== 'string') {
            return '';
        }
        const dotted = path.replace(/\[(\d+)]/g, '.$1');
        return dotted.includes('[') ? path : dotted;
    }

    /**
     * Get the base (first segment) of a path
     */
    getBase(path) {
        if (!path || typeof path !== 'string') return '';
        const dotIndex = path.indexOf('.');
        return dotIndex === -1 ? path : path.substring(0, dotIndex);
    }

    /**
     * Get the nested path (everything after the first segment)
     */
    getNested(path) {
        if (!path || typeof path !== 'string') return '';
        const dotIndex = path.indexOf('.');
        return dotIndex === -1 ? '' : path.substring(dotIndex + 1);
    }
}

// Singleton instance for framework-wide use
export const pathResolver = new PathResolver();

/**
 * Whether a binding is the length of a path, 0 where there is no array:
 * items.length, marks[0].length, line-items.length. An expression that ends
 * in .length, (tags || []).length, is not.
 */
export const isLengthPath = (path) => /^!?(?:[\w$:.-]|\[\d+\])+\.length$/.test(path);

/**
 * An expression with its lookups by a fixed key written as paths:
 * marks[0].name as marks.0.name, cells['a'] as cells.a, user?.name as
 * user.name. For finding what an expression reads; the result is not code to
 * run.
 */
export const dotFixedKeys = (expression) =>
    expression.replace(/\?\.(?=[A-Za-z_$])/g, '.').replace(/[\w$](?:\[(?:\d+|'[\w$]+'|"[\w$]+")\])+/g,
        (m) => m.replace(/\[['"]?([\w$]+)['"]?\]/g, '.$1'));


// ============================================================================
// OBJECT UTILS
// ============================================================================

/**
 * Object.assign for data, minus an own `__proto__` key. JSON.parse makes that
 * key an ordinary property, and assigning it replaces the target's prototype,
 * so `row.isAdmin` would read (and render) the payload's value. Merges skip
 * it, as jQuery.extend and Solid's store do.
 */
export function mergeData(target) {
    for (let i = 1; i < arguments.length; i++) {
        const src = arguments[i];
        if (src == null) continue;
        if (!Object.prototype.hasOwnProperty.call(src, '__proto__')) {
            Object.assign(target, src);
            continue;
        }
        for (const k of Reflect.ownKeys(src)) {
            if (k !== '__proto__' && Object.prototype.propertyIsEnumerable.call(src, k)) target[k] = src[k];
        }
    }
    return target;
}

/** An object literal or a null-prototype object; not an array, a Date, a Map, or a class instance. */
export const isPlainObject = (v) => {
    const p = v !== null && typeof v === 'object' && Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
};

/**
 * mergeData one level at a time: where `target` and `src` both hold a plain
 * object, `target` gets a copy of its object with `src`'s fields merged in the
 * same way, so a nested object keeps the fields `src` does not carry. Arrays
 * and every other value are replaced, except an array of `src` in `partial`
 * (a set of arrays that hold only some positions): it merges into a copy of
 * `target`'s array position by position, the same way. Writes into `target`
 * itself and never into an object nested in it, which may be shared (a
 * definition's state). An own `__proto__` key in `src` is skipped, as
 * mergeData skips it.
 */
export function mergeNested(target, src, partial) {
    for (const k of Object.keys(src)) {
        if (k === '__proto__') continue;
        const t = target[k], s = src[k];
        target[k] = isPlainObject(t) && isPlainObject(s) ? mergeNested({ ...t }, s, partial)
            : partial && Array.isArray(t) && partial.has(s) ? mergeNested([...t], s, partial)
            : s;
    }
    return target;
}

/**
 * A list element's template identity: '|' plus a short hash of its own
 * template markup, or '' when it carries no template. The list template cache
 * key is `component:path` plus this, so two lists over one path with
 * different templates never share an entry, and the key does not depend on
 * which list rendered first, document order, or the element being a clone
 * (a data-render re-insert, a second instance). Read it BEFORE extraction:
 * extraction removes nested templates and rewrites data-query elements in
 * place. Hashes every direct <template> child (a polymorphic list has
 * several).
 *
 * Remembered across clones: a list's <template> is removed from the element
 * once extracted, and a data-render block re-inserts a cloneNode copy of its
 * content. A copy taken after the lists inside rendered has rows but no
 * template, and no expando survives a clone, so the hash is also written to a
 * data-wftpl attribute (not `data-wf-tpl`: `data-wf-X` is the alias form of
 * `data-X`, and a custom directive named `tpl` would then fire on every
 * list), which a clone carries; an element with no template
 * child reads it back. Last, the first descendant template (how _findTemplate
 * resolves a template that is not a direct child).
 */
export function listTemplateId(listEl) {
    let h = 0x811c9dc5, len = 0, found = false;
    const add = (tpl) => {
        const s = tpl.outerHTML;
        found = true;
        len += s.length;
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 0x01000193);
        }
    };
    const kids = listEl.children;
    for (let i = 0; i < kids.length; i++) {
        if (kids[i].localName === 'template') add(kids[i]);
    }
    if (!found) {
        const kept = listEl.getAttribute('data-wftpl');
        if (kept) return '|' + kept;
        const t = listEl.querySelector('template');
        if (t) add(t);
    }
    if (!found) return '';
    const id = (h >>> 0).toString(36) + '.' + len.toString(36);
    listEl.setAttribute('data-wftpl', id);
    return '|' + id;
}

/**
 * Framework attributes the BULK ROW PATH does not serve, by base name (no
 * data- / data-wf- prefix). A row template carrying any of them is built by
 * the per-row path.
 *
 * Ten or more rows created at once are cloned from a stripped copy of the
 * template and bound from compiled metadata. That is only right when every
 * framework attribute in the template is one the path is known to handle. A
 * rule made of exclusions checked against the compiled metadata would send an
 * attribute nobody had listed down the stripped path by default (a
 * <form data-action> in a row would work at nine rows and be dead at ten).
 *
 * At run time this is a list of names, and a name that is not on it is
 * served. What keeps it complete is the attribute vocabulary check: every
 * attribute name the source reads through the prefix helpers must be either
 * here or on the served line below, or the test run fails. So an attribute
 * added to the framework has to be placed deliberately; when in doubt it goes
 * here, the slower path that handles everything. (The check sees helper
 * calls with a literal name. An attribute read any other way is not checked.)
 *
 * Served by the bulk path (the script reads this line):
 * @bulk-served: bind bind-class action key cloak no-router type event-capture event-debounce event-delay event-if event-once event-outside event-passive event-prevent event-self event-stop event-throttle event-key-*
 *
 * `event-outside` is wired per row when the rows are built (onBulkCreate).
 * `type` is a common styling hook, and the framework reads it only when it
 * adopts server-rendered rows, which this path never builds. Two served names
 * are not served on particular elements, `action` on a <form> and `bind` on a
 * form control: TemplateSystem._rowTemplateBulkServed has those.
 */
export const BULK_UNSERVED_ATTR = /^(?:bind-(?:attr|html|style)|model(?:-(?:event|lazy|number|trim))?|pool(?:-(?:cull|cull-props|fps|sort|static))?|prop-.+|props|list|show|render|component|portal|query|transition|with|slot(?:-container)?|use-template|item-template|template-(?:key|fallback)|validate(?:-(?:on|message))?|error-(?:fallback|for)|expect|external|seed|ssr|storage-key|auto-save)$/;

/**
 * `target[key] = value` for a copy, keeping a `__proto__` key as the own data
 * key it was (as spread and structuredClone do) instead of calling the
 * prototype setter.
 */
export function setOwn(target, key, value) {
    if (key === '__proto__') Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
    else target[key] = value;
}

/**
 * ObjectUtils - Unified deep clone and equality comparison for WildflowerJS
 *
 * Consolidates _deepClone and _isEqual patterns used across
 * reactiveStateManager.js and storeManager.js.
 *
 * Features:
 * - Deep cloning with circular reference handling
 * - Deep equality comparison with circular reference handling
 * - DOM node preservation (not cloned, passed by reference)
 */
export const objectUtils = {
    /**
     * Deep clone an object or array
     * Handles circular references and preserves DOM nodes by reference
     *
     * @param {*} obj - The value to clone
     * @param {WeakMap} [seen] - Internal: tracks cloned objects for cycle detection
     * @returns {*} A deep clone of the value
     */
    deepClone(obj, seen = new WeakMap()) {
        // Handle primitives, nulls, and DOM nodes (pass by reference)
        if (obj === null || typeof obj !== 'object' || obj instanceof Node) {
            return obj;
        }

        // Check for circular reference
        if (seen.has(obj)) {
            return seen.get(obj);
        }

        // Create empty clone of correct type
        const clone = Array.isArray(obj) ? [] : {};

        // Store reference BEFORE recursing to handle cycles
        seen.set(obj, clone);

        // Recursively clone properties
        for (const key in obj) {
            if (Object.prototype.hasOwnProperty.call(obj, key)) {
                setOwn(clone, key, this.deepClone(obj[key], seen));
            }
        }

        return clone;
    },

    /**
     * Check if two values are deeply equal
     * Handles circular references
     *
     * @param {*} a - First value
     * @param {*} b - Second value
     * @param {WeakMap} [seen] - Internal: tracks compared objects for cycle detection
     * @returns {boolean} True if values are deeply equal
     */
    isEqual(a, b, seen = new WeakMap()) {
        // Fast path: identical references
        if (a === b) return true;

        // Handle null/undefined
        if (a === null || b === null || a === undefined || b === undefined) {
            return false;
        }

        // Fast path: non-objects
        if (typeof a !== 'object' || typeof b !== 'object') {
            return false;
        }

        // Handle primitive wrappers
        if (a instanceof Number && b instanceof Number) return a.valueOf() === b.valueOf();
        if (a instanceof String && b instanceof String) return a.valueOf() === b.valueOf();
        if (a instanceof Boolean && b instanceof Boolean) return a.valueOf() === b.valueOf();

        // Check for circular references
        if (seen.has(a)) {
            return seen.get(a) === b;
        }
        seen.set(a, b);

        // Type mismatch: array vs object
        if (Array.isArray(a) !== Array.isArray(b)) {
            return false;
        }

        // Compare arrays
        if (Array.isArray(a)) {
            if (a.length !== b.length) return false;
            for (let i = 0; i < a.length; i++) {
                if (!this.isEqual(a[i], b[i], seen)) {
                    return false;
                }
            }
            return true;
        }

        // Compare objects
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);

        if (keysA.length !== keysB.length) return false;

        for (const key of keysA) {
            if (!Object.prototype.hasOwnProperty.call(b, key)) {
                return false;
            }
            if (!this.isEqual(a[key], b[key], seen)) {
                return false;
            }
        }

        return true;
    }
};




// The window globals for script-tag usage (window.WF_ERRORS, wfError, wfWarn,
// PathResolver, pathResolver, objectUtils) are assigned in ./wfGlobals.js,
// imported by WildflowerCore.js, so that a module-load side effect here does
// not pin the whole registry into bundles that import one export from this
// file (the reactive graph built headless).
