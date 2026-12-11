/**
 * PoolRenderer - High-performance entity pool rendering
 *
 * Renders collections of plain objects to DOM without reactive proxy overhead.
 * Uses pre-compiled evaluators from TemplateSystem for native-speed updates.
 * Designed for high-frequency update scenarios: games, dashboards, visualizations.
 *
 * @module
 */

import { WF_ERRORS, wfError, __wf_txt, validateEntityDefinition, HAS_MOVE_BEFORE, mergeData } from '../core/wfUtils.js';
import { reactive as rgReactive, isTracking as rgIsTracking } from '../state/reactive-graph/core.js';
import { getContextMethod } from '../state/ContextProxy.js';
import { classTokens } from '../core/BindingWriters.js';
import { TemplateLookupMethods } from './TemplateSystem.js';

// Non-function keys the pool entity block actually consumes
// (validateEntityDefinition allowlist — everything else that isn't a function
// is silently skipped by the method collector below).
const POOL_ENTITY_CONTRACT_KEYS = ['state', 'computed'];

// Dev-only once-per-(component:pool) guard for the container diagnostics
// (WF-408 undeclared name / WF-409 never populated).
const _warnedPoolContainers = new Set();

// Dev-only: a pools-block `key` that is given but is not a non-empty string
// is ignored (the pool keys on data-key or 'id'), so say so once (WF-418).
function _devCheckPoolKey(ownerKind, ownerName, poolName, poolDef, fallback) {
    if (!poolDef || poolDef.key === undefined) return;
    if (typeof poolDef.key === 'string' && poolDef.key) return;
    const guardKey = `${ownerName}:${poolName}:badkey`;
    if (_warnedPoolContainers.has(guardKey)) return;
    _warnedPoolContainers.add(guardKey);
    let shown;
    try { shown = JSON.stringify(poolDef.key); } catch (e) { shown = String(poolDef.key); }
    wfError(WF_ERRORS.POOL_KEY_INVALID, {
        warn: true,
        context: `pool '${poolName}' in ${ownerKind} '${ownerName}': key: ${shown}`,
        suggestion: `key names the entity property to key on, as a non-empty string (key: 'uid'). This one is ignored, so entities key on ${fallback}.`
    });
}

// Static blocklist for pool attr binding security (O(1) lookup, no allocation per flush)
const _POOL_BLOCKED_ATTRS = new Set([
    'class', 'style', 'srcdoc',
    'data-bind', 'data-action', 'data-list', 'data-if', 'data-show', 'data-render',
    'data-component', 'data-template', 'data-slot', 'data-portal', 'data-model',
    'data-bind-html', 'data-bind-class', 'data-bind-style', 'data-bind-attr', 'data-key',
    'data-wf-bind', 'data-wf-action', 'data-wf-list', 'data-wf-if', 'data-wf-show',
    'data-wf-render', 'data-wf-component', 'data-wf-template', 'data-wf-slot',
    'data-wf-portal', 'data-wf-model', 'data-wf-bind-html', 'data-wf-bind-class',
    'data-wf-bind-style', 'data-wf-bind-attr', 'data-wf-key'
]);
const _POOL_URL_ATTRS = new Set(['href', 'src', 'formaction', 'action', 'poster', 'xlink:href']);

// Attributes to strip from pool template content after compilation,
// matching the same set TemplateSystem strips from list templates.
const _POOL_ATTRS_TO_STRIP = [
    'data-bind', 'data-wf-bind',
    'data-action', 'data-wf-action',
    'data-bind-class', 'data-wf-bind-class',
    'data-bind-html', 'data-wf-bind-html',
    'data-bind-style', 'data-wf-bind-style',
    'data-model', 'data-wf-model',
    'data-show', 'data-wf-show',
    'data-render', 'data-wf-render',
    'data-if', 'data-wf-if',
    'data-key', 'data-wf-key',
    // Anti-FOUC marker: must be stripped from the compiled pool template,
    // not just the initial DOM scan. Otherwise entities spawned post-scan
    // inherit data-cloak from the template and stay [data-cloak]{display:none}
    // forever. Mirrors TemplateSystem's list-template strip.
    'data-cloak', 'data-wf-cloak'
];
const _POOL_STRIP_SELECTOR = _POOL_ATTRS_TO_STRIP.map(a => `[${a}]`).join(',');
// data:image/svg+xml / data:image/xml can execute inline scripts via
// <object>/<iframe>/<embed>: narrow the allowlist to raster formats only.
const _POOL_DANGEROUS_PROTO_RE = /^(javascript|vbscript):|^data:(?!image\/(png|jpe?g|gif|webp|avif|bmp|ico|tiff?|x-icon)[,;])/i;

// Boolean DOM properties whose attribute and JS-property desync after user
// interaction. data-bind-attr writes both so toggling them stays correct
// across interaction and DOM-element recycling.
const _POOL_BOOLEAN_PROPS = new Set([
    'checked', 'disabled', 'selected', 'readonly', 'multiple',
    'required', 'open', 'hidden', 'autofocus', 'autoplay',
    'controls', 'loop', 'muted', 'default', 'reversed'
]);
// Attribute name (lowercase) → JS property name (camelCase) mapping for
// the few boolean attributes whose DOM property name differs.
const _POOL_BOOLEAN_PROP_NAMES = { readonly: 'readOnly' };

/**
 * Resolve a dotted path against a context object. Used by data-bind and
 * data-show fallback paths where the compile-time `isExpression` check
 * didn't flag the path as an expression (no operators), but it still
 * contains a dot (e.g. "props.visible"). Walks segments left to right,
 * returning undefined on any null/undefined along the way.
 * @private
 */
function _readPath(ctx, path) {
    if (!path.includes('.')) return ctx[path];
    const parts = path.split('.');
    let v = ctx;
    for (let i = 0; i < parts.length; i++) {
        if (v == null) return undefined;
        v = v[parts[i]];
    }
    return v;
}

/**
 * Pool handle: returned by component.pool(name).
 * Manages a collection of plain objects and their DOM representations.
 */
class PoolHandle {
    /**
     * Best-effort detection of arrow functions. Concise methods (`foo() {}`) and
     * arrows (`() => {}`) both lack `prototype`, so source inspection is the
     * reliable distinguisher: an arrow has `=>` before its body opener.
     * @private
     */
    static _isArrowFunction(fn) {
        if (typeof fn !== 'function') return false;
        if (fn.prototype !== undefined) return false;
        const src = Function.prototype.toString.call(fn);
        const arrowIdx = src.indexOf('=>');
        const braceIdx = src.indexOf('{');
        return arrowIdx !== -1 && (braceIdx === -1 || arrowIdx < braceIdx);
    }

    constructor(name, container, keyProp, templateContent, compiledMetadata, framework, options) {
        this.name = name;
        // The component a drawn pool belongs to (set where it is created),
        // and how many frames in a row its flush has thrown. Declared here
        // so every handle has the same shape.
        this._owner = null;
        this._flushErrors = 0;
        this._container = container;
        this._keyProp = keyProp;
        this._templateContent = templateContent;
        // Row prototype: the template's root element. Rows clone it directly
        // (a parentless clone) rather than the whole template content: that
        // clone also copied the surrounding whitespace text nodes and left the
        // row inside a throwaway fragment, so the bulk fragment.appendChild
        // paid a removal from that parent on every row (~6x the cost of
        // appending a parentless node at bulk create).
        // A data-only pool (a store's) has no container, template or bindings;
        // every DOM step below is skipped for it.
        this._rowProto = templateContent ? (templateContent.firstElementChild || null) : null;
        this._compiledMetadata = compiledMetadata;
        this._framework = framework;

        /** @type {number} Target FPS throttle (0 = every frame) */
        this._targetFps = options.targetFps || 0;
        /** @type {number} Minimum ms between flushes (0 = no throttle) */
        this._frameInterval = this._targetFps > 0 ? (1000 / this._targetFps) : 0;
        /** @type {number} Timestamp of last flush */
        this._lastFlushTime = 0;

        /** @type {number} Cull padding in px (-1 = no culling) */
        this._cullPadding = options.cullPadding ?? -1;

        /** @type {Object|null} Data-based culling property names {x, y, w, h} */
        this._cullProps = options.cullProps || null;
        /** @type {number} Default entity width (measured from template) */
        this._defaultEntityWidth = options.defaultEntityWidth || 0;
        /** @type {number} Default entity height (measured from template) */
        this._defaultEntityHeight = options.defaultEntityHeight || 0;

        /** @type {string|null} Entity property name; if truthy, skip per-frame binding updates */
        this._staticProp = options.staticProp || null;

        /** @type {boolean} Passive pool: skip rAF flush entirely, apply bindings on add()/update() only */
        this._isPassive = options.isPassive || false;

        /** @type {Object} Shared props: parent-injected data available to all items via `props.` prefix */
        this.props = options.props || {};
        /** @type {boolean} Cached flag: true if props has any keys */
        this._hasProps = this.props && Object.keys(this.props).length > 0;
        // Reusable binding context for a pool with props (avoids per-entity
        // allocation): `props` plus one slot per name the template reads, every
        // slot refilled from the entity on each apply. Copying the whole entity
        // in instead (Object.assign) left fields from the previous entity in
        // place for one that lacks them, and an own `__proto__` key from JSON
        // replaced the buffer's prototype for every entity after it.
        /** @type {Object|null} */
        this._ctxBuffer = null;
        /** @type {string[]|null} Entity fields copied into _ctxBuffer */
        this._ctxNames = null;
        if (this._hasProps) {
            const names = [];
            const buf = { props: this.props };
            const vars = (compiledMetadata && compiledMetadata._readVars) || [];
            for (let i = 0; i < vars.length; i++) {
                const n = vars[i];
                if (n === 'props' || n === '__proto__') continue;
                names.push(n);
                buf[n] = undefined;
            }
            this._ctxBuffer = buf;
            this._ctxNames = names;
        }

        /** @type {string|null} Property name for z-index sort (null = no sort) */
        this._sortProp = options.sortProp || null;
        /** @type {boolean} Sort descending (higher value = lower z-index) */
        this._sortDesc = options.sortDesc || false;

        /** @type {Array<Object>} The raw entity array; mutate freely */
        this.items = [];

        /** @type {number} Goes up whenever the pool changes through its API
         *  (add/push, remove, clear, update, swap, markDirty). Public: code
         *  outside the framework, such as an extension drawing the pool,
         *  compares it with a value it kept to learn whether anything changed.
         *  Only ever increases; the size of a step means nothing, so several
         *  changes may share one. */
        this.version = 0;

        /** @type {Map<*, {el: Element, elementsArray: Array}>} entity key → DOM info */
        this._entities = new Map();

        /** @type {Array<{el: Element, item: Object}>} flat array for zero-allocation flush iteration */
        this._entitiesArray = [];

        /** @type {Array} Dynamic entities: flushed every frame */
        this._dynamicArray = [];
        /** @type {Array} Static entities: only re-culled when camera moves */
        this._staticArray = [];

        /** @type {Set} Keys of entities that need re-evaluation on next flush. */
        this._dirtySet = new Set();
        /** @type {boolean} Once markDirty() is called, the pool switches to targeted mode:
         *  empty dirty set means "nothing to do", not "flush everything".
         *  Pools that never call markDirty stay in animation mode (full flush every frame). */
        this._targetedMode = false;

        /** @type {Function|null} Callback on add/remove/clear */
        this.onChange = null;

        /** @type {Function|null} Lifecycle hook: called after item added */
        this._onAdd = options.onAdd || null;
        /** @type {Function|null} Lifecycle hook: called before individual item removed */
        this._onRemove = options.onRemove || null;
        /** @type {Function|null} Lifecycle hook: called once before bulk clear */
        this._onClear = options.onClear || null;

        /**
         * Entity computed property descriptors.
         * Object mapping computed name → property descriptor with getter.
         * Pre-built once at pool registration; applied to each entity at add().
         * When null, no computed work is done per-entity (zero overhead).
         * @type {Object|null}
         */
        this._entityComputedDescriptors = null;
        /** @type {string[]|null} Array of computed property names for fast iteration */
        this._entityComputedNames = null;

        if (options.entityComputed && typeof options.entityComputed === 'object') {
            const descriptors = {};
            const names = [];
            for (const key of Object.keys(options.entityComputed)) {
                const fn = options.entityComputed[key];
                if (typeof fn !== 'function') continue;
                // Arrow functions ignore the `this` the getter rebinds, so the
                // computed either throws on first read or silently resolves
                // against module-scope `this`. Fail loudly at registration.
                if (PoolHandle._isArrowFunction(fn)) {
                    throw new Error('[WildflowerJS Pool] entity.computed "' + key + '" is an arrow function. ' +
                        'Arrow functions do not bind `this` to the entity. Use shorthand method syntax: ' +
                        'computed: { ' + key + '() { /* this === entity */ } }');
                }
                names.push(key);
                descriptors[key] = {
                    configurable: true,
                    // Enumerable, so it reads like a field: in `for...in`,
                    // Object.keys and spread. The props context reads it by
                    // name only when a binding uses it (see _applyBindings).
                    enumerable: true,
                    // Intentionally uncached: recompute on every access. See
                    // pool-entity-methods.test.js ("no cache" contract)
                    // before adding memoization; a naive cache introduces
                    // invalidation bugs when entity methods mutate state.
                    get() { return fn.call(this); }
                };
            }
            if (names.length > 0) {
                this._entityComputedDescriptors = descriptors;
                this._entityComputedNames = names;
            }
        }

        /**
         * Entity state template. Plain object whose own keys are
         * shallow-merged into every new entity at add() time. Spawn-provided
         * values win; template only fills in keys the spawn omitted. Brings
         * pool entity state declaration into line with store/component state.
         * @type {Object|null}
         */
        this._entityStateTemplate = null;
        this._entityStateTemplateKeys = null;
        if (options.entityStateTemplate && typeof options.entityStateTemplate === 'object') {
            const keys = Object.keys(options.entityStateTemplate);
            if (keys.length > 0) {
                this._entityStateTemplate = options.entityStateTemplate;
                this._entityStateTemplateKeys = keys;
            }
        }

        /**
         * Entity methods. Functions installed on every entity at add()
         * time, with `this` bound to the entity at call time. Routed by data-action
         * dispatch in preference to component methods.
         * @type {Object|null}
         */
        this._entityMethodDescriptors = null;
        this._entityMethodNames = null;
        if (options.entityMethods && typeof options.entityMethods === 'object') {
            const mDescriptors = {};
            const mNames = [];
            for (const key of Object.keys(options.entityMethods)) {
                const fn = options.entityMethods[key];
                if (typeof fn !== 'function') continue;
                // Arrow functions don't bind `this` to the entity at call time,
                // so the method would silently fail to mutate. Fail loudly at
                // registration: there is no legitimate use case for an arrow
                // as an entity method, so throw rather than warn.
                if (PoolHandle._isArrowFunction(fn)) {
                    throw new Error('[WildflowerJS Pool] entity method "' + key + '" is an arrow function. ' +
                        'Arrow functions do not bind `this` to the entity. Use shorthand method syntax: ' +
                        'entity: { ' + key + '() { /* this === entity */ } }');
                }
                mNames.push(key);
                // Non-enumerable: methods don't need to flow into ctx-buffer
                // (binding evaluators read values, never invoke methods),
                // and keeping them off enumeration matches the intuition that
                // serializing an entity should give plain data.
                mDescriptors[key] = { configurable: true, enumerable: false, writable: false, value: fn };
            }
            if (mNames.length > 0) {
                this._entityMethodDescriptors = mDescriptors;
                this._entityMethodNames = mNames;
            }
        }

        /** @type {Array<{el: Element, elementsArray: Array}>} Recycled DOM nodes for reuse */
        this._freeList = [];
        /** @type {number} Maximum recycled nodes to retain */
        this._maxFreeListSize = 100;

        // Snapshot the template's original class/cssText for recycling
        // restoration: the root plus the BOUND elements, in cached-elements-
        // array order. The pool writes class/style (bindings, show, culling)
        // to the root and to elements of that array and nowhere else, so
        // restoring exactly those is the complete restore; snapshotting every
        // descendant made each recycle re-touch the whole subtree.
        //
        // Read the class ATTRIBUTE, not .className: on SVG entities .className
        // is an SVGAnimatedString object, not a string.
        const snapEl = this._rowProto;
        this._templateSnapshot = null;
        if (snapEl) {
            const boundEls = compiledMetadata
                ? framework._buildElementsArrayFromMetadata(snapEl, compiledMetadata)
                : [];
            const els = new Array(boundEls.length);
            for (let i = 0; i < boundEls.length; i++) {
                const b = boundEls[i];
                els[i] = (b && b !== snapEl)
                    ? { className: b.getAttribute('class') || '', cssText: b.style.cssText }
                    : null;
            }
            this._templateSnapshot = {
                root: { className: snapEl.getAttribute('class') || '', cssText: snapEl.style.cssText },
                els
            };
        }
    }

    /**
     * Number of recycled DOM nodes available for reuse.
     * @returns {number}
     */
    get recycleSize() {
        return this._freeList.length;
    }

    /**
     * Add an entity to the pool.
     * Clones the template, applies initial bindings, and appends to the container.
     *
     * @param {Object} obj - Plain object with properties matching template bindings
     * @returns {Object} The same object (for chaining)
     */
    add(objOrArray) {
        // A handle kept after its owner is gone (component destroyed, store
        // unregistered) drops the write: typically a fetch or socket message
        // arriving after navigation. _destroy() nulls _framework; a data-only
        // pool keeps it, so the missing container is not the signal.
        if (!this._framework) return objOrArray;
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
            this._devAssertItemsConsistency();
            this._everAdded = true; // suppresses the never-populated settle note
        }
        // Bulk add: array of objects → DocumentFragment for single DOM operation
        try {
            // Varargs like Array.push: add(a, b, c) — the name push invites the
            // Array mental model, so honor it rather than silently dropping args.
            // Inside the try, so the finally's length pulse runs for it too: a
            // varargs add used to return before it, leaving every computed
            // over pool.length stale.
            if (arguments.length > 1) {
                return this._addBulk(Array.prototype.slice.call(arguments));
            }
            if (Array.isArray(objOrArray)) {
                return this._addBulk(objOrArray);
            }
            return this._addSingle(objOrArray);
        } finally {
            if (typeof __DEV__ !== 'undefined' && __DEV__) this._devCheckComputedBudget();
            this.version++;
            this._syncAggregate(); // one pulse per call, batch or single
        }
    }

    /**
     * Add a single entity to the pool.
     * @private
     */
    _addSingle(obj) {
        const key = obj[this._keyProp];
        if (key === undefined) {
            if (__DEV__) wfError(WF_ERRORS.POOL_ENTITY_KEY, { warn: true, context: `Pool "${this.name}": entity missing key property "${this._keyProp}"` });
            return obj;
        }
        if (this._entities.has(key)) {
            if (__DEV__) wfError(WF_ERRORS.POOL_ENTITY_KEY, { warn: true, context: `Pool "${this.name}": duplicate key "${key}", ignoring` });
            return obj;
        }

        // Apply defaults before installing computed/methods so that
        // template-provided fields count as own properties (they should).
        this._applyEntityStateTemplate(obj);
        this._installEntityComputed(obj);
        this._installEntityMethods(obj);
        if (typeof __DEV__ !== 'undefined' && __DEV__) this._devCheckEntityShape(obj);
        this.items.push(obj);

        if (!this._container) {
            // Data-only pool: the entity is stored and indexed, nothing is drawn.
            const entry = {
                el: null, elementsArray: null, item: obj,
                itemsIdx: this.items.length - 1,
                entitiesIdx: this._entitiesArray.length,
                subIdx: this._dynamicArray.length,
                _isStatic: false
            };
            this._entities.set(key, entry);
            this._entitiesArray.push(entry);
            this._dynamicArray.push(entry);
            if (this._onAdd) this._onAdd(obj);
            if (this.onChange) this.onChange(this);
            return obj;
        }

        let el, elementsArray;

        // Try to reuse a recycled DOM node before cloning
        if (this._freeList.length > 0) {
            const recycled = this._freeList.pop();
            el = recycled.el;
            elementsArray = recycled.elementsArray;
            el._poolItem = obj;
            // Restore to template-original state: strip dynamic classes/styles/attrs
            this._restoreRecycledElement(el, elementsArray);
        } else {
            // Clone the row prototype (parentless clone; see constructor)
            el = this._rowProto.cloneNode(true);

            // Mark as pool entity so MutationObserver skips it
            el._poolEntity = true;
            el._poolItem = obj;

            // Build cached elements array from compiled metadata paths
            elementsArray = null;
            if (this._compiledMetadata) {
                elementsArray = this._framework._buildElementsArrayFromMetadata(el, this._compiledMetadata);
                el._cachedElementsArray = elementsArray;
            }
        }

        const isStatic = this._staticProp && obj[this._staticProp];
        const subArr = isStatic ? this._staticArray : this._dynamicArray;
        const entry = {
            el, elementsArray, item: obj,
            itemsIdx: this.items.length - 1,
            entitiesIdx: this._entitiesArray.length,
            subIdx: subArr.length,
            _isStatic: isStatic
        };
        this._entities.set(key, entry);
        this._entitiesArray.push(entry);
        subArr.push(entry);

        // Apply initial bindings
        this._applyBindings(el, obj);

        // Append to DOM
        this._container.appendChild(el);

        // Start the rAF loop if not already running. Passive pools never flush
        // on rAF (see _flush's early return), so they skip the loop; mirrors
        // the guard on the bulk-add path.
        if (!this._isPassive) this._framework._startPoolLoop();

        // Lifecycle hook
        if (this._onAdd) this._onAdd(obj);

        if (this.onChange) this.onChange(this);

        return obj;
    }

    /**
     * Bulk add an array of entities via DocumentFragment (single DOM operation).
     * A drawn pool only; a data-only pool is a DataPoolHandle, which overrides
     * this (see below the class).
     * @private
     * @param {Array<Object>} items - Array of plain objects
     * @returns {Array<Object>} The same array
     */
    _addBulk(items) {
        if (items.length === 0) return items;

        const fragment = document.createDocumentFragment();
        const keyProp = this._keyProp;

        for (let i = 0; i < items.length; i++) {
            const obj = items[i];
            const key = obj[keyProp];

            if (key === undefined) {
                if (__DEV__) wfError(WF_ERRORS.POOL_ENTITY_KEY, { warn: true, context: `Pool "${this.name}": entity missing key property "${keyProp}"` });
                continue;
            }
            if (this._entities.has(key)) {
                if (__DEV__) wfError(WF_ERRORS.POOL_ENTITY_KEY, { warn: true, context: `Pool "${this.name}": duplicate key "${key}", ignoring` });
                continue;
            }

            this._applyEntityStateTemplate(obj);
            this._installEntityComputed(obj);
            this._installEntityMethods(obj);
            if (typeof __DEV__ !== 'undefined' && __DEV__) this._devCheckEntityShape(obj);
            this.items.push(obj);

            let el, elementsArray;

            if (this._freeList.length > 0) {
                const recycled = this._freeList.pop();
                el = recycled.el;
                elementsArray = recycled.elementsArray;
                el._poolItem = obj;
                this._restoreRecycledElement(el, elementsArray);
            } else {
                el = this._rowProto.cloneNode(true);
                el._poolEntity = true;
                el._poolItem = obj;
                elementsArray = null;
                if (this._compiledMetadata) {
                    elementsArray = this._framework._buildElementsArrayFromMetadata(el, this._compiledMetadata);
                    el._cachedElementsArray = elementsArray;
                }
            }

            const isStatic = this._staticProp && obj[this._staticProp];
            const subArr = isStatic ? this._staticArray : this._dynamicArray;
            const entry = {
                el, elementsArray, item: obj,
                itemsIdx: this.items.length - 1,
                entitiesIdx: this._entitiesArray.length,
                subIdx: subArr.length,
                _isStatic: isStatic
            };
            this._entities.set(key, entry);
            this._entitiesArray.push(entry);
            subArr.push(entry);

            this._applyBindings(el, obj);
            fragment.appendChild(el);

            if (this._onAdd) this._onAdd(obj);
        }

        // Single DOM operation for all items. Stamp the container first so the
        // component-scanning MutationObserver (see
        // _setupDynamicComponentDetection) skips walking the N added entities.
        const added = fragment.childNodes.length;
        if (added > 0) this._container._wfOwnedAddition = added;
        this._container.appendChild(fragment);

        if (!this._isPassive) {
            this._framework._startPoolLoop();
        }

        if (this.onChange) this.onChange(this);

        return items;
    }

    /**
     * Remove an entity from the pool by key.
     *
     * @param {*} key - The key value identifying the entity
     * @returns {boolean} True if the entity was found and removed
     */
    remove(key) {
        if (typeof __DEV__ !== 'undefined' && __DEV__) this._devAssertItemsConsistency();
        const entry = this._entities.get(key);
        if (!entry) return false;

        // Lifecycle hook: before removal, item still accessible
        if (this._onRemove) {
            this._onRemove(entry.item);
            // The hook may have changed this pool: a clear() or a remove() of
            // this key has taken the entity out already, and whatever it added
            // since is not this entity's to take away.
            if (this._entities.get(key) !== entry) return true;
        }

        // Detach from DOM and recycle if free list has capacity
        if (entry.el) {
            entry.el.remove();
            if (this._freeList.length < this._maxFreeListSize) {
                this._resetElementCaches(entry.el, entry.elementsArray);
                this._freeList.push({ el: entry.el, elementsArray: entry.elementsArray });
            }
        }

        // O(1) swap-with-last removal from items array
        const itemsIdx = entry.itemsIdx;
        const lastItems = this.items.length - 1;
        if (itemsIdx < lastItems) {
            const swapped = this.items[lastItems];
            this.items[itemsIdx] = swapped;
            const swappedKey = swapped[this._keyProp];
            const swappedEntry = this._entities.get(swappedKey);
            if (swappedEntry) swappedEntry.itemsIdx = itemsIdx;
        }
        this.items.pop();

        // O(1) swap-with-last removal from entitiesArray
        const entIdx = entry.entitiesIdx;
        const lastEnt = this._entitiesArray.length - 1;
        if (entIdx < lastEnt) {
            const swapped = this._entitiesArray[lastEnt];
            this._entitiesArray[entIdx] = swapped;
            swapped.entitiesIdx = entIdx;
        }
        this._entitiesArray.pop();

        // O(1) swap-with-last removal from static/dynamic sub-array via stored subIdx
        const subArr = entry._isStatic ? this._staticArray : this._dynamicArray;
        const subIdx = entry.subIdx;
        const lastSub = subArr.length - 1;
        if (subIdx < lastSub) {
            const swapped = subArr[lastSub];
            subArr[subIdx] = swapped;
            swapped.subIdx = subIdx;
        }
        subArr.pop();

        // Remove from map
        this._entities.delete(key);
        this.version++;

        // Stop loop if all pools are empty
        if (this._entities.size === 0) {
            this._framework._checkPoolLoopNeeded();
        }

        this._syncAggregate();
        if (this.onChange) this.onChange(this);

        return true;
    }

    /**
     * Remove all entities from the pool.
     */
    clear() {
        // Guard against post-destroy calls (e.g., from onDestroy hooks).
        // _destroy() nulls the free list; a data-only pool has no container
        // from the start, so the container cannot be the destroyed signal.
        if (!this._freeList) return;

        // Lifecycle hooks: onClear gets bulk call, otherwise onRemove per item
        if (this._onClear) {
            this._onClear(this.items);
        } else if (this._onRemove) {
            for (let i = 0; i < this.items.length; i++) {
                this._onRemove(this.items[i]);
            }
        }

        // Detach everything in ONE DOM operation, then recycle. Stamping the
        // container first tells the component-scanning MutationObserver (see
        // _setupDynamicComponentDetection) that the childList record it is about
        // to receive holds only this pool's entities (by count: a foreign child
        // breaks the equality), so its callback skips the N-node walk. The
        // recycled entries are already detached by replaceChildren(), so the
        // loop no longer pays a per-element remove() and its own record each.
        const container = this._container;
        const arr = this._entitiesArray;
        if (container && arr.length > 0 && container.childElementCount === arr.length) {
            // The record reports every removed child node, whitespace text
            // included, so stamp the childNodes count the observer will see.
            container._wfOwnedRemoval = container.childNodes.length;
        }
        if (container) container.replaceChildren();
        // Populate free list from the detached entities
        const space = container ? this._maxFreeListSize - this._freeList.length : 0;
        if (space > 0) {
            const count = Math.min(space, arr.length);
            for (let i = 0; i < count; i++) {
                const entry = arr[i];
                this._resetElementCaches(entry.el, entry.elementsArray);
                this._freeList.push({ el: entry.el, elementsArray: entry.elementsArray });
            }
        }
        this.items.length = 0;
        this._entities.clear();
        this._entitiesArray.length = 0;
        this._dynamicArray.length = 0;
        this._staticArray.length = 0;
        this.version++;
        this._syncAggregate();
        if (this.onChange) this.onChange(this);
        this._framework._checkPoolLoopNeeded();
    }

    /**
     * Update an entity's properties by key.
     * Patches via Object.assign; the rAF flush picks up changes automatically.
     *
     * @param {*} key - The key value identifying the entity
     * @param {Object} props - Properties to merge into the entity
     * @returns {Object|null} The updated entity, or null if not found
     */
    update(key, props) {
        const entry = this._entities.get(key);
        if (!entry) return null;
        if (props) mergeData(entry.item, props);
        this.version++;
        if (!this._container) return entry.item; // data-only pool: nothing to draw
        if (this._isPassive) {
            // Passive pools: apply bindings synchronously since rAF flush is skipped
            this._applyBindings(entry.el, entry.item);
        } else {
            // Live pools: mark dirty for targeted flush
            this._dirtySet.add(key);
        }
        return entry.item;
    }

    /**
     * Swap the DOM positions of two entities.
     *
     * @param {*} key1 - Key of the first entity
     * @param {*} key2 - Key of the second entity
     * @returns {boolean} true if swap succeeded, false if either key not found
     */
    swap(key1, key2) {
        if (key1 === key2) return true;
        const entry1 = this._entities.get(key1);
        const entry2 = this._entities.get(key2);
        if (!entry1 || !entry2) return false;
        // Data-only pool: there is no DOM order to swap.
        if (!this._container) return true;

        const el1 = entry1.el;
        const el2 = entry2.el;
        const parent = el1.parentNode;
        const next1 = el1.nextSibling;
        // Atomic state-preserving moves (focus/media/iframe/animation survive)
        // when available. el1 is a child of parent by construction; el2 needs
        // the same-parent check (same shadow-including root ⇒ cannot throw).
        // Mismatched parents fall back to insertBefore with today's semantics.
        const mv = HAS_MOVE_BEFORE && el2.parentNode === parent;
        if (next1 === el2) {
            // Adjacent siblings (el1 immediately precedes el2): both
            // insertBefore calls in the general path become no-ops
            // (el1 is already before el2; next1 === el2 means we'd
            // insert el2 before itself). Single move handles this.
            if (mv) parent.moveBefore(el2, el1);
            else parent.insertBefore(el2, el1);
        } else if (mv) {
            parent.moveBefore(el1, el2);
            parent.moveBefore(el2, next1);
        } else {
            parent.insertBefore(el1, el2);
            parent.insertBefore(el2, next1);
        }

        // Mark both as dirty so targeted flush re-evaluates their bindings
        this._dirtySet.add(key1);
        this._dirtySet.add(key2);
        this.version++;
        return true;
    }

    /**
     * Get an entity by key.
     *
     * @param {*} key - The key value identifying the entity
     * @returns {Object|undefined} The entity object, or undefined if not found
     */
    get(key) {
        const entry = this._entities.get(key);
        return entry ? entry.item : undefined;
    }

    /**
     * Get an entity by DOM position (visual order).
     * Mirrors Array.at(): returns the item at the given index in DOM order.
     * Unlike pool.items (which uses swap-with-last), this always reflects
     * the visual order of elements in the container.
     *
     * @param {number} index - Zero-based DOM position
     * @returns {Object|undefined} The entity object, or undefined if out of range
     */
    at(index) {
        // Data-only pool: no DOM order, so storage order (see the note on
        // swap-with-last above).
        if (!this._container) return this.items[index];
        const el = this._container.children[index];
        return el ? el._poolItem : undefined;
    }

    /**
     * Mark an entity as dirty; its bindings will be re-evaluated on the next flush.
     * When any entity is marked dirty, the flush switches to targeted mode:
     * only dirty entities are processed, instead of the full O(n) scan.
     * When no entities are dirty, the flush runs in animation mode (all entities).
     *
     * @param {*} key - The key value identifying the entity
     */
    markDirty(key) {
        // The entity changed in place: code reading the pool from outside
        // (an extension drawing it) learns that through the version.
        this.version++;
        if (!this._container) return; // data-only pool: no bindings to apply
        // Apply bindings immediately: synchronous update like static pools.
        // This avoids rAF latency for data-mode pools where changes are sparse.
        // Also sets targeted mode: rAF flush skips full scan, only processes
        // any remaining dirty-set entries (from swap/update).
        const entry = this._entities.get(key);
        if (entry) {
            this._applyBindings(entry.el, entry.item);
        }
        this._dirtySet.delete(key); // Already processed, don't re-flush
        // One-way latch (intentional, no reset path): once a pool calls
        // markDirty() it is a data-mode pool for its lifetime, so the rAF flush
        // stays targeted rather than re-sweeping every entity. A pool is either
        // an animation pool or a data pool; it does not switch back.
        this._targetedMode = true;
    }

    /**
     * Set custom cull bounds for data-based culling.
     * Use this for pannable/zoomable worlds where entity coordinates
     * don't map directly to viewport position.
     *
     * @param {number} left - Left edge in entity coordinate space
     * @param {number} top - Top edge in entity coordinate space
     * @param {number} right - Right edge in entity coordinate space
     * @param {number} bottom - Bottom edge in entity coordinate space
     */
    setCullBounds(left, top, right, bottom) {
        const b = this._customCullBounds;
        if (!b || b.left !== left || b.top !== top || b.right !== right || b.bottom !== bottom) {
            this._customCullBounds = { left, top, right, bottom };
            this._cullDirty = true;
        }
    }

    /**
     * Get the DOM element for an entity by key.
     *
     * @param {*} key - The key value
     * @returns {Element|undefined}
     */
    getElement(key) {
        return this._entities.get(key)?.el || undefined;
    }

    /**
     * Current entity count. REACTIVE on demand (B2, DX diagnostics sweep):
     * a computed/effect reading this materializes a lazy one-field reactive
     * box that structural mutations (add/remove/clear) keep in sync — the
     * box's set trap gives value-dedup and observer wake for free, and pools
     * that are never read reactively never allocate it. The per-frame entity
     * FIELD path is untouched: fields stay non-reactive by design.
     * @returns {number}
     */
    get size() {
        return this._aggregateRead();
    }

    /**
     * Array-like alias for `size`. Enables pool.length to read naturally
     * alongside JavaScript array idioms (length, push, filter, etc.).
     * @returns {number}
     */
    get length() {
        return this._aggregateRead();
    }

    // Shared aggregate read: reactive when a box exists or tracking is
    // active; a plain Map.size read otherwise (zero machinery).
    _aggregateRead() {
        // Read the box (a tracked read registers the dependency) but answer
        // with the live size: the box syncs when a mutation finishes, and
        // onAdd/onChange run before that, so the box alone reads one behind.
        if (this._lenBox) { void this._lenBox.n; return this._entities.size; }
        if (rgIsTracking()) {
            this._lenBox = rgReactive({ n: this._entities.size });
            return this._lenBox.n;
        }
        return this._entities.size;
    }

    // Called by every structural mutator; a no-op until a reactive reader
    // materialized the box. The reactive set trap dedups unchanged values.
    _syncAggregate() {
        if (this._lenBox) this._lenBox.n = this._entities.size;
    }

    // ========================================================================
    // Array-like API
    // These methods make PoolHandle feel like a JavaScript array for
    // ergonomic symmetry with developers' existing mental models.
    // All array mutators delegate to add/remove to preserve identity semantics.
    // ========================================================================

    /**
     * Array-native alias for add(). Accepts a single entity or an array.
     * @param {Object|Object[]} objOrArray
     * @returns {number} The new length of the pool (matches Array.prototype.push).
     */
    push(objOrArray) {
        this.add.apply(this, arguments);
        return this._entities.size;
    }

    // ---- Array readers -- pure delegates to the underlying items array ----
    //
    // Index-dependent methods (splice, pop, indexOf, slice) are intentionally
    // omitted. Pools use swap-with-last removal, so an entity's position in
    // items[] is reshuffled by any remove() elsewhere in the pool; any
    // "remove at index i" operation silently refers to a different entity
    // than the caller likely intended. Use remove(key) to delete, and at(i)
    // when you need positional access in DOM order (stable).
    // A7 (DX diagnostics sweep): in dev builds the omitted methods exist as
    // throwing stubs that explain the WHY — production keeps them absent
    // (same TypeError as before, lean tiers unchanged).

    find(fn)    { return this.items.find(fn); }
    filter(fn)  { return this.items.filter(fn); }
    map(fn)     { return this.items.map(fn); }
    forEach(fn) { return this.items.forEach(fn); }
    some(fn)    { return this.items.some(fn); }
    every(fn)   { return this.items.every(fn); }
    reduce(fn, init) {
        return arguments.length > 1
            ? this.items.reduce(fn, init)
            : this.items.reduce(fn);
    }

    [Symbol.iterator]() {
        return this.items[Symbol.iterator]();
    }

    /**
     * Apply the entity state template to a new entity.
     * Shallow merge: template fills in keys the spawn omitted. Spawn values
     * always win. Nested objects are shared by reference; documented behavior.
     * @private
     */
    _applyEntityStateTemplate(obj) {
        if (!this._entityStateTemplate) return;
        const keys = this._entityStateTemplateKeys;
        const template = this._entityStateTemplate;
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            if (!Object.prototype.hasOwnProperty.call(obj, key)) {
                obj[key] = template[key];
            }
        }
    }

    /**
     * Install computed property getters on an entity.
     * Defines each computed as an accessor on the entity object. When the
     * entity already has an own property with the same name, the literal
     * value wins (getter is not installed for that name).
     * No-op when the pool has no entity computed definitions.
     * @private
     */
    _installEntityComputed(obj) {
        if (!this._entityComputedDescriptors) return;
        const names = this._entityComputedNames;
        const descriptors = this._entityComputedDescriptors;
        for (let i = 0; i < names.length; i++) {
            const name = names[i];
            // If the entity has its own data property with this name, skip;
            // literal values always win to prevent surprising override.
            if (Object.prototype.hasOwnProperty.call(obj, name)) continue;
            Object.defineProperty(obj, name, descriptors[name]);
        }
    }

    /**
     * Install entity methods on an entity.
     * Methods are non-enumerable function values; calling entity[name](...)
     * invokes the original function with `this === entity`. Same own-property
     * shadow rule as computed: a literal of the same name wins.
     * @private
     */
    _installEntityMethods(obj) {
        if (!this._entityMethodDescriptors) return;
        const names = this._entityMethodNames;
        const descriptors = this._entityMethodDescriptors;
        for (let i = 0; i < names.length; i++) {
            const name = names[i];
            if (Object.prototype.hasOwnProperty.call(obj, name)) continue;
            Object.defineProperty(obj, name, descriptors[name]);
        }
    }

    /**
     * Apply all compiled bindings to a single entity's DOM element.
     * Restore a recycled element to its template-original state.
     * Resets className, inline styles, and visibility to match a freshly-cloned template.
     * @private
     */
    _restoreRecycledElement(el, elementsArray) {
        const snap = this._templateSnapshot;
        if (!snap) return;
        // Restore root element: use removeAttribute for empty values to avoid
        // adding class="" or style="" attributes that weren't on the original template.
        // Bootstrap and other CSS frameworks may style elements differently when
        // the attribute is present-but-empty vs absent.
        // setAttribute rather than .className: assigning .className throws
        // on SVG entities (read-only SVGAnimatedString).
        const r = snap.root;
        if (r.className) { el.setAttribute('class', r.className); }
        else { el.removeAttribute('class'); }
        if (r.cssText) { el.style.cssText = r.cssText; }
        else { el.removeAttribute('style'); }
        // Restore the bound elements (the only descendants the pool writes
        // class/style to); the snapshot is in the same cached-array order.
        const els = snap.els;
        if (!elementsArray || !els) return;
        const n = elementsArray.length < els.length ? elementsArray.length : els.length;
        for (let i = 0; i < n; i++) {
            const t = elementsArray[i];
            const s = els[i];
            if (!t || !s) continue;
            if (s.className) { t.setAttribute('class', s.className); }
            else { t.removeAttribute('class'); }
            if (s.cssText) { t.style.cssText = s.cssText; }
            else { t.removeAttribute('style'); }
        }
    }

    /**
     * Reset dirty-tracking caches on an element and its cached sub-elements.
     * Called when recycling a DOM node so stale prev-values don't suppress initial binding application.
     * @private
     */
    _resetElementCaches(el, elementsArray) {
        const targets = elementsArray || [];
        for (let i = 0; i < targets.length; i++) {
            const t = targets[i];
            if (!t) continue;
            t._poolPrevRaw = undefined;
            t._poolPrevClass = undefined;
            t._poolClassList = null;
            t._poolPrevStyle = undefined;
            t._poolPrevAttr = undefined;
        }
        // Also reset root element caches
        el._poolPrevRaw = undefined;
        el._poolPrevClass = undefined;
        el._poolClassList = null;
        el._poolPrevStyle = undefined;
        el._poolPrevAttr = undefined;
        el._poolItem = null;
    }

    /**
     * Called on add() and on every rAF frame.
     *
     * PERF: Zero-overhead path. No Proxy creation, no object spreads, no framework helpers.
     * Calls pre-compiled evaluator functions directly with the plain entity object.
     * @private
     */
    _applyBindings(el, item) {
        const meta = this._compiledMetadata;
        if (!meta) return;

        // If pool has props, refill the reusable context buffer (see the
        // constructor). Props are accessed via `props.` prefix in expressions.
        let ctx = item;
        if (this._hasProps) {
            ctx = this._ctxBuffer;
            const names = this._ctxNames;
            for (let i = 0; i < names.length; i++) ctx[names[i]] = item[names[i]];
        }

        const elements = el._cachedElementsArray;

        // ── data-bind (text content, or input value for form controls) ──
        const bindings = meta.bindings;
        for (let i = 0; i < bindings.length; i++) {
            const binding = bindings[i];
            const target = elements[binding.index];
            if (!target) continue;
            const value = binding.isExpression ? this._evalExpr(binding, ctx) : _readPath(ctx, binding.path);
            // Skip String() conversion + DOM comparison when raw value unchanged
            if (value === target._poolPrevRaw) continue;
            target._poolPrevRaw = value;
            const strValue = value == null ? '' : String(value);
            if (binding.isInput) {
                // INPUT/TEXTAREA/SELECT: write .value, not textContent
                if (target.value !== strValue) target.value = strValue;
            } else {
                // In-place text-node mutation when possible (see __wf_txt); avoids
                // replacing the text node on every flush, cutting update script churn.
                __wf_txt(target, strValue);
            }
        }

        // ── data-show: direct property read ──
        const shows = meta.shows;
        for (let i = 0; i < shows.length; i++) {
            const show = shows[i];
            const target = elements[show.index];
            if (!target) continue;
            const raw = show.isExpression ? this._evalExpr(show, ctx) : _readPath(ctx, show.path);
            const visible = show.negate ? !raw : Boolean(raw);
            const display = visible ? '' : 'none';
            if (target.style.display !== display) target.style.display = display;
        }

        // ── data-bind-class: skip DOM if class string unchanged ──
        const classEvals = meta.classEvaluators;
        if (classEvals) {
            for (let i = 0; i < classEvals.length; i++) {
                const ev = classEvals[i];
                const target = ev.isRoot ? el : (elements[ev.index] || null);
                if (!target) continue;
                let classStr = '';
                try {
                    const classValue = ev.evaluator ? ev.evaluator(ctx) : '';
                    if (classValue) {
                        if (typeof classValue === 'string') {
                            classStr = classValue;
                        } else if (Array.isArray(classValue)) {
                            classStr = classValue.filter(Boolean).join(' ');
                        } else if (typeof classValue === 'object') {
                            let parts = '';
                            for (const k in classValue) {
                                if (classValue[k]) { if (parts) parts += ' '; parts += k; }
                            }
                            classStr = parts;
                        }
                    }
                } catch (e) { this._warnBindingError('data-bind-class', ev, e); /* keep classStr empty */ }

                // PERF: Only touch DOM if class actually changed
                if (target._poolPrevClass === classStr) continue;
                target._poolPrevClass = classStr;

                // Remove old, apply new
                if (target._poolClassList) {
                    const cl = target.classList;
                    const old = target._poolClassList;
                    for (let j = 0; j < old.length; j++) cl.remove(old[j]);
                }
                const names = classTokens(classStr);
                if (names.length) {
                    target.classList.add(...names);
                    target._poolClassList = names;
                } else {
                    target._poolClassList = null;
                }
            }
        }

        // ── data-bind-style: skip unchanged props, cache prev values on element ──
        const styleEvals = meta.styleEvaluators;
        if (styleEvals) {
            for (let i = 0; i < styleEvals.length; i++) {
                const ev = styleEvals[i];
                const target = ev.isRoot ? el : (elements[ev.index] || null);
                if (!target) continue;
                let result;
                try {
                    result = ev.evaluator ? ev.evaluator(ctx) : null;
                } catch (e) { this._warnBindingError('data-bind-style', ev, e); continue; }
                if (result && typeof result === 'object') {
                    const style = target.style;
                    // Cache previous style values to avoid reading from DOM
                    if (!target._poolPrevStyle) target._poolPrevStyle = {};
                    const prev = target._poolPrevStyle;
                    for (const prop in result) {
                        const val = result[prop];
                        const str = (val === null || val === undefined) ? '' : String(val);
                        if (prev[prop] !== str) {
                            prev[prop] = str;
                            style[prop] = str;
                        }
                    }
                }
            }
        }

        // ── data-bind-attr: cache prev values, skip unchanged ──
        const attrEvals = meta.attrEvaluators;
        if (attrEvals) {
            for (let i = 0; i < attrEvals.length; i++) {
                const ev = attrEvals[i];
                const target = ev.isRoot ? el : (elements[ev.index] || null);
                if (!target) continue;
                let result;
                try {
                    result = ev.evaluator ? ev.evaluator(ctx) : null;
                } catch (e) { this._warnBindingError('data-bind-attr', ev, e); continue; }
                if (result && typeof result === 'object') {
                    // Cache previous attr values to avoid DOM getAttribute calls
                    if (!target._poolPrevAttr) target._poolPrevAttr = {};
                    const prev = target._poolPrevAttr;
                    for (const attr in result) {
                        // Security: block event handlers (on*) and framework directives
                        const lower = attr.length > 2 ? attr.toLowerCase() : attr;
                        if (lower.charCodeAt(0) === 111 && lower.charCodeAt(1) === 110) continue; // on*
                        if (_POOL_BLOCKED_ATTRS.has(lower)) continue;

                        const val = result[attr];
                        // Boolean DOM properties: also write the JS property,
                        // not just the attribute. Once a user interacts with
                        // a checkbox, the attribute and the .checked property
                        // desync; removeAttribute alone won't uncheck it.
                        if (_POOL_BOOLEAN_PROPS.has(lower)) {
                            const boolVal = !!val && val !== 'false';
                            const propName = _POOL_BOOLEAN_PROP_NAMES[lower] || lower;
                            if (target[propName] !== boolVal) target[propName] = boolVal;
                            if (boolVal) {
                                if (prev[attr] !== '') { prev[attr] = ''; target.setAttribute(attr, ''); }
                            } else {
                                if (prev[attr] !== null) { prev[attr] = null; target.removeAttribute(attr); }
                            }
                            continue;
                        }
                        if (val === null || val === undefined || val === false) {
                            if (prev[attr] !== null) {
                                prev[attr] = null;
                                target.removeAttribute(attr);
                            }
                        } else {
                            let str = String(val);
                            // Sanitize URL-bearing attributes
                            if (_POOL_URL_ATTRS.has(lower) && _POOL_DANGEROUS_PROTO_RE.test(str.replace(/[\s\x00-\x1F\x7F]/g, ''))) continue;
                            if (prev[attr] !== str) {
                                prev[attr] = str;
                                target.setAttribute(attr, str);
                            }
                        }
                    }
                }
            }
        }
    }

    /**
     * Evaluate an expression binding for a pool entity.
     * Uses compiledFn (positional args) or falls back to direct property read.
     * @private
     */
    _evalExpr(binding, item) {
        if (binding.compiledFn) {
            try {
                const vars = binding.expressionVars;
                if (!vars || vars.length === 0) return binding.compiledFn();
                // Direct positional calls avoid array allocation + .apply() overhead
                const n = vars.length;
                if (n === 1) return binding.compiledFn(item[vars[0]]);
                if (n === 2) return binding.compiledFn(item[vars[0]], item[vars[1]]);
                if (n === 3) return binding.compiledFn(item[vars[0]], item[vars[1]], item[vars[2]]);
                if (n === 4) return binding.compiledFn(item[vars[0]], item[vars[1]], item[vars[2]], item[vars[3]]);
                // Fallback for 5+ args (rare)
                const args = new Array(n);
                for (let i = 0; i < n; i++) args[i] = item[vars[i]];
                return binding.compiledFn.apply(null, args);
            } catch (e) { this._warnBindingError('expression', binding, e); return ''; }
        }
        return item[binding.path] ?? '';
    }

    /**
     * Dev-only: warn once per binding when its evaluator throws during a flush,
     * so a typo'd pool expression does not fail invisibly every frame. The flag
     * lives on the evaluator/binding object (compiled once, reused), so each
     * distinct binding warns at most once. __DEV__-stripped from production.
     * @private
     */
    _warnBindingError(kind, ref, e) {
        if (typeof __DEV__ === 'undefined' || !__DEV__) return;
        if (!ref || ref._poolBindingWarned) return;
        ref._poolBindingWarned = true;
        console.warn(`[WF Pool "${this.name}"] ${kind} binding threw and was skipped: ${(e && e.message) || e}. Check the expression in this pool's template.`);
    }

    /**
     * Flush all entities: re-apply bindings for every entity in the pool.
     * Called by the rAF loop.
     * @private
     */
    _flush(now) {
        // Passive pools skip the rAF flush entirely; updates via add()/update() only.
        // A data-only pool has nothing to draw.
        if (this._isPassive || !this._container) return;

        if (this._frameInterval > 0) {
            if (now - this._lastFlushTime < this._frameInterval) return;
            this._lastFlushTime = now;
        }

        // ── Targeted mode: pool uses markDirty() for sparse updates ──
        // Only flush dirty entities. When dirty set is empty, skip entirely (nothing changed).
        // Animation-mode pools (never call markDirty) fall through to full flush below.
        if (this._targetedMode) {
            if (this._dirtySet.size > 0) {
                for (const key of this._dirtySet) {
                    const entry = this._entities.get(key);
                    if (entry) {
                        this._applyBindings(entry.el, entry.item);
                    }
                }
                this._dirtySet.clear();
            }
            return;
        }

        // Cull setup: compute container bounds once per flush (not per entity)
        const cullPad = this._cullPadding;
        const cullProps = this._cullProps;
        let cullRect = null;
        let cullBounds = null;
        if (cullPad >= 0 && this._container) {
            if (cullProps && this._customCullBounds) {
                // Custom cull bounds (pannable/zoomable worlds)
                cullBounds = this._customCullBounds;
            } else if (cullProps) {
                // Data-based culling: derive bounds from container parent dimensions
                const cullEl = this._container.parentElement || this._container;
                const cw = cullEl.offsetWidth || cullEl.clientWidth;
                const ch = cullEl.offsetHeight || cullEl.clientHeight;
                cullBounds = { left: 0, top: 0, right: cw, bottom: ch };
            } else {
                // getBoundingClientRect culling
                const cullEl = this._container.parentElement || this._container;
                const parentRect = cullEl.getBoundingClientRect();
                cullRect = {
                    left: Math.max(0, parentRect.left),
                    top: Math.max(0, parentRect.top),
                    right: Math.min(window.innerWidth, parentRect.right),
                    bottom: Math.min(window.innerHeight, parentRect.bottom)
                };
            }
        }

        // ── Static entities: only re-cull when camera/bounds changed ──
        if (cullBounds && cullProps && this._cullDirty) {
            const statics = this._staticArray;
            for (let i = 0; i < statics.length; i++) {
                const entry = statics[i];
                const ex = entry.item[cullProps.x] ?? 0;
                const ey = entry.item[cullProps.y] ?? 0;
                const ew = cullProps.w ? (entry.item[cullProps.w] ?? 0) : this._defaultEntityWidth;
                const eh = cullProps.h ? (entry.item[cullProps.h] ?? 0) : this._defaultEntityHeight;
                const visible = !(
                    ex + ew < cullBounds.left - cullPad ||
                    ex > cullBounds.right + cullPad ||
                    ey + eh < cullBounds.top - cullPad ||
                    ey > cullBounds.bottom + cullPad
                );
                if (visible !== entry._v) {
                    entry._v = visible;
                    entry.el.style.display = visible ? '' : 'none';
                }
            }
        }

        // ── Dynamic entities: cull + apply bindings every frame ──
        const dynamics = this._staticProp ? this._dynamicArray : this._entitiesArray;
        for (let i = 0; i < dynamics.length; i++) {
            const entry = dynamics[i];

            // Data-based culling
            if (cullBounds && cullProps) {
                const ex = entry.item[cullProps.x] ?? 0;
                const ey = entry.item[cullProps.y] ?? 0;
                const ew = cullProps.w ? (entry.item[cullProps.w] ?? 0) : this._defaultEntityWidth;
                const eh = cullProps.h ? (entry.item[cullProps.h] ?? 0) : this._defaultEntityHeight;
                const visible = !(
                    ex + ew < cullBounds.left - cullPad ||
                    ex > cullBounds.right + cullPad ||
                    ey + eh < cullBounds.top - cullPad ||
                    ey > cullBounds.bottom + cullPad
                );
                if (visible !== entry._v) {
                    entry._v = visible;
                    entry.el.style.display = visible ? '' : 'none';
                }
                if (!visible) continue;
            }

            this._applyBindings(entry.el, entry.item);

            // getBoundingClientRect culling: must run AFTER bindings update position
            if (cullRect) {
                const elRect = entry.el.getBoundingClientRect();
                const visible = !(
                    elRect.right < cullRect.left - cullPad ||
                    elRect.left > cullRect.right + cullPad ||
                    elRect.bottom < cullRect.top - cullPad ||
                    elRect.top > cullRect.bottom + cullPad
                );
                if (visible !== entry._v) {
                    entry._v = visible;
                    entry.el.style.visibility = visible ? '' : 'hidden';
                }
            }

            // Z-index sort: set z-index from entity property
            if (this._sortProp) {
                const val = entry.item[this._sortProp];
                if (val !== undefined) {
                    const zVal = this._sortDesc ? -Math.round(val) : Math.round(val);
                    const zStr = String(zVal);
                    if (entry.el.style.zIndex !== zStr) {
                        entry.el.style.zIndex = zStr;
                    }
                }
            }
        }

        this._cullDirty = false;
        // Clear dirty set after full flush (animation mode) to prevent unbounded growth
        if (this._dirtySet.size > 0) this._dirtySet.clear();
    }

    /**
     * Tear down the pool: remove all DOM, clear references.
     * Called on component destroy.
     * @private
     */
    _destroy() {
        this.clear();
        this._freeList.length = 0;
        this._freeList = null;
        this._container = null;
        this._templateContent = null;
        this._rowProto = null;
        this._compiledMetadata = null;
        this._framework = null;
    }
}

/**
 * A data-only pool (a store's or a plugin's): no container, so no fragment to
 * build. Its bulk add goes one at a time, with onChange once for the batch, as
 * the drawn path fires it.
 *
 * A subclass rather than a branch in PoolHandle._addBulk: that branch, never
 * taken by a drawn pool, still costs drawn pools about 45 ns per row, and
 * choosing between the two in add() moves a similar cost to append.
 */
class DataPoolHandle extends PoolHandle {
    _addBulk(items) {
        if (items.length === 0) return items;
        const onChange = this.onChange;
        this.onChange = null;
        try {
            for (let i = 0; i < items.length; i++) this._addSingle(items[i]);
        } finally {
            this.onChange = onChange;
        }
        if (onChange) onChange(this);
        return items;
    }
}

// A7 (DX diagnostics sweep, dev builds only — the whole block is dead-code-
// eliminated in production, keeping the lean tiers byte-identical):
// (a) the deliberately-omitted index-dependent array methods exist as throwing
//     stubs that explain WHY (production keeps the plain TypeError);
// (b) a one-comparison consistency assert catches direct pool.items mutation
//     (splice/push on the raw array desyncs the itemsIdx back-pointers and the
//     wrong entity gets removed or rendered LATER, far from the mutation).
if (typeof __DEV__ !== 'undefined' && __DEV__) {
    for (const m of ['splice', 'pop', 'indexOf', 'slice']) {
        PoolHandle.prototype[m] = function () {
            throw new Error(`[WF-414] pool.${m}() is not supported: pools use swap-with-last storage, so positions reshuffle on every removal and index-based operations would hit a different entity than intended. Use remove(key) to delete, at(i) for stable DOM-order access, and add/remove for all mutations.`);
        };
    }
    PoolHandle.prototype._devAssertItemsConsistency = function () {
        if (this.items.length !== this._entities.size && !this._itemsMismatchWarned) {
            this._itemsMismatchWarned = true;
            wfError(WF_ERRORS.POOL_ARRAY_MISUSE, {
                warn: true,
                context: `pool: items array length (${this.items.length}) no longer matches the entity registry (${this._entities.size}); pool.items was mutated directly. Iterate pool.items freely, but mutate only through the pool API (add/remove)`
            });
        }
    };

    // Sealing row 5 (WF-410): V8 gives a pool one fast hidden class only when
    // every spawn path produces entities with the same fields in the same
    // order. Compare each entity's post-merge key signature (entity.state
    // defaults already applied, so default-filled fields legitimately
    // normalize) against the pool's first-seen shape; warn once per pool.
    PoolHandle.prototype._devCheckEntityShape = function (obj) {
        if (this._shapeWarned) return;
        const sig = Object.keys(obj).join(', ');
        if (this._firstShapeSig === undefined) {
            this._firstShapeSig = sig;
            return;
        }
        if (sig !== this._firstShapeSig) {
            this._shapeWarned = true;
            wfError(WF_ERRORS.POOL_MIXED_ENTITY_SHAPES, {
                warn: true,
                context: `pool '${this.name}': entity { ${sig} } vs first-seen shape { ${this._firstShapeSig} }`,
                suggestion: `Hidden-class deoptimization is platform physics: once shapes diverge, every hot-loop read in the pool slows down. Make all spawn paths build entities with the same fields in the same order. Initialize missing fields up front ({ ${this._firstShapeSig} }) or split differently-shaped entities into separate pools.`
            });
        }
    };

    // Sealing row 7 (WF-411): entity.computed is uncached by contract
    // (~60us/entity/flush measured), so per-frame cost scales with pool size.
    // Warn once when a non-passive pool with computeds reaches the threshold.
    PoolHandle.prototype._devCheckComputedBudget = function () {
        if (this._computedBudgetWarned || this._isPassive || !this._container || !this._entityComputedNames) return;
        if (this.size < 200) return;
        this._computedBudgetWarned = true;
        const names = this._entityComputedNames.map(n => `'${n}'`).join(', ');
        wfError(WF_ERRORS.POOL_COMPUTED_FRAME_BUDGET, {
            warn: true,
            context: `pool '${this.name}' reached ${this.size} entities with entity.computed (${names})`,
            suggestion: `entity.computed re-evaluates on every read of every flush (~60us per entity per flush measured); at this pool size that cost lands on every animation frame. For per-frame pools this large, store the derived value as a plain data field updated on mutation instead of entity.computed, or mark non-animating entities static (data-pool-static="prop").`
        });
    };
}

// A tick() that throws: report the first few consecutive throws, stop it after
// this many in a row (see _tickThrew). Matches the threads extension.
const TICK_ERRORS_REPORTED = 3;
const TICK_ERRORS_BEFORE_STOP = 5;

// A pool hook (onAdd / onRemove / onClear), wrapped once where it is bound so
// the add/remove paths stay unchanged: what it throws goes to the owner's
// onError (else the console, in every build), and the pool operation that
// called it completes. getOwner is resolved only when a hook throws.
function guardPoolHook(fw, fn, getOwner, hook) {
    if (typeof fn !== 'function') return null;
    return function (arg) {
        try {
            return fn(arg);
        } catch (error) {
            fw._handleError(`Error in pool ${hook}`, error, getOwner(), { lifecycle: 'pool-hook', hook });
        }
    };
}

/**
 * Dev only: a data-pool container that stays empty because its name points at
 * a pool it can never render. Stores and plugins hold data-only pools, and a
 * container renders only its own component's pool, so `data-pool="bees"` for a
 * store's `bees` (or `data-pool="$swarm.bees"`, a path where a name belongs)
 * never fills. Returns { owner, pool, plugin } for the store or plugin that
 * declares it, or null.
 */
function devDataPoolOwner(fw, name, self) {
    let entity = null, pool = name;
    if (name.charAt(0) === '$') {
        const dot = name.indexOf('.');
        if (dot > 1) { entity = name.slice(1, dot); pool = name.slice(dot + 1); }
    }
    for (const inst of fw.componentInstances.values()) {
        if (inst === self || !inst.isVirtual || !inst._pools) continue;
        // Virtual instances are named 'plugin:<name>' and 'store-<name>'.
        const plugin = inst.name.startsWith('plugin:');
        const owner = plugin ? inst.name.slice(7) : inst.name.replace(/^store-/, '');
        if (entity && owner !== entity) continue;
        const handle = inst._pools.get(pool);
        if (handle && !handle._container) return { owner, pool, plugin };
    }
    return null;
}

// Dev only: the advice for a container pointing at another entity's pool,
// shared by WF-408 (checked at setup) and WF-409 (after the settle window).
function devElsewhereAdvice(other, isPath) {
    const renderHere = `a data-pool container renders only a pool its own component declares. Draw it in this component's tick(), or copy what this view needs into a pool this component declares.`;
    const pathNote = isPath ? 'data-pool takes a pool name, not a path. ' : '';
    if (other.plugin) {
        return `'${other.pool}' is a pool of plugin '${other.owner}'. ${pathNote}Plugin pools hold data only, and ${renderHere} Reach the pool through the plugin's methods.`;
    }
    return `'${other.pool}' is a pool of store '${other.owner}'. ${pathNote}Store pools hold data only, and ${renderHere} Read it as this.stores.${other.owner}.pools.${other.pool} (with subscribe: ['${other.owner}']).`;
}

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const PoolRendererMethods = {
    // Template lookup shared with the list renderer (TemplateSystem.js).
    ...TemplateLookupMethods,

    /**
     * Set up pool containers for a component instance.
     * Called during component feature setup for each data-pool element.
     * @private
     */
    _setupPools(instance) {
        // Process declarative pools block (pools: { name: { onAdd, onRemove, onClear } })
        const definition = instance.definition;
        if (definition.pools) {
            instance._poolDefinitions = new Map();
            const poolsDef = definition.pools;
            if (Array.isArray(poolsDef)) {
                for (let i = 0; i < poolsDef.length; i++) {
                    instance._poolDefinitions.set(poolsDef[i], {});
                }
            } else if (typeof poolsDef === 'object') {
                const names = Object.keys(poolsDef);
                for (let i = 0; i < names.length; i++) {
                    instance._poolDefinitions.set(names[i], poolsDef[names[i]] || {});
                    // Contract check at registration so programmatic pools
                    // (this.getPool('x') with no data-pool markup) are covered too.
                    if (__DEV__) {
                        const pd = poolsDef[names[i]];
                        if (pd && pd.entity && typeof pd.entity === 'object') {
                            validateEntityDefinition('Pool entity', `${instance.name}.${names[i]}`, pd.entity, POOL_ENTITY_CONTRACT_KEYS);
                        }
                        _devCheckPoolKey('component', instance.name, names[i], pd, "the container's data-key, else 'id'");
                    }
                }
            }
        }

        if (__DEV__ && instance._poolDefinitions && instance._poolDefinitions.size > 0 && !instance._declaredPoolCheck) {
            // A component pool is drawn into its data-pool container; a pool
            // declared with no container gets no handle (this.pools.x reads
            // null) and says nothing. Checked after the settle window, not now:
            // the container may arrive later (a data-render section, a scan).
            instance._declaredPoolCheck = true;
            const settleMs = this._devPoolSettleMs ?? 1500;
            const instanceId = instance.id;
            setTimeout(() => {
                if (this.componentInstances.get(instanceId) !== instance) return; // gone or reset
                if (instance._poolContainerTypo) return;                         // WF-408 already said why
                instance._poolDefinitions.forEach((def, name) => {
                    if (instance._pools && instance._pools.has(name)) return;
                    const guardKey = `${instance.name}:${name}:declared`;
                    if (_warnedPoolContainers.has(guardKey)) return;
                    _warnedPoolContainers.add(guardKey);
                    wfError(WF_ERRORS.POOL_DECLARED_NO_CONTAINER, {
                        warn: true,
                        context: `pool '${name}' in component '${instance.name}'`,
                        suggestion: `Add its container inside the component, <div data-pool="${name}" data-key="id"><template>...</template></div>. A pool that is never drawn belongs in a store, where pools are data only.`
                    });
                });
            }, settleMs);
        }

        if (!this.domElements.pools || this.domElements.pools.length === 0) return;

        const pools = this.domElements.pools.filter(p => p.componentId === instance.id);
        if (pools.length === 0) return;

        if (!instance._pools) {
            instance._pools = new Map();
        }

        for (const poolEntry of pools) {
            const { element, path } = poolEntry;
            // data-key on the container wins; else the pools block's `key`
            // (the form stores and plugins use, having no container); else id.
            const blockKey = instance._poolDefinitions?.get(path)?.key;
            const attrKey = this._getAttr(element, 'key');
            const keyProp = attrKey || (typeof blockKey === 'string' && blockKey) || 'id';
            if (__DEV__ && attrKey && typeof blockKey === 'string' && blockKey && attrKey !== blockKey) {
                const guardKey = `${instance.name}:${path}:key`;
                if (!_warnedPoolContainers.has(guardKey)) {
                    _warnedPoolContainers.add(guardKey);
                    wfError(WF_ERRORS.POOL_KEY_MISMATCH, {
                        warn: true,
                        context: `pool '${path}' in component '${instance.name}': data-key="${attrKey}" on the container, key: '${blockKey}' in the pools block`,
                        suggestion: `Entities are keyed on '${attrKey}'. Keep one of the two, or make them the same.`
                    });
                }
            }
            const fpsAttr = this._getAttr(element, 'pool-fps');
            const targetFps = fpsAttr ? parseInt(fpsAttr, 10) : 0;

            // Spatial culling: data-pool-cull="100" (padding in px)
            const cullAttr = this._getAttr(element, 'pool-cull');
            const cullPadding = cullAttr !== null ? parseInt(cullAttr, 10) : -1;

            // Data-based culling: data-pool-cull-props="x,y" or "x,y,w,h"
            const cullPropsAttr = this._getAttr(element, 'pool-cull-props');
            let cullProps = null;
            if (cullPropsAttr) {
                const parts = cullPropsAttr.split(',').map(s => s.trim());
                cullProps = { x: parts[0], y: parts[1], w: parts[2] || null, h: parts[3] || null };
            }

            // Static pool / per-entity static:
            // data-pool-static (boolean, no value) = passive pool, skip rAF flush entirely
            // data-pool-static="propName" (with value) = per-entity opt-out from flush
            // _getAttr treats an empty value as present, so bare
            // data-wf-pool-static reads as '' (passive), not as absent.
            const staticAttrRaw = this._getAttr(element, 'pool-static');
            const isPassive = staticAttrRaw === '';
            const staticProp = (staticAttrRaw && staticAttrRaw !== '') ? staticAttrRaw : null;

            // Z-index sort: data-pool-sort="y" or data-pool-sort="y:desc"
            const sortAttr = this._getAttr(element, 'pool-sort');
            let sortProp = null, sortDesc = false;
            if (sortAttr) {
                const parts = sortAttr.split(':');
                sortProp = parts[0];
                sortDesc = parts[1] === 'desc';
            }

            // Find and extract template. Pools accept the parser's inert SVG
            // template (a <template> inside <svg>); its children are real SVG
            // elements and the entity pipeline renders them as they are.
            const template = this._findTemplate(element, instance, { acceptForeign: true });
            if (!template) {
                if (__DEV__) wfError(WF_ERRORS.TEMPLATE_NOT_FOUND, { warn: true, context: `No <template> found in data-pool="${path}"` });
                continue;
            }

            const templateContent = this._extractTemplateContent(template);

            // Compile template metadata (evaluators, element paths, etc.)
            const cacheKey = `pool:${instance.name}:${path}`;
            let compiledMetadata = this._templateCache.compiled.get(cacheKey);
            if (!compiledMetadata) {
                compiledMetadata = this._compileTemplate(template, cacheKey, {});
                if (compiledMetadata) {
                    this._templateCache.compiled.set(cacheKey, compiledMetadata);
                }
            }

            // Strip framework attributes from template content; bindings are
            // already compiled into metadata, so these just add DOM bloat.
            const stripRoot = templateContent.firstElementChild;
            if (stripRoot) {
                for (const attr of _POOL_ATTRS_TO_STRIP) {
                    stripRoot.removeAttribute(attr);
                }
                const stripDescendants = stripRoot.querySelectorAll(_POOL_STRIP_SELECTOR);
                for (const el of stripDescendants) {
                    for (const attr of _POOL_ATTRS_TO_STRIP) {
                        el.removeAttribute(attr);
                    }
                }
            }

            // Remove <template> from DOM (same pattern as data-list)
            const templateEl = element.querySelector('template');
            if (templateEl) templateEl.remove();

            // Measure default entity size for data-based culling (if cull-props without w,h)
            let defaultEntityWidth = 0, defaultEntityHeight = 0;
            if (cullProps && !cullProps.w) {
                const measureClone = templateContent.cloneNode(true);
                const measureEl = measureClone.firstElementChild;
                if (measureEl) {
                    // Force shrink-wrap so block elements don't expand to container width
                    const origDisplay = measureEl.style.display;
                    if (!origDisplay || origDisplay === 'block') {
                        measureEl.style.display = 'inline-block';
                    }
                    element.appendChild(measureEl);
                    const rect = measureEl.getBoundingClientRect();
                    defaultEntityWidth = rect.width;
                    defaultEntityHeight = rect.height;
                    measureEl.remove();
                }
            }

            // Resolve lifecycle hooks and props from declarative pools block
            const def = this._resolvePoolDefinition(instance, instance._poolDefinitions?.get(path));

            const handle = new PoolHandle(path, element, keyProp, templateContent, compiledMetadata, this, {
                targetFps, cullPadding, sortProp, sortDesc, cullProps, defaultEntityWidth, defaultEntityHeight, staticProp, isPassive,
                props: def.props, onAdd: def.onAdd, onRemove: def.onRemove, onClear: def.onClear,
                entityComputed: def.entityComputed, entityMethods: def.entityMethods, entityStateTemplate: def.entityStateTemplate
            });
            handle._owner = instance;   // a flush error reports to this component (_flushThrew)
            instance._pools.set(path, handle);

            if (__DEV__) {
                // A container whose pool never receives entities renders nothing
                // forever and says nothing. Two shapes, one diagnostic each:
                // (a) the container name misses the declared pools block —
                //     near-certain typo, deterministic at setup, warn now;
                // (b) nothing ever added by the settle window — one dev note
                //     (apps that populate on user interaction can ignore it).
                const guardKey = `${instance.name}:${path}`;
                const defs = instance._poolDefinitions;
                if (defs && defs.size > 0 && !defs.has(path)) {
                    handle._undeclaredWarned = true;
                    instance._poolContainerTypo = true;
                    if (!_warnedPoolContainers.has(guardKey)) {
                        _warnedPoolContainers.add(guardKey);
                        const declared = Array.from(defs.keys());
                        const similar = this._findSimilarPropertyNames(path, declared);
                        // Pointing at a store's or plugin's pool is not a typo.
                        const other = devDataPoolOwner(this, path, instance);
                        wfError(WF_ERRORS.POOL_CONTAINER_UNDECLARED, {
                            warn: true,
                            context: `data-pool="${path}" in component '${instance.name}' (declared pools: ${declared.map(n => `'${n}'`).join(', ')})`,
                            suggestion: other ? devElsewhereAdvice(other, path.charAt(0) === '$') :
                                (similar.length ? `Did you mean data-pool="${similar[0]}"? ` : '') +
                                `Pool names must match exactly; code populating getPool('${similar[0] || declared[0]}') never reaches this container. If '${path}' is intentional, populate it via this.getPool('${path}').add(...) or add it to the pools block.`
                        });
                    }
                }
                const settleMs = this._devPoolSettleMs ?? 1500;
                const instanceId = instance.id;
                const componentName = instance.name;
                setTimeout(() => {
                    if (!handle._framework) return;                      // pool destroyed
                    if (!this.componentInstances.has(instanceId)) return; // instance gone / framework reset
                    if (!element.isConnected) return;                     // container left the document
                    if (handle._everAdded) return;                        // populated at some point
                    if (handle._undeclaredWarned) return;                 // already diagnosed at setup
                    if (defs && defs.has(path)) return;                   // declared: may fill later by design
                    if (_warnedPoolContainers.has(guardKey)) return;
                    _warnedPoolContainers.add(guardKey);
                    // Empty because it points at a pool it can't render (a
                    // store's or plugin's, or a $path)? Then say that, rather
                    // than advise filling a pool of the same name here.
                    const isPath = path.charAt(0) === '$';
                    const other = (isPath || !instance._poolDefinitions?.has(path)) ? devDataPoolOwner(this, path, instance) : null;
                    let suggestion;
                    if (other) {
                        suggestion = devElsewhereAdvice(other, isPath);
                    } else if (isPath) {
                        suggestion = `data-pool takes a pool name, not a path, so '${path}' names an empty pool of this component. To show a store's pool, read it as this.stores.<store>.pools.<name> and draw it in tick(); to render entities here, declare a pool in this component's pools block and fill it.`;
                    } else {
                        suggestion = `If this pool fills later by design (on user interaction, or once something loads), nothing is wrong and this note can be ignored. Otherwise the container and template are wired but nothing was ever added, so nothing renders: populate it with this.getPool('${path}').add({ ${keyProp}: 1, ... }).`;
                    }
                    wfError(WF_ERRORS.POOL_NEVER_POPULATED, {
                        warn: true,
                        context: `pool '${path}' in component '${componentName}'`,
                        suggestion
                    });
                }, settleMs);
            }

            // Register in flat array for fast iteration in tick loop
            if (!this._activePoolHandles) this._activePoolHandles = [];
            this._activePoolHandles.push(handle);

            // Set up event delegation for data-action in pool templates.
            // Uses element index matching from compiled metadata; faster and more
            // robust than CSS selector matching. First-match-wins: walk from
            // event.target up to entity root, fire the first data-action found.
            if (compiledMetadata && compiledMetadata.actions && compiledMetadata.actions.length > 0) {
                // Group actions by event type, build index → action lookup.
                // The attribute is parsed the way it is everywhere else
                // (_parseActions): "method", "event:method", several of them
                // separated by spaces, and arguments. Reading it here as one
                // "event:method" pair made `click:a keydown:b` a click on a
                // method named "a keydown:b", and `pick(7)` a method named
                // "pick(7)"; neither exists, so nothing ran.
                const byEvent = new Map(); // eventType → Map<elementIndex, { methodName, args }>

                for (let i = 0; i < compiledMetadata.actions.length; i++) {
                    const action = compiledMetadata.actions[i];
                    const defs = this._parseActions(action.actionName || action.actionValue);
                    for (let d = 0; d < defs.length; d++) {
                        if (!defs[d].methodName) continue;
                        // A bare action parses as a click. On a form it means
                        // submit, as it does everywhere else; left as a click
                        // it ran on every click inside the form.
                        // (Only when the form declares no `submit:` action of
                        // its own; beside one, a click action is a click.)
                        let type = defs[d].eventType;
                        if (action.isForm === true && type === 'click') {
                            let declaresSubmit = false;
                            for (let s = 0; s < defs.length; s++) {
                                if (defs[s].eventType === 'submit') { declaresSubmit = true; break; }
                            }
                            if (!declaresSubmit) type = 'submit';
                        }
                        if (!byEvent.has(type)) byEvent.set(type, new Map());
                        byEvent.get(type).set(action.index, defs[d]);
                    }
                }

                // One listener per event type on the container
                const ctx = instance.context;
                byEvent.forEach((indexMap, eventType) => {
                    element.addEventListener(eventType, (event) => {
                        // Walk from event target up to a direct child of the container (entity root)
                        let entityRoot = event.target;
                        while (entityRoot && entityRoot.parentElement !== element) entityRoot = entityRoot.parentElement;
                        if (!entityRoot || !entityRoot._poolItem) return;

                        const item = entityRoot._poolItem;
                        const cachedElements = entityRoot._cachedElementsArray;
                        if (!cachedElements) return;

                        // Walk from event.target up to entity root: first match wins
                        let el = event.target;
                        while (el && el !== element) {
                            const idx = cachedElements.indexOf(el);
                            if (idx !== -1 && indexMap.has(idx)) {
                                const def = indexMap.get(idx);
                                const method = def.methodName;
                                // Declared arguments follow the documented
                                // (item, event) / entity (event) parameters.
                                const args = (def.args && def.args.length > 0) ? def.args : null;
                                // Entity method wins over component method when both exist
                                const entityFn = item[method];
                                if (typeof entityFn === 'function') {
                                    // An entity method is not wrapped as a
                                    // component method is: report it here.
                                    try {
                                        if (args) entityFn.call(item, event, ...args);
                                        else entityFn.call(item, event);
                                    } catch (error) {
                                        this._handleError(`Error in pool '${handle.name}' entity method ${method}`, error, instance, { methodName: method, pool: handle.name });
                                    }
                                } else if (getContextMethod(ctx, method)) {
                                    if (args) ctx[method](item, event, ...args);
                                    else ctx[method](item, event);
                                }
                                return; // First match wins, don't continue walking
                            }
                            el = el.parentElement;
                        }
                    });
                });
            }
        }

        // Populate this.pools with resolved pool handles (for declarative pools block)
        if (instance._poolDefinitions && instance._pools) {
            const poolsObj = {};
            instance._poolDefinitions.forEach((def, name) => {
                const handle = instance._pools.get(name);
                if (handle) poolsObj[name] = handle;
            });
            instance.pools = poolsObj;
            // Repoint context.pools from the pre-setup getter container
            // (_injectPoolReferences) to the resolved plain-handle map, so per-frame
            // reads of this.pools.name are plain property reads (zero getter overhead).
            // 'pools' is essential, so the proxy SET trap writes straight to the raw
            // context. definition.pools is untouched (the getters live on a separate
            // container, not the definition block).
            if (instance.context) instance.context.pools = poolsObj;
        }

        // Wake any computed/effect that read this.getPool(name) (or this.pools.x)
        // before the pools existed (B2: they tracked the registry pulse, not a handle).
        this._poolRegistryPulse(instance);
    },

    /**
     * Read one entry of a pools block: hooks bound to the owner's context,
     * props, and the entity block's state, computed and methods. Shared by
     * component pools and store pools so both read a definition the same way.
     * @private
     */
    _resolvePoolDefinition(instance, poolDef) {
        const out = { onAdd: null, onRemove: null, onClear: null, props: null, entityComputed: null, entityMethods: null, entityStateTemplate: null };
        if (!poolDef) return out;
        const ctx = instance.context;
        const resolve = (hook) => typeof hook === 'string' ? getContextMethod(ctx, hook)?.bind(ctx) :
            typeof hook === 'function' ? hook.bind(ctx) : null;
        const owner = () => instance;
        out.onAdd = guardPoolHook(this, resolve(poolDef.onAdd), owner, 'onAdd');
        out.onRemove = guardPoolHook(this, resolve(poolDef.onRemove), owner, 'onRemove');
        out.onClear = guardPoolHook(this, resolve(poolDef.onClear), owner, 'onClear');
        if (poolDef.props && typeof poolDef.props === 'object') out.props = poolDef.props;
        const entity = poolDef.entity;
        if (entity && typeof entity === 'object') {
            // entity.computed: per-entity derived values
            if (entity.computed && typeof entity.computed === 'object') out.entityComputed = entity.computed;
            // entity.state: default-state template merged into new entities
            if (entity.state && typeof entity.state === 'object') out.entityStateTemplate = entity.state;
            // Entity methods live at the top level of the entity block
            // (matching component/store shape, where methods are also top-level).
            // Any function property that isn't a reserved key (state, computed)
            // becomes an entity method.
            const collected = {};
            let hasAny = false;
            for (const key of Object.keys(entity)) {
                if (key === 'state' || key === 'computed') continue;
                const v = entity[key];
                if (typeof v !== 'function') continue;
                collected[key] = v;
                hasAny = true;
            }
            if (hasAny) out.entityMethods = collected;
        }
        return out;
    },

    /**
     * Set up the pools block of an entity with no DOM (a store or a plugin).
     * Every pool is data only: the same PoolHandle with no container, template
     * or bindings. Nothing to draw, so it is not on the frame loop's flush
     * list; the owner's tick() still runs on that loop. Entities key on the
     * block's `key`, else `id` (a data-pool container's default).
     * @private
     */
    _setupDataPools(instance, poolsDef) {
        if (!poolsDef || typeof poolsDef !== 'object') return;
        const names = Array.isArray(poolsDef) ? poolsDef : Object.keys(poolsDef);
        if (!instance._pools) instance._pools = new Map();
        const poolsObj = {};
        for (let i = 0; i < names.length; i++) {
            const name = names[i];
            const poolDef = Array.isArray(poolsDef) ? {} : (poolsDef[name] || {});
            if (__DEV__ && poolDef.entity && typeof poolDef.entity === 'object') {
                validateEntityDefinition('Pool entity', `${instance.name}.${name}`, poolDef.entity, POOL_ENTITY_CONTRACT_KEYS);
            }
            if (__DEV__) {
                const isPlugin = instance.name.startsWith('plugin:');
                _devCheckPoolKey(isPlugin ? 'plugin' : 'store', isPlugin ? instance.name.slice(7) : instance.name, name, poolDef, "'id'");
            }
            const def = this._resolvePoolDefinition(instance, poolDef);
            const keyProp = (typeof poolDef.key === 'string' && poolDef.key) || 'id';
            const handle = new DataPoolHandle(name, null, keyProp, null, null, this, {
                props: def.props, onAdd: def.onAdd, onRemove: def.onRemove, onClear: def.onClear,
                entityComputed: def.entityComputed, entityMethods: def.entityMethods, entityStateTemplate: def.entityStateTemplate
            });
            instance._pools.set(name, handle);
            poolsObj[name] = handle;
        }
        instance.pools = poolsObj;
        if (instance.context) instance.context.pools = poolsObj;
        this._poolRegistryPulse(instance);
    },

    // B2 (reactive pool aggregates): per-instance pool-registry pulse. A
    // reader that misses a pool under active tracking observes this box;
    // registration bumps it, re-running the reader against the live handle.
    _poolRegistryTrack(instance) {
        if (!instance._poolRegBox) {
            if (!rgIsTracking()) return; // plain read: no allocation, no tracking
            instance._poolRegBox = rgReactive({ v: 0 });
        }
        void instance._poolRegBox.v; // tracked read
    },

    _poolRegistryPulse(instance) {
        if (instance._poolRegBox) instance._poolRegBox.v++;
    },

    /**
     * Flush every drawn pool now, synchronously: the flush the frame loop
     * would run on its next frame, without the ticks. For code that moves
     * time itself, where no animation frame comes (a renderer seeking frame
     * by frame). A forced flush ignores data-pool-fps and counts as this
     * frame's flush. A throw goes to the owner's onError and counts toward
     * stopping the pool, as in the loop. Passive and data-only pools are
     * skipped, as in the loop. The loop body is repeated here, not shared,
     * so the per-frame path gains no call.
     * @returns {undefined}
     * @public
     */
    flushPools() {
        const handles = this._activePoolHandles;
        if (!handles) return;
        const now = performance.now();
        for (let i = 0; i < handles.length; i++) {
            const h = handles[i];
            if (h.size > 0) {
                h._lastFlushTime = -Infinity;
                try {
                    h._flush(now);
                    if (h._flushErrors) h._flushErrors = 0;
                } catch (error) {
                    if (this._flushThrew(h, error)) { handles.splice(i, 1); i--; }
                }
            }
        }
    },

    /**
     * Start the shared rAF rendering loop for all active pools.
     * @private
     */
    _startPoolLoop() {
        if (this._poolLoopRunning) return;
        this._poolLoopRunning = true;
        if (!this._boundPoolLoopTick) {
            this._boundPoolLoopTick = this._poolLoopTick.bind(this);
        }
        this._poolLoopId = requestAnimationFrame(this._boundPoolLoopTick);
    },

    /**
     * Single tick of the pool rAF loop.
     * Iterates all component instances with pools and flushes each.
     * @private
     */
    _poolLoopTick() {
        if (!this._poolLoopRunning) return;

        const now = performance.now();

        // Tick components BEFORE pool flush (physics updates entities, flush writes to DOM)
        const tickables = this._tickableInstances;
        if (tickables && tickables.length > 0) {
            // `== null`: a clock may start at 0, and a frame at now = 0 still
            // sets the reference time. A clock that moves backward (a seek)
            // ticks with dt 0.
            if (this._lastTickTime == null) {
                this._lastTickTime = now;
            } else {
                let dt = now - this._lastTickTime;
                if (dt > 250) dt = 250; // clamp
                else if (dt < 0) dt = 0;
                this._lastTickTime = now;
                for (let i = 0; i < tickables.length; i++) {
                    const t = tickables[i];
                    try {
                        t._tickFn(dt, now);
                        if (t._tickErrors) t._tickErrors = 0;
                    } catch (error) {
                        if (this._tickThrew(t, error)) { tickables.splice(i, 1); i--; }
                    }
                }
            }
        }

        // Flush all active pools: flat array, zero iterator allocation. Each
        // flush is isolated as each tick is: a throw here used to escape
        // before the frame below was requested, stopping every pool and tick.
        const handles = this._activePoolHandles;
        if (handles) {
            for (let i = 0; i < handles.length; i++) {
                const h = handles[i];
                if (h.size > 0) {
                    try {
                        h._flush(now);
                        if (h._flushErrors) h._flushErrors = 0;
                    } catch (error) {
                        if (this._flushThrew(h, error)) { handles.splice(i, 1); i--; }
                    }
                }
            }
        }

        this._poolLoopId = requestAnimationFrame(this._boundPoolLoopTick);
    },

    /**
     * A tick() threw. One throwing tick must not stop the frame loop for
     * everything else, so each is isolated: the error goes to the error sink
     * (onError handlers, else the console, since it is the author's
     * exception). A tick that throws on one frame carries on; one that throws
     * on every frame is broken, and reporting it sixty times a second buries
     * the first report, so the first few are reported and after
     * TICK_ERRORS_BEFORE_STOP in a row that entity's tick is stopped. The
     * same rule as the threads extension's worker loop.
     * Returns true when the tick was stopped (the caller removes it).
     * @private
     */
    _tickThrew(instance, error) {
        const count = instance._tickErrors = (instance._tickErrors || 0) + 1;
        if (count <= TICK_ERRORS_REPORTED) {
            this._handleError(`Error in ${instance.name}.tick`, error, instance, { lifecycle: 'tick' });
        }
        if (count < TICK_ERRORS_BEFORE_STOP) return false;
        instance._tickFn = null;
        this._handleError(`Error in ${instance.name}.tick`,
            new Error(`${instance.name}.tick() threw on ${count} consecutive frames, so it was stopped; everything else keeps running`),
            instance, { lifecycle: 'tick' });
        return true;
    },

    /**
     * A pool's flush threw (an entity computed or a binding it reads). The
     * same rule as _tickThrew: the error goes to the owning component's
     * onError (else the console), the first few are reported, and a pool
     * whose flush throws on TICK_ERRORS_BEFORE_STOP frames in a row stops
     * rendering so the rest of the page keeps running.
     * Returns true when the pool was stopped (the caller removes it).
     * @private
     */
    _flushThrew(handle, error) {
        const owner = handle._owner;
        const label = `${owner ? owner.name : 'component'} pool '${handle.name}'`;
        const count = handle._flushErrors = (handle._flushErrors || 0) + 1;
        if (count <= TICK_ERRORS_REPORTED) {
            this._handleError(`Error rendering ${label}`, error, owner, { lifecycle: 'pool-flush', pool: handle.name });
        }
        if (count < TICK_ERRORS_BEFORE_STOP) return false;
        this._handleError(`Error rendering ${label}`,
            new Error(`${label} threw on ${count} consecutive frames, so it stopped rendering; everything else keeps running`),
            owner, { lifecycle: 'pool-flush', pool: handle.name });
        return true;
    },

    /**
     * Check if any pool still has entities; stop the loop if all are empty.
     * @private
     */
    _checkPoolLoopNeeded() {
        // Keep running if any tickable components exist
        if (this._tickableInstances && this._tickableInstances.length > 0) return;

        for (const instance of this.componentInstances.values()) {
            if (!instance._pools) continue;
            for (const pool of instance._pools.values()) {
                // At least one drawn pool has entities, keep running. A
                // data-only pool (a store's) has nothing to flush.
                if (pool.size > 0 && pool._container) return;
            }
        }
        // No entities in any pool and no tickables: stop the loop
        this._poolLoopRunning = false;
        if (this._poolLoopId) {
            cancelAnimationFrame(this._poolLoopId);
            this._poolLoopId = null;
        }
    },

    /**
     * Clean up all pools for a component instance.
     * Called during component destruction.
     * @private
     */
    _cleanupPools(instance) {
        // Clean up pools and remove handles from the active tick array
        if (instance._pools) {
            for (const pool of instance._pools.values()) {
                if (this._activePoolHandles) {
                    const idx = this._activePoolHandles.indexOf(pool);
                    if (idx !== -1) this._activePoolHandles.splice(idx, 1);
                }
                pool._destroy();
            }
            instance._pools.clear();
        }

        // Remove from tickables if present
        if (instance._tickFn && this._tickableInstances) {
            const idx = this._tickableInstances.indexOf(instance);
            if (idx !== -1) this._tickableInstances.splice(idx, 1);
            instance._tickFn = null;
        }

        this._checkPoolLoopNeeded();
    },

    /**
     * Get or create a pool handle for a component instance.
     * Called via this.getPool('name') in component methods (and by the
     * this.pools.name getters).
     *
     * @param {Object} instance - Component instance
     * @param {string} name - Pool name (matches data-pool attribute value)
     * @returns {PoolHandle|null}
     */
    _getPool(instance, name) {
        if (!instance._pools) return null;
        return instance._pools.get(name) || null;
    },

    /**
     * The imperative hooks form, getPool(name, { onAdd, onRemove, onClear }),
     * shared by components, stores and plugins. Each hook given replaces the
     * pool's, bound to the owner's context; a non-function clears it.
     * @private
     */
    _applyPoolHooks(handle, options, ctx) {
        const owner = () => {
            if (handle._owner) return handle._owner;
            for (const inst of this.componentInstances.values()) if (inst.context === ctx) return inst;
            return null;
        };
        const bind = (fn, hook) => typeof fn === 'function' ? guardPoolHook(this, fn.bind(ctx), owner, hook) : null;
        if (options.onAdd) handle._onAdd = bind(options.onAdd, 'onAdd');
        if (options.onRemove) handle._onRemove = bind(options.onRemove, 'onRemove');
        if (options.onClear) handle._onClear = bind(options.onClear, 'onClear');
    }
};
