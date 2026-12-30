/**
 * SSR list support: everything the list pipeline needs ONLY when a list was
 * server-rendered and adopted/hydrated: data-fingerprint change detection,
 * the legacy sparse/replace-all reconcile, mapArray hydration adoption, the
 * one-shot SSR item binders, and the render-cycle context sweep for
 * non-mapArray (adopted) lists.
 *
 * Mixed into ListRendererMethods behind the __FEATURE_SSR__ flag, so this
 * whole module tree-shakes out of the 12 non-SSR build variants, including
 * the method shells that a runtime flag check could never remove.
 *
 * Boundary rule: SSR code calls back into the SHARED row-binding machinery
 * (_bindWithCompiledMetadata, the fallback executors, class/style/attr
 * processors). Those serve the non-SSR hot path and must stay in
 * ListItemBinding/ListRenderer; do not move shared symbols across this
 * import fence. The exceptions are the members only SSR code calls, which
 * live here: _executeFallbackModel and _executeFallbackShow.
 */

import { ssrItemWriteMarks, ssrTakeoverAtActivation } from '../core/DomMetadata.js';
import { applyShow, applyModel } from '../core/BindingWriters.js';
import { wfError, WF_ERRORS, ownTextWrites } from '../core/wfUtils.js';
import { nameRow, rowPath } from '../core/ExpressionEvaluator.js';
import { microtask } from '../state/reactive-graph/core.js';

// The binding attributes a row's own scope reads (a data-list in the row is
// a list of its own).
const _ROW_BINDINGS = ['bind', 'bind-html', 'bind-attr', 'bind-class', 'bind-style', 'show', 'render', 'model'];

// Components that hold a server list over a shared source ($store.path, a
// query's rows, external(...)) which mapArray does not own yet
// (_ssrFollowShared).
const ssrSharedOwners = new WeakSet();

// The rows an adopted list shows (_ssrNoteData).
const ssrShownRows = new WeakMap();

// Whether two rows show the same. A query's answer that brings the rows the
// page has is a list of copies, and renders nothing.
const sameRow = (a, b) => {
    if (a === b) return true;
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; }
};

// Marks a server row's position in the takeover's row map, where a row with
// no key is filed. A position never equals an item's key, number or text.
const SSR_INDEX = String.fromCharCode(0) + 'i';

// The bindings that say which template element a server element is, and the
// ones whose content is not the row's own.
const _ROW_MARKS = ['bind', 'bind-html', 'model', 'action'];
const _ROW_OTHER_MARKS = ['bind-attr', 'bind-class', 'bind-style', 'show', 'render', 'list'];
const _ROW_CLOSED = ['bind', 'bind-html', 'list', 'query', 'component', 'use-template'];

// What a compiled path counts: elements, and the comment that stands for a
// data-render element out of the row (rowPathElement).
const rowSlots = (el) => [...el.childNodes].filter((node) =>
    node.nodeType === 1 || (node.nodeType === 8 && node.data.startsWith(' data-render:')));

export const SSRListMethods = {
    /**
     * Whether each bound element of a row's template has its element at the
     * same place in a server row. The compiled bindings find elements by
     * place, so in a row the server left one out of, every later binding
     * would write to its neighbor.
     *
     * With `fill`, the elements left out are copied in from the template, and
     * the answer is whether the row then has exactly the template's elements.
     * @private
     */
    _ssrRowFits(rowEl, templateEl, fill = false) {
        const has = (el, type) => this._hasAttr(el, type);
        const slots = rowSlots(rowEl);
        let at = 0;
        for (const part of templateEl.children) {
            const slot = slots[at];
            let same = !!slot;
            if (same && slot.nodeType === 8) same = has(part, 'render');
            else if (same) {
                const differs = (type, strict) => {
                    const a = this._getAttr(slot, type), b = this._getAttr(part, type);
                    return a && b ? a.trim() !== b.trim() : strict && !!a !== !!b;
                };
                same = slot.tagName === part.tagName && !_ROW_MARKS.some((type) => differs(type, fill))
                    && !_ROW_OTHER_MARKS.some((type) => differs(type, false));
            }
            if (same) {
                at++;
                if (slot.nodeType === 1 && !_ROW_CLOSED.some((type) => has(part, type))
                    && !this._ssrRowFits(slot, part, fill)) return false;
            } else if (fill) {
                rowEl.insertBefore(part.cloneNode(true), slot || null);
            } else {
                const bound = [..._ROW_MARKS, ..._ROW_OTHER_MARKS].map((type) => this._attrSelector(type)).join();
                if (part.matches(bound) || part.querySelector(bound)) return false;
                at++;
            }
        }
        return !fill || at === slots.length;
    },

    /**
     * The takeover map's key for the server row at position `i`, for an
     * item with no key.
     * @private
     */
    _ssrIndexKey(i) {
        return SSR_INDEX + i;
    },

    /**
     * The entities a binding's path or expression names, or null: $name
     * outside quoted text (a template literal counts what its ${ } hold),
     * and the long form external('name', 'path').
     * @private
     */
    _ssrEntityNames(path) {
        if (typeof path !== 'string') return null;
        let names = null;
        let m;
        if (path.indexOf('external(') !== -1) {
            const long = /external\(\s*['"]([^'"]+)['"]/g;
            while ((m = long.exec(path))) (names || (names = [])).push(m[1].startsWith('plugin:') ? m[1].slice(7) : m[1]);
        }
        if (path.indexOf('$') !== -1) {
            const bare = path
                .replace(/`[^`]*`/g, (literal) => (literal.match(/\$\{[^}]*\}/g) || []).join(' '))
                .replace(/'[^']*'|"[^"]*"/g, '');
            // Entity names may hold hyphens (a query named my-feed). $this is
            // a row's own value (nameRow).
            const short = /\$(?!this(?![\w-]))([A-Za-z_][\w-]*)/g;
            while ((m = short.exec(bare))) (names || (names = [])).push(m[1].replace(/-+$/, ''));
        }
        return names;
    },

    /**
     * Whether a list's rows have a binding that reads a shared source: its
     * row templates are read, or its first server row when the template is
     * elsewhere. A list inside the rows answers for itself, and a component
     * inside them reads its own bindings.
     *
     * The component that owns the list is a shared source too. A row binding
     * that names one of its computeds (an item-level visible(item) that also
     * reads this.q), or an expression that names one of its state keys,
     * changes with the component's state, which no write to the list names.
     * @private
     */
    _ssrRowsReadShared(listEl, firstRow, instance) {
        const definition = instance && (this.componentDefinitions.get(instance.name) || instance.definition) || {};
        const computed = definition.computed || {};
        const state = definition.state || {};
        const has = Object.prototype.hasOwnProperty;
        const readsComponent = (value) => {
            const expression = this.isExpression(value);
            return this._extractExpressionVars(value).some((name) =>
                has.call(computed, name) || (expression && has.call(state, name)));
        };
        const templates = listEl.querySelectorAll(':scope > template');
        const roots = templates.length ? Array.from(templates, (t) => t.content) : [firstRow];
        const listSel = this._attrSelector('list');
        const componentSel = this._attrSelector('component');
        for (const root of roots) {
            if (!root) continue;
            const els = root.querySelectorAll('*');
            for (let i = root === firstRow ? -1 : 0; i < els.length; i++) {
                const el = i < 0 ? root : els[i];
                if (root === firstRow && el !== root && el.closest(listSel) !== listEl) continue;
                // Below a component in the row (its root included): the component's.
                const owner = el !== root && el.parentElement && el.parentElement.closest(componentSel);
                if (owner && root.contains(owner)) continue;
                for (const type of _ROW_BINDINGS) {
                    const value = this._getAttr(el, type);
                    if (value && (this._ssrEntityNames(nameRow(this, value)) || readsComponent(value))) return true;
                }
            }
        }
        return false;
    },

    /**
     * Whether a binding in server-rendered markup reads an entity that is not
     * registered yet: a $name anywhere in its path or expression, the long
     * form external('name', ...), or a record
     * query's store. A late-declared record query counts until its drain has
     * adopted the server content: the store's creation wakes the binding
     * before the drain runs. The names are read once per binding, and only
     * for a binding inside server-rendered markup; once every one of them is
     * there the binding holds none, so the rule ends with the entity's
     * arrival (one that unregisters later is read as any absent entity is)
     * and a binding whose entities are present pays one property read.
     * @private
     */
    _ssrEntityMissing(meta) {
        let names = meta._ssrNames;
        if (names === undefined) {
            names = null;
            const el = meta.element;
            if (el && el.closest(this._attrSelector('ssr', 'true'))) {
                names = this._ssrEntityNames(meta.path);
                const record = __FEATURE_QUERY__ && el._wfRecordQuery;
                if (record) (names || (names = [])).push(record);
            }
            meta._ssrNames = names;
        }
        if (!names) return false;
        const el = meta.element;
        for (const name of names) {
            if (!this._ssrEntityPresent(name) ||
                (__FEATURE_QUERY__ && name === el._wfRecordQuery && this._queryLateEls && this._queryLateEls.has(name))) {
                if (__DEV__) this._ssrNoteLateEntity(name, meta);
                return true;
            }
        }
        meta._ssrNames = null;
        return false;
    },

    /**
     * Whether a store, component or plugin has this name now. A plugin is an
     * entity too; _externalFindTarget knows stores and components only.
     * @private
     */
    _ssrEntityPresent(name) {
        return !!((__FEATURE_PLUGINS__ && this._pluginStates && this._pluginStates.has(name)) ||
            this._externalFindTarget(name));
    },

    /**
     * Whether a binding of a server-rendered row names an entity that is not
     * registered yet: such a binding is not painted, so the server's content
     * stays until the entity arrives.
     * @private
     */
    _ssrRowWaits(rowEl, expression) {
        const names = this._ssrEntityNames(nameRow(this, expression));
        if (!names) return false;
        for (const name of names) {
            if (this._ssrEntityPresent(name)) continue;
            if (__DEV__) this._ssrNoteLateEntity(name, { element: rowEl, path: expression });
            return true;
        }
        return false;
    },

    /**
     * The compiled bindings a server-rendered row paints from. While an entity
     * they name is missing, that is a copy without the bindings that name it,
     * and the row is marked _ssrLate; once every entity is there, the
     * template's own metadata, and the mark goes. The row's dependencies are
     * walked from the full metadata, so the entity's arrival repaints it.
     * @private
     */
    _ssrRowMetadata(rowEl, metadata) {
        let names = metadata._ssrRowNames;
        const text = (rec) => rec.spec.expression || rec.spec.path;
        if (names === undefined) {
            names = new Set();
            for (const rec of metadata._appProgram || []) (this._ssrEntityNames(text(rec)) || []).forEach((n) => names.add(n));
            metadata._ssrRowNames = names;
        }
        const missing = [...names].filter((name) => !this._ssrEntityPresent(name)).join();
        rowEl._ssrLate = missing !== '';
        if (!missing) return (rowEl._compiledMetadata = metadata);
        let late = metadata._ssrLateCopy;
        if (!late || late._ssrMissing !== missing) {
            const kept = metadata._appProgram.filter((rec) => !this._ssrRowWaits(rowEl, text(rec)));
            const specs = new Set(kept.map((rec) => rec.spec));
            const only = (evaluators) => evaluators && evaluators.filter((spec) => specs.has(spec));
            late = metadata._ssrLateCopy = {
                ...metadata,
                _ssrMissing: missing,
                _appProgram: kept,
                classEvaluators: only(metadata.classEvaluators),
                styleEvaluators: only(metadata.styleEvaluators),
                attrEvaluators: only(metadata.attrEvaluators),
                _pos: undefined
            };
        }
        return (rowEl._compiledMetadata = late);
    },

    /**
     * WF-803 (development builds): an entity a server-rendered binding waits
     * for that is still not registered after a settle window. Once per name;
     * the server content stays either way.
     * @private
     */
    _ssrNoteLateEntity(name, meta) {
        if (!__DEV__) return;
        const noted = this._ssrLateNoted || (this._ssrLateNoted = new Set());
        if (noted.has(name)) return;
        noted.add(name);
        const el = meta.element;
        const path = meta.path;
        setTimeout(() => {
            if (this._ssrEntityPresent(name) || !el || !el.isConnected) {
                noted.delete(name);
                return;
            }
            wfError(WF_ERRORS.SSR_ENTITY_NOT_REGISTERED, {
                warn: true,
                context: `"${path}" reads $${name}, and no store, plugin or query named '${name}' is registered`,
                suggestion: `If '${name}' registers later by design (after a lazy import, or on interaction), nothing is wrong and this note can be ignored. Otherwise check the name and that its script loaded: every binding that reads $${name} in server-rendered markup shows what the server rendered and never updates.`
            });
        }, this._devSsrLateMs ?? 1500);
    },

    /**
     * An item-level write (`rows.0.x`, `groups.1.cells.length`) reached an
     * adopted list that mapArray does not own yet. Its fingerprint records
     * nested arrays and objects only by length or type, so the write may not
     * move it; the mark has the list rendered (_ssrListUnchanged).
     * @private
     */
    _ssrNoteItemWrite(context, instanceId) {
        const el = context && context.element;
        if (!el || el._mapArrayInitialized || !el._ssrAdoptedByKey) return;
        ssrItemWriteMarks.add(el);
        // Batch mode: the handler queues nothing. Enrol the component so
        // _applyBatchToServerLists processes its lists.
        if (this._batchMode) (this._batchChangedComponents || (this._batchChangedComponents = new Set())).add(instanceId);
    },

    /**
     * A computed changed (`computed:NAME`). An adopted list over it that
     * mapArray does not own yet has no other change signal: the writes that
     * move the computed are to other paths. Mark it so the render takes it
     * over, which hands it to mapArray, and from then on it follows the
     * computed. Its notifier was armed at hydration.
     * @returns {boolean} whether a list was marked
     * @private
     */
    _ssrNoteComputedWrite(instance, name) {
        let hit = false;
        // A second list over the same path is a peer of the registered
        // context (as in _handleListStateChange).
        const visit = (context) => {
            const el = context.element;
            if (!el || !el.isConnected || el._mapArrayInitialized || !el._ssrAdoptedByKey) return;
            ssrItemWriteMarks.add(el);
            if (!this._batchMode) this._contextsToUpdate.add(context);
            hit = true;
        };
        instance._listContexts.forEach((context, contextPath) => {
            if (this._listPathBare(contextPath).split('.')[0] !== name) return;
            visit(context);
            if (context._wfPeers) context._wfPeers.forEach(visit);
        });
        if (hit) {
            // Batch mode: applyBatch processes the enrolled component's lists
            // (as for _ssrNoteItemWrite).
            if (this._batchMode) (this._batchChangedComponents || (this._batchChangedComponents = new Set())).add(instance.id);
            else this._scheduleServerListSweep();
        }
        return hit;
    },

    /**
     * A server list over a shared source was adopted in this component.
     * @private
     */
    _ssrNoteSharedList(el, instance) {
        if (!instance) {
            const owner = el.closest(this._attrSelector('component'));
            instance = owner && this.componentInstances.get(owner.dataset.componentId);
        }
        if (instance) ssrSharedOwners.add(instance);
    },

    /**
     * A source this component reads changed. Its mounted lists follow the
     * source through their own effects; an adopted list over a shared source
     * that mapArray does not own yet has no effect and no other signal, so
     * each one is processed here (the fingerprint check in the list path
     * keeps unchanged data render-free). Only a component recorded at
     * adoption is looked at, and it is dropped once none of its lists is
     * waiting, so a store write costs other components one set lookup.
     * (This ran only while a query was registered: without one, a server
     * list over $store.path never followed its store.)
     * @private
     */
    _ssrFollowShared(instance) {
        if (!ssrSharedOwners.has(instance)) return;
        let waiting = false;
        instance.element.querySelectorAll(this._attrSelector('list')).forEach(listEl => {
            if (listEl._mapArrayInitialized) return;
            const listPath = this._getAttr(listEl, 'list');
            if (listPath && (listPath.includes('external(') || listPath.includes('$'))) {
                waiting = true;
                this._processList({ element: listEl, path: listPath, componentId: instance.id }, instance);
            }
        });
        if (!waiting) ssrSharedOwners.delete(instance);
    },

    /**
     * Called by SSR activation once every list of a component is COMPLETE:
     * take over the lists whose hydration found state and server rows of
     * different lengths, so a write made before activation is painted now
     * instead of at the next change.
     * @private
     */
    _ssrTakeOverPending(listElements) {
        listElements.forEach(el => {
            if (!ssrTakeoverAtActivation.has(el)) return;
            ssrTakeoverAtActivation.delete(el);
            if (!el.isConnected || el._mapArrayInitialized) return;
            const owner = el.closest(this._attrSelector('component'));
            const inst = owner && this.componentInstances.get(owner.dataset.componentId);
            if (!inst) return;
            ssrItemWriteMarks.add(el);
            this._processList({ element: el, path: el._listContext ? el._listContext.path : this._getAttr(el, 'list'), componentId: inst.id }, inst);
        });
    },

    /**
     * Render the lists of the components a batch enrolled: adopted server
     * lists mapArray does not own yet, which have no effect to run.
     * @private
     */
    _applyBatchToServerLists() {
        const changed = this._batchChangedComponents;
        if (!changed) return;
        this._batchChangedComponents = null;
        this.domElements.lists.forEach(list => {
            const instance = list && changed.has(list.componentId) && this.componentInstances.get(list.componentId);
            if (instance) this._processList(list, instance);
        });
    },

    /**
     * Queue a sweep of the list contexts in _contextsToUpdate, once per turn.
     * @private
     */
    _scheduleServerListSweep() {
        if (this._sweepScheduled || this._batchMode) return;
        this._sweepScheduled = true;
        microtask(() => {
            if (!this._sweepScheduled) return;
            this._sweepServerLists();
        });
    },

    /**
     * Render the changed lists that mapArray does not own yet: adopted server
     * lists have no effect to follow their data.
     * @private
     */
    _sweepServerLists() {
        this._sweepScheduled = false;
        const listContexts = this._contextsToUpdate;
        if (listContexts.size === 0) return;
        this._contextsToUpdate = new Set();

        listContexts.forEach(context =>
        {
            // Skip if context has no element reference
            if (!context.element) return;

            // mapArray handles all structural updates via effects; skip context-based processing
            if (context.element._mapArrayInitialized) return;

            // Skip if element is no longer in DOM
            if (!document.body.contains(context.element))
            {
                return;
            }

            // Get component instance
            const instance = context.componentInstance;
            if (!instance) return;

            // Process list using the context
            this._processList(
                {
                    element: context.element,
                    path: context.path,
                    componentId: instance.id
                },
                instance
            );
        });
    },

    /**
     * Whether an adopted list still shows its data, so _processList has
     * nothing to render. mapArray does not own such a list yet, and nothing
     * else reports its changes: a write to an item marks it
     * (_ssrNoteItemWrite), and any other change puts other objects in the
     * list or moves the fingerprint. The
     * render is then the takeover, which keeps the adopted rows as the same
     * nodes; while the list is still protected it hydrates again. Any other
     * list that reaches _processList is mounting, and renders.
     * @returns {boolean} true to skip the render
     * @private
     */
    _ssrListUnchanged(element, data) {
        if (!element._ssrAdoptedByKey) return false;
        const written = ssrItemWriteMarks.delete(element);
        const previous = element._lastDataFingerprint, rows = ssrShownRows.get(element);
        this._ssrNoteData(element, data);
        return !written && !element._forceTemplateRerender && previous === element._lastDataFingerprint
            && (!rows || data.every((row, i) => sameRow(row, rows[i])));
    },
    /**
     * Keep what an adopted list shows, to tell a later change by.
     * @param {Array} data - A copy of the list's array
     * @private
     */
    _ssrNoteData(element, data) {
        ssrShownRows.set(element, data);
        element._lastDataFingerprint = this._getDataFingerprint(data);
    },

    _getDataFingerprint(data) {
        if (!Array.isArray(data)) return 'not-array';

        // Lightweight identity fingerprint; avoids JSON.stringify GC pressure.
        // Uses id/key primitives when available, falls back to typeof+first-key.
        const len = data.length;
        if (len === 0) return 'length:0';

        // `nested` is false for a value inside a row's nested array or object:
        // its own nested values contribute only the cheap marker.
        const _id = (item, nested = true) => {
            if (item == null) return 'null';
            if (typeof item !== 'object') return String(item);
            // Value-inclusive token. SSR-hydrated lists are not mapArray-backed:
            // this fingerprint is the ONLY change signal that re-renders them, so
            // it must reflect item VALUES, not just identity. An identity-only
            // token (id/key, or first-key-only) misses an in-place property
            // mutation such as `item.quantity++`, leaving the hydrated row stale
            // while component-level computeds (which track the value directly)
            // still update. Identity (id/key) is kept as a prefix so structural
            // add/remove/reorder is still detected; scalar property values are
            // appended so a value change moves the fingerprint. A nested
            // array or object contributes a cheap type+length marker, and for
            // a row also the scalar values of its first 8 nested items (the
            // rows of a nested list) or of the object: a $store or $query
            // source that changes only there has no other signal. A row with
            // no nested values gets the same token as before.
            let t = item.id !== undefined ? 'i:' + item.id + '|'
                  : item.key !== undefined ? 'k:' + item.key + '|' : '';
            const keys = Object.keys(item);
            for (let j = 0; j < keys.length; j++) {
                const v = item[keys[j]];
                if (v === null || typeof v !== 'object') {
                    t += keys[j] + ':' + v + ';';
                } else if (Array.isArray(v)) {
                    t += keys[j] + ':a' + v.length;
                    if (nested) {
                        t += '[';
                        for (let m = 0; m < v.length && m < 8; m++) t += _id(v[m], false) + ',';
                        t += ']';
                    }
                    t += ';';
                } else {
                    t += keys[j] + ':' + (nested ? '{' + _id(v, false) + '}' : 'o') + ';';
                }
            }
            return t;
        };

        let fingerprint;
        if (len > 1000) {
            // For very large arrays, accept sampling with 7 positions
            // (first, q1, q2-1, q2, q2+1, q3, last) to catch interior-only
            // changes far more often than 3 samples. O(1) regardless of size.
            const q1 = len >> 2;
            const q2 = len >> 1;
            const q3 = len - (len >> 2);
            const s1 = _id(data[0]);
            const s2 = _id(data[q1]);
            const s3 = _id(data[q2 - 1]);
            const s4 = _id(data[q2]);
            const s5 = _id(data[q2 + 1]);
            const s6 = _id(data[q3]);
            const s7 = _id(data[len - 1]);
            fingerprint = `length:${len}|s:${s1}-${s2}-${s3}-${s4}-${s5}-${s6}-${s7}`;
        } else {
            // Hash all item identities for arrays up to 1000 items.
            // Catches interior-only mutations that the 3-sample heuristic missed.
            let hash = `length:${len}|`;
            for (let i = 0; i < len; i++) {
                hash += _id(data[i]);
                if (i < len - 1) hash += ',';
            }
            fingerprint = hash;
        }

        let hash = 0;
        for (let i = 0; i < fingerprint.length; i++) {
            const char = fingerprint.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }

        // Convert to a fixed-length hex string
        return Math.abs(hash).toString(16).padStart(8, '0').slice(0, 8);
    },

    /**
     * SSR hydration for mapArray mode
     * Adopts existing SSR-rendered items and sets up mapArray tracking without clearing DOM
     *
     * @param {HTMLElement} element - List container element
     * @param {Array} data - Array data to bind
     * @param {Object} context - List context
     * @param {Object} instance - Component instance
     * @param {Object} sm - StateManager reference
     * @returns {boolean} true if SSR hydration handled this render
     * @private
     */
    _trySSRHydrationForMapArray(element, data, context, instance, sm) {
        this._log('debug', 'SSR: Hydrating server-rendered list with mapArray mode');

        // The server rows, as the parse counted them (SSRManager._rowsOf).
        const ssrItems = this.ssrManager ? this.ssrManager._rowsOf(element) : this._getListItems(element, { requireDataIndex: false });

        if (ssrItems.length === 0 || !Array.isArray(data)) {
            return false; // No items to hydrate
        }

        // Get list path and key property
        const listPath = context?.path || this._getAttr(element, 'list');
        const keyProp = this._getAttr(element, 'key') || 'id';

        // Track item elements for cleanup
        const itemElements = new Map();

        // Which server row holds which item. By position, unless the list
        // declares data-key and its server rows carry their keys (a data-seed
        // field or a bound field): then by key, so a source in another order
        // than the server's (a computed, a sorted store) pairs each row with
        // its own item. A row with no key, or whose key no item has, is left
        // unpaired; the takeover removes it.
        const pairs = [];
        const ssr = this.ssrManager;
        let byKey = null;
        if (ssr && this._getAttr(element, 'key')) {
            const bindSel = this._attrSelector('bind');
            const listSel = this._attrSelector('list');
            for (const row of ssrItems) {
                const seed = ssr._readSeedAttribute(row);
                let k = seed ? seed[keyProp] : undefined;
                if (k === undefined) {
                    const fields = row.querySelectorAll(bindSel);
                    for (let j = -1; j < fields.length; j++) {
                        const f = j < 0 ? row : fields[j];
                        if (this._getAttr(f, 'bind') === keyProp && f.closest(listSel) === element) {
                            k = ssr._parseValueFromElement(f);
                            break;
                        }
                    }
                }
                if (k === undefined) continue;
                if (!byKey) byKey = new Map();
                if (!byKey.has(String(k))) byKey.set(String(k), row);
            }
        }
        if (byKey) {
            for (let i = 0; i < data.length; i++) {
                const k = data[i] != null ? data[i][keyProp] : undefined;
                const row = k !== undefined ? byKey.get(String(k)) : undefined;
                if (row) {
                    byKey.delete(String(k));
                    pairs.push([row, i]);
                }
            }
        } else {
            for (let i = 0; i < Math.min(ssrItems.length, data.length); i++) pairs.push([ssrItems[i], i]);
        }

        // State that no longer matches the server rows (an init() push or
        // splice before activation, keyed rows in another order) is painted
        // by a takeover at activation.
        let mismatch = ssrItems.length !== data.length || pairs.length !== data.length;
        for (let j = 0; !mismatch && j < pairs.length; j++) mismatch = pairs[j][0] !== ssrItems[j];

        // Bind data to existing SSR items
        for (const [itemEl, i] of pairs) {
            const item = data[i];

            // Wrap item in proxy if not already (for reactivity tracking)
            const itemProxy = sm.wrapInProxy ? sm.wrapInProxy(item) : item;

            // Set metadata (same as context rendering)
            itemEl._rowList = context;
            if (!this._hasAttr(itemEl, 'list')) itemEl._listContext = context;
            itemEl._listIndex = i;
            itemEl._itemData = itemProxy;

            // Store for binding data for context creation
            itemEl._needsContexts = true;

            // Set up reactive bindings on existing element (same as _trySSRHydration)
            this._bindItemData(itemEl, itemProxy, i, context);

            // === CRITICAL: Create contexts for action binding ===
            // This ensures action records exist for event handling
            if (this._contextSystemInitialized) {
                this._ensureItemContexts(itemEl);
            }

            // Components inside this server-rendered row were created before
            // the row carried its item (instances exist before lists mount), so
            // a data-prop-x="." on them resolved to nothing and was never
            // revisited. The row has its metadata now: re-resolve.
            this._refreshSSRRowComponentProps(itemEl, itemProxy, listPath);

            // Store element reference
            const itemKey = itemProxy && itemProxy[keyProp] !== undefined ? itemProxy[keyProp] : this._ssrIndexKey(i);
            itemElements.set(itemKey, itemEl);
        }

        // The takeover is of the top-level list: it remounts the nested lists
        // from their rows. It is for plain state arrays only. When this list
        // or any list above it reads a shared source ($store, $query, or the
        // long form external(...)) or a computed (by name, or as the head of
        // a dotted path such as menu.items), nothing is taken over: such rows
        // can lag the server markup until the source loads, and a takeover
        // would blank them. A shared source that already holds rows has
        // loaded, so its list is taken over like a state array; that is
        // asked of the list that reads the source (its own rows), not of a
        // list inside its rows.
        if (mismatch) {
            let root = null;
            for (let c = context; c; c = (c.parent && c.parent.type === 'list') ? c.parent : null) {
                const p = String(c.path);
                const csm = (c.componentInstance || instance)?.stateManager;
                const rows = c === context ? data : c.data;
                if (((p.indexOf('$') !== -1 || p.indexOf('external(') !== -1) && !(rows && rows.length)) || p.startsWith('computed:') ||
                    (csm && csm.computed && csm.computed[p.split('.')[0]])) {
                    root = null;
                    break;
                }
                root = c;
            }
            if (root && root.element) ssrTakeoverAtActivation.add(root.element);
        }

        // A keyed server row no item claimed (its key is not in the data, or
        // its text is formatted unlike the key) is bound to nothing, whatever
        // the source: with data present, the list is taken over at
        // activation, which removes such rows and renders the unmatched items.
        if (byKey && pairs.length < ssrItems.length && data.length > 0) {
            let top = context;
            while (top && top.parent && top.parent.type === 'list') top = top.parent;
            ssrTakeoverAtActivation.add(top && top.element ? top.element : element);
        }

        // A top-level list over a component computed (data-list="shown",
        // "computed:shown", "menu.items" under a computed menu) changes only
        // through the computed, which no write path names. With rows to adopt
        // it is taken over at activation: mapArray then follows the computed,
        // and each row its item. With none yet (the computed's data has not
        // loaded) the server rows stay, and the computed's first change takes
        // the list over (_ssrNoteComputedWrite).
        if (context && !(context.parent && context.parent.type === 'list')) {
            const head = this._listPathBare(String(context.path)).split('.')[0];
            if (sm.computed && sm.computed[head]) {
                if (data.length > 0) ssrTakeoverAtActivation.add(element);
                else if (sm._ensureComputedNotifier) sm._ensureComputedNotifier(head);
            }
        }

        // Rows whose bindings read a shared source ($store, a plugin, a
        // query, external(), or the owning component's computeds and state)
        // change through that source, which no write to this list names.
        // Adopted rows are bound once and have no effect of their own, so
        // nothing in them follows it. With every server row matched, the list
        // is taken over at activation: mapArray keeps the rows as the same
        // nodes, and each row's effect follows the source. The same for a
        // data-render condition on the row itself, which the list applies.
        if (pairs.length > 0 && !mismatch && (this._hasAttr(pairs[0][0], 'render') || this._ssrRowsReadShared(element, pairs[0][0], instance))) {
            let top = context;
            while (top && top.parent && top.parent.type === 'list') top = top.parent;
            ssrTakeoverAtActivation.add(top && top.element ? top.element : element);
        }

        // Mark list as having completed initial render
        element._initialRenderDone = true;

        // NOTE: Do NOT set _mapArrayInitialized; SSR hydration doesn't create mapArray effects

        // Keep the key -> adopted-element map for the mapArray takeover: when
        // the first structural change hands this list to mapArray, its mapFn
        // reuses these server-rendered elements for matching keys instead of
        // stamping replacements, so adopted DOM identity survives the first
        // re-render (focus, selection, transitions, third-party state intact).
        element._ssrAdoptedByKey = itemElements;
        if (String(listPath).indexOf('$') !== -1 || String(listPath).indexOf('external(') !== -1) this._ssrNoteSharedList(element, instance);

        // Set up event delegation on the container element
        this._ensureListEventDelegation(element, instance, listPath);

        // Nested lists in the adopted rows hydrate from their row, the way a
        // client row mounts them (_applyListItemIntegrations): a child context,
        // the row's item proxy, and each list's own adoption map. Each nested
        // list hydrates through this function, so deeper levels follow.
        // _listRelationships is keyed by bare path across components, so it
        // can name child paths for a list whose rows hold no list at all: one
        // query decides for every row (a row that is itself a list is a
        // descendant of the container too; template content is not).
        // A data-query in the row template is a list too, once it is rewritten
        // to data-list="$name.rows". A client mount rewrites the template as
        // it caches the nested templates (_processNestedTemplates); adopted
        // rows come here first, so it is rewritten and its relationship
        // recorded now, or the query lists in these rows would never mount.
        if (__FEATURE_QUERY__ && context) {
            const tpl = element.querySelector(':scope > template');
            if (tpl && tpl.content && tpl.content.querySelector(this._attrSelector('query'))) {
                this._transformQueryElementsInTemplate(tpl.content, instance);
                this._detectAndRegisterListRelationships(element);
            }
        }
        const childPaths = context && this._listRelationships && this._listRelationships.get(context.path);
        if (childPaths && childPaths.size && this._contextSystemInitialized &&
            element.querySelector(this._attrSelector('list'))) {
            const rsm = instance && instance.stateManager;
            for (const [row, i] of pairs) {
                const item = row._itemData;
                this._processNestedListsForItem(row, (rsm && rsm.reactive) ? rsm.reactive(item) : item, i, context, instance);
            }
        }

        return true; // SSR handled
    },

    /**
     * Point the components inside one adopted row at the row's item, now that
     * the row carries _listIndex/_itemData: each one's listItem, then its
     * props. The props step runs the parent-state-change follow-up
     * (_refreshChildProps): props-dependent computeds are invalidated, the
     * child's render effect re-runs, and onPropsChange fires.
     * @private
     */
    _refreshSSRRowComponentProps(itemEl, itemProxy, listPath) {
        const nested = itemEl.querySelectorAll('[data-component-id]');
        if (nested.length === 0 && !itemEl.dataset.componentId) return;

        const propsChangeInfo = { parentPath: listPath, newValue: itemProxy, oldValue: undefined };
        if (itemEl.dataset.componentId) this._repointRowComponent(itemEl, itemEl.dataset.componentId, propsChangeInfo);
        for (let i = 0; i < nested.length; i++) {
            this._repointRowComponent(nested[i], nested[i].dataset.componentId, propsChangeInfo);
        }
    },

    /**
     * One-shot item binding for SSR-adopted rows (non-SSR rows are painted by
     * per-item effects; this path binds existing server DOM once at adoption).
     * @private
     */
    _bindItemData(itemEl, item, itemIndex, context, skipNestedCheck = false, precomputedMetadata = null) {
        // Early validation
        if (item === null || item === undefined) return;

        // _itemData/_listIndex (the canonical row metadata) are set by the SSR
        // hydration caller before this runs; the _bindItemData/_bindItemIndex
        // mirrors were redundant and have been retired.

        // Per-item binding contexts no longer exist (list-item bindings are painted
        // by per-item effects from the row item proxy), so there is no registry
        // _parentIndex to refresh on rebind here.

        // Process root element bindings
        // Through the prefix helpers, so data-wf-bind etc. on the row root
        // work. Read by both root passes: bind/class/style/attr here, and
        // model/show in _bindRootElementModelShow below.
        const ds = {
            bind: this._getAttr(itemEl, 'bind'),
            bindClass: this._getAttr(itemEl, 'bind-class'),
            bindStyle: this._getAttr(itemEl, 'bind-style'),
            bindAttr: this._getAttr(itemEl, 'bind-attr'),
            model: this._getAttr(itemEl, 'model'),
            show: this._getAttr(itemEl, 'show')
        };
        for (const type in ds) {
            if (ds[type] && this._ssrRowWaits(itemEl, ds[type])) ds[type] = null;
        }
        this._bindRootElementData(itemEl, item, ds, itemIndex, context);

        // OPTIMIZATION: Use pre-computed metadata if provided (avoids per-item string concat + Map lookup)
        const listContext = itemEl._rowList;
        let compiledMetadata = precomputedMetadata !== null ? precomputedMetadata : this._getCompiledMetadata(listContext);
        // A row without all of the template's elements is bound by its own
        // attributes until the takeover fills it in.
        if (compiledMetadata && !this._hasAttr(itemEl, 'component')) {
            const templates = listContext.element ? listContext.element.querySelectorAll(':scope > template') : [];
            const root = templates.length === 1 && templates[0].content.firstElementChild;
            if (root && !this._ssrRowFits(itemEl, root)) compiledMetadata = null;
        }
        if (compiledMetadata) compiledMetadata = this._ssrRowMetadata(itemEl, compiledMetadata);

        let allElements;

        if (compiledMetadata) {
            // FAST PATH: Use compiled metadata
            allElements = this._bindWithCompiledMetadata(itemEl, item, compiledMetadata, listContext, itemIndex, context);
            // Decorative bindings (class/style/attr) go through the shared evaluator
            // pass (the sole list-path owner since the executors were retired). Root
            // decor is also painted above by _bindRootElementData; the evaluator pass
            // runs last and wins, matching the list path. listContext === context here
            // (set on the itemEl immediately before the sole caller invokes this).
            const decorInst = listContext?.componentInstance;
            this._applyRowDecor(itemEl, item, compiledMetadata, itemIndex, listContext?.data?.length || 0, decorInst?.state || {}, decorInst, listContext);
        } else {
            // FALLBACK: Use querySelectorAll
            allElements = this._bindWithFallback(itemEl, item, listContext, itemIndex, context, skipNestedCheck);
        }

        // Process root element model/show
        this._bindRootElementModelShow(itemEl, item, ds, itemIndex, context);

        // Mark for deferred context creation (only if not already created)
        // If contexts already exist (_needsContexts === false), keep using them
        // This preserves contexts during element reuse while avoiding orphaned contexts
        if (itemEl._needsContexts !== false) {
            itemEl._needsContexts = true;
        }
        if (allElements) {
            itemEl._bindingElements = allElements;
        }

        // Store compiled metadata for post-render updates so the
        // cloneNode path can use metadata-based updates too.
        if (compiledMetadata && !itemEl._compiledMetadata) {
            itemEl._compiledMetadata = compiledMetadata;
        }

        // NOTE: Attribute stripping for cloneNode path is deferred
        // Currently only innerHTML path strips attributes (in _compileTemplate)
        // Stripping here requires refactoring all querySelectorAll calls first
    },

    /**
     * Bind data-bind and data-bind-class on root element
     * @private
     */
    _bindRootElementData(itemEl, item, ds, itemIndex, context) {
        if (ds.bind) {
            const scope = this._buildItemScope(context, itemIndex);

            const value = this._resolveRawBinding(ds.bind, item, scope);
            const strValue = value == null ? '' : String(value);
            // Only use textContent on leaf elements; for elements with children,
            // use a dedicated text node to avoid destroying child DOM
            if (itemEl.children.length === 0) {
                itemEl.textContent = strValue;
            } else {
                if (!itemEl._boundTextNode) {
                    itemEl._boundTextNode = document.createTextNode(strValue);
                    itemEl.insertBefore(itemEl._boundTextNode, itemEl.firstChild);
                } else {
                    // An in-place text write, counted as the framework's own.
                    const node = itemEl._boundTextNode;
                    if (node.data !== strValue) {
                        node.data = strValue;
                        if (node.isConnected) ownTextWrites.n++;
                    }
                }
            }
        }

        if (ds.bindClass) {
            this._processOptimizedClassBinding(itemEl, item, ds.bindClass, itemIndex, context);
        }

        if (ds.bindStyle) {
            this._processStyleBinding(itemEl, item, ds.bindStyle, itemIndex, context);
        }

        if (ds.bindAttr) {
            this._processAttrBinding(itemEl, item, ds.bindAttr, itemIndex, context);
        }
    },

    /**
     * Get compiled metadata for list context
     * @private
     */
    _getCompiledMetadata(listContext) {
        const listPath = listContext?.path;
        if (!listPath) return null;

        const componentName = listContext?.componentInstance?.name;
        const baseKey = componentName ? `${componentName}:${listPath}` : listPath;
        // The list element's own template key (derived here when hydration
        // reached the list before the renderer keyed it).
        const el = listContext.element;
        const compilationKey = el
            ? this._listTemplateKey(el, listContext.componentInstance, listPath, listContext)
            : baseKey;

        return this._templateCache.compiled.get(compilationKey) ||
               (compilationKey === baseKey ? this._templateCache.compiled.get(listPath) : undefined);
    },

    /**
     * Fallback binding using querySelectorAll (slow path)
     * @private
     */
    _bindWithFallback(itemEl, item, listContext, itemIndex, context, skipNestedCheck) {
        if (__DEV__) console.info(`[WF] Using fallback binding for list: "${listContext?.path}" (no compiled metadata)`);

        // Build combined selector respecting useWfPrefixOnly mode
        const combinedSelector = [
            this._attrSelector('bind'),
            this._attrSelector('bind-html'),
            this._attrSelector('model'),
            this._attrSelector('show'),
            this._attrSelector('action'),
            this._attrSelector('bind-class'),
            this._attrSelector('bind-style'),
            this._attrSelector('bind-attr')
        ].join(',');
        const allElementsRaw = itemEl.querySelectorAll(combinedSelector);

        let allElements;
        if (skipNestedCheck) {
            allElements = Array.from(allElementsRaw);
        } else {
            // Check if itemEl itself is a component - if so, ALL children belong to the component
            const itemElIsComponent = this._hasAttr(itemEl, 'component');
            if (itemElIsComponent) {
                // All children belong to the component, not the list
                // List only processes root element attributes
                allElements = [];
            } else {
                // Check for nested boundaries (lists or components)
                const hasNestedLists = itemEl.querySelector(this._attrSelector('list')) !== null;
                const hasNestedComponents = itemEl.querySelector(this._attrSelector('component')) !== null;

                if (hasNestedLists || hasNestedComponents) {
                    // Filter out elements inside nested boundaries
                    allElements = Array.from(allElementsRaw).filter(el => {
                        // Check if element is inside a nested list
                        if (hasNestedLists) {
                            const elList = el.closest(this._attrSelector('list'));
                            const itemList = itemEl.closest(this._attrSelector('list'));
                            if (elList !== itemList) return false;
                        }
                        // Check if element is inside a nested component
                        if (hasNestedComponents) {
                            const elComponent = el.closest(this._attrSelector('component'));
                            // If element's closest component is not itemEl itself, it's inside a nested component
                            if (elComponent && elComponent !== itemEl) {
                                // Smart boundary detection: only skip if component owns the binding property
                                const bindingProp = this._getAttr(el, 'bind') || this._getAttr(el, 'bind-html');
                                if (bindingProp) {
                                    // Check if it's a simple property (not an expression)
                                    const isSimpleProp = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(bindingProp);
                                    if (isSimpleProp) {
                                        // Look up component instance to check if it owns this property
                                        const componentId = elComponent.dataset.componentId;
                                        if (componentId) {
                                            const componentInstance = this.componentInstances.get(componentId);
                                            if (componentInstance && componentInstance.state) {
                                                // If component has this property, skip (component handles it)
                                                if (bindingProp in componentInstance.state) {
                                                    return false;
                                                }
                                                // Component doesn't have this property, include for list binding
                                                return true;
                                            }
                                        }
                                        // No component instance yet, include the binding for list
                                        return true;
                                    }
                                }
                                // Expression or other binding types - let component handle it
                                return false;
                            }
                        }
                        return true;
                    });
                } else {
                    allElements = Array.from(allElementsRaw);
                }
            }
        }

        // Process all elements
        for (let i = 0; i < allElements.length; i++) {
            const el = allElements[i];
            // Prefix-aware view of the seven binding attributes this loop reads.
            // `el.dataset.bind` sees the bare attribute only, so on a data-wf-*
            // page every branch below fell through and the row rendered empty
            // even though the selector above had matched the element.
            const dataset = {
                bindClass: this._getAttr(el, 'bind-class'),
                bindStyle: this._getAttr(el, 'bind-style'),
                bindAttr: this._getAttr(el, 'bind-attr'),
                bind: this._getAttr(el, 'bind'),
                bindHtml: this._getAttr(el, 'bind-html'),
                model: this._getAttr(el, 'model'),
                show: this._getAttr(el, 'show')
            };
            for (const type in dataset) {
                if (dataset[type] && this._ssrRowWaits(itemEl, dataset[type])) dataset[type] = null;
            }
            const tagName = el.tagName;
            const isInput = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT';

            if (dataset.bindClass) {
                this._processOptimizedClassBinding(el, item, dataset.bindClass, itemIndex, context);
            }

            if (dataset.bindStyle) {
                this._processStyleBinding(el, item, dataset.bindStyle, itemIndex, context);
            }

            if (dataset.bindAttr) {
                this._processAttrBinding(el, item, dataset.bindAttr, itemIndex, context);
            }

            if (dataset.bind) {
                this._executeFallbackBind(el, item, dataset.bind, isInput, listContext, itemIndex);
            }

            if (dataset.bindHtml) {
                this._executeFallbackBindHtml(el, item, dataset.bindHtml, listContext, itemIndex);
            }

            if (dataset.model) {
                this._executeFallbackModel(el, item, dataset.model);
            }

            if (dataset.show) {
                this._executeFallbackShow(el, item, dataset.show, listContext, itemIndex);
            }
        }

        return allElements;
    },
    /**
     * Execute single data-model in fallback mode
     * @private
     */
    _executeFallbackModel(el, item, modelPath) {
        const value = this._getValueFromItem(item, rowPath(nameRow(this, modelPath)));

        if (this._applyCustomElementAdapter(el, value)) {
            return;
        }

        applyModel(el, value, el.type);
    },
    /**
     * Execute single data-show in fallback mode
     * @private
     */
    _executeFallbackShow(el, item, showPath, listContext, itemIndex) {
        const scope = this._buildItemScope(listContext, itemIndex);

        // _resolveRawBinding handles negation and all path types (computed:, $store.path, expressions, etc.)
        const value = this._resolveRawBinding(showPath, item, scope);
        applyShow(el, value);
    },
};
