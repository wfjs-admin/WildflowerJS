/**
 * ListItemBinding - Item-level binding for list rendering
 *
 * Extracted from ListRenderer.js for code organization.
 * These methods handle binding data to individual list items,
 * including compiled and fallback binding paths, context creation,
 * and effect-based reactive item rendering.
 *
 * @module
 */

import { nameRow, rowPath } from '../core/ExpressionEvaluator.js';
import { listBoundElements } from '../core/DomMetadata.js';
import { getContextMethod } from '../state/ContextProxy.js';
import { __wf_str, __wf_txt } from '../core/wfUtils.js';
import { applyShow, applyClass, applyModel } from '../core/BindingWriters.js';
import { rowPathElement } from './TemplateSystem.js';

/**
 * V8 OPT: Reusable context object for _bindWithCompiledMetadata.
 * Avoids allocating a new 6-property object per item in tight loops.
 * Safe because ctx is only used synchronously within the function call.
 */
const _reusableBindCtx = {
    componentState: null,
    componentInstance: null,
    itemIndex: 0,
    listLength: 0,
    listContext: null,
    propsData: null,
    textPainted: false
};

/**
 * Whether a compiled binding reads the item field `key`. Asked only for a
 * template whose every read is a flat item field and that names no computed
 * (_computeReactiveGraphFastTouch), so its own path or identifiers answer it.
 */
export const bindingReads = (spec, key) => (spec.isExpression
    ? !!spec.expressionVars && spec.expressionVars.includes(key)
    : rowPath(spec.path) === key);

/**
 * Methods to be mixed into ListRendererMethods (and ultimately WildflowerJS.prototype)
 */
export const ListItemBindingMethods = {
    /**
     * The row's binding-element array, built on first need. A bulk-created
     * row of a plain text template carries none until something reads it
     * (a sink write, action dispatch, an applier, context creation): the
     * eager build was the largest framework-only cost of bulk create and most
     * rows are never touched afterwards. Order of preference: the rebind
     * cache (_cachedElementsArray, rebuilt after a data-render structure
     * change), the create-time array (_bindingElements), else build one from
     * the row's compiled metadata and stash it as _bindingElements. Null for
     * a row without compiled metadata (attribute-based rows never carried
     * one). Both expandos are nulled together on a structure change, so the
     * rebuild always reads the current DOM. Lives here (list-only) rather
     * than beside _buildElementsArrayFromMetadata so the list-free tiers do
     * not carry it.
     * @private
     */
    _rowElements(rowEl) {
        const cached = rowEl._cachedElementsArray || rowEl._bindingElements;
        if (cached) return cached;
        const md = rowEl._compiledMetadata;
        if (!md) return null;
        return (rowEl._bindingElements = this._buildElementsArrayFromMetadata(rowEl, md));
    },
    /**
     * One binding element of a row by compiled index, without building the
     * whole array when the row carries none: the cached array if present,
     * else the element reached by that index's compiled path. For a caller
     * that needs a single target (a direct-writer stamp at registration).
     * Null when the index has no path or the path does not resolve.
     * @private
     */
    _rowElementAt(rowEl, index) {
        const els = rowEl._cachedElementsArray || rowEl._bindingElements;
        if (els) return els[index] || null;
        const md = rowEl._compiledMetadata;
        const path = md && md.elementPaths ? md.elementPaths[index] : null;
        if (!path) return null;
        // By position when a data-render element may be out of the row.
        if (md.renders && md.renders.length > 0) return rowPathElement(rowEl, path);
        let current = rowEl;
        for (let p = 0; p < path.length; p++) {
            let next = current.firstElementChild;
            for (let k = path[p]; k > 0 && next; k--) next = next.nextElementSibling;
            if (!next) return null;
            current = next;
        }
        return current;
    },
    /**
     * Bind using compiled metadata (fast path)
     * @private
     */
    _bindWithCompiledMetadata(itemEl, item, compiledMetadata, listContext, itemIndex, context, key = null) {
        // Get or build cached elements array
        let allElementsArray = itemEl._cachedElementsArray;

        if (!allElementsArray) {
            allElementsArray = this._buildElementsArrayFromMetadata(itemEl, compiledMetadata);
            itemEl._cachedElementsArray = allElementsArray;
        }

        // PERF: Reuse context object; avoids per-item allocation in tight loops
        const componentInstance = listContext?.componentInstance;
        const ctx = _reusableBindCtx;
        ctx.componentState = componentInstance?.state || {};
        ctx.componentInstance = componentInstance;
        ctx.itemIndex = itemIndex;
        // The list's current length (kept on its context as the array is
        // read). context.data is not kept current for a list over a computed
        // or a store, so a field edit repainted `_last` / `_length` in the
        // edited row from the length at first render.
        const liveLength = listContext ? listContext._length : undefined;
        ctx.listLength = liveLength !== undefined ? liveLength : (listContext?.data?.length || 0);
        ctx.listContext = listContext;
        ctx.propsData = componentInstance?._propsData;
        // A field just written is shown as it is, undefined included.
        ctx.textPainted = key !== null || itemEl._textPainted === true;

        // Paint text/html/model/show via the applier program (S3): one engine
        // pass over the compiled record list. This is FILTER_ALL — every
        // text-family record is repainted (initial bind / same-key replace).
        // Decorative bindings (class/style/attr) are applied separately by the
        // _applyRowDecor evaluator pass, which every caller runs after this one;
        // render has its own conditional-context path. Both are skipped here.
        // The applier program is emitted for every list/slot template in a
        // __FEATURE_LISTS__ build, which is the only build where this method
        // runs, so the record is always present; guard defensively rather than
        // paint nothing if a future caller arrives without one.
        const program = compiledMetadata._appProgram;
        if (program) {
            this._runAppliersAll(allElementsArray, item, program, ctx, key);
        }

        return allElementsArray;
    },
    /**
     * Paint a row's text, html, model, and show bindings from the compiled
     * _appProgram record list: every one, or with a `key` only those that read
     * that item field. CLASS/STYLE/ATTR (owned by _applyRowDecor) and RENDER
     * (conditional-context path) are skipped here.
     * `spec` is the per-type binding object; each write path is the canonical
     * BindingWriters kernel so the DOM output is byte-identical with the
     * component path.
     * @private
     */
    _runAppliersAll(elements, item, program, ctx, key) {
        for (let i = 0; i < program.length; i++) {
            const rec = program[i];
            const kind = rec.kind;
            // Text-family only in the full pass; decor + render paint elsewhere.
            if (kind === 'CLASS' || kind === 'STYLE' || kind === 'ATTR' || kind === 'RENDER') continue;
            const el = elements[rec.elementIndex];
            if (!el) continue;
            const spec = rec.spec;
            if (key !== null && !bindingReads(spec, key)) continue;

            if (kind === 'TEXT') {
                let value;
                // Fast path for simple property bindings; fall back to full
                // resolution when item[path] is undefined (may be an implicit
                // computed named on the component, not the item). A field the
                // item lacks leaves what the element came with (a server's
                // text), and clears what an earlier paint put there.
                if (spec.isSimplePath) {
                    value = item[spec.path];
                    if (value === undefined) {
                        value = this._resolveCompiledBinding(spec, item, ctx);
                        if (value === undefined && !ctx.textPainted && !listBoundElements.has(el)) continue;
                    }
                } else {
                    value = this._resolveCompiledBinding(spec, item, ctx);
                    if (value === undefined && !spec.isExpression && !spec.isComputed &&
                        !spec.isListContextVar && !spec.isPropsPath && !spec.isLengthProperty &&
                        spec.path && item && typeof item === 'object' && !ctx.textPainted && !listBoundElements.has(el)) {
                        continue;
                    }
                }
                if (this._applyCustomElementAdapter(el, value)) {
                    listBoundElements.add(el);
                    continue;
                }
                const strValue = __wf_str(value);
                if (spec.isInput) {
                    // The one writer for a control's value (a select keeps
                    // what it was asked to show for when its options arrive).
                    applyModel(el, strValue);
                } else {
                    __wf_txt(el, strValue);
                }
                listBoundElements.add(el);
            } else if (kind === 'HTML') {
                const value = this._resolveCompiledBinding(spec, item, ctx);
                const htmlStr = value == null ? '' : value;
                el._wfHtmlValue = htmlStr;   // what the element shows (read by the position sweep)
                el.innerHTML = this._sanitizeOrPassHTML(htmlStr);
            } else if (kind === 'MODEL') {
                const from = ctx.listContext?.slot ? this._slotModelTarget(el, spec.path, item, ctx.componentInstance) : item;
                const value = this._getValueFromItem(from, spec.path);
                if (this._applyCustomElementAdapter(el, value)) continue;
                applyModel(el, value, spec.type);
            } else if (kind === 'SHOW') {
                const rawValue = this._resolveCompiledBinding(spec, item, ctx);
                const value = spec.negate ? !rawValue : Boolean(rawValue);
                applyShow(el, value);
            }
        }
    },
    /**
     * Applier-program execution engine — positional (FILTER_INDEX) variant (S3).
     * The structural-change counterpart run per row from the onComplete sweep:
     * repaints the TEXT/HTML/SHOW records whose value can move when list
     * positions shift. Which records those are is decided once per compiled
     * template by _positionReaders (the `_pos` flag on each record): a position
     * token (_index/_first/_last/_length), or an item-level computed that can
     * read the frame. Resolve + write go through the canonical engine path
     * (matching initial bind). RENDER is handled by _runRenderContextsIndexed;
     * CLASS/STYLE/ATTR by the row's evaluators (see the sweep).
     * @private
     */
    _runAppliersIndexed(elements, item, program, ctx, computed) {
        if (!program) return;
        for (let i = 0; i < program.length; i++) {
            const rec = program[i];
            // Whether the record reads position was worked out once for the
            // compiled template (_positionReaders): a token, bare or in an
            // expression, or an item-level computed that declares its index.
            // (TEXT used to match only a token inside an expression, so a
            // bare data-bind="_index" and a computed's text were never
            // repainted, and HTML was not in this pass at all.)
            if (rec._pos !== true) continue;
            const kind = rec.kind;
            const spec = rec.spec;
            const el = elements[rec.elementIndex];
            if (!el) continue;

            if (kind === 'HTML') {
                // Written only when the value moved: every writer of a row's
                // html records the value it wrote (_wfHtmlValue), so this
                // compares against what the element shows, whoever painted
                // it last, and an unchanged row keeps its DOM (and whatever
                // the user typed into it).
                const value = this._resolveCompiledBinding(spec, item, ctx);
                const htmlStr = value == null ? '' : value;
                if (el._wfHtmlValue !== htmlStr) {
                    el._wfHtmlValue = htmlStr;
                    el.innerHTML = this._sanitizeOrPassHTML(htmlStr);
                }
            } else if (kind === 'TEXT') {
                let value;
                if (spec.isSimplePath) {
                    value = item[spec.path];
                    if (value === undefined) {
                        value = this._resolveCompiledBinding(spec, item, ctx);
                        if (value === undefined && !listBoundElements.has(el)) continue;
                    }
                } else {
                    value = this._resolveCompiledBinding(spec, item, ctx);
                    if (value === undefined && !spec.isExpression && !spec.isComputed &&
                        !spec.isListContextVar && !spec.isPropsPath && !spec.isLengthProperty &&
                        spec.path && item && typeof item === 'object') {
                        continue;
                    }
                }
                if (this._applyCustomElementAdapter(el, value)) {
                    listBoundElements.add(el);
                    continue;
                }
                const strValue = __wf_str(value);
                if (spec.isInput) {
                    applyModel(el, strValue);
                } else {
                    __wf_txt(el, strValue);
                }
                listBoundElements.add(el);
            } else {
                const rawValue = this._resolveCompiledBinding(spec, item, ctx);
                applyShow(el, spec.negate ? !rawValue : Boolean(rawValue));
            }
        }
    },
    /**
     * Positional/computed re-eval of a row's data-render conditionals from the
     * onComplete sweep, for those that read the row's position. The row's stored render context toggles only on a real change,
     * unifying the two former render sweep bodies. Render targets the context
     * (insert/remove), not the elements array, so it stays out of the record loop.
     * @returns {boolean} whether one toggled
     * @private
     */
    _runRenderContextsIndexed(renderContexts, item, ctx, computed) {
        let changed = false;
        if (!renderContexts) return changed;
        for (let r = 0; r < renderContexts.length; r++) {
            const rc = renderContexts[r];
            if (!rc || !rc.context || !rc.binding) continue;
            const b = rc.binding;
            if (__FEATURE_SSR__ && rc.context._ownerItemEl?._ssrLate && this._ssrRowWaits(rc.context._ownerItemEl, b.path)) continue;
            // A position token, alone or in an expression, or a computed that
            // can read the position.
            if (!b.isListContextVar && !(computed && this._conditionalRefsComputed(b, computed))
                && !(b.isExpression && this._expressionUsesListContext(b.path))) continue;
            const raw = this._resolveCompiledBinding(b, item, ctx);
            const shouldRender = b.negate ? !raw : Boolean(raw);
            if (shouldRender !== rc.context.isRendered) {
                rc.context._updateConditionalElement(shouldRender);
                changed = true;
            }
        }
        return changed;
    },
    /**
     * Check if element is a custom element and apply its adapter.
     * Returns true if handled (caller should skip normal binding).
     * @private
     */
    _applyCustomElementAdapter(el, value) {
        let isCustomEl = el._isCustomEl;
        if (isCustomEl === undefined) {
            // Guard against non-Element nodes: a data-render placeholder is a
            // Comment, which has no tagName, so tagName.includes('-') TypeErrors
            // (it gets caught by the effect boundary and just logs noise, but it
            // still aborts the binding loop early).
            if (!el.tagName) return false;
            isCustomEl = el._isCustomEl = el.tagName.includes('-');
        }
        if (!isCustomEl) return false;

        customElements.upgrade(el);
        const adapter = this.getAdapter(el.tagName.toLowerCase(), el);
        if (adapter && el[adapter.prop] !== value) {
            el[adapter.prop] = value;
        }
        return true;
    },
    /**
     * Execute data-render bindings via stored conditional contexts
     * Unlike other execute* methods, this uses conditional contexts (not elementsArray)
     * because data-render elements may be removed from DOM (replaced by placeholders).
     * @param {Array} renderContexts - Array of {context, binding} pairs from itemEl._renderContexts
     * @param {Object} item - Current item proxy data
     * @param {Object} ctx - Resolution context (componentState, componentInstance, itemIndex, etc.)
     * @returns {boolean} True if any render condition changed (DOM was modified)
     * @private
     */
    _executeRenders(renderContexts, item, ctx) {
        let changed = false;
        for (let i = 0; i < renderContexts.length; i++) {
            const rc = renderContexts[i];
            if (!rc || !rc.context || !rc.binding) continue;
            // A server row's element stays while its condition's store is missing.
            if (__FEATURE_SSR__ && rc.context._ownerItemEl?._ssrLate && this._ssrRowWaits(rc.context._ownerItemEl, rc.binding.path)) continue;

            // Resolve value using consolidated helper (same as shows/bindings)
            const rawValue = this._resolveCompiledBinding(rc.binding, item, ctx);

            // Apply negate flag and convert to boolean
            const shouldRender = rc.binding.negate ? !rawValue : Boolean(rawValue);

            // Only update if condition actually changed
            if (shouldRender !== rc.context.isRendered) {
                rc.context._updateConditionalElement(shouldRender);
                changed = true;
            }
        }
        return changed;
    },
    /**
     * Build the per-item resolution scope shared by the fallback / root-element
     * binding executors. `ctx` is the list context (componentInstance, data, …).
     * @private
     */
    _buildItemScope(ctx, itemIndex) {
        const componentInstance = ctx?.componentInstance;
        return {
            componentState: componentInstance?.state || {},
            componentInstance,
            itemIndex,
            listLength: (ctx && ctx._length !== undefined) ? ctx._length : (ctx?.data?.length || 0),
            listContext: ctx,
            propsData: componentInstance?._propsData
        };
    },
    /**
     * Execute single data-bind in fallback mode
     * @private
     */
    _executeFallbackBind(el, item, bindPath, isInput, listContext, itemIndex) {
        const scope = this._buildItemScope(listContext, itemIndex);

        const value = this._resolveRawBinding(bindPath, item, scope);

        if (this._applyCustomElementAdapter(el, value)) {
            return;
        }

        if (isInput) {
            applyModel(el, value);
        } else {
            el.textContent = value == null ? '' : value;
        }
    },
    /**
     * Execute single data-bind-html in fallback mode
     * @private
     */
    _executeFallbackBindHtml(el, item, htmlPath, listContext, itemIndex) {
        const scope = this._buildItemScope(listContext, itemIndex);

        const value = this._resolveRawBinding(htmlPath, item, scope);
        const htmlStr = value == null ? '' : value;
        el._wfHtmlValue = htmlStr;
        el.innerHTML = this._sanitizeOrPassHTML(htmlStr);
    },
    // _executeFallbackModel / _executeFallbackShow (SSR only) live in ssr-list.js.
    /**
     * Bind model and show on root element itself
     * @private
     */
    _bindRootElementModelShow(itemEl, item, ds, itemIndex, context) {
        if (ds.model) {
            const value = this._getValueFromItem(item, rowPath(nameRow(this, ds.model)));
            if (itemEl.tagName === 'INPUT' || itemEl.tagName === 'TEXTAREA' || itemEl.tagName === 'SELECT') {
                applyModel(itemEl, value, itemEl.type);
            }
        }

        if (ds.show) {
            const scope = this._buildItemScope(context, itemIndex);

            const value = this._resolveRawBinding(ds.show, item, scope);
            applyShow(itemEl, value);
        }
    },
    /**
     * Toggle bound classes on an element while preserving other classes
     * Tracks previous bound classes to properly remove them when value changes
     * Supports multi-class strings like 'card active highlighted'
     * @param {HTMLElement} element - The element to update
     * @param {string} newClasses - The new class name(s) to add (empty string to remove all bound classes)
     * @private
     */
    _toggleBoundClass(element, newClasses) {
        // Canonical diff-tracking lives in the BindingWriters kernel. This path
        // always receives a string (callers stringify via _classResultToString),
        // but applyClass also accepts object/array forms used by other callers.
        applyClass(element, newClasses);
    },

    /**
     * Ensure contexts are created for a list item element
     * Called on-demand when contexts are needed (e.g., before event handling)
     * @param {HTMLElement} itemEl - The list item element
     */
    _ensureItemContexts(itemEl) {

        // Skip if contexts already created or no data available
        if (!itemEl._needsContexts || itemEl._itemData === null || itemEl._itemData === undefined) {
            return;
        }

        // Get stored metadata (_listIndex is the canonical row index, kept current
        // by onMove; _bindItemIndex was a redundant mirror, now retired).
        const itemIndex = itemEl._listIndex;
        // Built on first need for bulk-created rows of plain text templates.
        const allElements = this._rowElements(itemEl);

        // Get the list context
        const listContext = itemEl._rowList;
        const componentInstance = listContext?.componentInstance;

        if (!this._contextSystemInitialized || !this._contextRecords || !componentInstance) {
            // Can't create contexts without the registry or component instance
            return;
        }

        // PERF: Use listContext directly - it's already verified when stored on itemEl._rowList
        // in mapArray's onCreate callback
        let verifiedListContext = listContext;

        // Metadata-based context creation for stripped templates.
        // If compiled metadata is available, use it instead of reading
        // attributes; this enables attribute stripping on the
        // innerHTML-path templates.
        const compiledMetadata = itemEl._compiledMetadata;
        if (compiledMetadata && allElements) {
            this._ensureItemContextsFromMetadata(itemEl, allElements, compiledMetadata, verifiedListContext, componentInstance, itemIndex);
            return;
        }

        // ============================================================
        // FALLBACK: Attribute-based context creation (for cloneNode path)
        // ============================================================

        const createdContexts = new Map(); // element -> its action context

        // PERF: Filter out undefined/null elements that may exist in sparse arrays
        const actionElements = Array.from(allElements).filter(el =>
            el != null && this._hasAttr(el, 'action')
        );

        for (let j = 0; j < actionElements.length; j++) {
            const actionEl = actionElements[j];
            const actionAttr = this._getAttr(actionEl, 'action');
            if (!actionAttr) continue;

            // Check if this action element is in a nested list
            const listSel = this._attrSelector('list');
            const nestedListParent = actionEl.closest(listSel);
            if (nestedListParent && nestedListParent !== itemEl.closest(listSel)) {
                // Skip actions that belong to a nested list
                continue;
            }

            // Check if this action element is inside a nested component
            // If so, let that component handle its own actions
            const closestComponent = actionEl.closest(this._attrSelector('component'));
            if (closestComponent && closestComponent !== componentInstance.element) {
                // Skip actions that belong to a nested component
                continue;
            }

            // data-event-outside on row-template action elements: register
            // the document-level outside-click handler and skip the regular
            // per-event action context. See _ensureItemContextsFromMetadata
            // for the rationale; same path, different template-compilation
            // mode (this one runs for templates that don't get the innerHTML
            // fast path).
            if (this._hasAttr(actionEl, 'event-outside')) {
                const outsideDefs = this._parseActions(actionAttr);
                const rowCtx = {
                    item: itemEl._itemData,
                    index: itemIndex,
                    listContext: verifiedListContext
                };
                for (const def of outsideDefs) {
                    if (!def.methodName) continue;
                    if (!getContextMethod(componentInstance.context, def.methodName)) continue;
                    this._setupOutsideClickHandler(actionEl, componentInstance, def.methodName, rowCtx);
                }
                continue;
            }

            // Parse actions
            const actionDefs = this._parseActions(actionAttr);

            // Create context for each action
            for (let k = 0; k < actionDefs.length; k++) {
                const {methodName, eventType, args: actionArgs} = actionDefs[k];

                // Skip invalid methods
                if (!methodName || !getContextMethod(componentInstance.context, methodName)) {
                    continue;
                }

                // Check if element already has an action record - if so, don't overwrite it
                if (actionEl._actionContext) {
                    continue;
                }

                // Create action context
                createdContexts.set(actionEl, this._contextRecords.createActionContext(
                    methodName, componentInstance, actionEl, eventType, actionArgs, verifiedListContext, itemIndex));
            }
        }

        // PERF: Verification loop removed - parent and _parentIndex are already
        // set correctly during context creation. Parent is passed to createContext() and
        // set at construction time. _parentIndex is set immediately after each creation.
        // This loop was doing redundant verification on fresh items.

        // Mark as initialized
        itemEl._needsContexts = false;


        // Return the created contexts (helpful for testing)
        return createdContexts;
    },
    /**
     * Create contexts using compiled metadata (optimized path)
     * This enables attribute stripping from innerHTML-path templates
     * @param {HTMLElement} itemEl - The list item element
     * @param {Array} allElements - Array of binding elements
     * @param {Object} compiledMetadata - Pre-compiled template metadata
     * @param {Object} verifiedListContext - Verified list context from registry
     * @param {Object} componentInstance - Component instance
     * @param {number} itemIndex - Item index in list
     * @private
     */
    _ensureItemContextsFromMetadata(itemEl, allElements, compiledMetadata, verifiedListContext, componentInstance, itemIndex) {
        const createdContexts = new Map();

        // Per-row data-bind binding contexts are not created: the per-item effect
        // (_executeBindings) paints list-item text/value straight from the row
        // item proxy, so the binding context was created and never read.

        // --- Create action contexts from metadata ---
        if (compiledMetadata.actions) {
            for (const action of compiledMetadata.actions) {
                const actionEl = allElements[action.index];
                if (!actionEl) continue;

                // PERF: Use pre-computed flags instead of costly .closest() DOM traversal
                // These flags are computed once at template compile time, not per item
                if (action.isInNestedList) {
                    continue; // Skip - belongs to nested list
                }
                if (action.isInNestedComponent) {
                    continue; // Skip - belongs to nested component
                }

                // data-event-outside: register the document-level outside-click
                // handler instead of a per-event action context. Mirrors the
                // non-list path in EventSystem._bindComponentActions, which
                // calls _setupOutsideClickHandler and returns early without
                // adding a regular event listener. Direct clicks on the
                // element must NOT fire the handler (popovers stay open when
                // their own trigger is clicked), so we deliberately skip
                // action-context creation. EventSystem._setupOutsideClickHandler's
                // registry is idempotent; repeat registrations of the same
                // (element, methodName) pair collapse onto a single entry.
                if (action.hasEventOutside) {
                    const outsideDefs = this._parseActions(action.actionName);
                    const rowCtx = {
                        item: itemEl._itemData,
                        index: itemIndex,
                        listContext: verifiedListContext
                    };
                    for (const def of outsideDefs) {
                        if (!def.methodName) continue;
                        if (!getContextMethod(componentInstance.context, def.methodName)) continue;
                        this._setupOutsideClickHandler(actionEl, componentInstance, def.methodName, rowCtx);
                    }
                    continue;
                }

                // Parse actions (handle multiple actions like "click:save blur:validate").
                // The action string is fixed per compiled template, so the parse is
                // cached on the metadata action: this runs on a row's first
                // interaction (a click on a fresh row), and callers only read the defs.
                const actionDefs = action._parsedDefs || (action._parsedDefs = this._parseActions(action.actionName));

                for (const { methodName, eventType, args: actionArgs } of actionDefs) {
                    if (!methodName || !getContextMethod(componentInstance.context, methodName)) {
                        continue;
                    }

                    // contextsByElement is single-valued per element; if an
                    // action context already exists for this element, an
                    // additional createActionContext call would overwrite
                    // it. Instead, store the extra (eventType → handler)
                    // pair on the existing context's data.eventHandlers
                    // map so the dispatcher can route by event type at
                    // fire time. Without this, a list-row element with
                    // multiple actions (e.g. `data-action="click:open
                    // mouseenter:hover"`) would only wire up the first one.
                    const existing = actionEl._actionContext;
                    if (existing) {
                        if (!existing.data.eventHandlers) {
                            existing.data.eventHandlers = new Map();
                            // Seed the map with the primary handler so
                            // dispatcher lookups for ANY declared event
                            // type land in one place.
                            existing.data.eventHandlers.set(existing.data.event, {
                                methodName: existing.path,
                                args: existing.data.actionArgs || []
                            });
                        }
                        existing.data.eventHandlers.set(eventType, {
                            methodName: methodName,
                            args: actionArgs || []
                        });
                        continue;
                    }

                    // PERF: Pass itemIndex to skip .closest() DOM query inside createActionContext
                    const actionContext = this._contextRecords.createActionContext(
                        methodName, componentInstance, actionEl, eventType, actionArgs, verifiedListContext, itemIndex);
                    // The compiled action this record is for (its options
                    // are shared by every row; EventSystem._actionOptions)
                    actionContext.data.meta = action;
                    createdContexts.set(actionEl, actionContext);
                }
            }
        }

        // Note: innerHTML path excludes templates with models, shows, renders, etc.
        // So we don't need to handle those here - they use the attribute-based fallback

        // Mark as initialized
        itemEl._needsContexts = false;

        return createdContexts;
    },
};
