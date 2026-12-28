/**
 * ListRenderer - data-list rendering: mounting, row creation, updates, teardown.
 *
 * ARCHITECTURE MAP
 *
 * Mounting (one path, no arbitration):
 *   discovery scan -> _mountLists -> _processList -> mountList -> reconcile()
 *   (the keyed reconciler in state/reactive-graph/list-reconciler.js). The
 *   reconciler calls back into mapFn here to create a row element per item,
 *   and into onItemUpdate / onMove / onBulkRemove / onComplete for churn.
 *
 * Row creation (mapFn):
 *   template metadata comes precompiled from TemplateSystem._compileTemplate.
 *   A row is built either by the bulk-clone path (template cloned once, text
 *   written through precompiled setters; used for large batch creates) or the
 *   normal path (_bindWithCompiledMetadata for text/html/model/show plus
 *   _applyRowDecor for class/style/attr). After binding, the row registers on
 *   the list's update routing via registerRowLeafSinks.
 *
 * Update routing (per written field, decided at registration):
 *   1. Suppressing direct writer: a field read by exactly ONE text, style, or
 *      attr binding on one element, on a component with no computeds, watchers,
 *      subscriptions, or autosave (_computeReactiveGraphRetireSafe), gets a
 *      writer stamped on its graph node. The set trap performs the single DOM
 *      write and stops; no observer wake, no onStateChange dispatch. This is
 *      the per-frame hot path; its economy is load-bearing.
 *   2. Per-list dispatcher sink: every other sink-covered leaf routes a write
 *      to the list's dispatcher, which applies ONLY the arms the changed key
 *      feeds: targeted text (the emitter spec), show/html/model executors,
 *      class/style/attr evaluator appliers, and the render arm (which runs
 *      first when present, because a condition flip restructures the row).
 *      Two dispatcher flavors exist: the general one for fully static
 *      templates (a flat, precomputed fast-touch key list), and the computed
 *      one for templates with computeds, expressions, external reads, or
 *      polymorphic rows. The computed dispatcher discovers dependencies at
 *      runtime by walking each row's reads under the list frame; one stable
 *      per-list effect re-applies all rows when a shared (non-item) dep fires.
 *   3. Component refresh effect: root-of-row binding reads and component-state
 *      reads stay on the component's refresh effect. Root drop-out semantics
 *      and the cross-item selection partition live there and must not be
 *      migrated to per-leaf stamps.
 *
 * Self-heal (dual-stamp): a suppressed leaf keeps its sink stamp alongside the
 * writer. When a row is replaced or detached the stale writer self-clears on
 * its next invocation, the write falls through to the sink, and the sink
 * re-applies and re-stamps a fresh writer on the live element.
 *
 * Application kernels (exactly one writer per binding kind, every channel):
 *   class  -> applyClass (diff-tracked via _prevBoundClasses; owns drop-out)
 *   style  -> applyStyleObj / applyStyleProp
 *   attr   -> applyAttrObj (blocklist + sanitizer inside)
 *   text   -> __wf_txt / __wf_str (in-place text-node write)
 *
 * Invariants (load-bearing; violating any of these has produced real bugs):
 *   - A field may be stamped for targeted updates only if EVERY binding kind
 *     that reads it has an applier arm in the dispatcher.
 *   - Skipping the full-row apply requires the same safety gate as write
 *     suppression: item-level computeds are invisible to static template
 *     classification, and the full-row apply is their only applier.
 *   - Element arrays resolve _cachedElementsArray || _bindingElements at every
 *     consumer; either may have been invalidated independently.
 *   - _compileTemplate emits an evaluator entry for every style/attr binding
 *     (bindings imply evaluators), so the evaluator appliers own all list-path
 *     decor and the generic executors run only for slot/SSR callers.
 *   - Detached rows that carry render contexts are live (a placeholder holds
 *     their slot) and must keep receiving applies.
 *
 * @module
 */

// Import CSP-safe evaluation functions
import { getCSPSafeMergedContextEvaluator } from '../core/CSPExpressionEvaluator.js';
import { _EXPR_FOOTGUN_RE } from '../core/ExpressionEvaluator.js';
import { ListNestedMethods } from './ListNestedManager.js';
import { ListItemBindingMethods } from './ListItemBinding.js';
import { ListExpressionMethods, warnItemComputedCalls } from './ListExpressionEval.js';
import { ListEventDelegationMethods } from '../events/EventSystem.js';
import { ListSharedMethods } from './ListSharedMethods.js';
import { TemplateLookupMethods, rowPathElement } from './TemplateSystem.js';
import { needsComponentInitSet, storedTemplateCache, storedTemplatesCache } from '../core/DomMetadata.js';
import { SSRListMethods } from './ssr-list.js';
import { DIRECT_WRITERS } from '../state/bindingConstants.js';
import { applyAttrObj, applyAttrValue, applyStyleProp, applyStyleObj, applyClass, reapplySelectValue } from '../core/BindingWriters.js';
import { WF_ERRORS, wfError, isDigits, pathResolver, dotFixedKeys } from '../core/wfUtils.js';
import { getContextMethod } from '../state/ContextProxy.js';
import { __wf_str, __wf_txt, HAS_MOVE_BEFORE, wfYield, listTemplateId, NO_ITEM, rowFields, rowId } from '../core/wfUtils.js';
import { getRowCompileMode, getTextEmitters, applyRowText, shadowCompareRow,
    createListSinkDispatcher, applyRowTextUpdate, applyRowTextByPath, getPureTextSpec } from './RowCompiler.js';

/**
 * How a row's class bindings read one value of the component's state: 0 not at
 * all, 1 freely, 2 only compared with the row's key (id === selected). A value
 * of the last kind decides the classes of the rows whose keys it held and
 * holds, and of no others. Whatever the tests here do not recognize is a 1.
 */
const classUseOf = (evaluators, name, key) => {
    const [n, k] = [name, key].map(s => s.replace(/\W/g, '\\$&'));
    const read = new RegExp(`(^|[^\\w$])${n}(?![\\w$])`);
    // The comparison stands alone: between brackets, commas, or operators that
    // bind less tightly than it does.
    const compared = new RegExp(`(^|[(,:?&|[{])\\s*(${k}\\s*[!=]==?\\s*${n}|${n}\\s*[!=]==?\\s*${k})\\s*(?=$|[),}\\]&|:]|\\?(?!\\.))`, 'g');
    let use = 0;
    for (const { expression } of evaluators) {
        // Text in quotes and the names of an object's keys read nothing.
        const code = expression
            .replace(/'(\\.|[^'\\])*'|"(\\.|[^"\\])*"/g, "''")
            .replace(/([{,]\s*)[\w$]+\s*:/g, '$1:');
        if (read.test(code)) {
            if (read.test(code.replace(compared, '$1'))) return 1;
            use = 2;
        }
    }
    return use;
};

/**
 * Whether an expression reads a field no path in it names: one looked up by a
 * changing key, cells[col], or read off a result, (user || {}).name.
 */
const hasLookup = (expression) => /[\w$)\]](?:\?\.)?\[|\)\.[\w$]+\b(?!\s*\()/.test(
    dotFixedKeys(expression).replace(/'[^']*'|"[^"]*"/g, "''"));
/**
 * Whether the lookup may be into the row: a field of the item that the
 * expression reads holds an object, or nothing yet. In picked[id], with picked
 * on the component or in a store, none does.
 */
const looksIntoRow = (deps, item) => deps.lookup
    && deps.reads.some((v) => v in item && (item[v] === undefined || typeof item[v] === 'object'));

/**
 * The names and dotted paths a row template reads (`ui.sel`, `picked.includes`,
 * `flags[`), split at the dots, from its class bindings or from all the others.
 * `inner` is set for one that is looked into by key: the field read of what is
 * found there (`open` for `flags[id].open`), or '' when that is not plain to
 * see. Cached on the metadata, whose _deps are computed.
 */
const rowChains = (metadata, ofClasses) => {
    const slot = ofClasses ? '_classChains' : '_otherChains';
    if (metadata[slot]) return metadata[slot];
    const chains = new Map();
    const add = (d) => {
        if (!d) return;
        const code = d.kind === 'expr' ? d.code : d.kind === 'path' ? d.reads[0] : null;
        if (!code) return;
        for (const c of code.replace(/'(\\.|[^'\\])*'|"(\\.|[^"\\])*"/g, "''")
            .matchAll(/\.?[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*(?:(?:\?\.)?(\[)(?:(?=[^\]]*\]\??\.([A-Za-z_$][\w$]*))|))?/g)) {
            if (c[0][0] === '.') continue;
            const inner = c[1] && (c[2] || '');
            const key = c[0] + inner;
            chains.set(key, { key, parts: c[0].match(/[\w$]+/g), inner });
        }
    };
    for (const list of (ofClasses ? [metadata.classBindings]
        : [metadata.bindings, metadata.styleBindings, metadata.attrBindings, metadata.shows, metadata.htmlBindings, metadata.renders])) {
        for (const b of list || []) add(b._deps);
    }
    for (const d of metadata.rootBindings?._deps || []) {
        if ((d.field === 'bindClassExpr') === ofClasses) add(d);
    }
    return (metadata[slot] = [...chains.values()]);
};

/**
 * A tracked value that is a new one whenever something a chain reaches in
 * component state changes: the value at a path, and every entry of the object
 * or array the path ends at or calls a method of; when it is looked into by
 * key, the field read of each entry too. What lies further in is followed once
 * a row's own evaluation reads it. Each run subscribes afresh, so an object
 * the state no longer holds is let go.
 */
const followChain = (sm, state, { parts, inner }) => sm.trackedValue(() => {
    let value = state;
    for (const part of parts) {
        const next = value === null || value === undefined ? undefined : readField(value, part);
        if (typeof next === 'function') break;
        value = next;
    }
    return { entries: followEntries(sm, value, inner) };
});
// Lists of one component that read the same chain, such as a list in each row
// of another, share its tracked value: component instance -> chain key -> value.
// The last list to let go of one disposes it.
const sharedChains = new WeakMap();
const holdChain = (sm, instance, chain) => {
    let shared = sharedChains.get(instance);
    if (!shared) sharedChains.set(instance, shared = new Map());
    let inside = shared.get(chain.key);
    if (!inside) {
        shared.set(chain.key, inside = followChain(sm, chain.state || instance.state, chain));
        inside.holders = 0;
    }
    inside.holders++;
    return inside;
};
const releaseChain = (instance, key, inside) => {
    if (--inside.holders) return;
    inside.dispose();
    sharedChains.get(instance).delete(key);
};
const readField = (object, name) => {
    // The row's expression may guard a getter that throws; here it is bare.
    try { return object[name]; } catch (e) { /* what it read is tracked */ }
};
const followEntries = (sm, value, inner) => {
    let entries = 0;
    // Only a reactive object has entries to subscribe to.
    if (!value || typeof value !== 'object' || sm.toRaw(value) === value) return entries;
    for (const key of Object.keys(value)) {
        // Asking for a key subscribes to it without making a proxy of what it
        // holds. The bundler drops a question whose answer is not used.
        if (key in value) entries++;
        if (inner === undefined) continue;
        const entry = readField(value, key);
        // One field, unless it is a method that reads the entry's own entries.
        if (inner && entry && typeof entry === 'object' && typeof readField(entry, inner) !== 'function') continue;
        entries += followEntries(sm, entry);
    }
    return entries;
};

// Shared text directWriter. The target element lives on the graph node
// (node.dwEl, set at stamp time) and the field name is node.key, so this single
// module-level function replaces the per-row closure that _stampDirectText used
// to allocate, eliminating one closure per text binding per row (20k on a
// 10k-row create) and the detached-row reference they pinned on clear. notifyNode
// invokes it as dw(target, node); returning false on a detached el lets
// notifyNode clear the stale writer and fall back to the effect wake.
const SHARED_TEXT_WRITER = (target, node) => {
    const el = node.dwEl;
    if (!el || !el.isConnected) return false;
    __wf_txt(el, __wf_str(target[node.key]));
    return true;
};

// Dev-only members, spread into ListRendererMethods under __DEV__ (absent from
// production files). Nothing in the framework calls these; tests do.
const ListRendererDevMethods = {
    /**
     * Escape HTML special characters to prevent XSS.
     * Retained as a standalone HTML-escape utility (the create path now writes
     * textContent directly and needs no escaping); still covered by tests.
     * @param {*} val - Value to escape
     * @returns {string} Escaped string safe for HTML insertion
     */
    // PERF: Pre-compiled regex and lookup map for single-pass HTML escaping
    _escapeHTMLReplaceRegex: /[&<>"']/g,  // Global for replace()
    _escapeHTMLMap: { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' },

    _escapeHTML(val) {
        if (val == null) return '';
        // PERF: Numbers can't contain &<>"', so skip String() and regex entirely
        if (typeof val === 'number') return '' + val;
        const str = typeof val === 'string' ? val : String(val);
        // PERF: charCodeAt loop beats regex for short strings (no engine startup cost)
        // &=38, "=34, '=39, <=60, >=62
        for (let i = 0, len = str.length; i < len; i++) {
            const c = str.charCodeAt(i);
            if (c === 38 || c === 34 || c === 39 || c === 60 || c === 62) {
                return str.replace(this._escapeHTMLReplaceRegex, c => this._escapeHTMLMap[c]);
            }
        }
        return str;
    },
};

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const ListRendererMethods = {
    ...(__DEV__ ? ListRendererDevMethods : {}),
    ...ListSharedMethods,
    ...TemplateLookupMethods,
    ...ListNestedMethods,
    ...ListItemBindingMethods,
    ...ListExpressionMethods,
    ...ListEventDelegationMethods,
    // SSR list support (fingerprint diff, hydration adoption, one-shot SSR
    // binders). The flag is a compile-time constant, so in the 12 non-SSR
    // variants this spread folds away and rollup drops the whole module.
    ...(__FEATURE_SSR__ ? SSRListMethods : {}),
/**
     * Discovery-time mount driver: mounts every not-yet-initialized list in the
     * given entries via _processList (mountList gate + first render). No batch
     * or update arbitration; a newly discovered list mounts unconditionally, and
     * already-mounted lists no-op via mountList's _mapArrayInitialized exit.
     * @private
     */
    _mountLists(listElements, instance = null) {
        if (!listElements || listElements.length === 0) return;

        for (const entry of this._groupListsByComponent(listElements)) {
            this._mountComponentLists(entry, instance);
        }

        this._setupListEventDelegation(listElements, false, instance);
    },

    /**
     * Async twin of _mountLists for initial page load: Sprint/Jog yielding
     * to keep Total Blocking Time low.
     * @private
     */
    async _mountListsAsync(listElements, scanStart = performance.now()) {
        if (!listElements || listElements.length === 0) return;

        const SPRINT_BUDGET = 20;
        const inSprintPhase = () => performance.now() - scanStart <= SPRINT_BUDGET;

        const componentEntries = Array.from(this._groupListsByComponent(listElements).entries());
        let componentIndex = 0;

        while (componentIndex < componentEntries.length && inSprintPhase()) {
            this._mountComponentLists(componentEntries[componentIndex]);
            componentIndex++;
        }

        // Budget-chunked with cooperative yields (wfYield). Replaced
        // requestIdleCallback: idle priority starves under main-thread
        // contention (418 ms -> 90 ms in the headroom probe; see wfYield in
        // wfUtils). ~8 ms of mounting per chunk, input/paint serviced between.
        if (componentIndex < componentEntries.length) {
            const CHUNK_BUDGET = 8;
            while (componentIndex < componentEntries.length) {
                await wfYield();
                const chunkStart = performance.now();
                while (componentIndex < componentEntries.length && performance.now() - chunkStart < CHUNK_BUDGET) {
                    this._mountComponentLists(componentEntries[componentIndex]);
                    componentIndex++;
                }
            }
        }

        this._setupListEventDelegation(listElements, false, null);
    },

    /**
     * Mount one component's lists. The rendered-component bookkeeping feeds
     * _hasRendered in _render; there is no batch or update arbitration. A
     * discovered list mounts unconditionally.
     * @private
     */
    _mountComponentLists([componentId, componentLists], instance = null) {
        const currentInstance = instance || this.componentInstances.get(componentId);
        if (!currentInstance) return;

        let allInitialized = true;
        for (let i = 0; i < componentLists.length; i++) {
            const el = componentLists[i].element;
            if (!el?._mapArrayInitialized || el._forceTemplateRerender) {
                allInitialized = false;
                break;
            }
        }
        if (allInitialized) return;

        this._actuallyRenderedComponents = this._actuallyRenderedComponents || new Set();
        this._actuallyRenderedComponents.add(componentId);
        if (this._componentsToUpdate) {
            this._componentsToUpdate.add(componentId);
        }

        for (const list of componentLists) {
            try {
                this._processList(list, currentInstance, false);
            } catch (error) {
                this._handleError(`Error updating list: ${list.path}`, error, currentInstance);
            }
        }
    },

    /**
     * Helper for event delegation setup (shared by sync and async versions)
     * @private
     */
    _setupListEventDelegation(listElements, restrictToChangedComponents, instance) {
        const bcc = this._batchChangedComponents;
        const listsToProcess = (restrictToChangedComponents && bcc) ?
            listElements.filter(list => list && bcc.has(list.componentId)) :
            listElements;

        for (const list of listsToProcess) {
            if (!list) continue;

            const { element, componentId, path } = list;
            const currentInstance = instance || this.componentInstances.get(componentId);
            if (!currentInstance || !element) continue;

            // PERF: Delegation is attached once per list element and stays valid for
            // its lifetime; nested lists wire their own delegation when created
            // (ListNestedManager._processNestedListsForItem). Once this element's
            // delegation exists there is nothing left to do; skip the body. Without
            // this guard, every update/frame ran element.querySelectorAll('[data-list]')
            // over every row to re-discover nested lists, a full DOM walk that found
            // nothing on flat lists (visible as querySelectorAll [data-list] in profiles).
            if (this._hasElementDelegation(element)) continue;

            this._ensureListEventDelegation(element, currentInstance, path);

            // First-time setup only: discover nested lists present now and wire their
            // delegation. Lists created later are handled by _processNestedListsForItem.
            const nestedLists = element.querySelectorAll(this._attrSelector('list'));
            for (let i = 0; i < nestedLists.length; i++) {
                const nestedList = nestedLists[i];
                if (nestedList !== element && nestedList._listContext) {
                    this._ensureListEventDelegation(nestedList, currentInstance, this._getAttr(nestedList, 'list'));
                }
            }
        }
    },
    /**
     * Process a list with enhanced optimizations
     * @param {Object} list - The list configuration object
     * @param {Object} instance - The component instance
     * @param {boolean} forceUpdate - Whether to force a full update
     * @returns {void}
     * @private
     */


    /**
     * Resolve a top-level list's source array for the render diff without the
     * list context's resolveData cache: external(…) through the external fn,
     * everything else (state path / computed: / bare computed) through getValue.
     * Returns a fresh copy (matching resolveData's snapshot semantics) so
     * element._previousData stays a frozen snapshot for change detection.
     * @private
     */
    _resolveListSourceData(path, instance) {
        const sm = instance && instance.stateManager;
        if (!sm) return [];
        const normalizedPath = (path.includes('$') && this._normalizeStoreShorthands)
            ? this._normalizeStoreShorthands(path) : this._listPathBare(path);
        const result = normalizedPath.includes('external(')
            ? this._evaluateExternalListPath(normalizedPath, instance)
            : sm.getValue(normalizedPath);
        return Array.isArray(result) ? [...result] : [];
    },
    // Bootstrap gate for a single data-list element: mapArray early-exit,
    // template-child/ownership skip, then resolve-or-create the list context.
    // Extracted from _processList so every list-discovery path can converge on
    // one mount entry. Returns the context, or a falsy value when this caller
    // should not (re)mount the list.
    mountList(element, path, instance) {
        // === MAPARRAY EARLY EXIT ===
        // If this list is already initialized with mapArray, skip all processing.
        // mapArray handles all updates internally via its Effects system.
        // This prevents fingerprint changes from triggering redundant _renderList calls.
        // EXCEPTION: If _forceTemplateRerender is set (from rescanItemTemplates), we need to
        // continue to _renderList to handle template changes.
        if (element._mapArrayInitialized && !element._forceTemplateRerender) {
            // mapArray is handling this list - no need to process
            return;
        }

        // A list in a data-render section that starts hidden: list entries are
        // mounted early in the scan, before the component's conditional pass
        // removes the section, and mounting would render rows nobody sees and,
        // for a $query path, activate the query. Insertion mounts the section's
        // clone instead.
        if (instance.element) {
            if (element.isConnected) {
                if (this._insideHiddenRender && this._insideHiddenRender(element, instance.element, instance)) return;
            } else {
                // Already removed by data-render (the removal marks the
                // subtree root); a list detached by hand carries no mark.
                for (let cur = element; cur; cur = cur.parentElement) {
                    if (cur._wfRenderHidden) return;
                }
            }
        }

        // Check if this list is a template-defined child list
        let isTemplateChild = false;
        if (this._listRelationships) {
            for (const childPaths of this._listRelationships.values()) {
                if (childPaths && childPaths.has(path)) { isTemplateChild = true; break; }
            }
        }

        // CRITICAL FIX: Lists inside components should NOT be treated as template children
        // that will be "handled during parent rendering". The component owns its lists.
        // Check if this list's owning component is the instance we're processing.
        // If the list element is inside the component's root element, the component owns it.
        const listIsOwnedByComponent = instance.element && instance.element.contains(element);

        // If this is a template-defined child list and not within a list item,
        // skip separate processing since it will be handled during parent rendering
        // BUT: if the list is owned by the current component, the component must render it
        if (isTemplateChild && !this._findListItemAncestor(element) && !listIsOwnedByComponent) {
            return;
        }

        // Get or create context as needed
        let context = null;

        // Check if element has context attached directly
        if (element._listContext) {
            context = element._listContext;

            // Ensure this context is also registered with the component instance
            if (!instance._listContexts) {
                instance._listContexts = new Map();
            }

            // Only register if it's not already registered
            const registeredCtx = instance._listContexts.get(path);
            if (!registeredCtx) {
                instance._listContexts.set(path, context);
            } else if (registeredCtx !== context && !context.parent && !registeredCtx.parent) {
                // A second top-level list over the path rides along as a peer
                // of the registered one (see below); re-processing puts it
                // back if it was dropped while its element was detached.
                const peers = registeredCtx._wfPeers || (registeredCtx._wfPeers = []);
                if (peers.indexOf(context) === -1) peers.push(context);
            }
        }
        // Check if this is a nested list in a rendered item
        else {
            const listItem = this._findListItemAncestor(element);
            if (listItem) {

            // GUARD: Check if there's an uninitialized component between this
            // list element and the list item ancestor. If so, this list belongs
            // to that child component and should NOT be treated as a nested list.
            // The child component will process it during its own initialization.
            // (The component has data-component but not yet data-component-id
            // because _findListItemAncestor only stops at initialized boundaries.)
            let insideChildComponent = false;
            let cur = element.parentElement;
            while (cur) {
                if (this._hasAttr(cur, 'component')) {
                    insideChildComponent = true;
                    break;
                }
                if (cur === listItem) break;
                cur = cur.parentElement;
            }

            if (insideChildComponent) {
                // This list belongs to the child component; skip processing
                // entirely. The child component will handle it during its own
                // initialization via _processList with the correct instance.
                return;
            }

            // Find the DIRECT parent list, not just any ancestor list
            // Critical for nested structures
            const parentListElement = listItem.parentElement ?
                this._findDirectParentList(listItem.parentElement) : null;

            if (parentListElement && parentListElement._listContext) {
                const parentContext = parentListElement._listContext;
                const itemIndex = listItem._listIndex;

                if (!isNaN(itemIndex)) {
                    // Create child context using the correct parent index
                    context = parentContext.createChildContext(itemIndex, path);

                    // Store bidirectional references for easier access
                    if (context) {
                        context.element = element;
                        element._listContext = context;

                        // Store explicit parent reference on list item
                        listItem._parentContext = parentContext;
                        listItem._itemIndex = itemIndex;
                    }
                }
            }
            }
        }
        // Otherwise check component's contexts or create a new one
        if (!context) {
            // Another live list over the same path in this component keeps
            // the registered context; this list gets its own (unregistered)
            // one, so each context's element is its own list.
            const registered = instance._listContexts && instance._listContexts.get(path);
            const prevEl = registered && registered.element;
            // "Another live list": a different connected element that still
            // holds the registered context. Not judged by render state, so a
            // list whose mount is deferred (chunked mounting) or that was
            // adopted from server-rendered rows counts too.
            const separate = !!(prevEl && prevEl !== element && prevEl.isConnected
                && prevEl._listContext === registered);
            if (registered && !separate) {
                context = registered;

                // Update element reference if needed
                if (context.element !== element) {
                    context.element = element;
                    element._listContext = context;
                }
            } else {
                // Get data from component state
                let data;

                // Normalize $store.path shorthand to external() before processing
                const normalizedPath = path.includes('$') && this._normalizeStoreShorthands
                    ? this._normalizeStoreShorthands(path)
                    : this._listPathBare(path);

                // A computed by name, with or without the computed: prefix
                const computedName = instance.stateManager.computed && instance.stateManager.computed[normalizedPath]
                    ? normalizedPath : null;

                if (computedName) {
                    // The tracking context names the computed, so an
                    // external() miss inside it registers against it.
                    const previousTrackingContext = this._computedTrackingContext;
                    // V8 OPT: Canonical shape; all fields always present
                    this._computedTrackingContext = {
                        componentId: instance.id,
                        computedName: computedName,
                        stateManager: instance.stateManager || null,
                        isItemLevelComputed: false,
                        itemIndex: -1
                    };
                    try {
                        data = instance.stateManager.evaluateComputed(computedName);
                    } finally {
                        this._computedTrackingContext = previousTrackingContext;
                    }
                } else if (normalizedPath.includes('external(')) {
                    // Handle external() expressions for store data
                    data = this._evaluateExternalListPath(normalizedPath, instance);
                } else {
                    data = instance.stateManager.getValue(normalizedPath);
                }

                // Create new context
                context = this._createListContext(path, data, instance, null, undefined, !separate);

                // Set bidirectional references
                if (context) {
                    context.element = element;
                    element._listContext = context;
                    // The path's registry entry stays with the first list;
                    // this one rides along as its peer, so a state change on
                    // the path reaches both (_handleListStateChange).
                    if (separate) {
                        const peers = (registered._wfPeers || []).filter(p => p.element && p.element.isConnected);
                        peers.push(context);
                        registered._wfPeers = peers;
                    }
                }
            }
        }

        if (!context) {
            if (__DEV__) console.warn(`Could not determine context for list: ${path}`);
            return null;
        }

        return context;
    },

    _processList(list, instance, forceUpdate = false) {
        const {element, path} = list;

        const context = this.mountList(element, path, instance);
        if (!context) {
            return;
        }

        // Resolve the diff source. Top-level lists (the only kind that reaches
        // here; nested lists render via the parent's mapArray) read live through
        // getValue / the external fn, snapshot-copied like resolveData did. A
        // nested context here would need parent-proxy resolution, so fall back to
        // resolveData defensively (not observed in practice).
        const data = (context.parent && context.parent.type === 'list')
            ? context.resolveData()
            : this._resolveListSourceData(path, instance);

        // SSR builds: adopted/hydrated lists are not mapArray-backed, so a
        // fingerprint/sparse diff arbitrates their re-renders. Lives in
        // ssr-list.js (module dropped from the 12 non-SSR variants); returns
        // true when the update was handled or no render is needed.
        if (__FEATURE_SSR__) {
            if (this._ssrListDiff(element, path, instance, context, data, forceUpdate)) {
                return;
            }
        }

        // Non-SSR: this tail is only reached for a first mount (mapArray not
        // yet initialized) or a forced template rerender; mounted lists
        // return at the MAPARRAY EARLY EXIT above and update through their
        // own effects. Both cases must render; nothing to arbitrate.
        this._renderList(element, data, context, instance);
    },

    /**
     * Evaluate an external() expression for list data
     * Handles expressions like "external('cart', 'items')" to fetch store data
     * @param {string} path - The external() expression
     * @param {Object} instance - Component instance
     * @returns {Array} The resolved array data
     */
    _evaluateExternalListPath(path, instance) {
        try {
            // Build external function for expression evaluation
            const externalFn = this._getExternalFn(instance);

            // Evaluate the expression with the external function available
            const result = this.evaluateExpression(path, instance.state, {
                cacheKey: 'externalList',
                additionalContext: { external: externalFn }
            });

            return Array.isArray(result) ? result : [];
        } catch (error) {
            if (__DEV__) console.warn(`Error evaluating external list path "${path}":`, error);
            return [];
        }
    },

    /**
     * Batch cleanup for list items including nested component destruction
     * Used by _removeExcessElements for partial list cleanup
     * Context cleanup is deferred to requestIdleCallback
     * Does NOT remove items from DOM - caller handles that
     * @param {HTMLElement[]} items - Array of list item elements to clean up
     * @param {boolean} [hasNestedComponents] - the list's template has a component
     *   (on the row element or inside it)
     * @private
     */
    _batchCleanupListItemsWithNestedComponents(items, hasNestedComponents) {
        if (!items || items.length === 0) return;

        // Skip if no context system
        const hasCustomDirectives = this._customDirectives && this._customDirectives.size > 0;

        // PERF: Fast path for simple lists - check if ITEM cleanup is needed
        // For large lists without custom directives or item-level contexts,
        // we can skip the expensive querySelectorAll('*') on every item
        //
        // Key insight: List items with only data-bind and data-bind-class use direct
        // DOM manipulation and don't create contexts in the registry.
        // Only data-model, data-show, data-if, data-render create contexts.
        //
        // Check the first item to see if items have contexts THAT NEED CLEANUP
        // Key insight: Binding contexts (type=binding) don't need explicit cleanup -
        // they're in a WeakMap and will be GC'd when elements are removed from DOM.
        // Only model/show/render/conditional contexts need explicit cleanup.
        // Per-item bindings/conditionals are no longer registry-tracked contexts
        // (per-item effects + element-local records paint them, and they GC with
        // the removed element), so list items never carry contexts needing an
        // explicit registry sweep here.
        const itemsHaveContextsNeedingCleanup = false;

        // Quick check: if no directives and no contexts needing cleanup, skip expensive element collection
        // Binding contexts don't need cleanup - they're in WeakMap and auto-GC when elements are removed
        if (!hasCustomDirectives && !itemsHaveContextsNeedingCleanup) {
            // NOTE: per-item effect disposal is NOT done here; the mapArray
            // reconciler already disposed every removed row's effect (via
            // _disposeRow) before calling onBulkRemove (this function's only
            // caller). Nulling the elements' expandos is also unnecessary since
            // they are about to be GC'd with the removed DOM.

            // PERF: Skip _listContext cleanup - elements are being removed from DOM anyway
            // The _listContext property will be GC'd when the element is orphaned.
            // The context object itself is stored in instance._listContexts by path, not by element.

            // PERF: Only check for nested components if template actually has them
            const parent = items[0]?.parentElement;
            if (parent && hasNestedComponents && this.componentInstances.size > 1) {
                // Single query for all nested components in parent
                const nestedComponents = parent.querySelectorAll('[data-component-id]');
                if (nestedComponents.length > 0) {
                    // Build Set of items for O(1) containment check
                    const itemSet = new Set(items);
                    for (const componentEl of nestedComponents) {
                        // Check if this component is one of our items or inside one
                        let el = componentEl;
                        while (el && el !== parent) {
                            if (itemSet.has(el)) {
                                const componentId = componentEl.dataset.componentId;
                                if (componentId) {
                                    this._destroyComponentQuiet(componentId);
                                }
                                break;
                            }
                            el = el.parentElement;
                        }
                    }
                }
            }
            return;
        }

        // Collect ALL elements from all items into one set for efficient lookup
        // PERF: Use cached _bindingElements when available (from innerHTML fast path)
        // This avoids 9000+ querySelectorAll('*') calls during Replace operations
        const allElements = new Set();
        for (const item of items) {
            allElements.add(item);

            // Rows with compiled metadata carry (or build on first need) their
            // binding-element array; only attribute-based rows take the full walk.
            const bound = this._rowElements(item);
            if (bound && bound.length > 0) {
                for (const el of bound) {
                    allElements.add(el);
                }
            } else {
                // Fallback: querySelectorAll (slow path)
                const descendants = item.querySelectorAll('*');
                for (const el of descendants) {
                    allElements.add(el);
                }
            }
        }

        // Clean up custom directives on every element of each row: a directive
        // can sit on an element with no binding, which _rowElements leaves out.
        // Rows run their directives as the list's component, which tracks each
        // such element (_directiveEls), so only those are visited: a row with
        // none costs nothing. Without that component, every row is walked.
        // Must be synchronous as directives may have cleanup side effects
        if (hasCustomDirectives) {
            const list = items[0].parentElement;
            const ownerEl = list && this._getComponentElement(list);
            const owner = ownerEl && this.componentInstances.get(ownerEl.dataset.componentId);
            if (owner) {
                if (owner._directiveEls && owner._directiveEls.size) {
                    const removed = new Set(items);
                    for (const el of [...owner._directiveEls]) {
                        for (let up = el; up && up !== list; up = up.parentElement) {
                            if (removed.has(up)) {
                                this._cleanupCustomDirectives(el);
                                break;
                            }
                        }
                    }
                }
            } else {
                for (const item of items) {
                    this._cleanupCustomDirectivesInSubtree(item);
                }
            }
        }

        // PERF: Skip _listContext cleanup - elements are being removed from DOM anyway
        // GC will handle orphaned references when elements are collected


        // PERF: Destroy nested components using already-collected allElements (single pass)
        // This avoids N querySelectorAll calls in _destroyNestedComponentsInItem
        for (const el of allElements) {
            if (el.dataset?.componentId) {
                this._destroyComponentQuiet(el.dataset.componentId);
            }
        }

    },
    /**
     * Take a mounted list's container back after another library changed its
     * children: a morph (Livewire, Turbo, idiomorph, LiveView, Datastar,
     * Blazor) lays the server's markup over the rendered rows, template
     * included, so the rows the renderer holds are gone or out of place. The
     * renderer is disposed and the list mounted again. A query list in a
     * server-rendered component adopts the rows now in the container as a new
     * server render and keeps them as the same nodes, as at first load; any
     * other list goes back to its template and renders from state. The rows it
     * discards, and those the morph already took out, leave with their
     * components and nested lists, as a clear's rows do.
     * @param {HTMLElement} el - The list container
     * @param {Element[]} [gone] - Rows the morph removed from the container
     * @private
     */
    _retakeList(el, gone) {
        const host = el.isConnected ? this._getComponentElement(el) : null;
        const instance = host && this.componentInstances.get(host.dataset.componentId);
        // Disposing a list takes only its rows' effects.
        const release = (rows) => {
            for (const row of rows) {
                const ids = [];
                if (row.dataset && row.dataset.componentId) ids.push(row.dataset.componentId);
                row.querySelectorAll('[data-component-id]').forEach((n) => ids.push(n.dataset.componentId));
                for (const id of ids) this._destroyComponentQuiet(id);
                this._disposeNestedListsInItem(row, instance);
            }
        };
        // Even a nested list that left with an outer list's rows lets go of
        // the rows the morph took out of it.
        if (gone) release(gone);
        if (!el.isConnected || !el._listContext) return;
        const path = this._getAttr(el, 'list');
        if (!instance || !path) return;
        if (el._disposeMapArray) {
            try { el._disposeMapArray(); } catch (e) { /* already gone */ }
            el._disposeMapArray = null;
        }
        el._mapArrayInitialized = false;
        el._initialRenderDone = false;
        el._lastDataFingerprint = undefined;
        el._ssrAdoptedByKey = undefined;
        let templates = [...el.querySelectorAll(':scope > template')];
        if (__FEATURE_QUERY__ && __FEATURE_SSR__ && el._wfQueryBound && templates.length > 0
            && el.closest(this._attrSelector('ssr', 'true'))) {
            const controller = this._queryControllers && this._queryControllers.get(this._getAttr(el, 'query'));
            if (controller) this._queryAdoptSSRContent(controller, el, true, instance, true);
            // The adopted rows reached the store, and the list mounted again
            // from them, taking the rows over by key.
            if (el._mapArrayInitialized) return;
        }
        if (!el._ssrAdoptedByKey) {
            release([...el.children].filter((child) => child.tagName !== 'TEMPLATE'));
            if (templates.length === 0) {
                const one = storedTemplateCache.get(el);
                templates = one ? [one] : (storedTemplatesCache.get(el) || []);
            }
            el.replaceChildren(...templates);
        }
        // The templates the renderer puts back are its own, not another
        // library's change.
        el._wfOwnTemplates = templates;
        // Mounted and rendered from its data directly: a list adopted from
        // server rows was diffed against them (_ssrListDiff), and those rows
        // are gone; from here it is a rendered list like any other.
        const context = this.mountList(el, path, instance);
        if (context) this._renderList(el, this._resolveListSourceData(path, instance), context, instance);
    },
    /**
     * Main list rendering orchestrator - initializes mapArray for reactive list rendering.
     *
     * This function is the core entry point for all list rendering operations.
     * Uses SolidJS-inspired mapArray for efficient keyed reconciliation with Effects.
     *
     * **Features:**
     * - SSR Hydration: Adopts server-rendered content without re-rendering
     * - Keyed diffing: Efficient DOM updates based on item keys
     * - Bulk operations: Optimized onCreate, onRemove, onBulkRemove callbacks
     * - Nested list support: Proper handling of hierarchical list structures
     *
     * @param {HTMLElement} element - Container element with data-list attribute
     * @param {Array} data - Array of items to render
     * @param {Object} context - Binding context with path and component info
     * @param {Object} instance - Component instance owning this list
     *
     * @see _renderListWithMapArray - mapArray initialization and configuration
     */
    _renderList(element, data, context, instance) {
        // CRITICAL: Update context.data to reference the new data array
        // This ensures nested list operations can access the correct parent data
        if (context && Array.isArray(data)) {
            context.data = data;
        }

        // === MAPARRAY RENDERING ===
        // Check for forced template rerender BEFORE mapArray routing
        // This handles dynamic template registration (rescanItemTemplates)
        if (element._forceTemplateRerender && element._mapArrayInitialized) {
            // Need to dispose mapArray and re-create with new template
            if (element._disposeMapArray) {
                element._disposeMapArray();
            }
            element._mapArrayInitialized = false;
            // Clear template cache to pick up new template
            const listPath = context?.path || this._getAttr(element, 'list');
            const cacheKey = this._listTemplateKey(element, instance, listPath, context);
            const legacyKey = cacheKey === (instance?.name ? `${instance.name}:${listPath}` : listPath) ? listPath : cacheKey;
            this._templateCache.extracted.delete(cacheKey);
            this._templateCache.extracted.delete(legacyKey);
            this._templateCache.compiled.delete(cacheKey);
            this._templateCache.compiled.delete(legacyKey);
            if (this._templateCache.templateNames) {
                this._templateCache.templateNames.delete(cacheKey);
                this._templateCache.templateNames.delete(legacyKey);
            }
            // Clear existing items to force full re-render, their components
            // and nested lists with them, as a clear's rows.
            const oldRows = [...element.children].filter((child) => child.tagName !== 'TEMPLATE');
            if (oldRows.length > 0) {
                this._batchCleanupListItemsWithNestedComponents(oldRows, true);
                for (const row of oldRows) this._disposeNestedListsInItem(row, instance);
            }
            // Restore stored template(s) so _renderListWithMapArray can re-extract
            element.innerHTML = '';
            const own = element._wfOwnTemplates = [];
            const storedTemplate = storedTemplateCache.get(element);
            if (storedTemplate) {
                element.appendChild(storedTemplate);
                own.push(storedTemplate);
                storedTemplateCache.delete(element);
            }
            // Restore polymorphic templates
            const storedTemplates = storedTemplatesCache.get(element);
            if (storedTemplates) {
                for (const t of storedTemplates) { element.appendChild(t); own.push(t); }
                storedTemplatesCache.delete(element);
            }
            delete element._forceTemplateRerender;
        }

        if (!element._mapArrayInitialized) {
            // WF-237 / WF-516 (dev): a row binding that calls an item-level
            // computed, or names a method.
            if (__DEV__ && instance) warnItemComputedCalls(element, instance, data);
            // Initialize mapArray rendering
            // Once initialized, mapArray handles all updates automatically via Effects
            this._renderListWithMapArray(element, data, context, instance);
            return;
        }

        // mapArray already initialized - it handles updates via Effects
        // Just update _previousData for compatibility with other code paths
        element._previousData = data;
        element._previousDataLength = data.length;
    },
    // NOTE: Context-mode rendering code was removed - mapArray is the only list rendering path.

    /**
     * The template cache key for a list element, computed once per element
     * (before its template is extracted) and kept on it.
     *
     * - A top-level list: `component:path` plus a hash of its own template
     *   markup (listTemplateId). The key follows the CONTENT, so two lists
     *   over one path with different templates never share an entry, lists
     *   with the same template share one compile, and nothing depends on
     *   render order, document order, or the element being a clone (the hash
     *   is also kept in a data-wftpl attribute, which a clone taken after
     *   the template was extracted still carries).
     * - A nested list (its context has a parent list): `parentKey>path|id`,
     *   matching _processNestedTemplates, where id is the nested list's own
     *   template id. Every row's copy reads the same id from its attribute,
     *   so the rows share one template; two nested lists over one path in a
     *   row, and a nested path named like a top-level list, stay apart.
     * - A nested list whose parent key is unknown: `nested:component:path|id`,
     *   the fallback _processNestedTemplates also registers.
     * @private
     */
    _listTemplateKey(element, instance, listPath, context = null) {
        const name = instance?.name;
        const base = name ? `${name}:${listPath}` : listPath;
        if (!element) return base;
        const own = element._wfTplKey;
        if (own !== undefined) return own;
        let key;
        const parentCtx = context && context.parent;
        if (parentCtx) {
            const pk = parentCtx.element && parentCtx.element._wfTplKey;
            // The nested list's own template id. Its data-wftpl attribute was
            // written on the parent template's copy of this element
            // (_processNestedTemplates, or the init pass), so every row reads
            // it back without hashing; an element that still carries its own
            // template and no attribute is hashed.
            const kept = element.getAttribute('data-wftpl');
            const nid = kept ? '|' + kept : listTemplateId(element);
            key = pk ? `${pk}>${listPath}${nid}` : `nested:${base}${nid}`;
        } else {
            key = base + listTemplateId(element);
        }
        element._wfTplKey = key;
        return key;
    },

    /**
     * MAPARRAY RENDERING
     * ==================
     * Primary list rendering using the mapArray primitive from ReactiveStateManager.
     * Uses SolidJS-inspired approach:
     * - ONE structural Effect watches the array through its length
     * - Keyed diffing for minimal DOM operations (add/remove/reorder)
     * - Per-item Effects for property change reactivity
     *
     * @param {HTMLElement} element - List container element
     * @param {Array} data - Array data to render
     * @param {Object} context - List context
     * @param {Object} instance - Component instance
     * @private
     */
    _renderListWithMapArray(element, data, context, instance) {
        const self = this;
        // Get stateManager for mapArray primitive
        const sm = instance?.stateManager;
        if (!sm || !sm.mapArray) {
            if (__DEV__) console.error('[WildflowerJS] stateManager.mapArray not available - list rendering requires a component with stateManager');
            return;
        }
        // A static dispatcher reused by this mount: renew the liveness tag its
        // last dispose released (see wrappedDispose), so its stamps count as a
        // live list again.
        const _reused = element._wfListSinkDispatcher;
        if (_reused && !_reused.computedRows && _reused.tag && _reused.tag.disposed && sm.listTag) {
            _reused.tag = sm.listTag(element);
            // A NEW sink function for the new life: stamps the previous
            // mount left on items (possibly items this list no longer
            // renders) keep the old function and its released tag, so they
            // stay dead instead of coming back with the renewed one.
            const impl = _reused._sinkImpl || (_reused._sinkImpl = _reused.sink);
            _reused.sink = (rawItem, key) => impl(rawItem, key);
            _reused.sink._wfList = _reused.tag;
        }

        // The template key, taken before anything touches the template and
        // before the SSR path returns, so a hydrated list (and the nested
        // lists that derive their key from it) is keyed too.
        const listPath = context?.path || this._getAttr(element, 'list');
        const componentName = instance?.name;
        const cacheKey = this._listTemplateKey(element, instance, listPath, context);

        // === SSR HYDRATION CHECK ===
        // If element is in SSR protected phase, adopt existing DOM items instead of creating new ones
        if (__FEATURE_SSR__) {
            // NOTE: We only check element._ssrPhase (not ssrComponent._ssrPhase) because the component's
            // phase transitions to 'activated' via setTimeout(0) before scan() runs, but list elements
            // remain protected until explicitly activated
            const ssrComponent = element.closest(this._attrSelector('ssr', 'true'));
            if (ssrComponent && element._ssrPhase === 'protected') {
                // SSR mode: Hydrate existing items without clearing DOM
                if (this._trySSRHydrationForMapArray(element, data, context, instance, sm)) {
                    return; // SSR handled
                }
            }

            // Framework fully owns this list from here on; clear any SSR phase
            // (the sweep below removes already-hydrated SSR rows before
            // mapArray initialization creates framework-rendered ones).
            if (element._ssrPhase) element._ssrPhase = null;
        }


        // Get template from cache
        // Entries cached under the bare path are a fallback for the plain
        // `component:path` key only (a list with no template of its own); a
        // content-keyed or nested key never reads another list's entry.
        const legacyKey = cacheKey === (componentName ? `${componentName}:${listPath}` : listPath) ? listPath : cacheKey;

        let cachedContent = this._templateCache.extracted.get(cacheKey) ||
                            this._templateCache.extracted.get(legacyKey);

        // Fallback: Check _templateCache.lists for nested templates cached by _processNestedTemplates
        if (!cachedContent) {
            const listsCache = this._templateCache.lists.get(cacheKey) ||
                               this._templateCache.lists.get(legacyKey);
            if (listsCache) {
                // Extract and cache the content from the lists cache
                const extractedContent = this._extractTemplateContent(listsCache);
                this._templateCache.extracted.set(cacheKey || listPath, extractedContent);
                cachedContent = extractedContent;

                // Also compile if needed
                if (!this._templateCache.compiled.has(cacheKey || listPath)) {
                    // Pass isConfigurableTemplate: true if this is a configurable template
                    // This disables innerHTML optimization which strips data-action attributes
                    const compileOptions = element._usedTemplateName ? { isConfigurableTemplate: true } : {};
                    const compiledMetadata = this._compileTemplate(listsCache, cacheKey || listPath, compileOptions);
                    if (compiledMetadata) {
                        this._templateCache.compiled.set(cacheKey || listPath, compiledMetadata);
                    }
                }
            }
        }

        if (!cachedContent) {
            // No template cached, need to extract it first
            // CRITICAL: Pass instance to enable configurable template (data-use-template) lookup
            // Without instance, _findTemplate cannot traverse the component hierarchy
            const template = this._findTemplate(element, instance);
            if (template) {
                // === CRITICAL: Process nested templates to register relationships ===
                // This enables _processNestedListsForItem to find and render nested lists
                this._processNestedTemplates(template, listPath, componentName, instance, cacheKey);

                // Extract template content and cache it
                // Use cacheKey (includes componentName) for proper isolation between components
                const extractedContent = this._extractTemplateContent(template);
                this._templateCache.extracted.set(cacheKey, extractedContent);
                cachedContent = extractedContent;

                // Cache the used template name for SSR marker support
                // This ensures the name is available even when using cached templates
                if (element._usedTemplateName) {
                    if (!this._templateCache.templateNames) {
                        this._templateCache.templateNames = new Map();
                    }
                    this._templateCache.templateNames.set(cacheKey, element._usedTemplateName);
                }

                // Also compile template metadata if needed
                if (!this._templateCache.compiled.has(cacheKey)) {
                    // Pass isConfigurableTemplate: true if this is a configurable template
                    // This disables innerHTML optimization which strips data-action attributes
                    const compileOptions = element._usedTemplateName ? { isConfigurableTemplate: true } : {};
                    const compiledMetadata = this._compileTemplate(template, cacheKey, compileOptions);
                    if (compiledMetadata) {
                        this._templateCache.compiled.set(cacheKey, compiledMetadata);
                    }
                }
            }
        }

        // Restore _usedTemplateName from cache if available (for SSR marker support)
        // This ensures the name is set even when using cached templates with new DOM elements
        if (!element._usedTemplateName && this._templateCache.templateNames) {
            const cachedTemplateName = this._templateCache.templateNames.get(cacheKey) ||
                                       this._templateCache.templateNames.get(legacyKey);
            if (cachedTemplateName) {
                element._usedTemplateName = cachedTemplateName;
            }
        }

        // Use the cached content we already have (or re-fetch if needed)
        let templateContent = cachedContent ||
                                this._templateCache.extracted.get(cacheKey) ||
                                this._templateCache.extracted.get(legacyKey);

        // Get compiled metadata for class bindings
        let compiledMetadata = this._templateCache.compiled.get(cacheKey) ||
                                 this._templateCache.compiled.get(legacyKey);

        // === POLYMORPHIC TEMPLATES (data-template-key) ===
        // When data-template-key is present, index all <template data-type="X"> children
        // and select the correct template per item based on item[templateKeyProp].
        const templateKeyProp = this._getAttr(element, 'template-key');
        let templatesByType = null;
        let defaultPolyTemplate = null;
        let compiledMetaByType = null;
        const isPolymorphic = !!templateKeyProp;

        if (isPolymorphic) {
            templatesByType = new Map();
            compiledMetaByType = new Map();

            // Find ALL <template> children in the list element
            const allTemplates = element.querySelectorAll(':scope > template');
            for (const tmpl of allTemplates) {
                const typeValue = this._getAttr(tmpl, 'type');
                const extractedContent = this._extractTemplateContent(tmpl);

                // Process nested templates for each variant
                this._processNestedTemplates(tmpl, listPath, componentName, instance, cacheKey);

                // Compile metadata for this template variant
                const variantMeta = this._compileTemplate(tmpl, `${cacheKey}:poly:${typeValue || '__default__'}`);

                if (typeValue) {
                    templatesByType.set(typeValue, extractedContent);
                    if (variantMeta) compiledMetaByType.set(typeValue, variantMeta);
                } else {
                    // Untyped template = default/fallback
                    defaultPolyTemplate = extractedContent;
                    if (variantMeta) compiledMetaByType.set('__default__', variantMeta);
                }
            }

            // Store on element for force-re-render edge case
            element._templatesByType = templatesByType;
            element._defaultPolyTemplate = defaultPolyTemplate;
            element._compiledMetaByType = compiledMetaByType;
            element._templateKeyProp = templateKeyProp;

            // Use the default template (or the first typed one) as the base templateContent/compiledMetadata
            // This ensures the "no template found" check below passes
            if (defaultPolyTemplate) {
                templateContent = defaultPolyTemplate;
                compiledMetadata = compiledMetaByType.get('__default__') || null;
            } else if (templatesByType.size > 0) {
                const firstEntry = templatesByType.entries().next().value;
                templateContent = firstEntry[1];
                compiledMetadata = compiledMetaByType.get(firstEntry[0]) || null;
            }
        }

        if (!templateContent) {
            // A3/A4 (DX diagnostics sweep): classify WHY there is no template —
            // this sits after ALL resolution sources (inline child, named
            // reference, inherited), so it cannot fire on a valid setup. We
            // diagnose only our own resolution failure; templates anywhere
            // HTML-legal are never policed.
            if (__DEV__ && !element._wfNoTemplateWarned) {
                element._wfNoTemplateWarned = true;
                const cname = componentName || (instance && instance.name) || '(unknown)';
                const SVG_NS = 'http://www.w3.org/2000/svg';
                if (element.namespaceURI === SVG_NS || (element.closest && element.closest('svg'))) {
                    wfError(WF_ERRORS.TEMPLATE_NOT_FOUND, {
                        warn: true,
                        context: `Component '${cname}': data-list="${listPath}" is inside an <svg> subtree. The HTML parser strips or inerts <template> elements there before any script runs, so this list has no template and rendered nothing`,
                        suggestion: `For repeated SVG primitives, use a data-pool (its template works inside <svg>), bind a fixed set of elements, or precompute a single <path> 'd' string.`,
                        data: element
                    });
                } else if (Array.from(element.children || []).some(c => c.tagName !== 'TEMPLATE')) {
                    wfError(WF_ERRORS.TEMPLATE_NOT_FOUND, {
                        warn: true,
                        context: `Component '${cname}': data-list="${listPath}" has row markup as direct children, but rows must be wrapped in a <template> child. The list rendered nothing`,
                        suggestion: `<div data-list="${listPath}"><template>...row markup...</template></div>`,
                        data: element
                    });
                } else {
                    wfError(WF_ERRORS.TEMPLATE_NOT_FOUND, {
                        warn: true,
                        context: `Component '${cname}': data-list="${listPath}" resolved no template (searched: inline <template> child, data-use-template reference, inherited templates). The list rendered nothing`,
                        suggestion: `Add an inline <template> child or point data-use-template at a defined template.`,
                        data: element
                    });
                }
            }
            return;
        }

        // Mount-time sweep: a template resolved, so mapArray owns this
        // container from here on, and any element child that is not a
        // <template> predates this mount and cannot be adopted. That covers
        // SSR rows being replaced after activation, and stale copies of a
        // previously rendered list. The stale-copy case comes from
        // data-render, whose toggle re-inserts a cloneNode snapshot of its
        // subtree: a snapshot taken after this list first rendered carries
        // the rendered rows as inert clones with no bindings and no
        // delegation, and leaving them in place doubles every row with a
        // dead duplicate. Only lists under the bulk-create threshold showed
        // the bug, because the bulk path replaces children wholesale while
        // the per-item path appends. Runs after the no-template diagnostics
        // above, which need the stray children as evidence.
        // SSR takeover: rows hydrated by _trySSRHydrationForMapArray are NOT
        // stale — mapFn below reuses them by key, so the sweep must spare
        // them. Anything left in the map after the first pass (keys gone
        // from the data) is removed when that pass completes.
        let ssrAdoptedSweepSkip = null;
        // The takeover's first pass places each row after the row placed
        // before it (onInsert); a server row already there is not moved, since
        // moving a node blurs the focus inside it.
        let ssrPlace = null;
        if (__FEATURE_SSR__ && element._ssrAdoptedByKey && element._ssrAdoptedByKey.size) {
            ssrAdoptedSweepSkip = new Set(element._ssrAdoptedByKey.values());
            if (!isPolymorphic) ssrPlace = { last: null };
        }
        // Whether this list took over server rows: only those can be waiting
        // for a store (_ssrRowMetadata).
        const ssrRows = __FEATURE_SSR__ && ssrPlace !== null;
        // Adopted elements whose keys are gone from the data were not reused
        // by mapFn: remove them (their nested lists with them, as on a client
        // row's removal) and drop the map so later renders never consult it.
        const ssrDropLeftovers = __FEATURE_SSR__ ? () => {
            if (!element._ssrAdoptedByKey) return;
            element._ssrAdoptedByKey.forEach((el) => {
                if (el && el.parentNode === element) {
                    this._disposeNestedListsInItem(el, instance);
                    el.remove();
                }
            });
            element._ssrAdoptedByKey = null;
        } : null;
        // The sweep takes the whitespace around the template too (the
        // markup's indentation). An empty render empties the container, so
        // text left here would be there until the list was once empty and
        // never after, which moves an inline container's first row. ASCII
        // whitespace only, so a &nbsp; stays; a server-rendered container
        // keeps its text, as its rows stay where the server put them.
        for (let child = element.firstChild, next; child; child = next) {
            next = child.nextSibling;
            if (child.nodeType === 1
                ? child.tagName !== 'TEMPLATE' && !(ssrAdoptedSweepSkip && ssrAdoptedSweepSkip.has(child))
                : child.nodeType === 3 && !ssrAdoptedSweepSkip && !/[^ \t\n\r\f]/.test(child.nodeValue)) child.remove();
        }

        // Disable innerHTML fast path when text bindings reference implicit computed properties.
        // The innerHTML path creates simple property accessors (item[path]) that bypass
        // _resolveCompiledBinding's implicit computed detection (step 7).
        let hasImplicitComputedBindings = false;
        if (compiledMetadata?.innerHTMLParts && instance?.stateManager?.computed) {
            const computed = instance.stateManager.computed;
            hasImplicitComputedBindings = compiledMetadata.bindings.some(b =>
                !b.isComputed && b.path && b.path in computed
            );
        }

        const isDocumentFragment = templateContent.nodeType === Node.DOCUMENT_FRAGMENT_NODE;

        // Get SSR template marker if using configurable templates
        const usedTemplateName = element._usedTemplateName;

        // PERF: Pre-compute template characteristics ONCE before the loop
        // This mirrors the optimization pattern from the old context path (lines 2117-2122)
        // Avoids N function calls and DOM queries for N items
        // For polymorphic lists, OR-union across all template types
        let hasNestedComponents = compiledMetadata?.hasNestedComponents ?? false;
        const childListPaths = this._listRelationships?.get(context?.path);
        let hasChildLists = childListPaths && childListPaths.size > 0;
        let hasPortals = compiledMetadata?.hasPortals ?? false;
        let hasConditionals = (compiledMetadata?.shows?.length > 0) || (compiledMetadata?.renders?.length > 0);

        if (isPolymorphic && compiledMetaByType) {
            for (const meta of compiledMetaByType.values()) {
                if (meta.hasNestedComponents) hasNestedComponents = true;
                if (meta.hasPortals) hasPortals = true;
                if ((meta.shows?.length > 0) || (meta.renders?.length > 0)) hasConditionals = true;
            }
        }

        // Get key property
        const keyProp = this._getAttr(element, 'key') || 'id';

        // Track item elements for cleanup
        const itemElements = new Map();

        // Remove <template> from DOM after extraction; it's no longer needed.
        // Template content is already cached; keeping it in children causes off-by-one
        // errors in child indexing (append, moves, element.children.length).
        // Store reference on element for force-re-render edge case.
        if (isPolymorphic) {
            // Remove ALL templates for polymorphic lists
            const allTmpls = element.querySelectorAll(':scope > template');
            storedTemplatesCache.set(element, Array.from(allTmpls));
            allTmpls.forEach(t => t.remove());
        } else {
            const templateEl = element.querySelector('template');
            if (templateEl) {
                storedTemplateCache.set(element, templateEl);
                templateEl.remove();
            }
        }

        // Get array accessor function for mapArray
        // We need to access the array through the state proxy
        // For nested lists, use the data passed directly since the path (e.g., "tasks")
        // doesn't exist at component root level - it's relative to the parent item
        const isNestedList = context && context.parent && context.parent.type === 'list';
        // A nested list whose path is a $store / $query shorthand reads a
        // shared source, not a field of its row: it resolves like a top-level
        // list (normalize, external(), query observation) while keeping its
        // row context for bindings, events, and teardown. So does a dotted path
        // whose head the component declares (data-list="menu.items" or
        // "settings.options" in a row). _processNestedListsForItem mounts it
        // by the same test, which never looks at row data.
        const isSharedSourceNested = isNestedList && this._rowListReadsComponent(instance, listPath);
        // Whether this list's rows are a select's options (see onComplete).
        const isOptionHost = element.localName === 'select' || element.localName === 'optgroup';

        // Create the child components of a row that has just been inserted.
        //
        // A nested list renders while the row it sits in is being built,
        // before that row is in any parent: a component created then finds
        // no parent component above it, so `this.parent` was null and every
        // prop undefined. Such rows are left to the outer row instead: it is
        // flagged, and its own insert step creates every component under it,
        // outermost first, once it is in place. (A nested list that gains a
        // row later, in a row already in place, creates them here as before.)
        const initRowComponents = (el) => {
            needsComponentInitSet.delete(el);
            if (isNestedList) {
                let outer = element;
                while (outer && outer._listIndex === undefined) outer = outer.parentElement;
                // Not in its list yet: no parent, or still in the fragment
                // it was cloned into (a row's parent is otherwise always its
                // list container, an element).
                const outerParent = outer ? outer.parentNode : undefined;
                if (outer && (outerParent === null || outerParent.nodeType === 11)) {
                    needsComponentInitSet.add(outer);
                    return;
                }
            }
            try {
                sm.untrack(() => {
                    self._initializeNestedComponentsInItem(el);
                });
            } catch (e) {
                if (__DEV__) console.warn('[WF] Error initializing component in list item:', e.message);
            }
        };

        // Cached $-shorthand normalization of listPath (see arrayFn). Normalizing
        // also stamps a query as observed (_queryTouchByShorthand), and a list
        // that is off the DOM (removed by hand, or orphaned) is not observation:
        // left unchecked, its own reconcile on every ingest re-stamped lastRead
        // and kept the query's rungs alive forever. The first run always
        // normalizes so activation is unchanged; later runs re-normalize (and
        // re-stamp) only while the element is connected.
        let normalizedListPath = null;

        const arrayFn = () => {
            // Forced template rerender (rescanItemTemplates): the flag is consumed
            // on the list's next data change; re-mount through _processList after
            // this flush so the new template is compiled. Deliberately NOT at rescan
            // time: the documented contract is that the UI only changes when state
            // changes. Nested lists are rebuilt by their parent's re-mount instead.
            if (!isNestedList && element._forceTemplateRerender) {
                queueMicrotask(() => {
                    if (element._forceTemplateRerender && element.isConnected) {
                        self._processList({ element, path: listPath, componentId: instance?.id }, instance, false);
                    }
                });
            }
            // Nested lists: Access data through parent item proxy for reactive tracking
            if (isNestedList && !isSharedSourceNested) {
                // Use _parentItemProxy to access nested data reactively
                // This creates a dependency so mapArray re-runs when nested data changes
                if (context._parentItemProxy && context._childPath) {
                    // The field (or dotted path) read through the item proxy,
                    // else an item-level computed of that name: the same
                    // resolution _processNestedListsForItem mounted it with.
                    const v = self._rowListValue(context._parentItemProxy, context._childPath,
                        instance, context._parentIndex ?? -1, context);
                    // Only an array is a list. Anything else the item holds
                    // under this name (a placeholder object, a count, a
                    // string) is an empty list until an array is assigned:
                    // handed to the reconciler it rendered a row per
                    // character, or left the list unable to render again.
                    return Array.isArray(v) ? v : undefined;
                }
                // Fallback to context.data for non-mapArray nested lists
                return context.data || data;
            }

            // Handle different path types for top-level lists
            let normalizedPath = self._listPathBare(listPath);
            if (listPath.includes('$') && self._normalizeStoreShorthands) {
                if (normalizedListPath === null || element.isConnected) {
                    normalizedListPath = self._normalizeStoreShorthands(listPath);
                }
                normalizedPath = normalizedListPath;
            }

            // A computed by name, with or without the computed: prefix (the
            // prefix is stripped above, so computed:menu.items reads through
            // getValue below exactly as menu.items does).
            const computedName = sm.computed && sm.computed[normalizedPath] ? normalizedPath : null;

            if (computedName) {
                // Computed property: use evaluateComputed with tracking context
                // for cross-entity dependency registration (store access via external()).
                const previousTrackingContext = self._computedTrackingContext;
                // V8 OPT: Canonical shape; all fields always present
                self._computedTrackingContext = {
                    componentId: instance?.id || null,
                    computedName: computedName,
                    stateManager: sm || null,
                    isItemLevelComputed: false,
                    itemIndex: -1
                };
                try {
                    return sm.evaluateComputed(computedName);
                } finally {
                    self._computedTrackingContext = previousTrackingContext;
                }
            } else if (normalizedPath.includes('external(')) {
                return self._evaluateExternalListPath(normalizedPath, instance);
            } else {
                return sm.getValue(normalizedPath);
            }
        };

        // Build component state with computed values for class evaluators
        // CRITICAL: Always spread instance.state into a plain object to avoid returning
        // the reactive proxy. If we return the proxy and it's later spread in class bindings
        // (e.g., `...componentState`), that would register dependencies on ALL state
        // properties for each item effect, causing them to re-run on any state change.
        // PERF: Cache component state to avoid rebuilding per-item.
        // Invalidated when component state version changes (tracked by the state manager).
        let _cachedComponentState = null;
        let _cachedStateVersion = -1;
        const buildComponentState = () => {
            // Check if state has changed since last build
            const currentVersion = sm?._globalEpoch || 0;
            if (_cachedComponentState && _cachedStateVersion === currentVersion) {
                return _cachedComponentState;
            }
            // Always create a plain object copy, even if no computed properties
            let componentState = { ...(instance?.state || {}) };
            if (sm?.computed) {
                for (const key of Object.keys(sm.computed)) {
                    try {
                        componentState[key] = sm.evaluateComputed(key);
                    } catch (e) {
                        // Skip computed properties that error
                    }
                }
            }
            _cachedComponentState = componentState;
            _cachedStateVersion = currentVersion;
            return componentState;
        };

        // Row dependency walk: read every reactive dep of a row template so the
        // ACTIVE OBSERVER acquires them. Under a per-row effect (the first-run
        // path) this forms the row's edges exactly as the historic inline walk
        // did; under a list tracking frame (computed/external templates) the
        // reads PARTITION: item leaves onto the per-list sink, shared deps
        // (component state, stores, computed internals) onto the ONE stable
        // per-list effect. Class-only component vars stay filtered to the
        // component refresh effect (the O(2) selection partition) either way.
        // What the list follows inside component state: one tracked value for
        // each chain its rows read, whatever their number.
        const followed = new Map();
        const follow = (chain) => {
            let inside = followed.get(chain.key);
            if (!inside) followed.set(chain.key, inside = holdChain(sm, instance, chain));
            return inside;
        };
        // The chains that start at component state and not at the item.
        const inState = ({ parts: [root] }, item) => !!instance?.state && root in instance.state
            && !sm?.computed?.[root] && !(item !== null && typeof item === 'object' && root in item);
        const walkRowDeps = (effectMeta, itemProxy, currentIndex) => {
            // Ensure each binding carries its _deps descriptor (idempotent,
            // cached per metadata) so the unified consumer below can read it.
            self._computeDeps(effectMeta);

            // Helper to read a property path from proxy to register dependency
            // Handles nested paths like "user.name" by traversing the proxy
            const touchPath = (path) => {
                if (!path || typeof path !== 'string') return;
                // Skip special paths that don't come from item data
                if (path.startsWith('_') || path.startsWith('computed:') || path.startsWith('props:')) return;
                // Handle negation
                if (path.startsWith('!')) path = path.slice(1);
                try {
                    // PERF: Fast path for simple paths (no dots) - avoid split()
                    // Most list item bindings use simple paths like "label", "id"
                    if (path.indexOf('.') === -1) {
                        // Simple path - direct access, no array allocation
                        const _ = itemProxy[path];
                    } else {
                        // Nested path - need to traverse
                        const parts = path.split('.');
                        let value = itemProxy;
                        for (let i = 0; i < parts.length && value != null; i++) {
                            value = value[parts[i]];
                        }
                    }
                } catch (e) { /* ignore - property might not exist */ }
            };

            // Register component-level deps.
            // OPTIMIZATION: Deps used ONLY in class bindings are skipped here;
            // the component refresh effect handles them with O(2) key lookup.
            // Deps used in style/attr/show/text still need registration.
            const touchComponentLevel = (v) => {
                if (v.indexOf('.') !== -1) return;
                // Guard the `in` against a PRIMITIVE item (a $this/$item scalar
                // list): `'$this' in 'red'` throws. An item prop can only exist
                // on an object item anyway.
                if (itemProxy !== null && typeof itemProxy === 'object' && v in itemProxy) return;
                if (!instance?.state || !(v in instance.state)) return;
                if (sm?.computed?.[v]) {
                    sm._registerComponentDep('computed:' + v);
                    return;
                }
                // Skip if this var is only used in class bindings
                // (refresh effect handles it)
                if (element._classOnlyCompDeps?.has(v)) return;
                // Register (used in style/attr/show/text)
                try { const _ = instance.state[v]; } catch (e) { /* ignore */ }
            };

            // Helper to extract and touch variables from an expression
            const touchExpressionVars = (expr, preExtractedVars, preExtractedPaths) => {
                const vars = preExtractedVars || (expr?.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g) || []);
                for (const v of vars) {
                    if (v.startsWith('_') || self._expressionReservedWords?.has(v)) continue;
                    touchPath(v);           // Item-level dep (root identifier)
                    touchComponentLevel(v); // Component-level dep
                }
                // Register full dotted member paths (e.g. "user.active") so a
                // nested item prop read ONLY by this expression still wakes when
                // it mutates; the root touch above registers "user", never the
                // nested leaf "user.active".
                if (preExtractedPaths) {
                    for (let i = 0; i < preExtractedPaths.length; i++) touchPath(preExtractedPaths[i]);
                }
            };

            // For item-level computeds (fn(item) with fn.length > 0) referenced in
            // expressions, evaluate the computed so its internal state reads register
            // as deps of the active observer. Plain `touchExpressionVars` only reads
            // the names off the proxy; it never invokes the computed body.
            const originalComputeds = instance?.stateManager?._originalComputedFunctions;
            const evalItemLevelComputedsForExprVars = (expressionVars) => {
                if (!originalComputeds || !expressionVars) return;
                for (const v of expressionVars) {
                    const fn = originalComputeds.get(v);
                    // Both forms need invocation here so the computed's
                    // internal state reads register as deps.
                    // Bare-form `fn()` reading `this.X` is resolved by
                    // _evaluateComputedInListContext, whose `{...item}`
                    // spread registers item-property reads.
                    if (typeof fn === 'function') {
                        try {
                            self._evaluateComputedInListContext(instance, v, itemProxy, currentIndex, context);
                        } catch (e) { /* ignore */ }
                    }
                }
            };
            const evalItemLevelComputedByName = (name) => {
                if (!originalComputeds || !name) return;
                const fn = originalComputeds.get(name);
                // Both forms need invocation under the active observer so the
                // computed's internal state reads register as deps. Bare-form
                // (fn.length === 0) reads `this.X` which the list-context
                // evaluator resolves to the current item's fields.
                if (typeof fn === 'function') {
                    try {
                        self._evaluateComputedInListContext(instance, name, itemProxy, currentIndex, context);
                    } catch (e) { /* ignore */ }
                }
            };

            // cells[col]: which field that is shows only when the expression
            // runs, so it is run for the row, and what it reads is followed. A
            // map of the component's (notes[id]) is followed as a whole below.
            const followLookup = (d) => {
                if (!looksIntoRow(d, rowFields(itemProxy))
                    && !(d.lookup && originalComputeds && d.reads.some((v) => originalComputeds.has(v)))) return;
                const code = self._normalizeStoreShorthands(d.code);
                const vars = self._extractExpressionVars(code);
                const row = self._buildClassMergedCtxLazy(itemProxy, instance?.state, instance, currentIndex, element.children.length, context);
                try {
                    self._getCompiledExpression(code, vars, 'lookup')(
                        ...vars.map((v) => v === 'external' ? self._getExternalFn(instance) : row[v]));
                } catch (e) { /* what it read is followed */ }
            };

            // Unified per-binding dependency registration driven by _deps
            // (see _computeDeps). touchPath / touchComponentLevel register the
            // reactive deps; evalItemLevelComputed* invoke item-level computeds
            // so their transitive state reads register too.
            const consumeDep = (d) => {
                switch (d.kind) {
                    case 'skip': return;
                    case 'itemPath':
                        touchPath(d.reads[0]); // model: item field only
                        return;
                    case 'path':
                        touchPath(d.reads[0]);
                        touchComponentLevel(d.reads[0]);
                        evalItemLevelComputedByName(d.reads[0]);
                        return;
                    case 'expr':
                        touchExpressionVars(null, d.reads, d.paths);
                        evalItemLevelComputedsForExprVars(d.reads);
                        followLookup(d);
                        return;
                    case 'computedName':
                        evalItemLevelComputedByName(d.reads[0]);
                        return;
                }
            };

            const depArrays = [
                effectMeta.bindings, effectMeta.classBindings,
                effectMeta.styleBindings, effectMeta.attrBindings,
                effectMeta.models, effectMeta.shows,
                effectMeta.htmlBindings, effectMeta.renders
            ];
            for (const arr of depArrays) {
                if (!arr) continue;
                for (const b of arr) consumeDep(b._deps);
            }
            if (effectMeta.rootBindings?._deps) {
                for (const d of effectMeta.rootBindings._deps) consumeDep(d);
            }
            // What is inside the component state the row reads.
            // The effect that carries the shared deps keeps the link, so one
            // read for the list is enough.
            for (const chain of rowChains(effectMeta, false)) {
                if (!followed.has(chain) && inState(chain, itemProxy)) follow(chain)();
            }
            // Store fields the row names directly ($store.field): read each
            // one here so the list's shared-deps effect follows it. The
            // entity is looked up once per template and kept while it is
            // still registered; a miss (not registered yet, or a plugin)
            // takes the full resolver each time.
            const ext = effectMeta._extReads;
            if (ext && instance) {
                for (let i = 0; i < ext.length; i++) {
                    const e = ext[i];
                    let t = e[2];
                    if (!t || self.componentInstances.get(t.id) !== t) t = e[2] = self._externalFindTarget(e[0]) || null;
                    if (!t) { self._resolveExternalValue(e[0], e[1], instance.id); continue; }
                    let value = null;
                    try { value = self._externalResolveTargetValue(t, e[1]); } catch (err) { /* read only for tracking */ }
                    // A map or an array, or nothing yet: what is inside is
                    // followed too, as it is in component state.
                    if (e[5] && (value === null || value === undefined || typeof value === 'object')) {
                        if (e[4]?.state !== t.state) {
                            const path = e[1].replace(/^computed:/, '');
                            e[4] = { key: `${t.id} ${path} ${e[3]}`, parts: path.split('.'), inner: e[3], state: t.state };
                        }
                        follow(e[4])();
                    }
                }
            }
        };

        // Computed/external templates (fast-touch classification bails: computed
        // reads, component-state reads in non-class bindings, nested paths):
        // instead of one effect per row, ONE stable per-list effect carries the
        // shared deps and a rows-Map dispatcher carries the item leaves; both
        // discovered at runtime by walking each row's deps under a tracking
        // frame (sm.runInListFrame). DOM application is always UNTRACKED (the
        // walk is the sole dep source); item-leaf writes dispatch the one row
        // through the sink, shared-dep changes re-apply every live row.
        const ensureComputedDispatcher = (sampleProxy) => {
            let d = element._wfListSinkDispatcher;
            if (d) return d.computedRows ? d : null;
            const rows = new Map();          // raw item -> row element
            const rawStamps = new Map();     // raw item -> Set<stamped prop> (cleanup)
            const _rowCtx = {
                componentState: null, componentInstance: null, itemIndex: 0,
                listLength: 0, listContext: null, propsData: null
            };
            // Kind-pure leaves (one style/attr/text binding, no other STATIC
            // reader) get a targeted one-write fast path in the sink; the
            // per-frame style economy the retired lazy loop used to provide.
            // NON-suppressing: notifyNode still wakes observers after the sink,
            // so a computed/watcher reading the leaf (invisible to the static
            // classifier) stays live; only the redundant full-row re-apply is
            // skipped.
            let _pure = null;
            if (!isPolymorphic && compiledMetadata) {
                if (compiledMetadata._reactiveGraphPureLeaves === undefined) {
                    compiledMetadata._reactiveGraphPureLeaves = self._computeReactiveGraphPureLeaves(compiledMetadata, sampleProxy);
                }
                _pure = compiledMetadata._reactiveGraphPureLeaves;
            }
            // Suppressing direct-writer upgrade for kind-pure leaves, under the
            // same retire-safe gate the fast-touch dispatcher uses
            // (no computeds/item-computeds/watchers/subscriptions/autoSave; the
            // dynamic readers the static classifier can't see). Without the
            // upgrade every per-frame write re-pays the full per-write
            // onStateChange dispatch the sink's fall-through triggers.
            const _safe = compiledMetadata ? self._retireSafe(sm, instance) : false;
            // The rendering component's beforeUpdate runs ahead of a row
            // write, which reaches the DOM with the write.
            const _before = !!(instance && instance.definition && typeof instance.definition.beforeUpdate === 'function');
            // Applies the one targeted DOM write; returns the written element,
            // or null when the leaf can't be handled (unresolvable/custom/multi
            // target) and the caller must fall through to the full-row apply.
            const applyPureLeaf = (rowEl, rowProxy, key, entry) => {
                const els = self._rowElements(rowEl);
                if (entry.kind === 'text') {
                    const el = els && els[entry.elIdx];
                    if (!el || el._isCustomEl === true) return null;
                    const v = rowProxy[key];
                    el.textContent = v == null ? '' : String(v);
                    return el;
                }
                // style | attr: every target must resolve to ONE non-custom element.
                let el = null;
                const ts = entry.targets;
                for (let t = 0; t < ts.length; t++) {
                    const tg = ts[t];
                    let te;
                    if (tg.isRoot) te = rowEl;
                    else if (els && tg.elIndex !== undefined) te = els[tg.elIndex];
                    else if (tg.elementPath && tg.elementPath.length) te = rowPathElement(rowEl, tg.elementPath);
                    if (!te) return null;
                    if (el === null) el = te;
                    else if (el !== te) return null;
                }
                if (!el || el._isCustomEl === true) return null;
                if (entry.kind === 'style') {
                    applyStyleProp(el.style, entry.cssProp, rowProxy[key]);
                    return el;
                }
                const v = rowProxy[key];
                if (v === null || v === undefined || v === false) {
                    el.removeAttribute(entry.attrName);
                } else {
                    const s = self._sanitizeAttrValue(entry.attrName, v);
                    if (s !== null) el.setAttribute(entry.attrName, String(s));
                }
                return el;
            };
            // Full generic row application: renders first (structure), then the
            // generic executor chain, then the class/style/attr fast paths.
            // Runs untracked.
            const applyRowFull = (rowEl, rowProxy) => {
                // Polymorphic rows carry their own compiled metadata; a row
                // without any metadata has nothing to apply (parity with the
                // effect path's `if (effectMeta)` gate).
                const md = __FEATURE_SSR__ && ssrRows && rowEl._ssrLate ? self._ssrRowMetadata(rowEl, compiledMetadata)
                    : (isPolymorphic && rowEl._compiledMetadata) || compiledMetadata;
                if (!md) return;
                const idx = rowEl._listIndex | 0;
                const dataLen = element.children.length;
                if (md.renders?.length > 0 && rowEl._renderContexts) {
                    _rowCtx.componentState = instance?.state || {};
                    _rowCtx.componentInstance = instance;
                    _rowCtx.itemIndex = idx;
                    _rowCtx.listLength = dataLen;
                    _rowCtx.listContext = context;
                    _rowCtx.propsData = instance?._propsData;
                    const changed = self._executeRenders(rowEl._renderContexts, rowProxy, _rowCtx);
                    if (changed) {
                        rowEl._cachedElementsArray = null;
                        rowEl._bindingElements = null;
                    }
                }
                self._bindWithCompiledMetadata(rowEl, rowProxy, md, context, idx, context);
                const cs = sm.untrack(() => buildComponentState());
                self._applyRowDecor(rowEl, rowProxy, md, idx, dataLen, cs, instance, context);
            };
            const dispatcher = {
                rows,
                spec: { emitters: [], rootProp: null },
                stampProps: null,
                computedRows: true,
                rawStamps,
                listEffect: null,
                frame: null,
                sink: null,
                owner: null, // { keys, sink } record for the uniform (fast-touch) registration
                // This list's liveness tag, carried by its sink and owner: when
                // another list renders the same items the graph joins the two
                // stamps while both are live, and replaces a disposed one.
                tag: sm.listTag ? sm.listTag(element) : null,
                stampLeaf: () => { /* runtime stamps only (frame.stamp) */ },
                // Both slots live on the same node (dual-stamp): the pure-leaf
                // fast path may have upgraded a stamped leaf to a suppressing
                // direct writer. Clears pass this list's sink/owner so a list
                // sharing the item keeps its own stamp.
                clearLeaf: (proxy, prop) => { sm.clearDirectWriter(proxy, prop); sm.clearListSink(proxy, prop, dispatcher.sink); },
                clearRowStamps: (raw) => {
                    const u = dispatcher.uniformStamps;
                    if (u) {
                        if (sm.setListOwner) sm.setListOwner(raw, null, dispatcher.owner || undefined);
                        // Direct-writer upgrades (and any pre-owner per-prop sink)
                        // live on nodes; both clears are no-ops for a leaf that
                        // never materialized one.
                        for (let i = 0; i < u.length; i++) { sm.clearDirectWriter(raw, u[i]); sm.setListSink(raw, u[i], null, dispatcher.sink); }
                    }
                    const set = rawStamps.get(raw);
                    if (set) {
                        for (const k of set) { sm.clearDirectWriter(raw, k); sm.setListSink(raw, k, null, dispatcher.sink); }
                        rawStamps.delete(raw);
                    }
                },
                registerWalk: (rowEl, rowProxy) => {
                    // FAST-TOUCH template routed here for heavy fields (e.g. a
                    // root-binding read such as a selection class on the row
                    // root): every reactive dep is a flat item prop, so
                    // registration is a direct UNIFORM stamp: no dep walk, no
                    // tracking frame, no per-row stamp Set. Walk-based
                    // registration here measurably regresses bulk create time
                    // and per-row heap (~+8% create, +300 B/row). Class-only
                    // component vars stay with the refresh effect; other
                    // component-state reads bail the fast-touch classification,
                    // so no shared-dep edges are lost.
                    if (!isPolymorphic && compiledMetadata && compiledMetadata._reactiveGraphFastTouch) {
                        const u = compiledMetadata._reactiveGraphFastTouch;
                        const raw = sm.toRaw(rowProxy);
                        if (sm.setListOwner) {
                            // One owner record per item (no node map, no node per
                            // prop): the graph routes writes to owned keys through
                            // the sink itself (see core setListOwner).
                            sm.setListOwner(raw, dispatcher.owner
                                || (dispatcher.owner = { keys: u, sink: dispatcher.sink, _wfList: dispatcher.tag }));
                        } else {
                            for (let i = 0; i < u.length; i++) sm.setListSink(raw, u[i], dispatcher.sink);
                        }
                        dispatcher.uniformStamps = u;
                        return;
                    }
                    const md = (isPolymorphic && rowEl._compiledMetadata) || compiledMetadata;
                    if (!md) return;
                    sm.runInListFrame(dispatcher.listEffect, dispatcher.frame, () => {
                        walkRowDeps(md, rowProxy, rowEl._listIndex | 0);
                    });
                },
                dispose: null
            };
            dispatcher.frame = {
                observer: null, // wired by sm.runInListFrame
                owns: (raw) => rows.has(raw),
                stamp: (raw, key) => {
                    sm.setListSink(raw, key, dispatcher.sink);
                    let set = rawStamps.get(raw);
                    if (!set) { set = new Set(); rawStamps.set(raw, set); }
                    set.add(key);
                }
            };
            dispatcher.sink = (rawItem, key) => {
                const rowEl = rows.get(rawItem);
                if (!rowEl) return;
                // A DETACHED row with render contexts is a live row whose
                // root-level data-render currently resolves false (a placeholder
                // holds its slot) and the apply may re-insert it. Only rows with
                // no way back are skipped.
                if (!rowEl.isConnected && !rowEl._renderContexts) return;
                const rowProxy = rowEl._itemData;
                if (!rowProxy) return;
                if (_before) self._beforeRowWrite(instance);
                // Kind-pure leaf: one targeted DOM write, skip the full-row
                // re-apply, and upgrade the leaf to a SUPPRESSING direct writer
                // (dual-stamp: the sink stays for self-heal, so a stale writer
                // self-clears, falls through here, and this re-stamp puts a
                // fresh writer on the live element). BOTH the skip and the
                // suppression require the retire-safe gate: an item computed
                // reading the field is invisible to the static classifier AND
                // is not a graph observer (its reads partition to sink stamps
                // under the frame), so on an unsafe component the full-row
                // apply is the ONLY thing that re-evaluates it, and skipping it
                // leaves the computed's binding permanently stale
                // (list-item-computed-pure-leaf-shared-read tests pin this).
                // Detached (render-placeholder) rows apply targeted but stay on
                // the non-suppressing sink until reattached.
                if (_pure && _safe) {
                    const entry = _pure.get(key);
                    if (entry) {
                        const wEl = applyPureLeaf(rowEl, rowProxy, key, entry);
                        if (wEl !== null) {
                            if (rowEl.isConnected) {
                                if (entry.kind === 'text') self._stampDirectText(sm, rowProxy, key, wEl);
                                else if (entry.kind === 'style') self._stampDirectStyle(sm, rowProxy, key, wEl, entry.cssProp);
                                else self._stampDirectAttr(sm, rowProxy, key, wEl, entry.attrName);
                            }
                            return;
                        }
                    }
                }
                // Uniform (fast-touch) templates: apply UNTRACKED. The dep set
                // is the static flat fastTouch list (no drift, no item
                // computeds), and a tracked apply would re-grow per-row stamp
                // Sets through frame.stamp for nothing.
                if (dispatcher.uniformStamps) {
                    sm.untrack(() => applyRowFull(rowEl, rowProxy));
                    return;
                }
                // Apply UNDER the frame: reads partition as they go (item leaves
                // re-stamp, new shared deps link), which is dep-drift handling
                // with the exact evaluation economy of the old per-row effect's
                // tracked rebind: one evaluation per update, no separate walk.
                sm.runInListFrame(dispatcher.listEffect, dispatcher.frame, () => applyRowFull(rowEl, rowProxy));
            };
            dispatcher.sink._wfList = dispatcher.tag;
            // The ONE stable per-list effect. Its first run is empty (edges
            // accumulate from frame walks, and STABLE effects never retrack, so
            // those edges survive every wake). A wake means a SHARED dep
            // changed: re-apply every live row.
            let firstSharedRun = true;
            dispatcher.listEffect = sm.createEffect(() => {
                if (firstSharedRun) { firstSharedRun = false; return; }
                // A tracked value reports its next change only once this one
                // has been read, and another dep may have been the wake.
                for (const inside of followed.values()) inside();
                for (const [raw, rowEl] of rows) {
                    // Detached-with-render-contexts rows stay live (see sink).
                    if (!rowEl.isConnected && !rowEl._renderContexts) continue;
                    const rowProxy = rowEl._itemData;
                    if (rowProxy == null) continue;
                    sm.runInListFrame(dispatcher.listEffect, dispatcher.frame, () => applyRowFull(rowEl, rowProxy));
                }
            }, { stable: true, name: 'wf-list-shared-deps' });
            dispatcher.dispose = () => {
                try { dispatcher.listEffect(); } catch (e) { /* already disposed */ }
                for (const raw of rawStamps.keys()) dispatcher.clearRowStamps(raw);
                rows.clear();
                if (sm.releaseListTag) sm.releaseListTag(dispatcher.tag);
            };
            element._wfListSinkDispatcher = dispatcher;
            return dispatcher;
        };

        const registerComputedRow = (itemEl, itemProxy) => {
            if (!sm.runInListFrame) return false;
            // The registerWalk tracking frame discovers the row's dependency
            // surface by READING through the proxy — a raw item (list create
            // path stores raw) would register nothing and the row would go
            // stale. Wrap on demand: cache-hit when the proxy exists,
            // identity-stable either way. The uniform (fast-touch) registration
            // in registerWalk stamps the RAW item and never reads through a
            // proxy, so only the walk-based registration (polymorphic or
            // non-fast-touch templates) needs one; for a uniform template this
            // used to mint a proxy per row that registerWalk unwrapped at once.
            const walkNeedsProxy = isPolymorphic || !compiledMetadata || !compiledMetadata._reactiveGraphFastTouch;
            if (walkNeedsProxy && sm.reactive) itemProxy = sm.reactive(itemProxy);
            const d = ensureComputedDispatcher(itemProxy);
            if (!d) return false;
            const raw = sm.toRaw(itemProxy);
            d.rows.set(rowId(raw, itemEl), itemEl);
            d.registerWalk(itemEl, itemProxy);
            return true;
        };

        // Register a row's sink-covered leaves on the per-list dispatcher at
        // CREATION: pure text/style/attr leaves (exclusive, one element; may
        // take a suppressing direct writer under the retire-safe gate),
        // decorative shared leaves (class/style/attr via the evaluator fast
        // paths), and show/html/model leaves (via the per-kind executors).
        // Reuses the list's existing dispatcher when one is present, so
        // single-added rows join the same routing as bulk-created ones. The
        // onRemove/onBulkRemove/onItemUpdate dispatcher bookkeeping is generic
        // over stampProps.
        const registerRowLeafSinks = (itemEl, itemProxy) => {
            if (!sm.setListSink) return;
            if (!compiledMetadata && !isPolymorphic) return;
            let dispatcher = element._wfListSinkDispatcher;
            if (dispatcher && dispatcher.computedRows) {
                registerComputedRow(itemEl, itemProxy);
                return;
            }
            // Polymorphic lists: per-row metadata through the computed
            // dispatcher (applyRowFull/registerWalk resolve
            // rowEl._compiledMetadata; the kind-pure fast path is skipped, as
            // the list-level classifier caches don't describe any one row).
            if (isPolymorphic) {
                registerComputedRow(itemEl, itemProxy);
                return;
            }
            if (!dispatcher) {
                if (compiledMetadata._reactiveGraphFastTouch === undefined) {
                    compiledMetadata._reactiveGraphFastTouch = self._computeReactiveGraphFastTouch(compiledMetadata, instance, itemProxy);
                }
                if (!compiledMetadata._reactiveGraphFastTouch) {
                    // Computed/external template: runtime-discovered dependency
                    // surface via the tracking frame + ONE stable per-list effect.
                    registerComputedRow(itemEl, itemProxy);
                    return;
                }
                // Retire-ELIGIBLE templates build the same general dispatcher
                // here: a path census showed eligible templates rendered through
                // the normal (non-bulk) path never reached the onDeferredEffects
                // retire branch and fell to full per-row effects. The retire
                // branch reuses this dispatcher when it runs first, and vice
                // versa; whichever path sees the list first constructs it.
                // Kind-pure leaves: text/style/attr fields bound to exactly one
                // element and read by no other binding.
                if (compiledMetadata._reactiveGraphPureLeaves === undefined) {
                    compiledMetadata._reactiveGraphPureLeaves = self._computeReactiveGraphPureLeaves(compiledMetadata, itemProxy);
                }
                if (compiledMetadata._reactiveGraphPureText === undefined) {
                    compiledMetadata._reactiveGraphPureText = self._computeReactiveGraphPureText(compiledMetadata);
                }
                const pureLeaves = compiledMetadata._reactiveGraphPureLeaves;
                const pureText = compiledMetadata._reactiveGraphPureText;
                // Sink-covered shared leaves: flat item props whose every reader
                // is a kind the dispatcher applier owns: class/style/attr
                // (decorative, via the evaluator fast paths) and show/html/model
                // (via the per-kind executors under untrack). A field also read
                // by a render, by ANY text binding, or by any root binding stays
                // HEAVY and routes the template through the computed dispatcher:
                // the sink's text spec covers only PURE text leaves (a text+class
                // shared field stamped here would leave its text node permanently
                // stale; list-text-class-shared-field.test.js pins this), renders
                // can restructure the row, and row-root binding semantics
                // (including root class drop-out) live in the full-rebind
                // executor chain (list-class-binding-reactivity pins that a
                // stamped root class misses drop-out).
                if (compiledMetadata._decoStampProps === undefined) {
                    let deco = null;
                    let smh = null;
                    let smhReads = null;
                    let rndr = null;
                    let renderReads = null;
                    if (compiledMetadata._reactiveGraphFastTouch) {
                        const heavy = new Set();
                        const collectHeavy = (deps) => {
                            if (!deps || deps.kind === 'skip') return;
                            const reads = deps.reads || [];
                            for (let i = 0; i < reads.length; i++) heavy.add(reads[i]);
                            if (deps.paths) for (let i = 0; i < deps.paths.length; i++) heavy.add(deps.paths[i]);
                        };
                        for (const arr of [compiledMetadata.bindings]) {
                            if (!arr) continue; for (const b of arr) collectHeavy(b._deps);
                        }
                        // ALL root-binding reads are heavy, INCLUDING the root
                        // class: row-root class drop-out routes through the
                        // full-rebind decor pass
                        // (_applyRowDecor -> _applyClassBindingsToRow -> applyClass),
                        // and a stamped root class would miss removals
                        // (list-class-binding-reactivity pins this).
                        if (compiledMetadata.rootBindings?._deps) {
                            for (const d of compiledMetadata.rootBindings?._deps) collectHeavy(d);
                        }
                        const fastSet = new Set(compiledMetadata._reactiveGraphFastTouch);
                        // Flat root-name read set for a group of binding arrays
                        // (skips positionals/computed:/props:, strips negation,
                        // roots dotted paths; nested reads cannot survive the
                        // fast-touch classification anyway).
                        const collectFlatReads = (arrays) => {
                            let set = null;
                            for (const arr of arrays) {
                                if (!arr || !arr.length) continue;
                                for (const b of arr) {
                                    const d = b._deps;
                                    if (!d || d.kind === 'skip') continue;
                                    const all = d.paths ? (d.reads || []).concat(d.paths) : (d.reads || []);
                                    for (let i = 0; i < all.length; i++) {
                                        let p = all[i];
                                        if (!p || typeof p !== 'string') continue;
                                        if (p.startsWith('_') || p.startsWith('computed:') || p.startsWith('props:')) continue;
                                        if (p.startsWith('!')) p = p.slice(1);
                                        if (!p) continue;
                                        const dot = p.indexOf('.');
                                        if (dot !== -1) p = p.slice(0, dot);
                                        (set || (set = new Set())).add(p);
                                    }
                                }
                            }
                            return set;
                        };
                        // Decorative (class/style/attr) leaves. Class-read
                        // fields are deco-stampable because every class channel
                        // applies through the applyClass kernel (diff-tracked,
                        // drop-out correct), so the deco arm's class re-apply
                        // removes dropped classes; the drop-out matrix in
                        // list-applier-contracts.test.js pins this. Applier
                        // coverage guard: only stamp when the evaluator fast
                        // paths cover every decorative binding present.
                        const decoReadsAll = self._extractDecorativeReadProps(compiledMetadata);
                        if (decoReadsAll) {
                            const covered =
                                (!(compiledMetadata.styleBindings && compiledMetadata.styleBindings.length) || (compiledMetadata.styleEvaluators && compiledMetadata.styleEvaluators.length)) &&
                                (!(compiledMetadata.attrBindings && compiledMetadata.attrBindings.length) || (compiledMetadata.attrEvaluators && compiledMetadata.attrEvaluators.length)) &&
                                (!(compiledMetadata.classBindings && compiledMetadata.classBindings.length) || (compiledMetadata.classEvaluators && compiledMetadata.classEvaluators.length));
                            if (covered) {
                                for (const p of decoReadsAll) {
                                    if (!heavy.has(p) && fastSet.has(p) && !(pureLeaves && pureLeaves.has(p))) {
                                        (deco || (deco = [])).push(p);
                                    }
                                }
                            }
                        }
                        const stampable = (readSet, out) => {
                            if (!readSet) return out;
                            for (const p of readSet) {
                                if (!heavy.has(p) && fastSet.has(p) && !(pureLeaves && pureLeaves.has(p))) {
                                    (out || (out = [])).push(p);
                                }
                            }
                            return out;
                        };
                        // Show/html/model leaves (non-root: root reads are heavy
                        // above). The executors need no compiled evaluators, so
                        // there is no coverage guard.
                        smhReads = collectFlatReads([compiledMetadata.shows, compiledMetadata.htmlBindings, compiledMetadata.models]);
                        smh = stampable(smhReads, smh);
                        // data-render leaves (non-root). On a condition flip the
                        // applier's render arm re-applies the WHOLE row generically
                        // (the revealed subtree needs every binding kind at current
                        // values), so render coverage does not depend on the other
                        // fields being sink-covered.
                        renderReads = collectFlatReads([compiledMetadata.renders]);
                        rndr = stampable(renderReads, rndr);
                    }
                    compiledMetadata._decoStampProps = deco;
                    compiledMetadata._smhStampProps = smh;
                    compiledMetadata._smhReads = smhReads;
                    compiledMetadata._renderStampProps = rndr;
                    compiledMetadata._renderReads = renderReads;
                }
                const decoProps = compiledMetadata._decoStampProps;
                const smhProps = compiledMetadata._smhStampProps;
                const smhReads = compiledMetadata._smhReads;
                const renderProps = compiledMetadata._renderStampProps;
                const renderReads = compiledMetadata._renderReads;
                // Nothing sink-stampable at all (e.g. every text binding is an
                // expression): the whole template is heavy, so route it through
                // the computed dispatcher like any other heavy template (the
                // per-row effect fallback this used to rely on is gone).
                if ((!pureLeaves || pureLeaves.size === 0) && (!decoProps || decoProps.length === 0)
                    && (!smhProps || smhProps.length === 0) && (!renderProps || renderProps.length === 0)) {
                    registerComputedRow(itemEl, itemProxy);
                    return;
                }
                const spec = getPureTextSpec(pureText || new Map()) || { emitters: [], rootProp: null };
                // Kind-armed applier (mirrors the retire branch): targeted text,
                // then show/html/model through the per-kind executors, then
                // decorative re-apply through the evaluator fast paths; each arm
                // skipped when the changed leaf feeds none of its bindings.
                const classEvals = compiledMetadata.classEvaluators;
                const styleEvals = compiledMetadata.styleEvaluators;
                const attrEvals = compiledMetadata.attrEvaluators;
                const hasClass = !!(classEvals && classEvals.length);
                const hasStyle = !!(styleEvals && styleEvals.length);
                const hasAttr = !!(attrEvals && attrEvals.length);
                const hasDeco = hasClass || hasStyle || hasAttr;
                const decoReads = hasDeco
                    ? self._extractDecorativeReadProps(compiledMetadata) : null;
                const hasSmh = !!(smhProps && smhProps.length);
                const hasRenders = !!(renderProps && renderProps.length);
                // Reusable executor ctx (per dispatcher; sink applies are
                // synchronous, mirroring ListItemBinding's _reusableBindCtx).
                const _armCtx = (hasSmh || hasRenders) ? {
                    componentState: null, componentInstance: null, itemIndex: 0,
                    listLength: 0, listContext: null, propsData: null
                } : null;
                const applyRow = (hasDeco || hasSmh || hasRenders)
                    ? (rowEl, rawItem, key) => {
                        const applyAll = key == null || key === '__ALL__';
                        // data-render arm FIRST (it can restructure the row).
                        // Skipped when the row carries no render contexts; the
                        // effect path skips those rows the same way. On a flip,
                        // re-apply the WHOLE row through the generic executor
                        // chain (the revealed subtree needs every binding kind
                        // at current values, the exact post-render sequence of
                        // the per-row effect), then return: the arms below would
                        // be redundant.
                        if (hasRenders && (applyAll || renderReads.has(key)) && rowEl._renderContexts) {
                            let structureChanged = false;
                            sm.untrack(() => {
                                const rowProxy = rowEl._itemData || rawItem;
                                _armCtx.componentState = instance?.state || {};
                                _armCtx.componentInstance = instance;
                                _armCtx.itemIndex = rowEl._listIndex | 0;
                                _armCtx.listLength = element.children.length;
                                _armCtx.listContext = context;
                                _armCtx.propsData = instance?._propsData;
                                structureChanged = self._executeRenders(rowEl._renderContexts, rowProxy, _armCtx);
                                if (structureChanged) {
                                    // DOM structure changed: invalidate BOTH cached
                                    // element arrays (consumers read either), then
                                    // rebind generically so every binding applies
                                    // (the full-rebind chain has no targeted filter
                                    // (only the smh executors filter, and only
                                    // inside their own scoped window).
                                    rowEl._cachedElementsArray = null;
                                    rowEl._bindingElements = null;
                                    const idx = rowEl._listIndex | 0;
                                    const dataLen = element.children.length;
                                    self._bindWithCompiledMetadata(rowEl, rowProxy, compiledMetadata, context, idx, context);
                                    const cs = buildComponentState();
                                    self._applyRowDecor(rowEl, rowProxy, compiledMetadata, idx, dataLen, cs, instance, context);
                                }
                            });
                            if (structureChanged) return;
                        }
                        applyRowTextUpdate(spec, self._rowElements(rowEl), rawItem, rowEl, key);
                        if (hasSmh && (applyAll || smhReads.has(key))) {
                            sm.untrack(() => {
                                const els = self._rowElements(rowEl);
                                if (!els) return;
                                const rowProxy = rowEl._itemData || rawItem;
                                _armCtx.componentState = instance?.state || {};
                                _armCtx.componentInstance = instance;
                                _armCtx.itemIndex = rowEl._listIndex | 0;
                                _armCtx.listLength = element.children.length;
                                _armCtx.listContext = context;
                                _armCtx.propsData = instance?._propsData;
                                // Targeted rebind of the row's html/model/show records
                                // through the applier engine (FILTER_KEY). Keys here are
                                // flat item props (fast-touch): a non-null key repaints
                                // only records whose dep set includes it (html/show also
                                // bypass for a computed-name reference; model does not),
                                // so an unrelated innerHTML rewrite is skipped; applyAll
                                // passes null to repaint every html/model/show record.
                                self._runAppliersKeyed(els, rowProxy, compiledMetadata._appProgram, _armCtx, applyAll ? null : key);
                            });
                        }
                        if (hasDeco && (applyAll || !decoReads || decoReads.has(key))) {
                            sm.untrack(() => {
                                const rowProxy = rowEl._itemData || rawItem;
                                const idx = rowEl._listIndex | 0;
                                const dataLen = element.children.length;
                                const cs = buildComponentState();
                                if (hasClass) self._applyClassBindingsToRow(rowEl, rowProxy, idx, dataLen, classEvals, cs, instance, context);
                                if (hasStyle) self._applyStyleBindingsToRow(rowEl, rowProxy, idx, dataLen, styleEvals, cs, instance, context);
                                if (hasAttr) self._applyAttrBindingsToRow(rowEl, rowProxy, idx, dataLen, attrEvals, cs, instance, context);
                            });
                        }
                    }
                    : undefined;
                // Field -> stamp descriptor for kind dispatch. 'deco' marks a
                // plain non-suppressing sink stamp (decorative or smh-covered
                // leaf), never a direct writer.
                const leafKinds = new Map();
                if (pureLeaves) for (const [f, entry] of pureLeaves) leafKinds.set(f, entry);
                if (decoProps) for (const f of decoProps) leafKinds.set(f, { kind: 'deco' });
                if (smhProps) for (const f of smhProps) { if (!leafKinds.has(f)) leafKinds.set(f, { kind: 'deco' }); }
                if (renderProps) for (const f of renderProps) { if (!leafKinds.has(f)) leafKinds.set(f, { kind: 'deco' }); }
                // HEAVY residue: fast-touch fields the general dispatcher does
                // NOT own (expression/shared text, root-binding reads). Such
                // templates route through the COMPUTED dispatcher instead of
                // keeping a per-row effect for the residue: every write to a
                // heavy field takes the tracked full generic row apply (the old
                // effect's rebind economy), kind-pure leaves keep the targeted
                // fast path, and no per-row effect is ever created. The general
                // dispatcher below is therefore only ever built FULLY covering.
                if (compiledMetadata._reactiveGraphHeavyTouch === undefined) {
                    compiledMetadata._reactiveGraphHeavyTouch =
                        compiledMetadata._reactiveGraphFastTouch.filter(f => !leafKinds.has(f));
                }
                if (compiledMetadata._reactiveGraphHeavyTouch.length > 0) {
                    registerComputedRow(itemEl, itemProxy);
                    return;
                }
                dispatcher = createListSinkDispatcher(spec, applyRow, Array.from(leafKinds.keys()), (r) => self._rowElements(r));
                // Liveness tag (see the computed dispatcher above).
                dispatcher.tag = sm.listTag ? sm.listTag(element) : null;
                dispatcher.leafKinds = leafKinds;
                dispatcher.ownedProps = new Set(leafKinds.keys());
                const _safe = self._retireSafe(sm, instance);
                // A suppressing direct writer is stamped where the
                // retire-safe gate allows. Kind-pure style/attr targets must all
                // resolve to ONE non-custom element or the leaf falls back to
                // the sink.
                const resolveSingleTarget = (rowEl, els, targets) => {
                    let el = null;
                    for (let t = 0; t < targets.length; t++) {
                        const tg = targets[t];
                        let te;
                        if (tg.isRoot) te = rowEl;
                        else if (els && tg.elIndex !== undefined) te = els[tg.elIndex];
                        else if (tg.elementPath && tg.elementPath.length) te = rowPathElement(rowEl, tg.elementPath);
                        if (!te) return null;
                        if (el === null) el = te;
                        else if (el !== te) return null;
                    }
                    return el;
                };
                // Dual-stamp: a suppressed (directWriter) leaf ALSO carries the
                // listSink. notifyNode consults the writer first (suppression
                // intact); when the writer self-clears against a stale element
                // it falls THROUGH to the sink, which applies against the live
                // row from the rows-Map and re-stamps; the dispatcher-native
                // self-heal that replaces the per-row effect's edge wake.
                const baseSink = dispatcher.sink;
                // As in the computed dispatcher: beforeUpdate runs ahead of
                // the row's write.
                const _hook = !!(instance && instance.definition && typeof instance.definition.beforeUpdate === 'function');
                dispatcher.sink = (rawItem, key) => {
                    if (_hook) {
                        const live = dispatcher.rows.get(rawItem);
                        if (live && live.isConnected) self._beforeRowWrite(instance);
                    }
                    baseSink(rawItem, key);
                    if (_safe) {
                        const entry = leafKinds.get(key);
                        if (entry && entry.kind !== 'deco') {
                            const rowEl = dispatcher.rows.get(rawItem);
                            if (rowEl && rowEl.isConnected && rowEl._itemData) {
                                dispatcher.stampLeaf(rowEl._itemData, rowEl, key);
                            }
                        }
                    }
                };
                dispatcher.sink._wfList = dispatcher.tag;
                dispatcher.stampLeaf = (proxy, rowEl, prop) => {
                    const entry = leafKinds.get(prop);
                    if (!entry) return;
                    sm.setListSink(proxy, prop, dispatcher.sink);
                    if (_safe && entry.kind !== 'deco') {
                        if (entry.kind === 'text') {
                            // One target by compiled path: a bulk-created row
                            // of a plain text template carries no element
                            // array yet, and the writer needs only this node.
                            const tEl = self._rowElementAt(rowEl, entry.elIdx);
                            if (tEl && tEl._isCustomEl !== true) { self._stampDirectText(sm, proxy, prop, tEl); return; }
                        } else {
                            const el = resolveSingleTarget(rowEl, self._rowElements(rowEl), entry.targets);
                            if (el && el._isCustomEl !== true) {
                                if (entry.kind === 'style') { self._stampDirectStyle(sm, proxy, prop, el, entry.cssProp); return; }
                                self._stampDirectAttr(sm, proxy, prop, el, entry.attrName); return;
                            }
                        }
                    }
                };
                dispatcher.clearLeaf = (proxy, prop) => {
                    // Both slots live on the same node (dual-stamp). Passing
                    // this list's sink keeps another list's stamp on a shared item.
                    sm.clearDirectWriter(proxy, prop);
                    sm.clearListSink(proxy, prop, dispatcher.sink);
                };
                element._wfListSinkDispatcher = dispatcher;
            }
            const raw = sm.toRaw(itemProxy);
            dispatcher.rows.set(rowId(raw, itemEl), itemEl);
            const props = dispatcher.stampProps;
            if (props) for (let p = 0; p < props.length; p++) dispatcher.stampLeaf(itemProxy, itemEl, props[p]);
        };


        // Compute which component-level vars are used ONLY in class bindings.
        // These can be skipped in per-item effects (refresh effect handles them).
        if (compiledMetadata && instance?.state && !element._classOnlyCompDeps) {
            self._computeDeps(compiledMetadata);
            const reservedWords = self._expressionReservedWords;
            const classVars = new Set();
            const otherVars = new Set();

            const addReads = (reads, targetSet) => {
                for (let i = 0; i < reads.length; i++) {
                    const v = reads[i];
                    if (!v || v.startsWith('_') || reservedWords?.has(v)) continue;
                    targetSet.add(v);
                }
            };

            // Class binding vars (exclude whole-binding computed references; those
            // are gated separately below). Root class expression included.
            for (const cb of (compiledMetadata.classBindings || [])) {
                if (cb._deps && cb._deps.kind !== 'computedName') addReads(cb._deps.reads, classVars);
            }

            // Non-class binding vars (text, style, attr, model, show, html, render).
            const otherArrays = [
                compiledMetadata.bindings, compiledMetadata.styleBindings,
                compiledMetadata.attrBindings, compiledMetadata.models,
                compiledMetadata.shows, compiledMetadata.htmlBindings,
                compiledMetadata.renders
            ];
            for (const arr of otherArrays) {
                if (!arr) continue;
                for (const b of arr) { if (b._deps) addReads(b._deps.reads, otherVars); }
            }

            // Root bindings: the class expression feeds classVars; every other root
            // field feeds otherVars.
            if (compiledMetadata.rootBindings?._deps) {
                for (const d of compiledMetadata.rootBindings._deps) {
                    if (d.kind === 'computedName') continue; // gated below
                    if (d.field === 'bindClassExpr') addReads(d.reads, classVars);
                    else addReads(d.reads, otherVars);
                }
            }

            // Class-only = in classVars but NOT in otherVars, and IS component state (not item)
            const classOnly = new Set();
            for (const v of classVars) {
                if (!otherVars.has(v) && instance.state && v in instance.state && !sm?.computed?.[v]) {
                    classOnly.add(v);
                }
            }
            element._classOnlyCompDeps = classOnly;

        }

        // The data-type an item names through the list's data-template-key
        // field: '' for an entry with none.
        const typeOf = (item) => String((item || NO_ITEM)[templateKeyProp] ?? '');

        // Map function - creates DOM element for each item
        // Third parameter isBulkCreation: when true, defer effect creation for better performance
        const mapFn = (itemProxy, index, isBulkCreation) => {
            if (itemProxy == null) itemProxy = NO_ITEM;
            // === POLYMORPHIC TEMPLATE SELECTION ===
            // Select the correct template and compiled metadata for this item
            let itemTemplateContent = templateContent;
            let itemCompiledMetadata = compiledMetadata;
            let itemIsDocFrag = isDocumentFragment;

            if (isPolymorphic && templatesByType) {
                const typeValue = typeOf(itemProxy);
                const typed = templatesByType.get(typeValue);
                if (typed) {
                    itemTemplateContent = typed;
                    itemCompiledMetadata = compiledMetaByType?.get(typeValue) || null;
                } else if (defaultPolyTemplate) {
                    itemTemplateContent = defaultPolyTemplate;
                    itemCompiledMetadata = compiledMetaByType?.get('__default__') || null;
                } else if (__DEV__) {
                    wfError(WF_ERRORS.TEMPLATE_LOOKUP_MISS, { warn: true, context: `No template for type "${typeValue}" in polymorphic list` });
                }
                itemIsDocFrag = itemTemplateContent.nodeType === Node.DOCUMENT_FRAGMENT_NODE;
            }

            // SSR takeover: reuse the server-rendered element for this key if
            // hydration adopted one — the wiring below (metadata refs, element
            // arrays, initial bind, decor, contexts) runs identically on it,
            // repainting any stale server values from the current item.
            let itemEl = null;
            let adoptedRow = false;
            if (__FEATURE_SSR__ && !isPolymorphic && element._ssrAdoptedByKey && element._ssrAdoptedByKey.size) {
                // Key fallback mirrors _trySSRHydrationForMapArray exactly:
                // keyless rows were mapped by index at hydration, so they must
                // be looked up by index here or keyless lists never reuse.
                let adoptKey = itemProxy && itemProxy[keyProp] !== undefined ? itemProxy[keyProp] : this._ssrIndexKey(index);
                let adopted = element._ssrAdoptedByKey.get(adoptKey);
                // A key the page showed as text ("1") is the same key read
                // back as a number (1), and the reverse, as the server-row
                // pairing matches keys. A position's key is never a number
                // or a numeric string.
                if (!adopted) {
                    const other = typeof adoptKey === 'number' ? String(adoptKey)
                        : typeof adoptKey === 'string' && adoptKey.trim() !== '' && !isNaN(adoptKey) ? Number(adoptKey) : undefined;
                    if (other !== undefined && (adopted = element._ssrAdoptedByKey.get(other))) adoptKey = other;
                }
                if (adopted) {
                    element._ssrAdoptedByKey.delete(adoptKey);
                    itemEl = adopted;
                    adoptedRow = true;
                }
            }

            // Clone template (fresh rows, and any item without an adopted match)
            if (!itemEl) {
                const clonedContent = itemTemplateContent.cloneNode(true);
                itemEl = itemIsDocFrag ? clonedContent.firstElementChild : clonedContent;
            }

            if (!itemEl) return { element: null };

            // Only clear display:none (from hidden templates), preserve intentional values like flex/grid.
            // A server row hidden by a data-show whose store is missing stays hidden.
            const rowShowWaits = __FEATURE_SSR__ && adoptedRow && self._ssrRowWaits(itemEl, self._getAttr(itemEl, 'show'));
            if (!rowShowWaits) {
                if (itemEl.style.display === 'none') itemEl.style.display = '';
                itemEl.classList.remove('hidden');
            }

            // Strip data-cloak from the freshly cloned item (root + descendants).
            // The cached template (innerHTMLParts in TemplateSystem) already
            // strips data-cloak, but the cloneNode fallback path may use
            // template sources that bypassed that strip. Belt-and-suspenders
            // so no list-item creation path ever leaves data-cloak alive on
            // a row added after the initial scan.
            if (itemEl.hasAttribute && this._hasAttr(itemEl, 'cloak')) {
                itemEl.removeAttribute('data-cloak');
                itemEl.removeAttribute('data-wf-cloak');
            }
            if (itemEl.querySelectorAll) {
                const cloakedDescendants = itemEl.querySelectorAll(this._attrSelector('cloak'));
                for (let ci = 0; ci < cloakedDescendants.length; ci++) {
                    cloakedDescendants[ci].removeAttribute('data-cloak');
                    cloakedDescendants[ci].removeAttribute('data-wf-cloak');
                }
            }

            // Store context references (same as context rendering). `_rowList`
            // is the list this element is a ROW of, and is what the framework
            // reads. `_listContext` on a container is the list it RENDERS. A
            // row whose root is itself a nested list carries both, so the two
            // cannot share one property. An ordinary row keeps `_listContext`
            // as well, as the documented alias for the list it belongs to.
            itemEl._rowList = context;
            if (!hasChildLists || !this._hasAttr(itemEl, 'list')) itemEl._listContext = context;
            itemEl._listIndex = index;
            itemEl._itemData = itemProxy;

            // Store template type for per-item effect updates
            if (isPolymorphic) {
                itemEl._templateType = typeOf(itemProxy);
            }

            // SSR Support: Mark items rendered with configurable templates
            // This marker helps SSR/hydration identify which template was used
            if (usedTemplateName) {
                itemEl.dataset.wfUsedTemplate = usedTemplateName;
            }

            // Build and cache element references if we have compiled metadata
            if (itemCompiledMetadata) {
                itemEl._bindingElements = self._buildElementsArrayFromMetadata(itemEl, itemCompiledMetadata);
                itemEl._compiledMetadata = itemCompiledMetadata;
            }

            // Apply initial bindings using compiled metadata
            if (itemCompiledMetadata) {
                const componentState = buildComponentState();

                // Text + generic bindings; the decor sequence below owns every
                // style/attr binding (evaluator coverage is total; see
                // _applyRowDecor).
                self._bindWithCompiledMetadata(itemEl, itemProxy,
                    __FEATURE_SSR__ && adoptedRow ? self._ssrRowMetadata(itemEl, itemCompiledMetadata) : itemCompiledMetadata,
                    context, index, context);
                self._applyRowDecor(itemEl, itemProxy,
                    __FEATURE_SSR__ && adoptedRow ? itemEl._compiledMetadata : itemCompiledMetadata, index, data?.length || 0,
                    componentState, instance, context);
            }

            // === INTEGRATION: Handle root element model/show bindings ===
            // This covers data-model and data-show on the item root element itself
            // Read through the prefix helpers (data-wf-model / data-wf-show). A
            // compiled template records whether its root has either, so a row
            // whose template root has neither skips the reads (they could only
            // come back empty).
            const rb = itemCompiledMetadata && itemCompiledMetadata.rootBindings;
            if (!rb || rb.hasModel || rb.hasShow) {
                const ds = { model: self._getAttr(itemEl, 'model'), show: rowShowWaits ? null : self._getAttr(itemEl, 'show') };
                const rootContext = itemCompiledMetadata ? { ...context, componentInstance: instance, listLength: data?.length || 0 } : context;
                self._bindRootElementModelShow(itemEl, itemProxy, ds, index, rootContext);
            }

            // Store binding data for context creation
            itemEl._needsContexts = true;

            // === INTEGRATION: Create action records eagerly for action binding ===
            // This ensures action records exist BEFORE any click events,
            // which is required for proper event delegation and test compatibility
            if (self._contextSystemInitialized) {
                self._ensureItemContexts(itemEl);
            }

            // Process conditionals, nested lists, directives, and portals
            self._applyListItemIntegrations(itemEl, instance, listPath, index, itemProxy, element, context,
                hasConditionals, hasChildLists, hasPortals);

            // Mark element for deferred component initialization (done in onInsert after DOM insertion)
            // This ensures components inside list items have access to _itemData via this.listItem
            // during their beforeInit() lifecycle hook, AND the element is in the DOM when the
            // component's own nested lists/bindings are processed.
            if (hasNestedComponents) {
                needsComponentInitSet.add(itemEl);
            }

            // Store element reference
            const itemKey = itemProxy && itemProxy[keyProp] !== undefined ? itemProxy[keyProp] : index;
            itemElements.set(itemKey, itemEl);

            // For ROOT-level data-render with conditionValue=false, the conditional
            // setup wanted to swap the element for a placeholder, but at that point
            // the element is still detached (in a DocumentFragment) and the swap
            // wouldn't survive bulk insertion. Substitute the placeholder here so
            // the actual list parent receives the placeholder, not the element.
            // Nested data-render handles itself fine because its parent IS attached.
            let insertEl = itemEl;
            if (itemEl._renderContexts) {
                for (const rc of itemEl._renderContexts) {
                    // Only root-level renders need substitution: binding.elementPath
                    // is the empty array for the root element of a list item template.
                    const isRootRender = rc?.binding?.elementPath
                        && Array.isArray(rc.binding.elementPath)
                        && rc.binding.elementPath.length === 0;
                    if (isRootRender && rc.context?.placeholder && rc.context.isRendered === false) {
                        insertEl = rc.context.placeholder;
                        break;
                    }
                }
            }

            // OPTIMIZATION: During bulk creation, defer effect creation to after DOM insertion
            // This moves effect creation outside the critical rendering path
            if (isBulkCreation) {
                // Return element + data for deferred effect creation
                return {
                    element: insertEl,
                    key: itemKey,
                    disposeEffect: null,
                    itemProxy
                };
            }

            // Normal path: every row registers on a per-list dispatcher,
            // general (fully sink-covered fast-touch) or computed (heavy /
            // computed / external / polymorphic). Per-row effects no longer
            // exist; the dispatcher is the whole update mechanism.
            registerRowLeafSinks(itemEl, itemProxy);
            itemEl._wfDisposeEffect = null;
            return { element: insertEl, disposeEffect: null };
        };

        // The list's current length, kept on its context as the array is
        // read (the start of every reconcile, before any row is made or
        // repainted). An item-level computed's `info` argument reads it. Its
        // other source, context.data, is refreshed only by a render from
        // outside, so for a list over a computed or a store `info.length`
        // and `info.last` stayed at the first render's values.
        //
        // A row's template follows its item's data-template-key field, so
        // that field is read here on every item: a write to it runs the
        // reconcile, where rowFits below has the row made again.
        const trackedArrayFn = () => {
            const arr = arrayFn();
            const length = Array.isArray(arr) ? arr.length : 0;
            if (context) context._length = length;
            if (isPolymorphic) for (let i = 0; i < length; i++) typeOf(arr[i]);
            return arr;
        };

        // Set up mapArray with callbacks
        const disposeMapArray = sm.mapArray(
            trackedArrayFn,
            mapFn,
            {
                key: keyProp,
                // A row made from one data-type template cannot show an
                // item that now names another.
                rowFits: isPolymorphic && ((rowEl, item) => !rowEl || rowEl._templateType === typeOf(item)),
                // The list's path, for the reconciler's error message.
                name: listPath,
                // Two items under one key both render, and each keeps its
                // own row; a development build says so, once for the list,
                // since a key is meant to tell the items apart.
                onDuplicateKey: __DEV__ ? (key) => {
                    // The key as text, whatever it is: a report must not
                    // throw (a BigInt has no JSON form, a symbol no implicit
                    // string, an object may refuse to be one).
                    let shown;
                    try { shown = String(key); } catch (_) { shown = 'of type ' + typeof key; }
                    wfError(WF_ERRORS.LIST_DUPLICATE_KEY, {
                        warn: true,
                        context: `List "${listPath}" in component "${instance && instance.name}": two items have the key ${shown} in their "${keyProp}" field`,
                        suggestion: `Give each item its own value in "${keyProp}", or name a field that is unique with data-key`
                    });
                } : undefined,
                // OPTIMIZATION: bulk create fast path; clone a cached row prototype
                // + direct textContent setter writes (see _buildRowsCloneSetter),
                // instead of N cloneNode calls or a serialize+reparse. Non-qualifying
                // templates (polymorphic / custom-element / no innerHTML parts) return
                // null and fall back to the per-item mapFn loop.
                onBulkCreate: (newArray, keyProp, startIndex = 0) => {
                    // SSR takeover mount: adopted elements must be reused by
                    // key, which only the per-item mapFn path does. One-time
                    // cost on the adoption mount only.
                    if (__FEATURE_SSR__ && element._ssrAdoptedByKey && element._ssrAdoptedByKey.size) return null;

                    // Polymorphic lists: different items use different templates,
                    // so innerHTML fast path cannot be used
                    if (isPolymorphic) return null;

                    // Check if template has innerHTML parts for fast path
                    if (!compiledMetadata?.innerHTMLParts || !compiledMetadata?.textAccessors || hasImplicitComputedBindings) {
                        return null; // Fall back to mapFn loop
                    }

                    // Custom elements need property assignment (el.value = x), not innerHTML text content.
                    // The innerHTML fast path generates HTML strings which can't set DOM properties.
                    if (compiledMetadata.hasCustomElements) {
                        return null; // Fall back to mapFn loop
                    }

                    const parts = compiledMetadata.innerHTMLParts;
                    const classEvaluators = compiledMetadata.classEvaluators || [];

                    // Build component state for class evaluators
                    const componentState = buildComponentState();

                    // Build the rows by cloning a cached row prototype and writing
                    // each text binding straight to textContent, batched into one
                    // DocumentFragment (replacing the old serialize-to-HTML-string +
                    // element.innerHTML reparse, which was ~85% of create script).
                    // Returns false only for a degenerate template with no single
                    // root element (unreachable for a normal list item); fall back to
                    // the per-item mapFn path in that case.
                    if (!self._buildRowsCloneSetter(compiledMetadata, instance, newArray, startIndex, element, parts)) {
                        return null;
                    }

                    // Build results array from created rows
                    const rows = element.children;
                    // For append, we need to process only the NEW rows (skip existing)
                    const rowStartIndex = startIndex;
                    // PERF: Pre-allocate results array to avoid 14+ array resizing cycles
                    const resultCount = rows.length - startIndex;
                    const results = new Array(resultCount);
                    let resultIdx = 0;

                    // PERF: Pre-allocate reusable merged context for class bindings.
                    // Uses a Proxy that delegates to the current item, avoiding 10K
                    // object allocations + spread operations in the per-row loop.
                    const needsMergedCtx = classEvaluators && classEvaluators.some(e =>
                        (e.evaluator && e.evaluator._usesMergedContext) || (!e.evaluator && e.expression));
                    let reusableMergedCtx = null;
                    if (needsMergedCtx) {
                        reusableMergedCtx = {
                            ...componentState,
                            _index: 0,
                            _length: newArray.length,
                            _first: false,
                            _last: false
                        };
                    }
                    // What each name the class expressions read is without a
                    // row: a row that has no such field reads this.
                    const copyVars = reusableMergedCtx && compiledMetadata._classCopyVars;
                    const withoutRow = copyVars && copyVars.map((v) => reusableMergedCtx[v]);
                    // One bit for each of those names that some row so far has.
                    // Past 32 names bits are shared, which only repeats a write.
                    let fromRow = 0;

                    // No style, attr, root model or root show binding reaches
                    // this path: a template with any of them never gets
                    // innerHTMLParts (_compileTemplate's canUseInnerHTML), so
                    // the loop below applies class bindings only.

                    // Pre-resolve outside-click actions on row-template children.
                    // Lazy context creation in this bulk path means
                    // _ensureItemContextsFromMetadata isn't reached until the
                    // user clicks INSIDE a row. data-event-outside fires on
                    // clicks OUTSIDE the row, so it must be wired now or it
                    // silently no-ops. Each entry is {actionIndex, methodNames[]}
                    // pre-parsed once per template, not per row.
                    let outsideClickActions = compiledMetadata._outsideClickActions;
                    if (outsideClickActions === undefined) {
                        outsideClickActions = null;
                        if (compiledMetadata.actions) {
                            for (const action of compiledMetadata.actions) {
                                if (!action.hasEventOutside) continue;
                                if (action.isInNestedList || action.isInNestedComponent) continue;
                                const defs = self._parseActions(action.actionName);
                                const methodNames = [];
                                for (const def of defs) {
                                    if (def.methodName) methodNames.push(def.methodName);
                                }
                                if (methodNames.length === 0) continue;
                                if (!outsideClickActions) outsideClickActions = [];
                                outsideClickActions.push({ index: action.index, methodNames });
                            }
                        }
                        compiledMetadata._outsideClickActions = outsideClickActions;
                    }

                    // For append, start from rowStartIndex to skip existing rows.
                    // Read items off the RAW array: the bulk path paints from
                    // values (clone + setter writes), so no per-item Proxy is
                    // needed — or allocated — at create. Consumers that need the
                    // proxy (sink walks, action mutations) wrap on demand via the
                    // cached sm.reactive().
                    const rawNewArray = sm.toRaw(newArray) || newArray;
                    // _applyListItemIntegrations checks the same four things per
                    // row; decide once so a plain template skips the call.
                    const needsIntegrations = hasConditionals || hasChildLists || hasPortals
                        || !!(self._processCustomDirectives && self._customDirectives && self._customDirectives.size > 0);
                    for (let i = rowStartIndex; i < rows.length; i++) {
                        const row = rows[i];
                        if (!row) continue;
                        // Every entry has a row: a null or undefined one
                        // binds to the empty stand-in.
                        let itemProxy = rawNewArray[i];
                        if (itemProxy == null) itemProxy = NO_ITEM;

                        const itemKey = itemProxy[keyProp] !== undefined ? itemProxy[keyProp] : i;

                        // Attach metadata (see the per-item path: _rowList is
                        // the row's list; _listContext is kept on an ordinary
                        // row as the documented alias).
                        row._rowList = context;
                        if (!hasChildLists || !self._hasAttr(row, 'list')) row._listContext = context;
                        row._listIndex = i;
                        row._itemData = itemProxy;

                        // SSR Support: Mark items rendered with configurable templates
                        if (usedTemplateName) {
                            row.dataset.wfUsedTemplate = usedTemplateName;
                        }

                        // The clone+setter path stashed row._bindingElements when
                        // this template's create loop reads it; a plain text
                        // template leaves it to _rowElements (built on first need).
                        row._compiledMetadata = compiledMetadata;

                        // Apply class bindings (skip call entirely when no evaluators)
                        if (classEvaluators.length > 0) {
                            let rowCtx = reusableMergedCtx;
                            if (rowCtx) {
                                // Copy item props into the reused class context from the
                                // RAW target, not the proxy: Object.assign on a reactive
                                // proxy pays ownKeys + per-key descriptor + get traps;
                                // the raw object is a plain copy. Create-time apply isn't
                                // dependency-tracking (the per-item effect wires reactivity
                                // separately), so the copied values are identical.
                                // A plain value has no fields to copy.
                                const rawT = rowFields(sm._proxyTargets?.get(itemProxy) || itemProxy);
                                if (copyVars) {
                                    // Targeted copy: only the props the class expressions
                                    // reference (O(class-expr vars) vs O(item width)). Vars
                                    // absent from the raw item are component-state (or list-
                                    // context) and are skipped, unless an earlier row
                                    // that has the field left its value there.
                                    for (let cvi = 0; cvi < copyVars.length; cvi++) {
                                        const v = copyVars[cvi];
                                        if (v in rawT) {
                                            rowCtx[v] = rawT[v];
                                            fromRow |= 1 << cvi;
                                        } else if (fromRow & (1 << cvi)) {
                                            rowCtx[v] = withoutRow[cvi];
                                        }
                                    }
                                } else {
                                    // Full copy: a null class evaluator's fallback reads
                                    // Object.keys(mergedCtx), so it needs every item prop.
                                    rowCtx = { ...reusableMergedCtx, ...rawT };
                                }
                                rowCtx._index = i;
                                rowCtx._first = i === 0;
                                rowCtx._last = i === newArray.length - 1;
                            }
                            self._applyClassBindingsToRow(row, itemProxy, i, newArray.length, classEvaluators, componentState, instance, context, rowCtx);
                        }

                        // Store binding data for context creation
                        row._needsContexts = true;
                        // This path paints every text without noting its
                        // elements one by one (see _runAppliersAll).
                        row._textPainted = true;

                        // Wire data-event-outside on row-template children.
                        // Must happen eagerly: clicks land outside the row, so
                        // the lazy context-creation path won't trigger. The
                        // EventSystem._setupOutsideClickHandler registry is
                        // idempotent so repeat row mounts (template re-renders,
                        // key reuse) are safe.
                        if (outsideClickActions) {
                            const rowElements = self._rowElements(row);
                            for (let oi = 0; oi < outsideClickActions.length; oi++) {
                                const entry = outsideClickActions[oi];
                                const actionEl = rowElements[entry.index];
                                if (!actionEl) continue;
                                const methodNames = entry.methodNames;
                                const rowCtx = {
                                    item: itemProxy,
                                    index: i,
                                    listContext: context
                                };
                                for (let mi = 0; mi < methodNames.length; mi++) {
                                    const methodName = methodNames[mi];
                                    if (!getContextMethod(instance.context, methodName)) continue;
                                    self._setupOutsideClickHandler(actionEl, instance, methodName, rowCtx);
                                }
                            }
                        }

                        // PERF: Skip eager context creation in bulk path - contexts created lazily on interaction
                        // This was the main performance bottleneck (O(n) context creation during initial render)

                        // Process conditionals, nested lists, directives, and portals
                        // (one call per row only when the template or the app has any).
                        if (needsIntegrations) {
                            self._applyListItemIntegrations(row, instance, listPath, i, itemProxy, element, context,
                                hasConditionals, hasChildLists, hasPortals);
                        }

                        // Store element reference
                        itemElements.set(itemKey, row);

                        // PERF: Index assignment (no array resizing) + minimal object.
                        // Field order matches the reconciler's row entries
                        // ({ key, element, itemProxy, disposeEffect }) so it adopts
                        // these objects as-is instead of copying each into a
                        // fresh entry (1000 allocations per bulk create).
                        results[resultIdx++] = {
                            key: itemKey,
                            element: row,
                            itemProxy: itemProxy,
                            disposeEffect: null
                        };
                    }

                    return results;
                },
                // PERF: Batch insert via DocumentFragment for cloneNode fallback path
                // Collapses N individual appendChild calls into one DOM insertion
                onBulkInsert: (elements) => {
                    const fragment = document.createDocumentFragment();
                    for (let i = 0; i < elements.length; i++) {
                        fragment.appendChild(elements[i]);
                    }
                    element.appendChild(fragment);

                    // Initialize nested components after all items are in DOM
                    for (let i = 0; i < elements.length; i++) {
                        const el = elements[i];
                        if (needsComponentInitSet.has(el)) initRowComponents(el);
                    }
                },
                onInsert: (el, idx) => {
                    if (!el) return;
                    if (__FEATURE_SSR__ && ssrPlace) {
                        const last = ssrPlace.last;
                        if (el.parentNode !== element || (last && !(last.compareDocumentPosition(el) & 4))) {
                            element.insertBefore(el, last ? last.nextSibling : element.firstChild);
                        }
                        ssrPlace.last = el;
                    } else if (idx >= element.children.length) {
                        element.appendChild(el);
                    } else {
                        element.insertBefore(el, element.children[idx]);
                    }

                    // === INTEGRATION: Initialize nested components after DOM insertion ===
                    if (needsComponentInitSet.has(el)) initRowComponents(el);
                },
                onRemove: (el, key) => {
                    if (!el) return;
                    // Clean up before removal
                    if (self._cleanupCustomDirectivesInSubtree) {
                        self._cleanupCustomDirectivesInSubtree(el);
                    }
                    // Tear down nested data-list mapArrays in the removed row (their
                    // effects survive DOM removal otherwise) and prune their
                    // _listContexts entries. Gated on this list actually having
                    // child lists so the common (flat-row) remove hot path skips
                    // the subtree walk entirely. MUST run before
                    // _cleanupContextsInSubtree, which deletes _listContext on
                    // the row and its descendants; the prune keys off that reference.
                    if (hasChildLists) {
                        self._disposeNestedListsInItem(el, instance);
                    }
                    self._cleanupContextsInSubtree(el);
                    self._destroyNestedComponentsInItem(el);
                    // Release the removed row's dispatcher entry + stamped
                    // leaves so the detached element + item object are not pinned
                    // by the rows Map. clearLeaf dispatches directWriter vs listSink.
                    //
                    // OWNERSHIP GUARD: reconcile runs same-key UPDATES before this
                    // removal sweep, and an update can re-home this row's item to
                    // ANOTHER row (positional lists: remove-middle re-binds the
                    // shifted item onto its neighbor's row, then ITS old row lands
                    // here with _itemData still pointing at the re-homed item).
                    // Releasing by _itemData alone would wipe the stamps the
                    // update just wrote and leave a LIVE row deaf. Only release
                    // when the item still maps to the row being removed.
                    const _d = element._wfListSinkDispatcher;
                    if (_d && _d.stampLeaf && el._itemData != null) {
                        const _proxy = el._itemData;
                        const _raw = sm.toRaw(_proxy);
                        const _id = rowId(_raw, el);
                        if (_d.rows.get(_id) === el) {
                            _d.rows.delete(_id);
                            if (_d.computedRows) {
                                // Runtime-discovered stamps: clear + unpin (rawStamps
                                // holds the raw strongly for cleanup bookkeeping).
                                _d.clearRowStamps(_raw);
                            } else {
                                const _props = _d.stampProps;
                                if (_props) for (let p = 0; p < _props.length; p++) _d.clearLeaf(_proxy, _props[p]);
                            }
                        }
                    }
                    el.remove();
                    itemElements.delete(key);
                },
                // PERF: Bulk removal for removing many items at once
                // Uses batched cleanup instead of per-item cleanup
                onBulkRemove: (elements, items) => {
                    if (!elements || elements.length === 0) return;

                    // PERF: Check if this is a full clear using itemElements map size
                    // instead of _getListItems DOM query (avoids Array.from on 10K children + 2 filter passes)
                    const isFullClear = elements.length >= itemElements.size;

                    // Release removed rows' dispatcher entries + stamped
                    // leaves so detached elements + item objects are not pinned
                    // by the rows Map. On a FULL clear the entire item-proxy
                    // subgraph is discarded, so the only thing that must happen is
                    // dropping the rows Map's raw->element pins; a single
                    // rows.clear() replaces the O(n) toRaw + delete + clearLeaf
                    // loop. The per-leaf stamps live on the about-to-be-GC'd item
                    // proxies (and the directWriter self-guards on el.isConnected),
                    // so clearing them is wasted work on full clear. Partial
                    // removals still walk only the removed rows.
                    const _d = element._wfListSinkDispatcher;
                    if (_d && _d.stampLeaf) {
                        if (isFullClear) {
                            _d.rows.clear();
                            // Computed dispatchers must also unpin the raws their
                            // stamp bookkeeping holds strongly (the sinks on the
                            // discarded item subgraph GC with it).
                            if (_d.computedRows) _d.rawStamps.clear();
                        } else {
                            const _props = _d.stampProps;
                            for (let i = 0; i < elements.length; i++) {
                                const _proxy = elements[i] && elements[i]._itemData;
                                if (_proxy == null) continue;
                                const _raw = sm.toRaw(_proxy);
                                const _id = rowId(_raw, elements[i]);
                                // Ownership guard — see onRemove: an earlier
                                // same-key update may have re-homed this item to
                                // a surviving row; releasing by _itemData alone
                                // would deafen it.
                                if (_d.rows.get(_id) !== elements[i]) continue;
                                _d.rows.delete(_id);
                                if (_d.computedRows) {
                                    _d.clearRowStamps(_raw);
                                } else if (_props) {
                                    for (let p = 0; p < _props.length; p++) _d.clearLeaf(_proxy, _props[p]);
                                }
                            }
                        }
                    }

                    // Use optimized batch cleanup (same as context mode)
                    // This does: batched directive cleanup, batched component destruction,
                    // deferred context cleanup - all with minimal querySelectorAll calls
                    self._batchCleanupListItemsWithNestedComponents(elements, hasNestedComponents);

                    // Tear down nested data-list mapArrays in each removed row (the
                    // batch cleanup destroys nested components + item effects but not
                    // nested-list effects). Gated on this list having child lists so
                    // flat lists skip the per-row subtree walk. Runs before DOM
                    // removal so the wrappedDispose walk still sees the subtree.
                    if (hasChildLists) {
                        for (let i = 0; i < elements.length; i++) {
                            self._disposeNestedListsInItem(elements[i], instance);
                        }
                    }

                    if (isFullClear) {
                        // Externally reparented rows first. replaceChildren()
                        // below only empties THIS container, but a DOM-moving
                        // library (SortableJS cross-list drag) may have moved a
                        // tracked row into ANOTHER list before the state update
                        // emptied this one. Left alone, that node survives next
                        // to the destination list's own render of the same item
                        // as a visible duplicate. One child count gates the walk:
                        // when the container holds exactly as many element
                        // children as tracked rows, a row living elsewhere would
                        // have left a gap that only a foreign child could fill
                        // (an equal number moved out and in is the one shape this
                        // cannot see), so the normal clear skips the N parentNode
                        // reads and mutates nothing. A mismatch walks every row.
                        const allRowsInPlace = element.childElementCount === elements.length;
                        if (!allRowsInPlace) {
                            for (let i = 0; i < elements.length; i++) {
                                const el = elements[i];
                                if (el && el.parentNode && el.parentNode !== element) el.remove();
                            }
                        }
                        // Stamp the container for the component-scanning
                        // MutationObserver (see _setupDynamicComponentDetection):
                        // when every child is one of these rows, the childList
                        // record replaceChildren() emits has nothing for it to
                        // find, and its callback skips the N-node walk.
                        if (allRowsInPlace) {
                            // The record reports every removed child node (a
                            // stray text node included), so stamp the childNodes
                            // count the observer will see, not the row count.
                            element._wfOwnedRemoval = element.childNodes.length;
                        }
                        // Full clear: single DOM operation
                        // Template was removed from DOM during setup, so just clear everything
                        element.replaceChildren();
                        // Clear all from map
                        itemElements.clear();
                        // Release scope-captured references to the now-empty list's
                        // PRIOR populated array. These caches live in this list's
                        // mapArray setup closure (shared V8 context with the long-lived
                        // dispose/refresh/effect closures), so a stale reference here
                        // pins the entire prior item-proxy subgraph; each item's graph
                        // node still carries a directWriter that captures its (now
                        // detached) row element, so the rows + their <tr>/<td> DOM never
                        // GC after clear. `_cachedComponentState` spreads the rows proxy
                        // via `{...instance.state}`; `_previousData` is an SSR-only diff
                        // snapshot unused on the mapArray path. Dropping both lets the
                        // emptied array (and its items, nodes, directWriters, DOM) collect.
                        _cachedComponentState = null;
                        _cachedStateVersion = -1;
                        element._previousData = null;
                        element._previousDataLength = 0;
                    } else {
                        // Partial removal: remove specific elements
                        // Batch DOM removals together (browser can optimize)
                        for (let i = 0; i < elements.length; i++) {
                            elements[i].remove();
                        }
                        // Remove specific keys from map
                        for (let i = 0; i < items.length; i++) {
                            itemElements.delete(items[i].key);
                        }
                    }
                },
                onMove: (el, newIdx, oldIdx, refElement, skipDomMove) => {
                    if (!el) return;
                    // Only manipulate DOM if not skipped (element already in correct position)
                    if (!skipDomMove) {
                        // Atomic state-preserving move (focus/media/iframe/animation
                        // survive) when available. The same-parent guard guarantees
                        // the same shadow-including root, so moveBefore cannot throw;
                        // a row a portal or user code reparented falls back to
                        // insertBefore with today's semantics. moveBefore(el, null)
                        // appends, matching the appendChild branch.
                        if (HAS_MOVE_BEFORE && el.parentNode === element) {
                            element.moveBefore(el, refElement || null);
                        } else if (refElement) {
                            element.insertBefore(el, refElement);
                        } else {
                            element.appendChild(el);
                        }
                    }

                    // Always update the canonical row index (even if DOM position
                    // unchanged). List-item action dispatch + per-item effects read
                    // _listIndex directly. This runs once per shifted row in the
                    // single-remove renumber, so it is the remove hot path; keep it
                    // to one write (_bindItemIndex was a redundant mirror, retired).
                    el._listIndex = newIdx;
                },
                // Synchronous effect creation for immediate reactivity
                // Effects must be created before scan() returns so they can respond to mutations
                // that happen immediately after scan() completes
                onDeferredEffects: (deferredItems, currentItems, arrPath) => {
                    if (!deferredItems || deferredItems.length === 0) return;
                    // Component-level deps are extracted here for the component
                    // refresh effect when the initial bulk render runs before the
                    // refresh-effect setup below (mapArray renders synchronously
                    // inside sm.mapArray). The deferred items provide the sample
                    // item the classifier needs.
                    if (compiledMetadata && compiledMetadata._componentDeps === undefined) {
                        const sampleItem = deferredItems[0]?.itemProxy;
                        compiledMetadata._componentDeps = self._extractComponentDeps(compiledMetadata, sampleItem, instance, sm);
                        // Seed computedDependencies for computed component deps.
                        if (compiledMetadata._componentDeps && sm) {
                            for (const dep of compiledMetadata._componentDeps) {
                                if (dep.startsWith('computed:')) {
                                    try { sm.evaluateComputed(dep.slice(9)); } catch (e) { /* ignore */ }
                                }
                            }
                        }
                    }
                    // Every deferred row registers on the per-list dispatcher
                    // (general or computed), the same routing as the normal
                    // path. Per-row effects no longer exist; sink stamps live on
                    // the graph's global node table, so store-item writes reach
                    // them without any _effectDependents registration.
                    let i = 0;
                    for (; i < deferredItems.length; i++) {
                        const data = deferredItems[i];
                        if (!data || !data.element || data.itemProxy == null) continue;
                        if (!data.element.parentNode) continue;
                        registerRowLeafSinks(data.element, data.itemProxy);
                        data.element._wfDisposeEffect = null;
                        i++;
                        break;
                    }
                    // Uniform fast-touch template on the computed dispatcher: once
                    // the first row has built the dispatcher and its owner record,
                    // every further row's registration is exactly two inserts
                    // (rows map, owner record). Do them here instead of routing
                    // each row through registerRowLeafSinks -> registerComputedRow
                    // -> registerWalk -> setListOwner; this path runs once per
                    // page load, cold, and the four calls per row were a fifth of
                    // the create script. Bulk-created rows were inserted by this
                    // same effect run, so the parentNode guard is not needed.
                    const d = element._wfListSinkDispatcher;
                    if (d && d.computedRows && d.owner && !isPolymorphic
                        && compiledMetadata && compiledMetadata._reactiveGraphFastTouch && sm.setListOwner) {
                        const rows = d.rows, owner = d.owner;
                        for (; i < deferredItems.length; i++) {
                            const data = deferredItems[i];
                            if (!data || !data.element || data.itemProxy == null) continue;
                            const raw = sm.toRaw(data.itemProxy);
                            rows.set(rowId(raw, data.element), data.element);
                            sm.setListOwner(raw, owner);
                            data.element._wfDisposeEffect = null;
                        }
                        return;
                    }
                    for (; i < deferredItems.length; i++) {
                        const data = deferredItems[i];
                        if (!data || !data.element || data.itemProxy == null) continue;
                        if (!data.element.parentNode) continue;
                        registerRowLeafSinks(data.element, data.itemProxy);
                        data.element._wfDisposeEffect = null;
                    }
                },
                // === CRITICAL: Handle existing item proxy updates ===
                // Called when mapArray reuses an element but the item proxy has changed
                // This happens when array is replaced (e.g., state.items = [...]) with same keys
                onItemUpdate: (itemEl, newItemProxy, oldItemProxy, index) => {
                    if (newItemProxy == null) newItemProxy = NO_ITEM;
                    // Update element's item data reference
                    itemEl._itemData = newItemProxy;
                    itemEl._listIndex = index;

                    // Same-key replace: when a row keeps its element but its
                    // item object changes, the listSink stamped on the old object's
                    // leaves no longer points reactivity at this row. Move the rows
                    // entry, clear the old leaves, re-stamp the new ones, and refresh
                    // the row text (the per-item effect's mRefresh re-track has no node
                    // for retired rows).
                    const _dispatcher = element._wfListSinkDispatcher;
                    if (_dispatcher && _dispatcher.computedRows) {
                        // Runtime-discovered surface: move the rows entry, drop the
                        // old raw's stamps, and re-walk the NEW proxy's deps under
                        // the frame (stamping its leaves + linking any new shared
                        // deps). DOM application is the !willRefresh apply below.
                        const newRaw = sm.toRaw(newItemProxy);
                        const oldRaw = oldItemProxy != null ? sm.toRaw(oldItemProxy) : null;
                        if (oldRaw !== newRaw) {
                            _dispatcher.rows.delete(rowId(oldRaw, itemEl));
                            if (oldRaw) _dispatcher.clearRowStamps(oldRaw);
                        }
                        _dispatcher.rows.set(rowId(newRaw, itemEl), itemEl);
                        _dispatcher.registerWalk(itemEl, newItemProxy);
                    } else if (_dispatcher && _dispatcher.stampLeaf) {
                        const spec = _dispatcher.spec;
                        const props = _dispatcher.stampProps || spec.emitters.map(e => e.reads[0]);
                        const newRaw = sm.toRaw(newItemProxy);
                        const oldRaw = oldItemProxy != null ? sm.toRaw(oldItemProxy) : null;
                        if (oldRaw !== newRaw) {
                            _dispatcher.rows.delete(rowId(oldRaw, itemEl));
                            if (oldRaw) for (let p = 0; p < props.length; p++) {
                                _dispatcher.clearLeaf(oldItemProxy, props[p]);
                            }
                        }
                        _dispatcher.rows.set(rowId(newRaw, itemEl), itemEl);
                        for (let p = 0; p < props.length; p++) {
                            _dispatcher.stampLeaf(newItemProxy, itemEl, props[p]);
                        }
                        // Text refresh; class (if any) is re-applied by the existing
                        // onItemUpdate apply sequence below.
                        applyRowTextUpdate(spec, self._rowElements(itemEl), newRaw, itemEl, null);
                    }

                    // No registry contexts to reindex here: per-item data-show/data-bind
                    // resolve through the row's item proxy + the per-item effect.

                    // Update nested list contexts with the new parent proxy
                    const childListPaths = self._listRelationships.get(context.path) || new Set();
                    childListPaths.forEach(childPath => {
                        const nestedListElements = self._nestedListsOfRow(itemEl, childPath, self._attrSelector('list', childPath));
                        nestedListElements.forEach(nestedListEl => {
                            const childContext = nestedListEl._listContext;
                            if (childContext) {
                                // Update the parent item proxy reference
                                childContext._parentItemProxy = newItemProxy;
                                childContext._parentIndex = index;

                                // A shared source ($store.path, or a dotted path
                                // the component declares) is not a field of the
                                // item: nothing to refresh.
                                if (self._rowListReadsComponent(instance, childPath)) return;

                                // Refresh the nested list against the new parent
                                // item, whatever the new item holds: an object
                                // without the array empties the list, and the
                                // refresh is what makes the nested effect read
                                // the NEW item, so an array assigned to it later
                                // renders. (Refreshing only when the new item had
                                // an array kept the old rows and left the effect
                                // listening to the object that was replaced.)
                                //
                                // The nested mapArray's arrayFn reads its data live
                                // through childContext._parentItemProxy[childPath],
                                // which we just repointed to newItemProxy above. So
                                // refreshing the existing nested reconcile effect
                                // re-diffs the new array against the preserved prev
                                // (reusing/moving keyed children) instead of disposing
                                // and rebuilding the whole nested subtree (which
                                // re-created every nested row on each parent update).
                                if (nestedListEl._mapArrayInitialized && nestedListEl._refreshMapArray) {
                                    nestedListEl._refreshMapArray();
                                } else {
                                    const nestedData = self._rowListValue(newItemProxy, childPath, instance, index, childContext);
                                    self._renderList(nestedListEl, Array.isArray(nestedData) ? nestedData : [], childContext, instance);
                                }
                            }
                        });
                    });

                    // Child components in the row keep their elements: point
                    // their props at the new item.
                    if (hasNestedComponents) {
                        self._updateNestedComponentPropsInItem(itemEl, newItemProxy, listPath);
                    }

                    // Rebind the element with the new proxy. This is the row's
                    // sole binding application on a same-key replace (per-row
                    // effects no longer exist).
                    // A row of a polymorphic list has the metadata of its own template.
                    const rowMetadata = isPolymorphic ? itemEl._compiledMetadata : compiledMetadata;
                    if (rowMetadata) {
                        const componentState = buildComponentState();
                        const listLength = element.children.length;

                        // Renders FIRST, through the ROW's own records (mirrors
                        // the per-row effect's rebind order). Without this an
                        // effect-less row's RenderRecords go stale on a same-key
                        // replace (nothing re-evaluates them against the new
                        // item) and a later targeted render write then sees
                        // "no change" against an inverted isRendered.
                        if (rowMetadata.renders?.length > 0 && itemEl._renderContexts) {
                            const renderCtx = {
                                componentState: instance?.state || {},
                                componentInstance: instance,
                                itemIndex: index,
                                listLength: listLength,
                                listContext: context
                            };
                            const renderChanged = self._executeRenders(itemEl._renderContexts, newItemProxy, renderCtx);
                            if (renderChanged) {
                                itemEl._cachedElementsArray = null;
                                itemEl._bindingElements = null;
                            }
                        }

                        // Text + generic bindings, then the shared decor
                        // sequence (same composition as mapFn initial render and
                        // the computed dispatcher's applyRowFull).
                        self._bindWithCompiledMetadata(itemEl, newItemProxy,
                            __FEATURE_SSR__ && ssrRows && itemEl._ssrLate ? self._ssrRowMetadata(itemEl, compiledMetadata) : rowMetadata,
                            context, index, context);
                        self._applyRowDecor(itemEl, newItemProxy,
                            __FEATURE_SSR__ && ssrRows && itemEl._ssrLate ? itemEl._compiledMetadata : rowMetadata, index, listLength,
                            componentState, instance, context);
                    }
                },
                // === CRITICAL: Handle list length changes ===
                // Called after all operations complete to update class bindings that use list context variables
                // (_first, _last, _index, _length) which change when list length changes
                onComplete: (newArray, oldLength, newLength) => {
                    // The takeover's leftover server rows go before the
                    // position pass below, which reads the rows in the DOM;
                    // later inserts are placed by index.
                    if (__FEATURE_SSR__) {
                        ssrDropLeftovers();
                        ssrPlace = null;
                    }
                    // Re-apply the per-row bindings whose value moves when list
                    // positions shift: class/attr/text/show/render that read the
                    // position frame (usesListContextVariables), PLUS show/render
                    // conditionals that resolve through an item-level computed which
                    // can read the frame internally (e.g. data-show="onLast", no
                    // literal _last token). Both cases run through the one sweep now —
                    // the applier engine's FILTER_INDEX pass covers the computed
                    // conditional, so the former separate re-eval pass is gone.
                    //
                    // What "reads position" means is worked out once per
                    // compiled template (_positionReaders): a position token
                    // in any binding, or a binding that names an item-level
                    // computed declaring its index parameter.
                    let any = false, decor = false;
                    if (isPolymorphic && compiledMetaByType) {
                        for (const meta of compiledMetaByType.values()) {
                            const p = self._positionReaders(meta, instance);
                            if (p !== null && p.any) any = true;
                            if (p !== null && p.decor) decor = true;
                            if (meta.usesListContextVariables || self._listHasComputedConditional(meta, instance)) any = true;
                        }
                    }
                    const pos = self._positionReaders(compiledMetadata, instance);
                    if (pos !== null) { if (pos.any) any = true; if (pos.decor) decor = true; }
                    if (any
                        || compiledMetadata?.usesListContextVariables
                        || self._listHasComputedConditional(compiledMetadata, instance)) {
                        // Class, style and attribute bindings are re-applied
                        // by the engines the first paint uses, which take the
                        // component's state as one object.
                        const componentState = decor ? sm.untrack(() => buildComponentState()) : null;
                        self._updateListContextClassBindings(element, newArray, context, instance, 0, componentState);
                    }
                    // The rows are a select's options: show its value again.
                    if (isOptionHost) reapplySelectValue(element);
                }
            }
        );

        // SSR takeover cleanup (normally already done by onComplete).
        if (__FEATURE_SSR__) {
            ssrDropLeftovers();
            ssrPlace = null;
        }

        // Store dispose function and mark as initialized
        element._mapArrayInitialized = true;
        element._disposeMapArray = disposeMapArray;
        // In-place refresh handle (set by reconcile): lets a parent list that
        // reuses this element on a parent-item-identity change re-diff this list
        // against its preserved prev instead of tearing it down and rebuilding.
        element._refreshMapArray = disposeMapArray && disposeMapArray.__refresh;
        element._mapArrayItemElements = itemElements;

        // === COMPONENT REFRESH EFFECT ===
        // Single effect that watches component-level deps (e.g., selectedId) and
        // refreshes only the affected binding types on existing items.
        // Per-item effects only register COMPUTED deps (via touchComponentLevel above).
        // Simple state vars are handled here: O(2) key lookup for selection patterns,
        // O(n) lightweight fallback for other patterns. Either way, avoids 1000 full
        // per-item effect re-runs that each rebuild componentState + all bindings.
        // A list with data-template-key follows what any of its templates reads,
        // and paints each row's classes from the row's own template.
        const compDeps = new Set();
        const classEvals = [];
        const classChains = new Map(); // chain -> its value when last read
        for (const metadata of (isPolymorphic && compiledMetaByType ? compiledMetaByType.values() : [compiledMetadata])) {
            if (!metadata) continue;
            if (metadata._componentDeps === undefined) {
                const sampleItem = !isPolymorphic && data?.length > 0 ? data[0] : null;
                metadata._componentDeps = self._extractComponentDeps(metadata, sampleItem, instance, sm);
            }
            if (metadata._componentDeps) for (const dep of metadata._componentDeps) compDeps.add(dep);
            if (metadata.classEvaluators) classEvals.push(...metadata.classEvaluators);
            self._computeDeps(metadata);
            for (const chain of rowChains(metadata, true)) {
                if (!inState(chain, !isPolymorphic && data?.length > 0 ? data[0] : null)) continue;
                // A selection (id === selected) is followed by its value alone.
                if (classUseOf(metadata.classEvaluators || [], chain.parts[0], keyProp) !== 1) continue;
                compDeps.add(chain.parts[0]);
                classChains.set(chain, null);
            }
        }
        // Hoisted so wrappedDispose below can clean it up when the list is
        // disposed mid-life (not just on component destroy). Otherwise each
        // re-render leaks the previous refresh effect.
        let disposeRefreshEffect = null;
        if (compDeps.size > 0 && sm && instance) {
            let isFirstRefresh = true;
            const classUse = new Map(); // dep -> how the row's classes read it
            disposeRefreshEffect = sm.createEffect(() => {
                // Read component-level deps to register as dependencies of THIS effect
                for (const dep of compDeps) {
                    if (dep.startsWith('computed:')) {
                        sm._registerComponentDep(dep);
                    } else {
                        try { const _ = instance.state[dep]; } catch (e) { /* ignore */ }
                    }
                }
                let insideMoved = false;
                for (const [chain, before] of classChains) {
                    const inside = follow(chain)();
                    if (inside === before) continue;
                    classChains.set(chain, inside);
                    insideMoved = true;
                }

                // Skip DOM work on first run (items are already rendered by mapArray)
                // But DO capture initial dep values for old/new tracking
                if (isFirstRefresh) {
                    isFirstRefresh = false;
                    if (!element._prevCompDepValues) element._prevCompDepValues = {};
                    for (const dep of compDeps) {
                        if (!dep.startsWith('computed:')) {
                            element._prevCompDepValues[dep] = instance.state[dep];
                        }
                    }
                    return;
                }

                // FAST PATH: For simple component state changes (like selectedId),
                // only update the items whose class actually changes: O(2) not O(n).
                // Track previous dep values to find old + new affected items.
                const children = element.children;
                const dataLen = children.length;

                // Build current component state once (same cached builder the
                // per-row effects and the dispatcher applier use).
                const componentState = sm.untrack(() => buildComponentState());

                if (classEvals.length) {
                    // Refresh one row's classes through the shared row applier in
                    // diff-and-remove mode; this channel owns drop-out for
                    // component-dep-driven changes (deselect removes the class).
                    // Merged-context evaluators get an EAGER per-row ctx
                    // (componentState + positionals + item keys, item wins):
                    // the applier's lazy-proxy ctx routes every read through the
                    // reactive item proxy's traps, which measured +19% script
                    // time on selection-heavy updates vs this plain-object build.
                    let refreshNeedsMerged = false;
                    for (const ev of classEvals) {
                        if ((ev.evaluator && ev.evaluator._usesMergedContext) || (!ev.evaluator && ev.expression)) {
                            refreshNeedsMerged = true;
                            break;
                        }
                    }
                    const refreshRowClass = (row, itemProxy, idx) => {
                        let merged = null;
                        if (refreshNeedsMerged) {
                            merged = { ...componentState, _index: idx, _length: dataLen, _first: idx === 0, _last: idx === dataLen - 1 };
                            if (itemProxy) {
                                const keys = Object.keys(itemProxy);
                                for (let k = 0; k < keys.length; k++) merged[keys[k]] = itemProxy[keys[k]];
                            }
                        }
                        self._applyClassBindingsToRow(row, itemProxy, idx, dataLen,
                            __FEATURE_SSR__ && ssrRows && row._ssrLate ? self._ssrRowMetadata(row, compiledMetadata).classEvaluators
                                : isPolymorphic ? row._compiledMetadata?.classEvaluators || [] : classEvals,
                            componentState, instance, context, merged);
                    };

                    // A selection (id === selected) moves the classes of two
                    // rows, the ones whose keys are the old and new values,
                    // and those are found by key. Any other change can move
                    // the classes of every row.
                    const itemElements = element._mapArrayItemElements;
                    const prev = element._prevCompDepValues || (element._prevCompDepValues = {});
                    const selected = new Set();
                    let all = !itemElements || insideMoved;
                    for (const dep of compDeps) {
                        if (dep.startsWith('computed:')) continue;
                        const newVal = componentState[dep];
                        const oldVal = prev[dep];
                        prev[dep] = newVal;
                        let use = classUse.get(dep);
                        if (use === undefined) classUse.set(dep, use = classUseOf(classEvals, dep, keyProp));
                        if (use === 1) {
                            if (newVal !== oldVal) all = true;
                        } else if (use && newVal !== oldVal) {
                            for (const key of [oldVal, newVal]) {
                                if (key == null) continue;
                                const row = itemElements && itemElements.get(key);
                                if (row && row._itemData) selected.add(row);
                                // No such key, or (with ==) one of another type.
                                else all = true;
                            }
                        }
                    }

                    if (!all && selected.size) {
                        for (const row of selected) refreshRowClass(row, row._itemData, row._listIndex ?? 0);
                    } else {
                        for (let i = 0; i < dataLen; i++) {
                            const row = children[i];
                            if (!row || row.tagName === 'TEMPLATE') continue;
                            const itemProxy = row._itemData;
                            if (itemProxy == null) continue; // 0, '' and false are rows
                            refreshRowClass(row, itemProxy, row._listIndex ?? i);
                        }
                    }
                }
            });

        }

        // Wrap element._disposeMapArray so it ALSO disposes:
        //   - any nested data-list mapArrays inside this list's subtree
        //     (popover lists, sub-lists, etc.), so they don't leak when a
        //     parent row is removed or a parent list is re-rendered;
        //   - this list's refresh effect (the component-level dep watcher
        //     created above), which previously was only cleaned up on
        //     component destroy.
        //
        // Without these, onItemUpdate's nested-list re-render path
        // (`_disposeMapArray()` + `_renderList()`) would dispose only the
        // structural + per-row item effects of the re-rendered list, leaving
        // every nested popover list's structural + refresh + item effects
        // alive. PM-demo measurement showed ~900 leaked effects per priority
        // change, ballooning subsequent select/deselect latency.
        const baseDisposeMapArray = disposeMapArray;
        // The destroy-time cleanup registered below; wrappedDispose drops it
        // from instance._mapArrayCleanups once it has run, so a list disposed
        // mid-life (data-render removal, template re-render, late-entity wake)
        // does not leave a closure retaining its detached element until
        // component destroy. Measured: one retained list per data-render
        // reveal before this.
        let registeredCleanup = null;
        const wrappedDispose = () => {
            // Walk descendants for nested mapArrays. querySelectorAll returns
            // document order; each nested dispose nulls its own _disposeMapArray
            // when done, so later iterations that re-encounter an already-
            // disposed inner list skip cleanly.
            if (element.querySelectorAll) {
                const nestedListEls = element.querySelectorAll('[data-list], [data-wf-list]');
                for (let i = 0; i < nestedListEls.length; i++) {
                    const nested = nestedListEls[i];
                    if (nested !== element && nested._disposeMapArray) {
                        try { nested._disposeMapArray(); } catch (e) { /* ignore */ }
                        nested._mapArrayInitialized = false;
                        nested._disposeMapArray = null;
                    }
                }
            }
            if (disposeRefreshEffect) {
                try { disposeRefreshEffect(); } catch (e) { /* ignore */ }
            }
            for (const [key, inside] of followed) releaseChain(instance, key, inside);
            followed.clear();
            // Computed-template dispatcher: dispose its stable shared-dep effect
            // and drop the dispatcher so a re-render rebuilds against the fresh
            // closure world (static dispatchers hold no effect and can persist).
            const _cd = element._wfListSinkDispatcher;
            if (_cd && _cd.computedRows) {
                try { _cd.dispose(); } catch (e) { /* ignore */ }
                element._wfListSinkDispatcher = null;
            } else if (_cd) {
                // A static dispatcher persists for reuse. Its tag is released
                // now and renewed when a re-render reuses it; the stamps it
                // leaves on items are not walked here (O(rows) on every
                // teardown): a sink whose tag is released is dropped by the
                // graph on the next write to its leaf (notifyNode), so it
                // cannot hide another list's stamp. Rows re-register when a
                // re-render reuses the dispatcher.
                _cd.rows.clear();
                if (sm.releaseListTag) sm.releaseListTag(_cd.tag);
            }
            baseDisposeMapArray();
            if (registeredCleanup && instance && instance._mapArrayCleanups) {
                const idx = instance._mapArrayCleanups.indexOf(registeredCleanup);
                if (idx !== -1) instance._mapArrayCleanups.splice(idx, 1);
            }
        };
        element._disposeMapArray = wrappedDispose;

        // Set up event delegation on the container element
        // This allows events to bubble from items to the container
        self._ensureListEventDelegation(element, instance, listPath);

        // Store previous data for compatibility
        element._previousData = data;
        element._previousDataLength = data?.length || 0;

        // Register cleanup on component destroy. Use the wrapped dispose so
        // component teardown also tears down nested data-lists + refresh
        // effects, not just the top-level mapArray.
        if (instance && !instance._mapArrayCleanups) {
            instance._mapArrayCleanups = [];
        }
        if (instance) {
            registeredCleanup = () => {
                wrappedDispose();
                element._mapArrayInitialized = false;
                element._disposeMapArray = null;
                element._mapArrayItemElements = null;
            };
            instance._mapArrayCleanups.push(registeredCleanup);
        }
    },

    /**
     * Check if a list is involved in nesting (either as parent or child)
     * @param {string} listPath - The list path to check
     * @returns {boolean} - True if list has children OR is a child of another list
     */
    // Group lists by component ID for efficient processing
    _groupListsByComponent(listElements)
    {
        const listsByComponent = new Map();

        for (const list of listElements)
        {
            const {componentId} = list;
            if (!listsByComponent.has(componentId))
            {
                listsByComponent.set(componentId, []);
            }
            listsByComponent.get(componentId).push(list);
        }

        return listsByComponent;
    },

    /**
     * Bulk create fast path: build rows by cloning a cached row prototype and
     * writing each text binding straight to el.textContent, batched into one
     * DocumentFragment insert. (Replaced the older serialize-to-HTML-string +
     * element.innerHTML reparse, which was ~85% of create script; cloneNode +
     * direct setter writes is the ~4.4us/row ceiling-test approach.)
     *
     * Output is DOM-identical to the old innerHTML path: every text binding in a
     * qualifying template is a plain (non-expression/computed/props/listvar) path,
     * textContent coercion is null -> '', numbers via '' + n, else String, and
     * textContent is inherently injection-safe so no HTML-escape pass is needed
     * (the old path escaped into an HTML string; this writes text directly). Root
     * text bindings (whole-row textContent) are handled here too.
     *
     * Class bindings, the per-row effect, integrations, and the elements array
     * are applied UNCHANGED by the caller's downstream loop (which reuses the
     * row._bindingElements stashed here).
     *
     * @param {Object} compiledMetadata - Template metadata (bindings, elementPaths, innerHTMLParts)
     * @param {Object} instance - Component instance for state/computed access
     * @param {Array} data - Full data array (item proxies)
     * @param {number} startIndex - First item index to render (0 = full create, >0 = append)
     * @param {HTMLElement} element - List container (also the prototype parse context)
     * @param {Array} parts - Pre-split template parts (token-free row HTML = parts.join(''))
     * @returns {boolean} true if rows were built; false only for a degenerate
     *   template with no single root element (caller falls back to the mapFn path).
     * @private
     */
    _buildRowsCloneSetter(compiledMetadata, instance, data, startIndex, element, parts) {
        // Lazily build + cache the row prototype. parts.join('') is the row HTML
        // with empty bind sites (tokens already removed), whitespace already
        // collapsed, framework attrs already stripped. Parsing it inside a clone
        // of the list element reproduces element.innerHTML's parse context, so
        // table-section rows (<tr>/<td>) survive exactly as the innerHTML path
        // would build them.
        let proto = compiledMetadata._rowPrototype;
        if (proto === undefined) {
            const shell = element.cloneNode(false);
            shell.innerHTML = parts.join('');
            proto = shell.firstElementChild || null;
            compiledMetadata._rowPrototype = proto;
        }
        if (!proto) return false; // no single-element row prototype; caller falls back

        const bindings = compiledMetadata.bindings;
        const bcount = bindings.length;
        const endIndex = data.length;
        const listLength = data.length;
        const state = instance?.state || {};
        const computed = instance?.stateManager?.computed || {};
        const stateManager = instance?.stateManager;

        // Root text binding (data-bind on the row root): its value becomes the whole
        // row's textContent. Such templates have no surviving child bindings (root
        // textContent replaces children), so bcount is 0 in that case.
        const rootBindPath = (compiledMetadata.rootBindings && compiledMetadata.rootBindings.hasBind)
            ? compiledMetadata.rootBindings.bindPath : null;

        // needsProxy: simple flat item props are read directly (bypassing the Proxy
        // GET trap); dotted / context / state / computed paths go through a shared
        // merged-context proxy.
        const _isComplex = p => !p || /[.[]/.test(p) || p.startsWith('_') || p === '$item' || p === '$this' || (p in state) || (p in computed);
        const needsProxy = bindings.some(b => _isComplex(b.path)) || (rootBindPath != null && _isComplex(rootBindPath));

        let currentItem = null;
        let currentIndex = 0;
        let mergedContext = null;
        if (needsProxy) {
            mergedContext = new Proxy({}, {
                get(target, prop) {
                    // Whole-item reference, as BindingResolver reads it.
                    if (prop === '$item' || prop === '$this') return currentItem;
                    if (prop === '_index') return currentIndex;
                    if (prop === '_length') return listLength;
                    if (prop === '_first') return currentIndex === 0;
                    if (prop === '_last') return currentIndex === listLength - 1;
                    if (currentItem != null && typeof currentItem === 'object' && prop in currentItem) {
                        return currentItem[prop];
                    }
                    if (prop in state) return state[prop];
                    if (prop in computed && stateManager) {
                        try { return stateManager.evaluateComputed(prop); } catch (e) { return undefined; }
                    }
                    return undefined;
                }
            });
        }
        const rootAccessor = rootBindPath ? this._createPropertyAccessor(rootBindPath) : null;

        // PERF: read items off the RAW array, not the reactive proxy. data[i] would
        // fire the array GET trap (creating/caching a per-row proxy) and each
        // item[path] read would fire an object GET trap (~3 trap dispatches/row over
        // 10k rows is the bulk of the create "(program)" cost. Create-time text/value
        // reads are not dependency-tracking (the per-item effect wires reactivity
        // separately from the proxy), so the raw values are identical. Mirrors the
        // raw-target reads already used by the class-copy path and the remove fast path.
        // The ReactiveGraph facade unwraps through toRaw (the RSM-era
        // _proxyTargets lookup is undefined there, which silently left this
        // reading the proxy: 1000 tree-proxy allocations + cache inserts per
        // create for items nothing at create time needs wrapped).
        const rawData = (stateManager && typeof stateManager.toRaw === 'function')
            ? (stateManager.toRaw(data) || data)
            : (stateManager?._proxyTargets?.get(data) || data);

        // Compiled (composed-emitter) text path: for the flat item-prop shape
        // (the !needsProxy fast path), run a per-template emitter set instead of
        // the inline loop. Output is byte-identical by construction (same raw
        // reads, same shared __wf_str writer); class/style/attr and the per-row
        // update effect are applied later by the caller, untouched. A dev
        // shadow-compare verifies the first row against the generic build and
        // disables the path on any mismatch. Force-generic mode or the proxy
        // path opt out.
        // The mode override and the shadow-compare's disable flag are
        // development-only: a production build always takes the composed
        // path when it can.
        const _textSpec = (!needsProxy && !(__DEV__ && (getRowCompileMode() === 'generic' || compiledMetadata._rowCompileDisabled)))
            ? getTextEmitters(compiledMetadata) : null;
        let _shadowChecked = compiledMetadata._rowCompileShadowChecked === true;
        // Plain text templates write by element path and leave the row's
        // binding-element array to be built on first need (_rowElements): the
        // eager array (an allocation plus a walk over every compiled path, per
        // row) was the largest framework-only cost of bulk create, and most
        // rows are never touched afterwards. Templates whose create loop reads
        // the array keep the eager build (_createNeedsRowElements).
        const _lazyEls = _textSpec !== null && _textSpec.byPath === true
            && !this._createNeedsRowElements(compiledMetadata);

        const fragment = document.createDocumentFragment();
        for (let i = startIndex; i < endIndex; i++) {
            // A primitive list's 0, '' or false is a row like any other, and
            // so is a null or undefined entry, which binds to the empty
            // stand-in.
            let item = rawData[i];
            if (item == null) item = NO_ITEM;

            const row = proto.cloneNode(true);
            if (_lazyEls) {
                applyRowTextByPath(_textSpec, row, item);
                if (__DEV__ && !_shadowChecked) {
                    _shadowChecked = true;
                    compiledMetadata._rowCompileShadowChecked = true;
                    shadowCompareRow(compiledMetadata, row, item, proto,
                        (r) => this._buildElementsArrayFromMetadata(r, compiledMetadata));
                }
                fragment.appendChild(row);
                continue;
            }
            const els = this._buildElementsArrayFromMetadata(row, compiledMetadata);

            if (needsProxy) {
                currentItem = item;
                currentIndex = i;
                for (let j = 0; j < bcount; j++) {
                    const b = bindings[j];
                    const el = els[b.index];
                    if (!el) continue;
                    const acc = b._textAccessor || (b._textAccessor = this._createPropertyAccessor(b.path));
                    const v = acc(mergedContext);
                    el.textContent = __wf_str(v);
                }
                if (rootBindPath) {
                    const rv = rootAccessor(mergedContext);
                    row.textContent = __wf_str(rv);
                }
            } else if (_textSpec) {
                // COMPILED PATH: run the per-template text-emitter set.
                applyRowText(_textSpec, els, item, row);
                if (__DEV__ && !_shadowChecked) {
                    _shadowChecked = true;
                    compiledMetadata._rowCompileShadowChecked = true;
                    shadowCompareRow(compiledMetadata, row, item, proto,
                        (r) => this._buildElementsArrayFromMetadata(r, compiledMetadata));
                }
            } else if (__DEV__) {
                // FAST PATH: all bindings are simple item properties; direct read,
                // direct textContent write, no calls (the flat text-row shape).
                // Development only (the forced generic mode, or a template the
                // shadow-compare disabled): in production _textSpec is null here
                // only for a template with no text binding at all, where this
                // writes nothing.
                for (let j = 0; j < bcount; j++) {
                    const b = bindings[j];
                    const el = els[b.index];
                    if (!el) continue;
                    const v = item[b.path];
                    el.textContent = __wf_str(v);
                }
                if (rootBindPath) {
                    const rv = item[rootBindPath];
                    row.textContent = __wf_str(rv);
                }
            }

            // Stash the elements array so the caller's downstream per-row loop
            // reuses it instead of walking the element paths a second time.
            row._bindingElements = els;
            fragment.appendChild(row);
        }

        // Stamp the container for the component-scanning MutationObserver (see
        // _setupDynamicComponentDetection) when the insert below yields a
        // pure-add record (append, or a full create into an empty container):
        // rows initialize their own nested components, so the observer can
        // skip walking the N added nodes. A full create over existing children
        // yields a mixed record, which the observer walks as before.
        const added = fragment.childNodes.length;
        if (added > 0 && (startIndex !== 0 || element.childNodes.length === 0)) {
            element._wfOwnedAddition = added;
        }
        if (startIndex === 0 && element.firstChild) {
            // FULL CREATION over existing children: clear then insert,
            // mirroring the old element.innerHTML = ...
            element.replaceChildren(fragment);
        } else {
            // Append, or a full creation into an already-empty container (the
            // normal case): one insert. replaceChildren on an empty container
            // costs about 0.1 ms more per 1000 rows than appendChild for the
            // same resulting DOM.
            element.appendChild(fragment);
        }
        return true;
    },

    /**
     * Whether the bulk create loop itself reads a row's binding-element array:
     * style or attr bindings (root or child), a non-root class evaluator, or a
     * data-event-outside action. A plain text template (text bindings, a root
     * class, ordinary child actions) does not, and its rows leave the array to
     * _rowElements. Cached on the metadata.
     * @private
     */
    _createNeedsRowElements(md) {
        let v = md._createNeedsElements;
        if (v !== undefined) return v;
        v = false;
        // (Style and attr bindings never reach the bulk path, the only
        // caller: see canUseInnerHTML in _compileTemplate.)
        const ce = md.classEvaluators;
        if (ce) for (let i = 0; i < ce.length; i++) { if (!ce[i].isRoot) { v = true; break; } }
        const acts = md.actions;
        if (!v && acts) for (let i = 0; i < acts.length; i++) { if (acts[i].hasEventOutside) { v = true; break; } }
        md._createNeedsElements = v;
        return v;
    },

    /**
     * Create a merged state object with lazy computed property evaluation
     * Uses Proxy to avoid evaluating unused computed properties
     *
     * @param {Object} instance - Component instance (optional)
     * @param {Object} item - List item data (optional)
     * @param {number} itemIndex - Index in list (optional)
     * @param {number} listLength - Total list length (optional)
     * @returns {Proxy} Merged state with lazy computed evaluation
     */
    _getMergedState(instance, item, itemIndex, listLength) {
        const state = instance?.state || {};
        const computed = instance?.stateManager?.computed || {};
        const stateManager = instance?.stateManager;
        const originalComputeds = stateManager?._originalComputedFunctions;
        const hasListContext = typeof itemIndex === 'number';
        const self = this;

        return new Proxy({}, {
            get(target, prop) {
                // 0. Special $item reference - returns the item itself (for primitive lists)
                if (prop === '$item') {
                    return item;
                }

                // 1. List context variables (highest priority in list context)
                if (hasListContext) {
                    if (prop === '_index') return itemIndex;
                    if (prop === '_length') return listLength;
                    if (prop === '_first') return itemIndex === 0;
                    if (prop === '_last') return itemIndex === listLength - 1;
                }

                // 2. Item data (list item properties override component state)
                if (item != null && typeof item === 'object' && prop in item) {
                    return item[prop];
                }

                // 3. Component state
                if (prop in state) {
                    return state[prop];
                }

                // 4. Lazy computed evaluation (only evaluate when accessed)
                if (prop in computed && stateManager) {
                    try {
                        // Item-level computeds (fn(item) with fn.length > 0) need
                        // the current item passed in. evaluateComputed without an
                        // item arg returns undefined for these, so route through
                        // _evaluateComputedInListContext when in list scope.
                        if (item != null && typeof item === 'object' && originalComputeds) {
                            const fn = originalComputeds.get(prop);
                            if (fn && typeof fn === 'function' && fn.length > 0) {
                                return self._evaluateComputedInListContext(
                                    instance, prop, item, itemIndex, null
                                );
                            }
                        }
                        return stateManager.evaluateComputed(prop);
                    } catch (e) {
                        return undefined;
                    }
                }

                return undefined;
            },

            has(target, prop) {
                if (prop === '$item') return true;
                if (hasListContext && (prop === '_index' || prop === '_length' || prop === '_first' || prop === '_last')) {
                    return true;
                }
                if (item != null && typeof item === 'object' && prop in item) return true;
                if (prop in state) return true;
                if (prop in computed) return true;
                return false;
            },

            ownKeys(target) {
                const keys = new Set();
                keys.add('$item');
                if (hasListContext) {
                    keys.add('_index');
                    keys.add('_length');
                    keys.add('_first');
                    keys.add('_last');
                }
                if (item != null && typeof item === 'object') {
                    Object.keys(item).forEach(k => keys.add(k));
                }
                Object.keys(state).forEach(k => keys.add(k));
                Object.keys(computed).forEach(k => keys.add(k));
                return Array.from(keys);
            },

            getOwnPropertyDescriptor(target, prop) {
                if (this.has(target, prop)) {
                    return { enumerable: true, configurable: true, value: this.get(target, prop) };
                }
                return undefined;
            }
        });
    },

    /**
     * Apply class bindings to a single row element using pre-compiled evaluators
     * Consolidated from _fastInitialRender, _fastAppendRender, and _fastBulkReplace
     *
     * @param {Element} row - The row element to apply bindings to
     * @param {Object} item - The data item for this row
     * @param {number} index - The item's index in the data array
     * @param {number} dataLen - Total length of the data array
     * @param {Array} classEvaluators - Pre-compiled class evaluator objects
     * @param {Object} componentState - Component state object
     */
    _applyClassBindingsToRow(row, item, index, dataLen, classEvaluators, componentState, instance, listContext, prebuiltMergedCtx, computedNames) {
        // The row's binding-element array, fetched on the first non-root
        // evaluator (a root-only template never builds one here).
        let elements;
        let mergedCtx = prebuiltMergedCtx || null;
        // Lazy ctx for compiled (_usesMergedContext) evaluators, which consume the
        // context GET-only. Kept separate from the eager `mergedCtx` so it never
        // reaches the fallback path's Object.keys(). Built on first need only.
        let lazyMergedCtx = null;

        // Item-level computeds (fn(item) with fn.length > 0) must be evaluated
        // per item, so they can't be in any cached/prebuilt mergedCtx. They go
        // into mergedCtx so expressions like `{ shared: isShared }` and
        // `isShared ? 'on' : ''` resolve correctly.
        //
        // Skip the eager evaluation entirely when no evaluator on this row
        // needs the merged context; every simple-property class binding
        // (`data-bind-class="rowClass"`) resolves the computed directly via
        // _evaluateComputedInListContext inside the per-evaluator loop below.
        // Eagerly evaluating ALL item-level computeds in that case allocates
        // two Proxies per computed per row per update with the result never
        // read (18% to 28% of main-thread time in a profiled app). The loop
        // is gated on actual need.
        //
        // CRITICAL: use _evaluateComputedInListContext (not a direct fn.call) so
        // dependency tracking sees the state reads inside the computed. Direct
        // calls bypass the tracking context, breaking reactive updates when the
        // accessed state mutates.
        let needsMergedCtx = !!prebuiltMergedCtx;
        if (!needsMergedCtx) {
            for (let i = 0; i < classEvaluators.length; i++) {
                const ev = classEvaluators[i];
                if (ev.evaluator && ev.evaluator._usesMergedContext) {
                    needsMergedCtx = true;
                    break;
                }
                // Fallback path (no .evaluator, has .expression) also builds mergedCtx
                if (!ev.evaluator && ev.expression) {
                    needsMergedCtx = true;
                    break;
                }
            }
        }
        const originalComputeds = needsMergedCtx ? instance?.stateManager?._originalComputedFunctions : null;
        let itemComputedValues = null;
        if (originalComputeds && computedNames) {
            // The caller knows which item-level computeds these evaluators
            // name (the position sweep, which runs for every row on every
            // structural change): evaluate those and no others.
            for (let i = 0; i < computedNames.length; i++) {
                const key = computedNames[i];
                if (!itemComputedValues) itemComputedValues = {};
                try {
                    itemComputedValues[key] = this._evaluateComputedInListContext(
                        instance, key, item, index, listContext
                    );
                } catch (e) {
                    itemComputedValues[key] = undefined;
                }
            }
        } else if (originalComputeds) {
            for (const [key, fn] of originalComputeds) {
                if (typeof fn === 'function' && fn.length > 0) {
                    if (!itemComputedValues) itemComputedValues = {};
                    try {
                        itemComputedValues[key] = this._evaluateComputedInListContext(
                            instance, key, item, index, listContext
                        );
                    } catch (e) {
                        itemComputedValues[key] = undefined;
                    }
                }
            }
        }
        if (itemComputedValues) {
            if (!mergedCtx) {
                // Build mergedCtx from componentState + item + list-context vars, then
                // add the item-level computed values we already computed above. Item is
                // spread AFTER componentState so a row field shadows a same-name
                // component computed/state (CL-18; matches the lazy + eager builders).
                mergedCtx = {
                    ...componentState,
                    ...item,
                    _index: index,
                    _length: dataLen,
                    _first: index === 0,
                    _last: index === dataLen - 1
                };
            }
            Object.assign(mergedCtx, itemComputedValues);
        }
        for (const evaluator of classEvaluators) {
            let targetEl;

            if (evaluator.isRoot) {
                targetEl = row;
            } else {
                if (elements === undefined) elements = this._rowElements(row);
                if (elements && evaluator.index !== undefined) {
                    targetEl = elements[evaluator.index];
                } else if (evaluator.elementPath && evaluator.elementPath.length > 0) {
                    targetEl = rowPathElement(row, evaluator.elementPath);
                }
            }

            if (!targetEl) continue;

            // Runtime-resolved forms (computed:NAME, external(), $store
            // shorthand): the compiled merged-ctx evaluator cannot express
            // these (it compiles to garbage and returns falsy, which the
            // diff-tracking applyClass kernel would honor as a clear).
            // Delegate to the attribute-path resolver: the same strategies the
            // executor path uses, applied through the same kernel. Classified
            // once per evaluator (this loop runs per row).
            let _rtForm = evaluator._rtForm;
            if (_rtForm === undefined) {
                const e = evaluator.expression;
                _rtForm = !!(e && (e.startsWith('computed:')
                    || e.indexOf('external(') !== -1 || /\$[a-zA-Z]/.test(e)));
                evaluator._rtForm = _rtForm;
            }
            if (_rtForm) {
                this._processOptimizedClassBinding(targetEl, item, evaluator.expression, index, listContext);
                continue;
            }
            let classValue;
            try {
                if (evaluator.evaluator) {
                    if (evaluator.isSimpleProperty || evaluator.evaluator._isPropertyAccessor) {
                        // Check for implicit computed property
                        const prop = evaluator.expression || evaluator.property;
                        if (prop && instance?.stateManager?.computed?.[prop]) {
                            classValue = this._evaluateComputedInListContext(instance, prop, item, index, listContext);
                        } else {
                            classValue = evaluator.evaluator(item);
                        }
                    } else if (evaluator.evaluator._usesMergedContext) {
                        // Compiled evaluator consumes the ctx GET-only, so use the cheap
                        // lazy proxy instead of the {...item, ...componentState} spread.
                        // The proxy spread triggers ownKeys + a GET for every item
                        // property (V8); on a same-key replace that is ~9% of update
                        // time for a class that never changes. The same builder
                        // _applyStyleBindingsToRow/_applyAttrBindingsToRow use.
                        // Prefer an eager mergedCtx if one was already built above (it
                        // carries the seeded item-level computed values).
                        let ctx = mergedCtx;
                        if (!ctx) {
                            if (!lazyMergedCtx) {
                                lazyMergedCtx = this._buildClassMergedCtxLazy(item, componentState, instance, index, dataLen);
                            }
                            ctx = lazyMergedCtx;
                        }
                        classValue = evaluator.evaluator(ctx);
                    } else {
                        classValue = evaluator.evaluator(item);
                    }
                } else if (evaluator.expression) {
                    // Fallback: evaluate expression with item context
                    if (!mergedCtx) {
                        mergedCtx = this._buildClassMergedCtx(item, componentState, instance, index, dataLen);
                    }
                    try {
                        if (this._useCSPSafeEvaluation) {
                            // CSP-safe fallback: use AST evaluator
                            const fallbackEval = getCSPSafeMergedContextEvaluator(
                                evaluator.expression,
                                Object.keys(mergedCtx),
                                this._astCache,
                                'class-fallback'
                            );
                            classValue = fallbackEval ? fallbackEval(mergedCtx) : '';
                        } else {
                            // Standard fallback: destructured args (no 'with' statement)
                            // Cache compiled function to avoid repeated new Function() creation
                            const keys = Object.keys(mergedCtx);
                            const cacheKey = `class-fallback::${evaluator.expression}::${keys.join(',')}`;
                            let fn = this._expressionEvaluator && this._expressionEvaluator.get(cacheKey);
                            if (!fn && !_EXPR_FOOTGUN_RE.test(evaluator.expression)) {
                                fn = new Function(...keys, `"use strict"; return ${evaluator.expression}`);
                                if (this._expressionEvaluator) this._expressionEvaluator.set(cacheKey, fn);
                            }
                            classValue = fn(...keys.map(k => mergedCtx[k]));
                        }
                    } catch (innerErr) {
                        classValue = '';
                    }
                }
            } catch (e) {
                classValue = '';
            }

            // ONE application semantics for every class channel: the
            // BindingWriters applyClass kernel (diff-tracked via
            // _prevBoundClasses, early-exit on unchanged set, string/array/
            // object normalization, falsy clears). _applyClassBindingsToRow and
            // every fallback route through the same kernel
            // (_toggleBoundClass -> applyClass), so mixed writers on one
            // element agree byte-for-byte; two writers with different
            // semantics sharing _prevBoundClasses is a known hazard. The
            // refresh channel's diff-and-remove (deselect) is the kernel's
            // native behavior.
            applyClass(targetEl, classValue);
        }
    },

    /**
     * Build the merged context object for class-binding expression evaluation.
     *
     * Includes: item properties, component state, list-context vars, AND
     * item-level computed VALUES (computeds defined as `fn(item) { ... }` with
     * fn.length > 0, called once per row with the current item).
     *
     * Without item-level computeds in the merged context, expressions like
     * `{ shared: isShared }` and `isShared ? 'on' : ''` see `isShared` as
     * undefined because component-level state spread doesn't include them
     * (they require an item argument).
     *
     * @private
     */
    // Lazy equivalent of _buildClassMergedCtx for GET-only (compiled-evaluator)
    // consumption. Resolves the same precedence as the eager builder
    // (item-level computed not shadowed by an item key > componentState > item,
    // plus the _index/_length/_first/_last positionals) but without the
    // {...item, ...componentState} spread and without eagerly evaluating every
    // computed; each is resolved on access. Not Object.keys-safe (no ownKeys
    // trap), so it is used only where the consumer reads named properties.
    // The one lazy row context for all three decor appliers: class passes no
    // listContext (its computeds evaluate with none), style and attr pass theirs.
    _buildClassMergedCtxLazy(item, componentState, instance, index, dataLen, listContext = null) {
        const _idx = index, _len = dataLen;
        const origComputeds = instance?.stateManager?._originalComputedFunctions;
        const self = this;
        return new Proxy(rowFields(item), {
            get(target, prop) {
                if (prop === '_index') return _idx;
                if (prop === '_length') return _len;
                if (prop === '_first') return _idx === 0;
                if (prop === '_last') return _idx === _len - 1;
                // Item field first (CL-18 / documented contract: read item[prop], fall
                // back to a same-name computed only when the field is undefined). Matches
                // data-bind text. Previously the componentState branch shadowed a
                // same-name item field, silently diverging data-bind-class from every
                // other binding kind.
                const val = target[prop];
                if (val !== undefined) return val;
                // Computed whose name is not provided by a (defined) item field. This
                // keeps computed-over-componentState precedence intact for names with no
                // item field. Use _evaluateComputedInListContext so dependency tracking
                // sees the reads (direct fn.call bypasses tracking). Both parameterized
                // fn(item) and bare-form fn() reading `this.X` route through it: the
                // componentState value of a bare-form computed is the component-level
                // one, stale for a row.
                if (origComputeds) {
                    const fn = origComputeds.get(prop);
                    if (fn && typeof fn === 'function') {
                        try {
                            return self._evaluateComputedInListContext(instance, prop, item, _idx, listContext);
                        } catch (e) { return undefined; }
                    }
                }
                if (componentState && prop in componentState) return componentState[prop];
                return undefined;
            }
        });
    },

    _buildClassMergedCtx(item, componentState, instance, index, dataLen) {
        // Item field first (CL-18): spread item AFTER componentState so a row field
        // shadows a same-name component computed/state, matching data-bind text and
        // the lazy builder. componentState still supplies names the item lacks.
        const ctx = {
            ...componentState,
            ...item,
            _index: index,
            _length: dataLen,
            _first: index === 0,
            _last: index === dataLen - 1
        };
        // Item-level computeds (both parameterised fn(item) and bare-form fn()
        // reading `this.X`): use _evaluateComputedInListContext so dependency
        // tracking sees the state reads (direct fn.call bypasses tracking and
        // breaks reactive updates). Fill in each computed whose name is NOT an item
        // key (item own-properties win: a row field matching a computed name keeps
        // the item value).
        const originals = instance?.stateManager?._originalComputedFunctions;
        if (originals) {
            const fields = rowFields(item);
            for (const [key, fn] of originals) {
                if (typeof fn === 'function' && !(key in fields)) {
                    try {
                        ctx[key] = this._evaluateComputedInListContext(instance, key, item, index, null);
                    } catch (e) {
                        ctx[key] = undefined;
                    }
                }
            }
        }
        return ctx;
    },

    /**
     * Fast-path style binding using pre-compiled evaluators.
     * Bypasses evaluateExpression → _processObjectBinding → _applyObjectBinding chain.
     */
    _applyStyleBindingsToRow(row, item, index, dataLen, styleEvaluators, componentState, instance, listContext, prebuiltMergedCtx) {
        let elements; // the row's binding-element array, fetched on the first non-root evaluator
        // PERF: Reusable lazy proxy; avoids spreading item + componentState per evaluator.
        // Destructuring `const {x, y} = ctx` only calls GET for needed properties (no ownKeys).
        // V8 proxy spread ({...proxy}) triggers ownKeys + ALL property GETs; extremely slow.
        const lazyCtx = prebuiltMergedCtx || this._buildClassMergedCtxLazy(item, componentState, instance, index, dataLen, listContext);
        for (const evaluator of styleEvaluators) {
            let targetEl;
            if (evaluator.isRoot) { targetEl = row; }
            else if ((elements === undefined ? (elements = this._rowElements(row)) : elements) && evaluator.index !== undefined) { targetEl = elements[evaluator.index]; }
            else if (evaluator.elementPath?.length > 0) targetEl = rowPathElement(row, evaluator.elementPath);
            if (!targetEl) continue;
            let resultObject;
            // Runtime-resolved forms (external()/$store): the compiled
            // evaluator cannot express them; delegate to the generic
            // processor, classified once per evaluator.
            let _rtForm = evaluator._rtForm;
            if (_rtForm === undefined) {
                const e = evaluator.expression;
                _rtForm = !!(e && (e.indexOf('external(') !== -1 || /\$[a-zA-Z]/.test(e)));
                evaluator._rtForm = _rtForm;
            }
            if (_rtForm) {
                this._processStyleBinding(targetEl, item, evaluator.expression, index, listContext);
                continue;
            }
            try {
                if (evaluator.isComputed && evaluator.computedName && instance) {
                    resultObject = this._evaluateComputedInListContext(instance, evaluator.computedName, item, index, listContext);
                } else if (evaluator.evaluator) {
                    resultObject = evaluator.evaluator(lazyCtx);
                } else if (evaluator.expression) {
                    this._processStyleBinding(targetEl, item, evaluator.expression, index, listContext);
                    continue;
                }
            } catch (e) { continue; }
            if (resultObject && typeof resultObject === 'object') {
                // The BindingWriters kernel owns object-form style application
                // (stale-key cleanup via _boundStyleProps + applyStyleProp
                // per prop).
                applyStyleObj(targetEl, resultObject);
            }
        }
    },

    /**
     * The ONE decorative (class/style/attr) row-apply sequence, shared by
     * every full-row composition (mapFn initial render, the computed
     * dispatcher's applyRowFull, onItemUpdate's same-key rebind, the render
     * arm's post-flip re-apply). The evaluator fast paths own each kind:
     * they cover indexed AND root targets, and fall back per-evaluator to
     * the generic processors for runtime-resolved expression forms.
     * @private
     */
    _applyRowDecor(rowEl, item, md, index, dataLen, componentState, instance, listContext) {
        // No root fallbacks needed: _compileTemplate unshifts a root evaluator
        // entry whenever rootBindings carry a style/attr expression, so the
        // evaluator arrays cover every decorative binding present.
        if (md.classEvaluators?.length) {
            this._applyClassBindingsToRow(rowEl, item, index, dataLen, md.classEvaluators, componentState, instance, listContext);
        }
        if (md.styleEvaluators?.length) {
            this._applyStyleBindingsToRow(rowEl, item, index, dataLen, md.styleEvaluators, componentState, instance, listContext);
        }
        if (md.attrEvaluators?.length) {
            this._applyAttrBindingsToRow(rowEl, item, index, dataLen, md.attrEvaluators, componentState, instance, listContext);
        }
    },

    /**
     * Whether the component instance has ANY registered computed properties.
     * Used to fast-path past the binding-reactivity bypass logic for
     * components that declare no computeds; every per-binding
     * `computeds[name]` lookup would miss, so the bypass can be skipped
     * entirely.
     *
     * Checked live (no cache) because caching breaks if a computed is
     * registered AFTER the first list-binding evaluation queries the
     * cache; the stale `false` would make all subsequent bypass checks
     * silently skip computed-name bindings, producing partial updates
     * (style updates but class/text don't).
     * @private
     */
    _instanceHasComputeds(instance) {
        const c = instance?.stateManager?.computed;
        if (!c) return false;
        for (const _k in c) return true;
        return false;
    },

    /**
     * Fast-path attr binding using pre-compiled evaluators.
     */
    _applyAttrBindingsToRow(row, item, index, dataLen, attrEvaluators, componentState, instance, listContext, prebuiltMergedCtx) {
        let elements; // the row's binding-element array, fetched on the first non-root evaluator
        // PERF: the same lazy proxy as _applyStyleBindingsToRow
        const lazyCtx = prebuiltMergedCtx || this._buildClassMergedCtxLazy(item, componentState, instance, index, dataLen, listContext);
        for (const evaluator of attrEvaluators) {
            let targetEl;
            if (evaluator.isRoot) { targetEl = row; }
            else if ((elements === undefined ? (elements = this._rowElements(row)) : elements) && evaluator.index !== undefined) { targetEl = elements[evaluator.index]; }
            else if (evaluator.elementPath?.length > 0) targetEl = rowPathElement(row, evaluator.elementPath);
            if (!targetEl) continue;
            // Runtime-resolved forms (external()/$store): the compiled
            // evaluator cannot express them; delegate to the generic
            // processor, classified once per evaluator.
            let _rtForm = evaluator._rtForm;
            if (_rtForm === undefined) {
                const e = evaluator.expression;
                _rtForm = !!(e && (e.indexOf('external(') !== -1 || /\$[a-zA-Z]/.test(e)));
                evaluator._rtForm = _rtForm;
            }
            if (_rtForm) {
                this._processAttrBinding(targetEl, item, evaluator.expression, index, listContext);
                continue;
            }
            let resultObject;
            try {
                if (evaluator.isComputed && evaluator.computedName && instance) {
                    resultObject = this._evaluateComputedInListContext(instance, evaluator.computedName, item, index, listContext);
                } else if (evaluator.evaluator) {
                    resultObject = evaluator.evaluator(lazyCtx);
                } else if (evaluator.expression) {
                    this._processAttrBinding(targetEl, item, evaluator.expression, index, listContext);
                    continue;
                }
            } catch (e) { continue; }
            if (resultObject && typeof resultObject === 'object') {
                // Canonical attr-object writer (blocklist / sanitize / boolean-attr
                // semantics + stale-key cleanup), the same path the expression and
                // component bindings use, so the compiled-evaluator fast path can't
                // drift from them.
                applyAttrObj(targetEl, resultObject, this._attrWriterHelpers || (this._attrWriterHelpers = {
                    isBlocklisted: (prop) => this._isBlocklistedAttr && this._isBlocklistedAttr(prop),
                    sanitize: (prop, v) => this._sanitizeAttrValue ? this._sanitizeAttrValue(prop, v) : v
                }));
            }
        }
    },

    /**
     * Extract component-level dependency paths from compiled metadata.
     * Called once per template, result cached on compiledMetadata._componentDeps.
     * Identifies variables that are NOT on the item but ARE in component state,
     * so deferred effects (skipFirstRun) can register them for change notification.
     * @param {Object} compiledMetadata - Pre-compiled template binding metadata
     * @param {Object} sampleItem - A sample item proxy to check which vars are item-level
     * @param {Object} instance - Component instance (for state access)
     * @param {Object} sm - ReactiveStateManager instance (for computed property lookup)
     * @returns {Set|null} Set of dependency paths, or null if none found
     * @private
     */
    _extractComponentDeps(compiledMetadata, sampleItem, instance, sm) {
        if (!compiledMetadata || !instance?.state) return null;
        const deps = new Set();
        const reservedWords = this._expressionReservedWords;

        this._computeDeps(compiledMetadata);

        const addVar = (v) => {
            if (!v || typeof v !== 'string') return;
            if (v.indexOf('.') !== -1) return;           // Only simple names
            if (v.startsWith('_') || v.startsWith('computed:') || v.startsWith('props:')) return;
            if (v.startsWith('!')) v = v.slice(1);
            if (!v) return;
            if (reservedWords?.has(v)) return;
            if (sampleItem && typeof sampleItem === 'object' && v in sampleItem) return;   // Item-level, not component
            // Use computed: prefix for computed properties to match notification path
            if (sm?.computed?.[v]) {
                deps.add('computed:' + v);
            } else if (v in instance.state) {
                deps.add(v);
            }
        };

        // Unified per-binding consumer driven by _deps. Partitions reads into
        // component-level deps (addVar skips item-level names). A whole-binding
        // computed reference registers the computed if it is a known computed.
        const consume = (d) => {
            switch (d.kind) {
                case 'skip':
                case 'itemPath':
                    return; // model binds an item field; no component dep
                case 'computedName':
                    if (sm?.computed?.[d.reads[0]]) deps.add('computed:' + d.reads[0]);
                    return;
                case 'path':
                case 'expr':
                    for (let i = 0; i < d.reads.length; i++) addVar(d.reads[i]);
                    return;
            }
        };

        const arrays = [
            compiledMetadata.bindings, compiledMetadata.classBindings,
            compiledMetadata.styleBindings, compiledMetadata.attrBindings,
            compiledMetadata.models, compiledMetadata.shows,
            compiledMetadata.htmlBindings, compiledMetadata.renders
        ];
        for (const arr of arrays) {
            if (!arr) continue;
            for (const b of arr) consume(b._deps);
        }
        if (compiledMetadata.rootBindings?._deps) {
            for (const d of compiledMetadata.rootBindings._deps) consume(d);
        }

        // Also include _computedsWithExternalDeps (store-backed computeds that need per-item refresh)
        if (sm?._computedsWithExternalDeps) {
            for (const extComputed of sm._computedsWithExternalDeps) {
                deps.add('computed:' + extComputed);
            }
        }

        return deps.size > 0 ? deps : null;
    },

    /**
     * Single source of truth for per-binding dependency classification.
     *
     * Attaches `_deps = { kind, reads, paths }` to every binding in the compiled
     * metadata (and a normalized `rootBindings._deps` array). The four dependency
     * consumers (_extractStaticItemProps, _extractComponentDeps, the per-item
     * first-run walk, and the class-only classifier) all read this instead of
     * re-deriving the per-type branching from the raw flags. Idempotent and
     * cached via metadata._depsComputed, so the cost is one-time per template
     * (amortized over every row created from it).
     *
     * kind:
     *   'skip'         - no item/component deps (computed:/props:/list-context var)
     *   'itemPath'     - touch item path only; no component reg, never bails (model)
     *   'path'         - single identifier that may name a computed
     *   'expr'         - expression; reads = identifiers, paths = dotted member paths
     *   'computedName' - the whole binding is a computed reference (always bail/eval)
     *
     * `reads` are raw identifiers; consumers apply their own _/computed:/props:
     * filtering and item-vs-component partitioning. `paths` are full dotted member
     * paths for nested-leaf registration (expr only; null otherwise).
     * @private
     */
    _computeDeps(metadata) {
        if (!metadata || metadata._depsComputed) return;
        metadata._depsComputed = true;

        const skip = { kind: 'skip', reads: [], paths: null };
        const exprDeps = (b) => ({
            kind: 'expr',
            code: b.expression || b.path,
            reads: b.expressionVars || (b.expression ? this._extractExpressionVars(b.expression) : []),
            paths: b.expressionPaths || (b.expression ? this._extractExpressionPaths(b.expression) : null),
            lookup: hasLookup(b.expression || b.path)
        });
        // A `computed:`-prefixed binding IS a computed reference: classify it
        // as 'computedName' (bare name) so the dependency walk evaluates it
        // under the tracking frame — exactly how class bindings have always
        // classified. The old 'skip'/prefixed-'path' classification formed NO
        // edges, so the upstream computed sat DIRTY with zero observers and
        // rows never woke.
        const computedNameDeps = (b) =>
            ({ kind: 'computedName', reads: [b.computedName || b.path.slice(9)], paths: null });
        // show / html / render: an expression (with vars) is 'expr', a
        // computed: reference is 'computedName', else a path. Applying expr
        // uniformly to html is the drift fix; the old static extractors
        // treated html as path-only and ignored html expressions.
        const exprOrPath = (b) => (b.isExpression && b.expressionVars)
            ? exprDeps(b)
            : (b.isComputed ? computedNameDeps(b)
                            : { kind: 'path', reads: [b.path], paths: null });

        for (const b of (metadata.bindings || [])) {
            if (b.isExpression) {
                b._deps = b.expressionVars ? exprDeps(b) : skip;
            } else if (b.isComputed) {
                b._deps = computedNameDeps(b);
            } else if (b.isPropsPath || b.isListContextVar) {
                b._deps = skip;
            } else {
                b._deps = { kind: 'path', reads: [b.path], paths: null };
            }
        }

        for (const cb of (metadata.classBindings || [])) {
            if (cb.isComputed && cb.expression) {
                const name = cb.expression.startsWith('computed:') ? cb.expression.slice(9) : cb.expression;
                cb._deps = { kind: 'computedName', reads: [name], paths: null };
            } else if (cb.isSimpleProperty && cb.expression) {
                cb._deps = { kind: 'path', reads: [cb.expression], paths: null };
            } else if (cb.expression) {
                cb._deps = exprDeps(cb);
            } else {
                cb._deps = skip;
            }
        }

        for (const sb of (metadata.styleBindings || [])) {
            sb._deps = sb.expression ? exprDeps(sb) : skip;
        }
        for (const ab of (metadata.attrBindings || [])) {
            ab._deps = ab.expression ? exprDeps(ab) : skip;
        }

        for (const mb of (metadata.models || [])) {
            mb._deps = { kind: 'itemPath', reads: [pathResolver.normalize(mb.path)], paths: null };
        }

        for (const sh of (metadata.shows || [])) sh._deps = exprOrPath(sh);
        for (const hb of (metadata.htmlBindings || [])) hb._deps = exprOrPath(hb);
        for (const rb of (metadata.renders || [])) rb._deps = exprOrPath(rb);

        const rbm = metadata.rootBindings;
        if (rbm) {
            const rootDeps = [];
            const rootExpr = (field, code) => rootDeps.push({ field, kind: 'expr', code,
                reads: this._extractExpressionVars(code), paths: this._extractExpressionPaths(code),
                lookup: hasLookup(code) });
            // Root bind/show: strip the computed: prefix into 'computedName'
            // (mirrors bindClassExpr below); prefixed forms previously stayed
            // 'path' with the prefix intact, which every walk consumer no-ops
            // on. showPath may carry a leading negation.
            if (rbm.bindPath) {
                rootDeps.push(rbm.bindPath.startsWith('computed:')
                    ? { field: 'bindPath', kind: 'computedName', reads: [rbm.bindPath.slice(9)], paths: null }
                    : { field: 'bindPath', kind: 'path', reads: [rbm.bindPath], paths: null });
            }
            if (rbm.showPath) {
                const sp = rbm.showPath.charAt(0) === '!' ? rbm.showPath.slice(1) : rbm.showPath;
                rootDeps.push(sp.startsWith('computed:')
                    ? { field: 'showPath', kind: 'computedName', reads: [sp.slice(9)], paths: null }
                    : { field: 'showPath', kind: 'path', reads: [rbm.showPath], paths: null });
            }
            if (rbm.modelPath) rootDeps.push({ field: 'modelPath', kind: 'itemPath', reads: [rbm.modelPath], paths: null });
            if (rbm.bindClassExpr) {
                const e = rbm.bindClassExpr;
                if (e.startsWith('computed:')) rootDeps.push({ field: 'bindClassExpr', kind: 'computedName', reads: [e.slice(9)], paths: null });
                else rootExpr('bindClassExpr', e);
            }
            if (rbm.bindStyleExpr) rootExpr('bindStyleExpr', rbm.bindStyleExpr);
            if (rbm.bindAttrExpr) rootExpr('bindAttrExpr', rbm.bindAttrExpr);
            rbm._deps = rootDeps;
        }

        // Store fields read by name, as [entity, path, cached target, inner,
        // cached chain, condition] entries (one per distinct read):
        // `$k.time` and `external('k', 'time')` in any row binding. No binding
        // descriptor above reads them (`external` is just an identifier there).
        // What is inside the field is followed for a condition: the other
        // bindings are evaluated under the list's frame, which links it.
        let ext = null;
        const seen = new Set();
        const addExt = (s, condition) => {
            if (!s || typeof s !== 'string') return;
            if (s.indexOf('$') !== -1 && this._normalizeStoreShorthands) s = this._normalizeStoreShorthands(s);
            if (s.indexOf('external(') === -1) return;
            // The last part is what is read of an entry looked up by key, as
            // `inner` is in rowChains.
            const re = /external\(\s*(['"])([^'"]+)\1\s*,\s*(['"])([^'"]+)\3\s*\)(?:(?:\?\.)?(\[)[^\]]*\](?:\??\.([\w$]+))?)?/g;
            let m;
            while ((m = re.exec(s)) !== null) {
                const inner = m[5] && (m[6] || '');
                const key = m[2] + ' ' + m[4] + (condition ? ' ' + inner : '');
                if (seen.has(key)) continue;
                seen.add(key);
                (ext || (ext = [])).push([m[2], m[4], null, inner, null, condition]);
            }
        };
        for (const arr of [metadata.bindings, metadata.htmlBindings]) {
            if (arr) for (const b of arr) addExt(b.path);
        }
        for (const arr of [metadata.shows, metadata.renders]) {
            if (arr) for (const b of arr) addExt(b.path, true);
        }
        for (const arr of [metadata.classBindings, metadata.styleBindings, metadata.attrBindings]) {
            if (arr) for (const b of arr) addExt(b.expression);
        }
        if (rbm) {
            addExt(rbm.bindPath); addExt(rbm.showPath, true);
            addExt(rbm.bindClassExpr); addExt(rbm.bindStyleExpr); addExt(rbm.bindAttrExpr);
        }
        metadata._extReads = ext;
    },

    /**
     * Item props read by the row's class/style/attr bindings (the "decorative"
     * read set), used by the effect-retire dispatcher to decide whether a changed
     * item leaf requires re-applying class/style/attr; a text-only change skips
     * that work (otherwise update-10th-style benchmarks re-run class eval per row
     * for nothing). Class always lives in classBindings (even on the row root), so
     * it is captured here; root STYLE/ATTR (rootBindings.bindStyle/AttrExpr) cannot
     * be separated from root text in rootBindings._deps, so their presence returns
     * null = "always re-apply" (correct, just not update-optimized). Flat props
     * only (eligible templates have no nested reads). Cached on the metadata.
     * @private
     */
    _extractDecorativeReadProps(compiledMetadata) {
        let cached = compiledMetadata._decorativeReadProps;
        if (cached !== undefined) return cached;
        this._computeDeps(compiledMetadata);
        const rb = compiledMetadata.rootBindings;
        if (rb && (rb.hasBindStyle || rb.hasBindAttr)) {
            compiledMetadata._decorativeReadProps = null;
            return null;
        }
        const props = new Set();
        const add = (p) => {
            if (!p || typeof p !== 'string') return;
            if (p.startsWith('_') || p.startsWith('computed:') || p.startsWith('props:')) return;
            if (p.startsWith('!')) p = p.slice(1);
            if (p) props.add(p.indexOf('.') !== -1 ? p.slice(0, p.indexOf('.')) : p);
        };
        const arrays = [compiledMetadata.classBindings, compiledMetadata.styleBindings, compiledMetadata.attrBindings];
        for (const arr of arrays) {
            if (!arr) continue;
            for (const b of arr) {
                const d = b._deps;
                if (!d) continue;
                if (d.reads) for (let i = 0; i < d.reads.length; i++) add(d.reads[i]);
                if (d.paths) for (let i = 0; i < d.paths.length; i++) add(d.paths[i]);
            }
        }
        compiledMetadata._decorativeReadProps = props;
        return props;
    },

    /**
     * Classify a row template for the ReactiveGraph fast first-run (touchItemLeaves).
     * Returns the flat list of item-prop paths to edge-link IF every reactive dep
     * is a flat property present on the row's own item, i.e. _extractStaticItemProps
     * resolved statically (no computeds, returns non-null) AND no read is nested or
     * a component-state field. In that case forming the leaf edges directly is
     * EQUIVALENT to the consumeDep first run (which, for an item prop, only does the
     * one item touchPath; touchComponentLevel returns early on `v in itemProxy`).
     * Returns null to fall back to the full first run for anything richer (nested
     * paths, component-state/computed reads, expressions over component state).
     * Cached by the caller on metadata._reactiveGraphFastTouch.
     * @private
     */
    _computeReactiveGraphFastTouch(metadata, instance, sampleItem) {
        if (!sampleItem || typeof sampleItem !== 'object') return null;
        this._computeDeps(metadata);
        // A store, plugin or query field read by name ($k.time) is a shared
        // dep whatever kind of binding reads it: the dependency walk reads it
        // under the list's effect, which then follows it. The component
        // refresh effect follows component state only, so a class binding
        // that read one was followed by nothing.
        if (metadata._extReads) return null;
        const reserved = this._expressionReservedWords;
        const itemProps = new Set();
        // ANY computed read (item- OR component-level) forces the full first run:
        // the generic path EVALUATES the computed under this row's effect (via
        // evalItemLevelComputed*), which forms the edges to whatever the computed
        // reads: component state, a store (cross-entity), or other item fields.
        // Fast-touch only forms flat item-prop edges, so it would drop those and
        // the binding would stop reacting (e.g. a class reading a store-backed
        // computed). Note the component refresh effect does NOT cover computed
        // class deps under ReactiveGraph (_registerComponentDep is a no-op), so the
        // per-item effect's computed eval is load-bearing -> bail on any computed.
        let computedNames = null;
        const _addC = (name) => { (computedNames || (computedNames = new Set())).add(name); };
        const _oc = instance?.stateManager?._originalComputedFunctions;
        if (_oc) for (const [name, fn] of _oc) { if (typeof fn === 'function') _addC(name); }
        const _cm = instance?.stateManager?.computed;
        if (_cm) for (const name in _cm) _addC(name);
        const refsComputed = (v) => computedNames !== null && computedNames.has(v);
        // A read is usable iff it is a flat property present on the row's own item.
        // In a NON-class binding, any non-item read is a real per-item component
        // dep (or computed) that consumeDep would register but fast-touch can't form
        // -> bail. In a CLASS binding, a non-item read is class-only (the component
        // refresh effect owns it; the per-item effect never registers it), so it is
        // simply skipped, when the component's state does have it. A name neither
        // has may be a field of a later item that this one lacks -> bail, unless
        // the classes do not read it (a class named in an object). Nested paths
        // and computed-name bindings always bail.
        const inState = (v) => (!!instance?.state && v in instance.state)
            || !classUseOf(metadata.classEvaluators || [], v, v);
        const collect = (deps, isClass) => {
            if (!deps) return true;
            switch (deps.kind) {
                case 'skip': return true;
                case 'computedName': return false;
                case 'itemPath':
                case 'path': {
                    const r = deps.reads[0];
                    if (!r) return true;
                    if (r.indexOf('.') !== -1 || refsComputed(r)) return false;
                    if (r in sampleItem) { itemProps.add(r); return true; }
                    return isClass && inState(r); // non-item read: ok (skip) only in a class binding
                }
                case 'expr': {
                    // A lookup in the row has to be run to be followed.
                    if (looksIntoRow(deps, sampleItem)) return false;
                    const reads = deps.reads || [];
                    for (let i = 0; i < reads.length; i++) {
                        const v = reads[i];
                        if (!v || (reserved && reserved.has(v)) || v.charAt(0) === '_') continue;
                        if (v.indexOf('.') !== -1 || refsComputed(v)) return false;
                        if (v in sampleItem) itemProps.add(v);
                        else if (!isClass || !inState(v)) return false;
                    }
                    if (deps.paths) for (let i = 0; i < deps.paths.length; i++) {
                        if (deps.paths[i].indexOf('.') !== -1) return false;
                    }
                    return true;
                }
            }
            return true;
        };
        const nonClass = [metadata.bindings, metadata.styleBindings, metadata.attrBindings,
                          metadata.models, metadata.shows, metadata.htmlBindings, metadata.renders];
        for (const arr of nonClass) { if (!arr) continue; for (const b of arr) if (!collect(b._deps, false)) return null; }
        for (const cb of (metadata.classBindings || [])) if (!collect(cb._deps, true)) return null;
        if (metadata.rootBindings?._deps) {
            for (const d of metadata.rootBindings._deps) {
                if (!collect(d, d.field === 'bindClassExpr')) return null;
            }
        }
        return itemProps.size ? Array.from(itemProps) : null;
    },

    /**
     * Classify a row template's "pure single-text" fields for the ReactiveGraph targeted
     * text-write fast path. Returns Map<field, elementIndex> for each flat field
     * that is bound to exactly one plain text node (singleTextProp) AND is read by
     * NO other binding (class/style/attr/show/html/render/model/expr-text/root);
     * so a write to that field can update its one text node alone, leaving every
     * other binding untouched (they don't depend on it). Returns null if the
     * template has no such field. Cached by the caller on metadata._reactiveGraphPureText.
     * @private
     */
    // Stamp a direct TEXT writer on a row field's graph node: subsequent writes to
    // that field set the bound text node directly, skipping the per-item effect wake
    // and the onStateChange dispatch (notifyNode returns DIRECT_HANDLED). The closure
    // is built HERE (a DOM concern) and stamped through the generic facade
    // stampDirectWriter; the isConnected guard travels with it so a detached row's
    // stale writer self-clears and falls back to the effect wake. Gated by the
    // caller to _reactiveGraphPureText fields (read by no computed/other binding).
    _stampDirectText(sm, itemProxy, key, el) {
        // Shared writer (module-level) + el stored on the node; no per-row closure.
        sm.stampDirectWriter(itemProxy, key, SHARED_TEXT_WRITER, el);
    },

    /**
     * The retire-safety verdict for one component instance, computed once and
     * kept on the instance. (It was cached on the template metadata, which
     * every instance of the component type shares: an instance with a
     * subscriber inherited "nothing is listening" from one without.)
     *
     * A component that passes has its change dispatch marked quiet, which is
     * what lets a direct-writer write skip the dispatch. The skip is decided
     * at write time by the entity that OWNS the written object (the tree's
     * set trap reads the owner's flag), so an item owned by a store, or by
     * any entity that did not pass, still dispatches whoever renders it.
     * @private
     */
    _retireSafe(sm, instance) {
        if (!instance) return this._computeReactiveGraphRetireSafe(sm, instance);
        let safe = instance._wfRetireSafe;
        if (safe === undefined) {
            safe = this._computeReactiveGraphRetireSafe(sm, instance);
            instance._wfRetireSafe = safe;
            if (safe && sm && sm.setDispatchQuiet) sm.setDispatchQuiet(true);
        }
        return safe;
    },

    /**
     * Run a component's beforeUpdate ahead of a write to a field of a row it
     * renders. A row's field reaches the DOM with the write, before the
     * write is dispatched, so this is the last point at which the row still
     * shows the old value. The component is remembered until the dispatch of
     * the same write, which then leaves the hook alone; a second list over
     * the same row finds it remembered too.
     * @private
     */
    _beforeRowWrite(instance) {
        let early = this._earlyBefore;
        if (early !== null && early.has(instance)) return;
        // Only while the component is up, as for any outside write
        // (_runOutsideUpdateHooks).
        if (!instance.element || !instance._initReady || instance._retiring) return;
        if (early === null) early = this._earlyBefore = new Set();
        // The write and its dispatch run in one turn, so anything left
        // after the turn belongs to no write.
        if (early.size === 0) queueMicrotask(() => early.clear());
        early.add(instance);
        this._callBeforeUpdateHook(instance);
    },

    /**
     * Call beforeUpdate from a dispatch, unless it has run ahead of a row
     * write for the same write.
     * @private
     */
    _beforeUpdateOnce(instance) {
        const early = this._earlyBefore;
        if (early !== null && early.delete(instance)) return;
        this._callBeforeUpdateHook(instance);
    },

    /**
     * Retire-safety gate for ALL direct-writer kinds (text/style/attr), for
     * the RENDERING component. A direct writer suppresses the graph observer
     * wake and, when the owning entity is quiet, the per-write onStateChange
     * dispatch (notifyNode DIRECT_HANDLED), so stamping is only sound when
     * nothing besides the row's own binding can read the leaf:
     *   - no component computeds (an aggregate over item fields forms real graph
     *     edges the writer would starve);
     *   - no watchers and no imperative subscriptions (both ride the
     *     onStateChange dispatch);
     *   - no autoSave persistence (also rides the dispatch).
     * The template-static gates (_reactiveGraphPureText / _fastTouch) cannot see
     * any of these; they only prove no OTHER TEMPLATE BINDING reads the field.
     * Callers use _retireSafe, which caches the verdict per INSTANCE.
     * @private
     */
    _computeReactiveGraphRetireSafe(sm, instance) {
        const _oc = instance?.stateManager?._originalComputedFunctions;
        if (!(Object.keys((sm && sm.computed) || {}).length === 0
            && (!_oc || _oc.size === 0)
            && !(instance && instance._watcherHandlers && instance._watcherHandlers.size > 0)
            && !(sm && sm._subscriptions && sm._subscriptions.size > 0)
            && !(sm && sm.autoSave && sm.storageKey))) return false;
        // Everything else the component branch of _handleEntityStateChange
        // drives. Each of these was skipped for item edits before 1.5.5
        // (the checks above were the whole gate). Consumers that can appear
        // after the list mounted go through _markDispatchBusy instead.
        if (!instance) return true;
        if (instance._wfDispatchBusy) return false;
        const def = instance.definition;
        // onUpdate / beforeUpdate on the component.
        if (def && (typeof def.onUpdate === 'function' || typeof def.beforeUpdate === 'function')) return false;
        // wildflower.hook('component:beforeUpdate' | 'component:afterUpdate').
        const hooks = this._hooks;
        if (hooks) {
            const b = hooks.get('component:beforeUpdate'), a = hooks.get('component:afterUpdate');
            if ((b && b.length > 0) || (a && a.length > 0)) return false;
        }
        // Child components: their props are refreshed from this dispatch.
        if (instance.children && instance.children.length > 0) return false;
        // Other components reading this one ($name.path, external()).
        const ext = this._externalDependencies && this._externalDependencies.get(instance.id);
        if (ext && ext.size > 0) return false;
        const deps = this._entityDependents && this._entityDependents.get(instance.id);
        if (deps && deps.size > 0) return false;
        // Custom directives: their update() runs from this dispatch.
        if (this._customDirectives && this._customDirectives.size > 0) return false;
        return true;
    },

    // Style analog of _stampDirectText, for one CSS property of a pure
    // data-bind-style object literal (`{ transform: tf }`) whose value is a bare
    // item field. Same suppression + detach-guard contract.
    _stampDirectStyle(sm, itemProxy, key, el, cssProp) {
        sm.stampDirectWriter(itemProxy, key, (target) => {
            if (!el.isConnected) return false;
            applyStyleProp(el.style, cssProp, target[key]);
            return true;
        });
    },

    // Attr analog: one attribute of a pure data-bind-attr object literal whose
    // value is a bare item field. Same suppression + detach-guard contract.
    _stampDirectAttr(sm, itemProxy, key, el, attrName) {
        const self = this;
        sm.stampDirectWriter(itemProxy, key, (target) => {
            if (!el.isConnected) return false;
            applyAttrValue(el, attrName, self._sanitizeAttrValue(attrName, target[key]));
            return true;
        });
    },

    _computeReactiveGraphPureText(metadata) {
        const stp = metadata.singleTextProp;
        if (!stp || stp.size === 0) return null;
        this._computeDeps(metadata);
        // Vars referenced by any binding OTHER than a plain single-ref text binding.
        const usedElsewhere = new Set();
        const collect = (deps) => {
            if (!deps || deps.kind === 'skip') return;
            const reads = deps.reads || [];
            for (let i = 0; i < reads.length; i++) usedElsewhere.add(reads[i]);
            if (deps.paths) for (let i = 0; i < deps.paths.length; i++) usedElsewhere.add(deps.paths[i]);
        };
        for (const arr of [metadata.classBindings, metadata.styleBindings, metadata.attrBindings,
                           metadata.shows, metadata.htmlBindings, metadata.renders, metadata.models]) {
            if (!arr) continue; for (const b of arr) collect(b._deps);
        }
        // Expression text bindings count as "other" use too (only single-ref text
        // bindings qualify a field as pure).
        for (const b of (metadata.bindings || [])) { if (b.isExpression) collect(b._deps); }
        if (metadata.rootBindings?._deps) for (const d of metadata.rootBindings._deps) collect(d);
        let pure = null;
        for (const [field, idx] of stp) {
            if (field.indexOf('.') !== -1) continue;   // flat fields only (leaf key == path)
            if (usedElsewhere.has(field)) continue;    // referenced elsewhere -> not pure
            (pure || (pure = new Map())).set(field, idx);
        }
        return pure;
    },

    /**
     * Parse a `data-bind-style` expression as a PURE object literal mapping CSS
     * properties to bare item-field identifiers, e.g. `{ transform: tf, background: bg }`
     * -> [{cssProp:'transform', field:'tf'}, {cssProp:'background', field:'bg'}].
     * Returns null for anything that is not exactly that shape (member access,
     * calls, ternaries, literals, nested objects, spreads, computed keys) so the
     * caller falls back to the general evaluator. Conservative by construction:
     * each value must be a single bare identifier; keys may be identifiers or
     * quoted strings (kebab CSS names).
     * @private
     */
    _parsePureStyleObjectLiteral(expr) {
        if (typeof expr !== 'string') return null;
        const s = expr.trim();
        if (s.length < 2 || s.charCodeAt(0) !== 123 /* { */ || s.charCodeAt(s.length - 1) !== 125 /* } */) return null;
        const inner = s.slice(1, -1).trim();
        if (inner.length === 0) return null;
        // Bare values only -> no nesting/operators. Reject anything that could make
        // a comma-split unsafe or imply a non-trivial value expression.
        if (/[(){}\[\]?]/.test(inner)) return null;
        const parts = inner.split(',');
        const out = [];
        const identRe = /^[A-Za-z_$][\w$]*$/;
        for (let i = 0; i < parts.length; i++) {
            const part = parts[i].trim();
            if (part.length === 0) return null; // trailing comma / empty entry
            const colon = part.indexOf(':');
            if (colon === -1) return null;      // shorthand / no value
            let key = part.slice(0, colon).trim();
            const val = part.slice(colon + 1).trim();
            if (!identRe.test(val)) return null; // value must be a single bare identifier
            // Key: identifier (camelCase CSS prop) or quoted string (kebab CSS name).
            if (key.length >= 2 && (key.charCodeAt(0) === 39 || key.charCodeAt(0) === 34)
                && key.charCodeAt(key.length - 1) === key.charCodeAt(0)) {
                key = key.slice(1, -1);
                if (key.length === 0) return null;
            } else if (!identRe.test(key)) {
                return null;
            }
            out.push({ cssProp: key, field: val });
        }
        return out.length ? out : null;
    },

    /**
     * Classify a row template's `data-bind-style` bindings for the ReactiveGraph
     * direct-style-writer fast path. Returns an array of per-field specs
     * `{cssProp, field, isRoot, elIndex}` when EVERY style evaluator is a pure
     * object literal of bare item fields, each field is a flat property present on
     * the item, maps to exactly one CSS prop, and is read by NO other binding
     * (text/class/attr/show/html/render/model/other-style). Returns null otherwise.
     * A write to such a field can set its one CSS property directly and suppress
     * the effect wake + onStateChange dispatch (notifyNode DIRECT_HANDLED), leaving
     * every other binding untouched. The caller gates on _reactiveGraphFastTouch
     * (no binding references a computed) before stamping. Cached on
     * metadata._reactiveGraphPureStyle.
     * @private
     */
    _computeReactiveGraphPureStyle(metadata, sampleItem) {
        if (!sampleItem || typeof sampleItem !== 'object') return null;
        const styleEvals = metadata.styleEvaluators;
        if (!styleEvals || styleEvals.length === 0) return null;
        this._computeDeps(metadata);
        // Group per item field -> { cssProp, targets[] }. A field may appear in more
        // than one evaluator (a root `data-bind-style` is registered both as an
        // isRoot evaluator AND an indexed one that resolve to the same element); the
        // caller resolves each target's element and stamps a single writer iff they
        // all land on the same element. A field mapping to two DIFFERENT CSS props
        // can't use one writer -> bail.
        const byField = new Map();
        for (const ev of styleEvals) {
            if (ev.isComputed || !ev.expression) return null;
            const decomp = this._parsePureStyleObjectLiteral(ev.expression);
            if (!decomp) return null;
            for (let d = 0; d < decomp.length; d++) {
                const field = decomp[d].field, cssProp = decomp[d].cssProp;
                if (field.indexOf('.') !== -1) return null;     // flat fields only
                if (field.charCodeAt(0) === 95 /* _ */) return null; // _index/_first etc.
                if (!(field in sampleItem)) return null;        // must be an item prop
                let entry = byField.get(field);
                if (!entry) { entry = { cssProp, targets: [] }; byField.set(field, entry); }
                else if (entry.cssProp !== cssProp) return null; // same field -> 2 css props
                entry.targets.push({ isRoot: !!ev.isRoot, elIndex: ev.index, elementPath: ev.elementPath });
            }
        }
        if (byField.size === 0) return null;
        // Each field must be read by NO binding other than these style evaluators;
        // otherwise suppressing its effect wake would stop that other binding from
        // updating. Mirrors _computeReactiveGraphPureText's usedElsewhere analysis,
        // excluding styleBindings/the root style dep (those ARE our fields).
        const usedElsewhere = new Set();
        const collect = (deps) => {
            if (!deps || deps.kind === 'skip') return;
            const reads = deps.reads || [];
            for (let i = 0; i < reads.length; i++) usedElsewhere.add(reads[i]);
            if (deps.paths) for (let i = 0; i < deps.paths.length; i++) usedElsewhere.add(deps.paths[i]);
        };
        for (const arr of [metadata.bindings, metadata.classBindings, metadata.attrBindings,
                           metadata.shows, metadata.htmlBindings, metadata.renders, metadata.models]) {
            if (!arr) continue; for (const b of arr) collect(b._deps);
        }
        if (metadata.rootBindings?._deps) {
            for (const d of metadata.rootBindings._deps) {
                if (d.field === 'bindStyleExpr') continue; // our root style binding
                collect(d);
            }
        }
        for (const field of byField.keys()) if (usedElsewhere.has(field)) return null;
        return byField;
    },

    /**
     * Classify a row template's `data-bind-attr` bindings for the direct-writer
     * fast path, the structural twin of _computeReactiveGraphPureStyle. Returns
     * Map<field, {attrName, targets[]}> when every attr evaluator is a pure object
     * literal of bare item fields, each a flat item prop mapped 1:1 to one
     * non-blocklisted attribute and read by NO other binding (text/class/style/
     * show/html/render/model). The caller resolves targets to a single element and
     * stamps a writer matching the list attr path's semantics (false/null/undefined
     * -> removeAttribute; else setAttribute(name, String(sanitize(value)))). Returns
     * null otherwise. Cached via _computeReactiveGraphPureLeaves.
     * @private
     */
    _computeReactiveGraphPureAttr(metadata, sampleItem) {
        if (!sampleItem || typeof sampleItem !== 'object') return null;
        const attrEvals = metadata.attrEvaluators;
        if (!attrEvals || attrEvals.length === 0) return null;
        this._computeDeps(metadata);
        const byField = new Map();
        for (const ev of attrEvals) {
            if (ev.isComputed || !ev.expression) return null;
            const decomp = this._parsePureStyleObjectLiteral(ev.expression); // generic {key: bareField} parse
            if (!decomp) return null;
            for (let d = 0; d < decomp.length; d++) {
                const field = decomp[d].field, attrName = decomp[d].cssProp;
                if (field.indexOf('.') !== -1) return null;
                if (field.charCodeAt(0) === 95 /* _ */) return null;
                if (!(field in sampleItem)) return null;
                if (this._isBlocklistedAttr(attrName)) continue; // never direct-write a blocklisted attr
                let entry = byField.get(field);
                if (!entry) { entry = { attrName, targets: [] }; byField.set(field, entry); }
                else if (entry.attrName !== attrName) return null; // same field -> 2 attrs
                entry.targets.push({ isRoot: !!ev.isRoot, elIndex: ev.index, elementPath: ev.elementPath });
            }
        }
        if (byField.size === 0) return null;
        // Each field read by NO binding other than these attr evaluators; exclude
        // attrBindings/the root attr dep (those ARE our fields), include everything else.
        const usedElsewhere = new Set();
        const collect = (deps) => {
            if (!deps || deps.kind === 'skip') return;
            const reads = deps.reads || [];
            for (let i = 0; i < reads.length; i++) usedElsewhere.add(reads[i]);
            if (deps.paths) for (let i = 0; i < deps.paths.length; i++) usedElsewhere.add(deps.paths[i]);
        };
        for (const arr of [metadata.bindings, metadata.classBindings, metadata.styleBindings,
                           metadata.shows, metadata.htmlBindings, metadata.renders, metadata.models]) {
            if (!arr) continue; for (const b of arr) collect(b._deps);
        }
        if (metadata.rootBindings?._deps) {
            for (const d of metadata.rootBindings._deps) {
                if (d.field === 'bindAttrExpr') continue; // our root attr binding
                collect(d);
            }
        }
        for (const field of byField.keys()) if (usedElsewhere.has(field)) return null;
        return byField;
    },

    /**
     * Unified per-row direct-writer classifier: composes the pure-text and
     * pure-style classifiers into ONE Map<field, spec> the per-item effect's
     * single stamp loop consumes. spec = {kind:'text', elIdx} | {kind:'style',
     * cssProp, targets[]}. Each sub-classifier already excludes fields used by
     * the OTHER kind's bindings (pureText's usedElsewhere includes styleBindings;
     * pureStyle's includes text bindings), so a field can be at most one kind;
     * the collision guard is belt-and-suspenders. Returns null when no field
     * qualifies. Cached by the caller on metadata._reactiveGraphPureLeaves.
     * Extension point: add a kind here (attr/show) by composing its classifier.
     * @private
     */
    _computeReactiveGraphPureLeaves(metadata, sampleItem) {
        let leaves = null;
        const text = this._computeReactiveGraphPureText(metadata);
        if (text) {
            for (const [field, elIdx] of text) {
                (leaves || (leaves = new Map())).set(field, { kind: 'text', elIdx });
            }
        }
        const style = this._computeReactiveGraphPureStyle(metadata, sampleItem);
        if (style) {
            for (const [field, entry] of style) {
                if (leaves && leaves.has(field)) { leaves.delete(field); continue; } // ambiguous: drop
                (leaves || (leaves = new Map())).set(field, { kind: 'style', cssProp: entry.cssProp, targets: entry.targets });
            }
        }
        const attr = this._computeReactiveGraphPureAttr(metadata, sampleItem);
        if (attr) {
            for (const [field, entry] of attr) {
                if (leaves && leaves.has(field)) { leaves.delete(field); continue; } // ambiguous: drop
                (leaves || (leaves = new Map())).set(field, { kind: 'attr', attrName: entry.attrName, targets: entry.targets });
            }
        }
        return leaves;
    },


    /**
     * Apply integration bindings to a list item element.
     * Shared by both per-item mapFn and bulk onBulkCreate paths.
     */
    _applyListItemIntegrations(itemEl, instance, listPath, index, itemProxy, element, context,
        hasConditionals, hasChildLists, hasPortals) {

        // Conditionals (data-show and data-render)
        if (hasConditionals) {
            this._bindListItemConditionals(itemEl, instance, listPath, index, itemProxy, element, context);
        }

        // Nested lists. The child mapArray's structural effect reads
        // item[childPath] — the read must go through the proxy to track
        // (the create path stores raw items). Wrap on demand (cached,
        // identity-stable, idempotent).
        if (hasChildLists) {
            const rsm = instance && instance.stateManager;
            this._processNestedListsForItem(itemEl,
                (rsm && rsm.reactive) ? rsm.reactive(itemProxy) : itemProxy,
                index, context, instance);
        }

        // Custom directives (e.g. data-directive="highlight")
        if (this._processCustomDirectives && this._customDirectives && this._customDirectives.size > 0) {
            // The row's own tag is the list's, also when the row is a child
            // component's root (a root's tag is read where it was written).
            this._processCustomDirectives(itemEl, instance);
            // Built once per directive set and prefix mode (the string depends
            // on both: data-X and data-wf-X, or data-wf-X alone, per name).
            const exclusive = this.options.useWfPrefixOnly ? true : String(this.options.wfPrefixNames);
            if (!this._customDirectivesSelector || this._customDirectivesSelectorExclusive !== exclusive) {
                const dirNames = Array.from(this._customDirectives.keys());
                this._customDirectivesSelector = dirNames
                    .map(name => this._attrSelector(name))
                    .join(',');
                this._customDirectivesSelectorExclusive = exclusive;
            }
            if (this._customDirectivesSelector) {
                const descendants = itemEl.querySelectorAll(this._customDirectivesSelector);
                for (const descendant of descendants) {
                    // Inside a component in the row is that component's. The
                    // root of one is the list's when no other component in
                    // the row wrote its tag (asked of the row itself, since
                    // a new row is not in the page yet).
                    const comp = this._getComponentElement(descendant);
                    if (itemEl.contains(comp) && (comp !== descendant || itemEl.contains(this._getComponentElement(descendant.parentElement)))) continue;
                    // An element in a nested list's row is that row's: the
                    // nested list was rendered just above and ran its rows'
                    // directives itself. Running them from here as well
                    // called init a second time on each.
                    if (hasChildLists && this._findListItemAncestor(descendant) !== itemEl) continue;
                    this._processCustomDirectives(descendant, instance);
                }
            }
        }

        // Portals
        if (hasPortals && this._processPortalsInListItems) {
            this._processPortalsInListItems({ element: itemEl, instance, context });
        }
    },

    /**
     * Process polymorphic templates for standalone components (data-template-key on component element).
     * Indexes all <template data-type="X"> children, renders the initial match, and sets up
     * a watcher to swap templates when the state property changes.
     *
     * @param {Object} instance - Component instance
     * @private
     */
    _processPolymorphicTemplates(instance) {
        const element = instance.element;
        if (!element) return;

        const templateKeyProp = this._getAttr(element, 'template-key');
        if (!templateKeyProp) return;

        // Index all <template> children by data-type
        const templatesByType = new Map();
        let defaultTemplate = null;
        const allTemplates = element.querySelectorAll(':scope > template');

        if (allTemplates.length === 0) {
            if (__DEV__) wfError(WF_ERRORS.TEMPLATE_LOOKUP_MISS, { warn: true, context: `No templates found for data-template-key="${templateKeyProp}"` });
            return;
        }

        for (const tmpl of allTemplates) {
            const typeValue = this._getAttr(tmpl, 'type');
            if (typeValue) {
                templatesByType.set(typeValue, tmpl);
            } else {
                defaultTemplate = tmpl;
            }
        }

        // Before removing templates, capture insertion reference for non-template content preservation
        const insertionRef = allTemplates[allTemplates.length - 1].nextSibling; // null if templates were last children

        // Remove all templates from DOM (they're source material, not rendered content)
        allTemplates.forEach(t => t.remove());

        // Store maps on element
        element._polyTemplatesByType = templatesByType;
        element._polyDefaultTemplate = defaultTemplate;
        element._polyTemplateKeyProp = templateKeyProp;
        element._polyCurrentType = null;
        element._polyInsertBeforeRef = insertionRef;
        element._polyGeneratedNodes = [];

        // Render initial template; uses _resolveComponentValue for computed-first resolution
        const initialValue = this._resolveComponentValue(templateKeyProp, instance);
        const typeStr = String(initialValue ?? '');
        this._swapPolymorphicTemplate(instance, typeStr);

        // Watch for changes via the reactive state proxy's watcher system
        instance._watcherHandlers = instance._watcherHandlers || new Map();
        const self = this;
        // Watchers are kept one per path, and the component's own `watch` was
        // registered first: a watch on the key property is kept and called
        // after the swap (setting this one over it meant it was never
        // called).
        const ownWatch = instance._watcherHandlers.get(templateKeyProp);
        const watchHandler = function(newVal) {
            const newType = String(newVal ?? '');
            try {
                self._swapPolymorphicTemplate(instance, newType);
            } finally {
                if (ownWatch) ownWatch.apply(this, arguments);
            }
        };
        instance._watcherHandlers.set(templateKeyProp, watchHandler);
        // A watcher rides the change dispatch.
        this._markDispatchBusy(instance);
        // The template key may be a computed; this watcher rides its
        // `computed:NAME` pulse, so install that computed's notifier (lazy by
        // default; harmless if templateKeyProp is plain state). Record the bare
        // name whether or not the key carries an explicit `computed:` prefix.
        if (instance.stateManager._ensureComputedNotifier) {
            instance.stateManager._ensureComputedNotifier(
                templateKeyProp.startsWith('computed:') ? templateKeyProp.slice(9) : templateKeyProp);
        }
    },

    /**
     * Swap the rendered polymorphic template in a standalone component.
     *
     * @param {Object} instance - Component instance
     * @param {string} newType - The new type value to match against template data-type attributes
     * @private
     */
    _swapPolymorphicTemplate(instance, newType) {
        const element = instance.element;
        if (!element) return;

        const templatesByType = element._polyTemplatesByType;
        const defaultTemplate = element._polyDefaultTemplate;
        const currentType = element._polyCurrentType;

        // Skip if same type
        if (currentType === newType) return;

        // Find matching template
        let matchedTemplate = templatesByType?.get(newType) || null;
        if (!matchedTemplate && defaultTemplate) {
            matchedTemplate = defaultTemplate;
        }
        if (!matchedTemplate) {
            if (__DEV__) wfError(WF_ERRORS.TEMPLATE_LOOKUP_MISS, { warn: true, context: `No template for type "${newType}" and no default` });
            // Clean up current content
            if (currentType !== null) {
                this._cleanPolymorphicContent(instance);
            }
            element._polyCurrentType = newType;
            return;
        }

        // Clean up current content if present
        if (currentType !== null) {
            this._cleanPolymorphicContent(instance);
        }

        // Clone new template content
        const content = matchedTemplate.content
            ? matchedTemplate.content.cloneNode(true)
            : matchedTemplate.cloneNode(true);

        // Capture top-level nodes before insertion disperses the fragment
        const generatedNodes = [...content.childNodes];

        // Insert at the original template position, preserving non-template content
        const ref = element._polyInsertBeforeRef;
        if (ref && ref.parentNode === element) {
            element.insertBefore(content, ref);
        } else {
            element.appendChild(content);
        }

        element._polyGeneratedNodes = generatedNodes;

        // Update tracking
        element._polyCurrentType = newType;

        // Re-process bindings and actions on the new content
        // On swap (currentType !== null): must re-bind since old content was removed
        // On initial render (currentType === null): bindings handled by lifecycle after this call
        if (currentType !== null) {
            this._processComponentBindings(instance);
            this._bindComponentActions(instance);
        }

        // Always scan for nested components; on initial render the async scan phase
        // already completed before this template content was inserted into the DOM
        if (this.scan) {
            this.scan(element);
        }
    },

    /**
     * Clean up polymorphic template content before swapping.
     * Destroys nested components, removes child nodes.
     *
     * @param {Object} instance - Component instance
     * @private
     */
    _cleanPolymorphicContent(instance) {
        const element = instance.element;
        if (!element) return;

        const generatedNodes = element._polyGeneratedNodes;

        if (generatedNodes && generatedNodes.length > 0) {
            // Remove only template-generated nodes, preserving non-template content
            for (const node of generatedNodes) {
                if (node.nodeType === 1) {
                    // Destroy nested components within this node
                    if (node.dataset?.componentId) {
                        this._destroyComponentQuiet(node.dataset.componentId);
                    }
                    const nested = node.querySelectorAll('[data-component-id]');
                    for (const compEl of nested) {
                        if (compEl.dataset.componentId) {
                            this._destroyComponentQuiet(compEl.dataset.componentId);
                        }
                    }
                }
                if (node.parentNode === element) {
                    element.removeChild(node);
                }
            }
            element._polyGeneratedNodes = [];
        } else {
            // Fallback: no tracked nodes
            const nestedComponents = element.querySelectorAll('[data-component-id]');
            for (const compEl of nestedComponents) {
                const compId = compEl.dataset.componentId;
                if (compId) {
                    this._destroyComponentQuiet(compId);
                }
            }
            while (element.firstChild) {
                element.removeChild(element.firstChild);
            }
        }
    },

    // ========================================================================
    // List context lifecycle + state-change routing.
    // `this` is the WildflowerJS instance after mixin assembly.
    // ========================================================================

    // Single shared writer for the _listRelationships registry. All three
    // discovery paths (scan-time prepopulate, per-component context setup,
    // nested-template caching) funnel through here. All
    // three paths produce novel writes (dynamic mounts and external
    // data-use-template children are invisible to the scan-time walk), so
    // every call site is load-bearing.
    _registerListRelationships(relationships)
    {
        if (!this._listRelationships)
        {
            this._listRelationships = new Map();
        }
        for (const {parentPath, childPath} of relationships)
        {
            let children = this._listRelationships.get(parentPath);
            if (!children)
            {
                children = new Set();
                this._listRelationships.set(parentPath, children);
            }
            children.add(childPath);
        }
    },

    // Detect template relationships under rootEl and register them.
    _detectAndRegisterListRelationships(rootEl)
    {
        if (!this._contextRecords || !this._contextRecords.detectTemplateRelationships)
        {
            return;
        }
        try {
            this._registerListRelationships(this._contextRecords.detectTemplateRelationships(rootEl));
        } catch (error) {
            if (__DEV__) console.warn('[WF] detectTemplateRelationships failed:', error?.message);
        }
    },

    // Set up list contexts when a component is initialized
    _setupListContexts(instance)
    {
        if (!instance)
        {
            return;
        }

        // Ensure context system is initialized
        this._ensureContextSystem();

        // data-query backstop (full tier): the primary transform runs in
        // _processComponentBindings, before binding compilation. This
        // idempotent repeat covers list setups that reach here without
        // that pass (e.g., data-render re-insertion).
        if (__FEATURE_QUERY__ && this._transformQueryElements) {
            this._transformQueryElements(instance.element, instance);
        }

        // Initialize context collection
        if (!instance._listContexts)
        {
            instance._listContexts = new Map();
        }

        this._detectAndRegisterListRelationships(instance.element);

        // Find ALL list elements including those in templates for proper discovery
        // First find all templates
        const templates = instance.element.querySelectorAll('template');
        const listsInTemplates = [];

        // Search inside template content for nested lists. Guard .content: a
        // 'template'-named element inside foreign content (<svg>) is an inert
        // SVG element with NO content fragment — reading through it crashed
        // the whole component init (the "t.content is undefined" class). Skip
        // it; the list-mount path diagnoses the cause in dev builds.
        templates.forEach(template => {
            if (!template.content) return;
            const nestedLists = template.content.querySelectorAll(this._attrSelector('list'));
            nestedLists.forEach(list => listsInTemplates.push(list));
        });

        // Find all visible lists
        const visibleListsNodeList = instance.element.querySelectorAll(this._attrSelector('list'));

        const allLists = Array.from(visibleListsNodeList)
            .filter(el =>
            {
                // Only include lists that belong to this component
                // IMPORTANT: Use [data-component] not [data-component-id] because nested
                // components may not have been assigned their ID yet during init
                const closestComponentEl = el.closest(this._attrSelector('component'));
                return closestComponentEl === instance.element;
            });

        // Separate visible lists from template lists for different handling
        const visibleLists = allLists.filter(el => !el.closest('template'));
        // Use the lists we found inside templates
        const templateLists = listsInTemplates;

        // Create contexts for visible lists
        visibleLists.forEach(listElement =>
        {
            const listPath = this._getAttr(listElement, 'list');
            if (!listPath) return;

            // A server-rendered list inside another list of this component is
            // mounted from its row when the outer list hydrates; a context made
            // here would have no parent and read a top-level path.
            if (__FEATURE_SSR__ && listElement._ssrPhase) {
                const outer = listElement.parentElement && listElement.parentElement.closest(this._attrSelector('list'));
                if (outer && instance.element.contains(outer)) return;
            }

            // Skip if context already exists for this list
            if (listElement._listContext || instance._listContexts.has(listPath)) {
                return;
            }

            // Get data for this list
            let data;

            // Normalize $store.path shorthand to external() before processing
            const normalizedPath = listPath.includes('$') && this._normalizeStoreShorthands
                ? this._normalizeStoreShorthands(listPath)
                : this._listPathBare(listPath);

            if (normalizedPath.includes('external(')) {
                // Handle external() expressions for store data
                if (this._getExternalFn) {
                    try {
                        data = this.evaluateExpression(normalizedPath, instance.state, {
                            cacheKey: 'listInit',
                            additionalContext: { external: this._getExternalFn(instance) }
                        });
                    } catch (error) {
                        if (__DEV__) console.warn(`Error evaluating external list path "${normalizedPath}":`, error);
                        data = [];
                    }
                } else {
                    data = [];
                }
            } else {
                data = instance.stateManager.getValue(normalizedPath);
            }

            // Use _createListContext (not registry.createListContext directly)
            // This ensures proper prototype setup and registration
            const context = this._createListContext(
                listPath,
                data,
                instance,
                null  // parent context
            );

            // Store on element for fast lookup
            if (context) {
                listElement._listContext = context;
                context.element = listElement;
            }
        });

        // Pre-create contexts for lists in templates (nested lists)
        // These will be placeholder contexts that get populated during rendering
        templateLists.forEach(listElement =>
        {
            const listPath = this._getAttr(listElement, 'list');
            if (!listPath) return;

            // For lists in templates, we don't have data yet, but we can prepare the structure
            // The actual data and parent relationships will be set during parent item rendering
            // Mark this as a template list that needs special handling
            listElement._isTemplateList = true;
            listElement._componentInstance = instance;
        });
    },

    // Handle state changes that affect lists
    _handleListStateChange(instanceId, path, newValue, _oldValue)
    {
        const instance = this.componentInstances.get(instanceId);
        if (!instance) {
            return false;
        }

        // computed:-sourced lists are mapArray-backed and react through their
        // own structural effect; a computed: notification has no list context
        // to update on this path, except a server-rendered list over the
        // computed that mapArray does not own yet.
        if (path.startsWith('computed:')) {
            return __FEATURE_SSR__ && this._contextSystemInitialized
                ? this._ssrNoteComputedWrite(instance, path.slice(9))
                : false;
        }

        // Check for context system usage
        if (!this._contextSystemInitialized)
        {
            // Fall back to original implementation if context system not used
            return false;
        }

        // Track affected contexts
        let contextsAffected = false;
        const affectedContexts = new Set();

        // Check component's contexts
        if (instance._listContexts && instance._listContexts.size > 0)
        {
            // Check each context for potential impact. A second list over the
            // same path keeps its own context as a peer of the registered one
            // (see _processList); it takes the same update.
            const visit = (context, contextPath) =>
            {
                // Direct list data update
                if (contextPath === path)
                {
                    if (context._cache)
                    {
                        context._cache.clear();
                    }

                    // Update context data
                    context.updateData(Array.isArray(newValue) ? newValue : []);
                    contextsAffected = true;
                    affectedContexts.add(context);
                }
                // PERFORMANCE FIX: Precise nested list matching (replacing broad path.endsWith())
                else if (path.startsWith(`${contextPath}.`))
                {
                    // Only update for structural changes, not property changes
                    const subPath = path.substring(contextPath.length + 1);

                    // OPTIMIZATION: Skip length notification for clear operations
                    // When array is cleared (rows = []), we get TWO notifications:
                    // 1. 'rows' with newValue = [] (direct match, handles the clear)
                    // 2. 'rows.length' with newValue = 0 (length notification, redundant!)
                    // Skip #2 since #1 already cleared the list
                    if (subPath === 'length' && context.data && context.data.length === 0) {
                        // List was already cleared by the direct 'rows' notification
                        // Skip this redundant length notification
                        return;
                    }

                    // Process structural changes AND item-level changes:
                    // - length changes (array size modified)
                    // - splice operations
                    // - item-level changes (e.g., "0", "10" - numeric indices)
                    // - ALSO handle property changes within items (e.g., "0.label", "1.name") for direct mutations
                    // (Read without regular expressions: this runs on
                    // every write to an array a list renders.)
                    const structural = subPath === 'length' || subPath === 'splice' || subPath.startsWith('splice.');
                    const dot = structural ? -1 : subPath.indexOf('.');
                    const indexFirst = !structural && isDigits(dot === -1 ? subPath : subPath.slice(0, dot));
                    const itemWrite = indexFirst && dot !== -1;
                    if (structural || indexFirst)
                    {
                        if (__FEATURE_SSR__ && itemWrite) this._ssrNoteItemWrite(context, instanceId);
                        const fullContextPath = context.getFullPath();
                        const dotNotationPath = fullContextPath.indexOf('[') === -1
                            ? fullContextPath
                            : fullContextPath.replace(/\[(\d+)]/g, '.$1');

                        // Check if there's a pending optimization (append, swap, or sparse-update)
                        const pendingOp = instance?.stateManager?._arrayOperations?.get(dotNotationPath);
                        const hasOptimization = pendingOp && (
                            pendingOp.type === 'append' ||
                            pendingOp.type === 'swap' ||
                            pendingOp.type === 'sparse-update'
                        );

                        if (!hasOptimization) {
                            // No optimization available, do full update
                            const freshData = instance.stateManager.getValue(dotNotationPath);
                            context.updateData(Array.isArray(freshData) ? freshData : []);
                        }
                        // Either way, mark context as affected so it gets processed
                        contextsAffected = true;
                        affectedContexts.add(context);
                    }
                }
            };
            instance._listContexts.forEach((context, contextPath) =>
            {
                visit(context, contextPath);
                const peers = context._wfPeers;
                if (peers) {
                    // Peers whose list left the DOM are dropped here.
                    for (let i = peers.length - 1; i >= 0; i--) {
                        const el = peers[i].element;
                        if (!el || !el.isConnected) peers.splice(i, 1);
                        else visit(peers[i], contextPath);
                    }
                }
            });
        }

        // Schedule updates for affected contexts
        if (contextsAffected && !this._batchMode)
        {
            affectedContexts.forEach(context =>
            {
                this._contextsToUpdate.add(context);
            });

            // Schedule render
            this._scheduleRender();
        }
        // Batch mode: an adopted list that mapArray does not own yet has no
        // effect to run, and the batch's proxy snapshot may not record the
        // write. Enrol the component so _applyBatchToLists processes its
        // lists, as _ssrNoteItemWrite does for an item write.
        else if (__FEATURE_SSR__ && contextsAffected)
        {
            for (const context of affectedContexts) {
                const el = context.element;
                if (el && !el._mapArrayInitialized && el._ssrAdoptedByKey) {
                    (this._batchChangedComponents || (this._batchChangedComponents = new Set())).add(instanceId);
                    break;
                }
            }
        }

        return contextsAffected;
    }
};

