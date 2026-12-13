/**
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * SSR MANAGER - Server-Side Rendering Protection System
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 * Protects server-rendered HTML from framework interference while enabling seamless
 * hydration to full interactivity. Core philosophy: "Server content is perfect -
 * don't recreate it, just protect and enhance it."
 *
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * ARCHITECTURE OVERVIEW
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 *   Server-Rendered HTML                    Framework Initialization
 *         │                                         │
 *         ▼                                         ▼
 *   ┌─────────────┐                         ┌─────────────────┐
 *   │ data-ssr=   │────scan for SSR────────▶│  SSRManager     │
 *   │ "true"      │     elements            │  prepareElement │
 *   └─────────────┘                         └────────┬────────┘
 *         │                                          │
 *         │ DOM preserved                            │ Set PROTECTED phase
 *         ▼                                          ▼
 *   ┌─────────────────────────────────────────────────────────┐
 *   │                    PROTECTED PHASE                       │
 *   │  • Server HTML preserved (no clearing/re-rendering)     │
 *   │  • State parsed from DOM content                         │
 *   │  • Lists protected from framework clearing               │
 *   │  • Empty binding updates blocked                         │
 *   └────────────────────────┬────────────────────────────────┘
 *                            │ Component init complete
 *                            ▼
 *   ┌─────────────────────────────────────────────────────────┐
 *   │                   ACTIVATED PHASE                        │
 *   │  • Event handlers bound (actions work)                   │
 *   │  • State updates now allowed                             │
 *   │  • Framework can manage future changes                   │
 *   └────────────────────────┬────────────────────────────────┘
 *                            │ Full integration
 *                            ▼
 *   ┌─────────────────────────────────────────────────────────┐
 *   │                   COMPLETE PHASE                         │
 *   │  • Exact equivalence to client-rendered components      │
 *   │  • All list operations work normally                     │
 *   │  • Full reactive updates enabled                         │
 *   └─────────────────────────────────────────────────────────┘
 *
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * KEY CONCEPTS
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 * PHASE LIFECYCLE:
 * ────────────────
 * 1. UNINITIALIZED - Element not yet processed
 * 2. PROTECTED     - Server HTML preserved, state being parsed
 * 3. ACTIVATED     - Bindings work, awaiting full integration
 * 4. COMPLETE      - Fully equivalent to client-rendered component
 *
 * STATE PARSING:
 * ──────────────
 * SSR content carries state information in the DOM:
 * - data-bind elements: Text content → state values
 * - data-type attributes: "number", "boolean", "json" for type coercion
 * - data-list elements: Child items → array state
 *
 * PROTECTION HOOKS:
 * ────────────────
 * Content protection hook prevents framework from clearing server content:
 * - Blocks empty/undefined values during PROTECTED phase
 * - Protects SSR-adopted list items until framework re-renders
 *
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * USAGE EXAMPLES
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 * @example Server-rendered component (PHP/Node/etc):
 * ```html
 * <div data-component="user-profile" data-ssr="true">
 *     <h1 data-bind="name">John Doe</h1>
 *     <span data-bind="email">john@example.com</span>
 *     <span data-bind="age" data-type="number">30</span>
 *     <ul data-list="posts">
 *         <template><li data-bind="title"></li></template>
 *         <!-- Server-rendered items -->
 *         <li data-bind="title">My First Post</li>
 *         <li data-bind="title">Another Post</li>
 *     </ul>
 * </div>
 * ```
 *
 * @example Framework automatically:
 * 1. Detects data-ssr="true" during component scan
 * 2. Protects existing DOM content
 * 3. Parses state: { name: "John Doe", email: "john@example.com", age: 30,
 *                    posts: [{title: "My First Post"}, {title: "Another Post"}] }
 * 4. Binds event handlers for interactivity
 * 5. Enables full reactive updates
 *
 * @module SSRManager
 * @requires wildflowerJS.js - Main framework for component integration
 * @requires wfUtils.js - PathResolver for nested value setting
 */

/**
 * SSRPhase - Lifecycle phases for SSR elements
 *
 * Elements transition through these phases:
 * UNINITIALIZED → PROTECTED → ACTIVATED → COMPLETE
 *
 * @enum {string}
 */
export const SSRPhase = {
    /** Element not yet processed by SSR manager */
    UNINITIALIZED: 'uninitialized',
    /** Element protected from framework operations, content preserved */
    PROTECTED: 'protected',
    /** Element activated for dynamic updates, framework can manage it */
    ACTIVATED: 'activated',
    /** SSR processing complete, element fully managed by framework */
    COMPLETE: 'complete'
};

/**
 * SSRManager - Server-Side Rendering Protection Manager
 *
 * Protects server-rendered HTML from framework interference while providing
 * minimal integration for interactivity. Follows the philosophy:
 * "Server content is perfect - don't recreate it, just protect and enhance it"
 *
 * Uses _ssrPhase property with SSRPhase enum values for lifecycle tracking.
 * Uses _ssrAdopted as a separate marker for "was this element SSR processed".
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * INTERNAL STATE TRACKING
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Element Properties (set on DOM elements):
 * - _ssrPhase     : Current SSRPhase value (UNINITIALIZED → COMPLETE)
 * - _ssrAdopted   : Boolean flag indicating element was SSR-processed
 * - _ssrAllowActions : Boolean to enable action binding during protection
 * - _initialRenderDone : Prevents framework from re-clearing SSR lists
 * - _frameworkRendered : Marks when framework has re-rendered an item
 * - _lastDataFingerprint : For detecting state changes in activated lists
 * - _previousData : Enables fast removal optimizations for lists
 *
 * Manager Properties:
 * - protectedElements : Set<Element> - All SSR elements being protected
 * - ssrComponents     : Map<Element, SSRData> - Component-specific SSR data
 * - protectedLists    : Set<Element> - Lists that should skip clearing
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * INTEGRATION POINTS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Framework calls SSRManager at these points:
 * 1. Component scanning  → prepareElement() - Protect SSR element
 * 2. Definition setup    → enhanceDefinition() - Merge parsed state
 * 3. Init complete       → completeIntegration() - Setup event handlers
 * 4. Framework ready     → activateAllComponents() - Full activation
 *
 * SSRManager checks framework at these points:
 * 1. List clearing       → _initialRenderDone flag prevents re-clearing SSR lists
 * 2. Binding updates     → shouldSkipBindingUpdate() - Protect SSR content
 * 3. Content updates     → Content protection hook - Block empty values
 *
 * @class SSRManager
 */

import { ssrAdoptedElements, ssrAllowActionsElements, boundActionsCache } from '../core/DomMetadata.js';
import { pathResolver, mergeData } from '../core/wfUtils.js';

const isPlainObject = (v) => {
    const p = v !== null && typeof v === 'object' && Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
};

/**
 * `{ ...base, ...over }`, one level at a time: where both sides hold a plain
 * object, the result merges the two, so a nested object keeps the fields
 * `over` does not carry. Arrays and every other value are replaced. Returns
 * new objects and never writes into `base`, which a definition's instances
 * share. An own `__proto__` key in `over` is skipped, as mergeData skips it.
 */
function mergeNested(base, over) {
    const out = { ...base };
    for (const k of Object.keys(over)) {
        if (k === '__proto__') continue;
        out[k] = isPlainObject(out[k]) && isPlainObject(over[k]) ? mergeNested(out[k], over[k]) : over[k];
    }
    return out;
}

export class SSRManager {
    constructor(wildflower) {
        this.wildflower = wildflower;

        /**
         * Prefix-aware attribute access, delegated to the core.
         *
         * SSR reads the page's markup the same way scanning does, so it has
         * to honor `data-wf-*` and exclusive mode identically. These delegate
         * rather than hand-rolling `dataset.x || dataset.wfX`, which is how
         * this file drifted: a few selectors matched both prefixes while the
         * reads beside them matched one, so a prefixed page adopted nothing
         * and the bindings then overwrote the server's own HTML with empty
         * declared state.
         */
        this._sel = (baseName, value) => wildflower._attrSelector(baseName, value);
        this._attr = (el, baseName) => wildflower._getAttr(el, baseName);

        // Protection tracking
        this.protectedElements = new Set();     // elements protected from framework ops
        this.ssrComponents = new Map();         // component -> SSR data
        this.protectedLists = new Set();        // list elements to skip clearing

        // Configuration
        this.config = {
            preserveComments: false,
            strictMode: false,
            logLevel: 'warn',
            enabled: true
        };

        // Statistics for debugging
        this.stats = {
            elementsProtected: 0,
            listsProtected: 0,
            componentsProcessed: 0
        };

        // Register hook to protect binding content during SSR initialization
        this._registerContentProtectionHook();

        __DEV__ && this._log('SSRManager initialized (protection mode)');
    }

    // =========================================================================
    // Phase Helper Methods
    // =========================================================================

    /**
     * Get the current SSR phase for an element
     * @param {HTMLElement} element - Element to check
     * @returns {string} Current SSRPhase value
     */
    getPhase(element) {
        if (!element) return SSRPhase.UNINITIALIZED;
        return element._ssrPhase || SSRPhase.UNINITIALIZED;
    }

    /**
     * Check if element is in PROTECTED phase
     * @param {HTMLElement} element - Element to check
     * @returns {boolean}
     */
    isProtected(element) {
        return element && element._ssrPhase === SSRPhase.PROTECTED;
    }

    /**
     * Check if element has been activated (ACTIVATED or COMPLETE phase)
     * @param {HTMLElement} element - Element to check
     * @returns {boolean}
     */
    isActivated(element) {
        if (!element) return false;
        return element._ssrPhase === SSRPhase.ACTIVATED || element._ssrPhase === SSRPhase.COMPLETE;
    }

    /**
     * Check if element has completed SSR processing
     * @param {HTMLElement} element - Element to check
     * @returns {boolean}
     */
    isComplete(element) {
        return element && element._ssrPhase === SSRPhase.COMPLETE;
    }

    /**
     * Register a hook to prevent CLEARING binding updates during SSR
     * Blocks empty/undefined values that would clear server-rendered content
     */
    _registerContentProtectionHook() {
        this.wildflower.addBeforeContentUpdateHook((element, newValue) => {
            // Find the closest SSR component ancestor
            const ssrComponent = element.closest(this._sel('ssr', 'true'));

            // Protect during PROTECTED phase (before activation)
            if (ssrComponent && ssrComponent._ssrPhase === SSRPhase.PROTECTED) {
                // Block empty/undefined values that would clear server content
                if (newValue === '' || newValue === undefined || newValue === null) {
                    return true; // Prevent clearing update
                }
            }

            // ALSO protect SSR-adopted list items even after activation
            // Until they've been properly re-rendered by the framework
            let listItem = element.parentElement;
            while (listItem && listItem !== ssrComponent) {
                if (ssrAdoptedElements.has(listItem) && !listItem._frameworkRendered) {
                    // Block empty values that would clear SSR content
                    if (newValue === '' || newValue === undefined || newValue === null) {
                        return true; // Prevent clearing update
                    }
                    break;
                }
                listItem = listItem.parentElement;
            }

            return false; // Allow the update
        });
    }

    /**
     * Check if SSR processing is enabled and element should be processed
     */
    isSSRElement(element) {
        const isSSR = this.config.enabled &&
            element &&
            element.hasAttribute &&
            this._attr(element, 'ssr') === 'true';

        return isSSR;
    }

    /**
     * Protect an SSR element from framework operations - called during component scanning
     * Sets element to PROTECTED phase
     */
    prepareElement(element) {
        if (!this.isSSRElement(element)) return false;

        // Idempotent: skip if already prepared (page-load scan may prepare before
        // the component definition is registered, then late-registration calls again)
        if (element._ssrPhase) return true;

        __DEV__ && this._log('Protecting SSR element:', element);
        this.stats.elementsProtected++;

        // Set phase to PROTECTED
        element._ssrPhase = SSRPhase.PROTECTED;
        ssrAdoptedElements.add(element);
        this.protectedElements.add(element);

        // Parse state from server-rendered content. Rows of lists nested in a
        // row over a dotted path wait in `deferred` until the definition is
        // known (enhanceDefinition): such a list may read the component.
        const deferred = [];
        const parsedState = this._parseSSRState(element, deferred);

        // Protect all lists within this component
        this._protectListsInComponent(element);

        // Store SSR data including parsed state for framework integration
        this.ssrComponents.set(element, {
            phase: SSRPhase.PROTECTED,
            parsedState: parsedState,
            deferred,
            timestamp: Date.now()
        });

        // Activation is handled by the caller:
        // - Page-load path: activateAllComponents() after all components initialized
        // - Late-registration path: activateComponent() after component setup

        return true;
    }

    /**
     * Protect lists within SSR component from clearing
     * Sets lists to PROTECTED phase
     */
    _protectListsInComponent(element) {
        // [data-query] elements transform into data-list during component
        // init (after this protection pass), so they must be protected by
        // their own attribute here for the SSR handoff to hold.
        const listElements = element.querySelectorAll(this._sel('list') + ',' + this._sel('query'));
        listElements.forEach(listEl => {
            listEl._ssrPhase = SSRPhase.PROTECTED;
            ssrAdoptedElements.add(listEl);
            this.protectedLists.add(listEl);
            this.stats.listsProtected++;
            __DEV__ && this._log('Protected SSR list:', this._attr(listEl, 'list'));
        });
    }

    /**
     * Enhanced definition for SSR components (minimal changes)
     */
    enhanceDefinition(element, originalDefinition) {
        if (!this.isSSRElement(element)) return originalDefinition;

        __DEV__ && this._log('Enhancing definition for SSR component (protection mode):', originalDefinition.name || 'unnamed');

        // Get parsed state from SSR data
        const ssrData = this.ssrComponents.get(element);
        const parsedState = { ...(ssrData ? ssrData.parsedState : {}) };

        // A binding that names a computed (bare: the computed: prefix is
        // optional) shows a derived value, which is not state. The parse runs
        // before the definition is known, so it is dropped here, unless state
        // declares the same name.
        const computedDefs = originalDefinition.computed;
        if (computedDefs) {
            const declared = originalDefinition.state || {};
            for (const key of Object.keys(parsedState)) {
                if (key in computedDefs && !(key in declared)) delete parsedState[key];
            }
        }

        // A list nested in a row over a dotted path reads the component (or
        // a $ source) when the AUTHORED definition declares the path's head;
        // the client applies the same test (_rowListReadsComponent), and
        // parsed state never counts. An undotted name the definition declares
        // as a computed reads that computed when the row has no such field
        // (_rowListValue), so its server rows are not a field either. Only
        // the other lists' server rows are fields of their row item.
        if (ssrData && ssrData.deferred) {
            for (const d of ssrData.deferred) {
                if (d.rowsOf) { this._dropComputedFields(d, originalDefinition); continue; }
                if (!d.path.includes('$') && !this.wildflower._declaresListHead(originalDefinition, d.path) &&
                    !this._rowListIsComputed(originalDefinition, d.path)) {
                    pathResolver.set(d.item, d.path, d.rows);
                }
            }
        }

        // The page's values override the declared ones; a nested object keeps
        // the declared fields the page does not show.
        const enhanced = {
            ...originalDefinition,
            state: mergeNested(originalDefinition.state || {}, parsedState),
            _ssrPhase: this.getPhase(element),
            _ssrElement: element
        };

        return enhanced;
    }

    /**
     * Create protection context instead of normal context
     */
    createSSRContext(type, id, data) {
        __DEV__ && this._log(`Creating SSR protection context: ${type}/${id}`);

        const protectionContext = new SSRProtectionContext(type, id, data);

        return protectionContext;
    }



    /**
     * Check if binding update should be skipped for element
     * Only protect during PROTECTED phase, then hand off to framework
     */
    shouldSkipBindingUpdate(element) {
        const ssrComponent = element.closest(this._sel('ssr', 'true'));
        if (!ssrComponent) return false;

        // Check if this element is inside an SSR list in PROTECTED phase
        const ssrList = element.closest(this._sel('list'));
        if (ssrList && ssrList._ssrPhase === SSRPhase.PROTECTED) {
            return true; // Protect during PROTECTED phase only
        }

        // Also check protectedLists Set for backward compatibility
        if (ssrList && this.protectedLists.has(ssrList)) {
            return true;
        }

        // Only skip during PROTECTED phase
        return ssrComponent._ssrPhase === SSRPhase.PROTECTED;
    }

    /**
     * Complete minimal integration for SSR component
     */
    completeIntegration(instance) {
        // Check if this is an SSR component
        if (!instance.definition._ssrPhase || instance.definition._ssrPhase === SSRPhase.UNINITIALIZED) {
            return;
        }

        __DEV__ && this._log('Completing minimal SSR integration for:', instance.id);
        this.stats.componentsProcessed++;

        // Minimal integration - just ensure event handlers work
        this._setupEventIntegration(instance);

        __DEV__ && this._log('SSR integration completed for:', instance.id);
    }

    /**
     * Activate SSR component for full dynamic functionality - EXACT equivalence to dynamic components
     * Called after initial component setup is complete
     * Transitions element to ACTIVATED phase
     */
    activateComponent(element) {
        if (!this.isSSRElement(element)) return false;

        __DEV__ && this._log('Activating SSR component for exact functional equivalence:', element);

        // Transition to ACTIVATED phase
        element._ssrPhase = SSRPhase.ACTIVATED;

        // Activate all lists within this component for full list operations
        this._activateListsInComponent(element);

        // Clean up references; component is now fully activated
        this.protectedElements.delete(element);
        this.ssrComponents.delete(element);

        __DEV__ && this._log('SSR component now has exact equivalence to dynamic component:', element);
        return true;
    }

    /**
     * Activate lists within SSR component for full equivalence to dynamic lists
     * This is where SSR hands off to the framework permanently
     * Transitions lists to COMPLETE phase
     */
    _activateListsInComponent(element) {
        const listElements = element.querySelectorAll(this._sel('list') + ',' + this._sel('query'));
        listElements.forEach(listEl => {
            if (listEl._ssrPhase === SSRPhase.PROTECTED) {

                // Framework init mounts lists before it schedules activation, so
                // adopted rows are hydrated (row metadata, per-row bindings,
                // nested component props) by the time the list is handed off.
                // A late-registered component races two timers instead, and
                // activation can win: the list would then be marked rendered
                // without ever being hydrated. Mount it now, in that same
                // order, if the first render pass has not reached it yet.
                if (!listEl._initialRenderDone && this.wildflower._mountLists) {
                    const entry = (this.wildflower.domElements?.lists || []).find(l => l.element === listEl);
                    if (entry) this.wildflower._mountLists([entry]);
                }

                // Mark as already rendered so framework won't re-render
                listEl._initialRenderDone = true;

                // Set initial fingerprint based on current SSR content to detect future changes
                const listName = this._attr(listEl, 'list');
                const componentElement = listEl.closest(this._sel('component'));
                if (componentElement) {
                    const instance = this.wildflower.componentInstances.get(componentElement.dataset.componentId);
                    let data = null;
                    if (instance && instance.state && instance.state[listName]) {
                        data = instance.state[listName];
                    } else if (listName) {
                        // Query-fed list: data-query transformed this element
                        // to data-list="$name.rows"; the seed rows live in
                        // the query's backing store, not component state.
                        const dollar = /^\$([A-Za-z_][\w-]*)\.rows$/.exec(listName);
                        if (dollar && this.wildflower.getStore) {
                            const qs = this.wildflower.getStore(dollar[1]);
                            if (qs && Array.isArray(qs.rows)) data = qs.rows;
                        }
                    }
                    if (data) {
                        // Calculate initial fingerprint for SSR data. _getDataFingerprint
                        // is list-only (ssr-list.js) — absent when the list feature isn't
                        // built in (e.g. SSR + data-query with no data-list on the page).
                        if (this.wildflower._getDataFingerprint) {
                            listEl._lastDataFingerprint = this.wildflower._getDataFingerprint(data);
                        }
                        // Set previous data to enable fast removal optimizations
                        listEl._previousData = [...data];
                    }
                }

                // Transition to COMPLETE phase - framework now manages this list
                listEl._ssrPhase = SSRPhase.COMPLETE;
                this.protectedLists.delete(listEl);

                // The state has already been parsed and injected into the component
                // The _initialRenderDone flag prevents framework from clearing/re-rendering
                // But framework will handle all future operations normally
            }
        });

        // Lists whose state no longer matched their server rows when they
        // hydrated are taken over now that every list here is COMPLETE.
        if (this.wildflower._ssrTakeOverPending) this.wildflower._ssrTakeOverPending(listElements);
    }

    /**
     * Activate all SSR components for exact functional equivalence
     * Called after framework initialization is complete
     */
    activateAllComponents() {
        let activatedCount = 0;

        // Snapshot protected elements before activation; activateComponent() removes
        // each element from this.protectedElements as part of its cleanup, so by the
        // time the post-activation steps run, the live set would be empty.
        // An element no component has mounted yet stays protected: its
        // definition registers later (a later script, or the inline one on a
        // slow device), and activating it now would drop the server state that
        // registration adopts. The late-registration path activates it.
        const elementsToActivate = Array.from(this.protectedElements).filter(el => el.dataset.componentId);

        // Nothing to activate on a page without data-ssr components: return
        // quietly. (Before 1.5.1 every dev page load logged two activation
        // lines here even when the page had no SSR markup at all.)
        if (elementsToActivate.length === 0) return 0;

        __DEV__ && this._log('Activating all SSR components for full functionality...');

        // Activate all currently protected components
        elementsToActivate.forEach(element => {
            if (this.activateComponent(element)) {
                activatedCount++;
            }
        });

        // CRITICAL: Add data-index attributes to SSR list items AFTER activation
        // This prevents triggering reactivity during framework initialization
        this._addDataIndexToSSRLists(elementsToActivate);

        // CRITICAL: Re-bind action contexts now that data-index attributes exist
        this._rebindSSRActionContexts(elementsToActivate);

        __DEV__ && this._log(`Activated ${activatedCount} SSR components - now have exact equivalence to dynamic components`);
        return activatedCount;
    }

    /**
     * Add data-index attributes to SSR list items after activation
     * This is done as a final step to avoid triggering reactivity during init
     */
    _addDataIndexToSSRLists(elements = this.protectedElements) {
        elements.forEach(element => {
            const listElements = element.querySelectorAll(this._sel('list'));

            listElements.forEach(listEl => {
                // Process lists that have been adopted
                if (ssrAdoptedElements.has(listEl)) {
                    // Find all list items (excluding templates)
                    const template = listEl.querySelector('template');
                    const itemElements = Array.from(listEl.children).filter(child =>
                        child !== template && child.tagName !== 'TEMPLATE'
                    );

                    itemElements.forEach((itemEl, index) => {
                        if (!itemEl.hasAttribute('data-index')) {
                            itemEl.setAttribute('data-index', index.toString());
                        }
                    });
                }
            });
        });
    }

    /**
     * Clear action contexts for component before re-binding
     */
    _clearActionContextsForComponent(instance) {
        const actionElements = instance.element.querySelectorAll(this._sel('action'));

        actionElements.forEach(el => {
            // Action records are element-local (el._actionContext), not registered.
            if (el._actionContext) {
                // CRITICAL: Remove event handlers before clearing the record
                const actionName = this._attr(el, 'action');
                const eventHandlersToRemove = [];

                // Find matching event handlers in the framework's eventHandlers Map
                // Key format: "action-{instanceId}-{methodName}-{eventType}-{timestamp}"
                this.wildflower.eventHandlers.forEach((handler, key) => {
                    if (key.includes(instance.id) && key.includes(actionName)) {
                        // Extract event type from key (4th segment)
                        const parts = key.split('-');
                        const eventType = parts.length >= 4 ? parts[parts.length - 2] : 'click';
                        eventHandlersToRemove.push({ key, handler, element: el, eventType });
                    }
                });

                // Remove the event listeners and handler references
                eventHandlersToRemove.forEach(({ key, handler, element, eventType }) => {
                    const fn = typeof handler === 'function' ? handler : handler?.handler;
                    if (fn) element.removeEventListener(eventType, fn);
                    this.wildflower.eventHandlers.delete(key);
                });

                // CRITICAL: Clear bound actions so re-binding can add new handlers
                const elBoundActions = boundActionsCache.get(el);
                if (elBoundActions) {
                    elBoundActions.clear();
                }

                // Drop the element-local action record so re-binding recreates it
                el._actionContext = null;
            }
        });
    }

    /**
     * Re-bind action contexts for SSR list items after data-index attributes are added
     * This ensures list action contexts have proper index information
     */
    _rebindSSRActionContexts(elements = this.protectedElements) {
        elements.forEach(element => {
            // Find component instance for this element
            const componentId = element.dataset.componentId;

            if (componentId && this.wildflower.componentInstances) {
                const instance = this.wildflower.componentInstances.get(componentId);
                if (instance) {
                    // CRITICAL: Clear existing action contexts before re-binding
                    this._clearActionContextsForComponent(instance);

                    // Re-bind component actions now that data-index attributes exist
                    this.wildflower._bindComponentActions(instance);
                }
            }
        });
    }

    /**
     * Parse state from SSR DOM content
     */
    _parseSSRState(element, deferred = []) {
        const state = {};

        // First, parse lists (they need special handling)
        this._parseListsIntoState(element, state, deferred);

        // Then parse individual bindings that are NOT inside lists
        const bindElements = element.querySelectorAll(this._sel('bind') + ',' + this._sel('model'));

        bindElements.forEach(el => {
            const path = this._attr(el, 'bind') || this._attr(el, 'model');

            // Skip computed properties (they're calculated, not stored)
            if (path.startsWith('computed:')) {
                return;
            }

            // Skip if this element is inside a list (already parsed)
            if (el.closest(this._sel('list'))) {
                return;
            }

            // Skip bindings that belong to something else: a data-query's rows
            // (the query adopts them), a data-pool's rows (the pool's), and a
            // nested component's markup (that component's own state).
            if (el.closest(this._sel('query')) || el.closest(this._sel('pool'))) {
                return;
            }
            // A binding on a nested component's own root reads the component
            // around it (_rootOwnerElement), so it is this one's when that is us.
            const owner = el.closest(this._sel('component'));
            if (owner && owner !== element
                && !(owner === el && this.wildflower._rootOwnerElement(el) === element)) {
                return;
            }

            // Parse value based on data-type or content
            const value = this._parseValueFromElement(el);

            // Set nested value in state object using shared pathResolver utility
            pathResolver.set(state, path, value);
        });

        // data-seed on the component root: state fields the page does not
        // render (the DOM parse can only recover displayed values). Machine
        // truth wins overlaps with parsed display text, field by field in a
        // nested object.
        const rootSeed = this._readSeedAttribute(element);
        return rootSeed ? mergeNested(state, rootSeed) : state;
    }

    /**
     * Read a data-seed attribute: a JSON object carrying fields the server
     * rendered into the page's data but not into its visible text. Used on
     * the component root (state fields), on list item roots (item fields),
     * and by the data-query adoption path (row/record fields).
     */
    _readSeedAttribute(el) {
        const raw = el.getAttribute && this._attr(el, 'seed');
        if (!raw) return null;
        try {
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
        } catch (e) {
            __DEV__ && this._log('data-seed is not valid JSON; ignored:', raw);
            return null;
        }
    }

    /**
     * Parse lists from SSR DOM into state arrays
     */
    _parseListsIntoState(element, state, deferred) {
        const listElements = element.querySelectorAll(this._sel('list'));

        listElements.forEach(listEl => {
            // Only parse TOP-LEVEL lists here. A nested list (one with a [data-list]
            // ancestor inside this component) is parsed recursively into its parent
            // item's state by _parseListElement, NOT flattened into top-level state.
            if (listEl.parentElement && listEl.parentElement.closest(this._sel('list'))) {
                return;
            }
            // A list in the rows of a data-query list (its <template> child
            // marks the list shape; the element becomes a list at component
            // init, after this parse) belongs to those rows: the query's
            // adoption parses it (_parseQueryRowLists).
            const query = listEl.parentElement && listEl.parentElement.closest(this._sel('query'));
            if (query && element.contains(query) && query.querySelector(':scope > template')) {
                return;
            }
            // A list in a nested component's markup is that component's own
            // state, as its bindings are (_parseSSRState). A list on a nested
            // component's own root reads the component around it, so it is
            // this one's when that is us.
            const owner = listEl.closest(this._sel('component'));
            if (owner && owner !== element
                && !(owner === listEl && this.wildflower._rootOwnerElement(listEl) === element)) {
                return;
            }
            pathResolver.set(state, this._listPath(listEl), this._parseListElement(listEl, deferred));
        });
    }

    /**
     * Parse the lists in one server row of a data-query list into that row,
     * as _parseListElement does for the rows of a data-list. Called by the
     * query's SSR adoption. A list that reads the component (a $ source, or
     * a dotted path whose head the component declares) is not a field of the
     * row: it mounts from the component, as in plain server rows
     * (enhanceDefinition). A path the row's fields or data-seed already set
     * keeps that value.
     * @param {HTMLElement} rowEl - the server row
     * @param {HTMLElement} queryEl - the data-query element
     * @param {Object} row - the parsed row
     * @param {Object} instance - the owning component instance, if known
     */
    _parseQueryRowLists(rowEl, queryEl, row, instance) {
        const containers = this._sel('list') + ',' + this._sel('query');
        const deferred = [];
        const lists = [...rowEl.querySelectorAll(this._sel('list'))];
        if (this._attr(rowEl, 'list')) lists.unshift(rowEl);
        for (const nl of lists) {
            if (nl !== rowEl) {
                if (nl.parentElement.closest(containers) !== queryEl) continue;
                // A list inside a child component in this row is the child's.
                let inChild = false;
                for (let cur = nl.parentElement; cur && cur !== rowEl; cur = cur.parentElement) {
                    if (cur.matches(this._sel('component'))) { inChild = true; break; }
                }
                if (inChild) continue;
            }
            deferred.push({ item: row, path: this._listPath(nl), rows: this._parseListElement(nl, deferred) });
        }
        const def = instance && (this.wildflower.componentDefinitions.get(instance.name) || instance.definition);
        for (const d of deferred) {
            if (d.rowsOf) { this._dropComputedFields(d, def); continue; }
            if (!this.wildflower._rowListReadsComponent(instance, d.path) && !this._rowListIsComputed(def, d.path) &&
                pathResolver.get(d.item, d.path) === undefined) {
                pathResolver.set(d.item, d.path, d.rows);
            }
        }
    }

    /**
     * Whether a list nested in a row names, undotted, a computed the
     * definition declares (data-list="chips" with chips(item)): the row reads
     * the computed when it has no such field, so the list's server rows are
     * not a field of the row.
     */
    _rowListIsComputed(definition, path) {
        return path.indexOf('.') < 0 && !!(definition && definition.computed && definition.computed[path]);
    }

    /**
     * A list element's path without the optional computed: prefix
     * (computed:menu.items is menu.items).
     */
    _listPath(listEl) {
        return this.wildflower._listPathBare(this._attr(listEl, 'list'));
    }

    /**
     * Parse one SSR list element into an array of item-state objects, recursing
     * into nested lists so a server-rendered nested structure round-trips into
     * the parent item's state (e.g. categories[i].items). Without this, the parent
     * item loses its nested array and a post-activation re-render of the parent
     * list draws the inner lists empty.
     */
    _parseListElement(listEl, deferred = []) {
        const listItems = [];
        const template = listEl.querySelector('template');
        const itemElements = Array.from(listEl.children).filter(child =>
            child !== template && child.tagName !== 'TEMPLATE'
        );
        // The first segment of every bound path in these rows, and the names
        // a row's data-seed gives (see _dropComputedFields).
        const bound = new Set();
        const seeded = new Set();

        itemElements.forEach(itemEl => {
            const itemState = {};

            // Direct bindings only: a binding whose NEAREST [data-list] ancestor is
            // THIS list (not a deeper nested list inside the item). Mirrors the
            // top-level _parseSSRState skip so an inner <li data-bind="title"> does
            // not clobber the parent item's fields. The item element ITSELF may carry
            // the binding (e.g. <li data-bind="title">); querySelectorAll only matches
            // descendants, so include the item element explicitly.
            const bindOrModel = this._sel('bind') + ',' + this._sel('model');
            // A data-query inside the row is a container of its own: what is
            // in it belongs to the query's rows (its adoption parses them),
            // not to this item.
            const containers = this._sel('list') + ',' + this._sel('query');
            const itemBindings = [
                ...(itemEl.matches(bindOrModel) ? [itemEl] : []),
                ...itemEl.querySelectorAll(bindOrModel)
            ];
            itemBindings.forEach(bindEl => {
                const path = this._attr(bindEl, 'bind') || this._attr(bindEl, 'model');
                if (path.startsWith('computed:')) return;
                if (bindEl.closest(containers) !== listEl) return;
                pathResolver.set(itemState, path, this._parseValueFromElement(bindEl));
                const dot = path.indexOf('.');
                bound.add(dot < 0 ? path : path.slice(0, dot));
            });

            // First-level nested lists inside this item → recurse into item state.
            const nestedLists = itemEl.querySelectorAll(this._sel('list'));
            nestedLists.forEach(nl => {
                if (!nl.parentElement || nl.parentElement.closest(containers) !== listEl) return;
                // A list inside a child component in this row is the child's
                // (the rule _nestedListsOfRow applies), not a field of this item.
                for (let cur = nl.parentElement; cur; cur = cur.parentElement) {
                    if (cur.matches(this._sel('component'))) return;
                    if (cur === itemEl) break;
                }
                const path = this._listPath(nl);
                const rows = this._parseListElement(nl, deferred);
                // A dotted path may read the component, and an undotted one a
                // component computed, not the item: that is settled once the
                // definition is known (enhanceDefinition).
                deferred.push({ item: itemState, path, rows });
            });
            // A row that is itself a list (<tr data-list="cells">): its rows are this item's array.
            const ownList = this._attr(itemEl, 'list') && this._listPath(itemEl);
            if (ownList) {
                const rows = this._parseListElement(itemEl, deferred);
                if (ownList.indexOf('.') > 0) deferred.push({ item: itemState, path: ownList, rows });
                else pathResolver.set(itemState, ownList, rows);
            }

            // data-seed on the item root: unrendered item fields (ids, flags).
            const itemSeed = this._readSeedAttribute(itemEl);
            if (itemSeed) {
                mergeData(itemState, itemSeed);
                for (const name in itemSeed) seeded.add(name);
            }

            listItems.push(itemState);
        });

        if (bound.size > 0) deferred.push({ rowsOf: listItems, bound, seeded });
        return listItems;
    }

    /**
     * A row binding that names a computed of the component, bare, shows a
     * derived value, which is not a field of the item: with the field on the
     * item, the row reads it first and the computed never runs again. The row
     * parse runs before the definition is known, so it writes every bound
     * value and records the names; the ones that turn out to be computeds are
     * removed here. A name a row's data-seed gives stays on the list's items:
     * that is their own data.
     * @param {Object} d - one record from _parseListElement
     * @param {Object} definition - the component's definition, if known
     */
    _dropComputedFields(d, definition) {
        for (const head of d.bound) {
            if (d.seeded.has(head) || !this._rowListIsComputed(definition, head)) continue;
            for (const item of d.rowsOf) delete item[head];
        }
    }

    /**
     * Parse value from DOM element based on type and content
     */
    _parseValueFromElement(element) {
        const dataType = this._attr(element, 'type');
        // A form control holds its value in .value; its text is empty (an
        // input) or beside the point (a select's option labels). Every
        // data-type below reads that value for a control, and the text for
        // any other element.
        const tag = element.tagName;
        const control = (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && 'value' in element;
        const content = (control ? element.value : element.textContent).trim();

        // Handle different data types
        if (dataType === 'number') {
            const num = Number(content);
            return isNaN(num) ? 0 : num;
        }

        if (dataType === 'boolean') {
            // Check both content and element state (for checkboxes)
            if (element.type === 'checkbox') {
                return element.checked;
            }
            return content.toLowerCase() === 'true';
        }

        if (dataType === 'json') {
            try {
                return JSON.parse(content);
            } catch (e) {
                console.warn('[SSRManager] Invalid JSON in SSR element:', content);
                return null;
            }
        }

        // A control's markup is in its value, as written; any other
        // element's is its own content.
        if (dataType === 'html') {
            return control ? element.value : element.innerHTML;
        }

        // For form inputs, textContent is always empty; read .value instead
        // so SSR-rendered <input value="..."> survives hydration rather than
        // clobbering the component's default state with ''.
        if (control) {
            return element.value;
        }

        // Default to text content
        return content;
    }

    /**
     * Set up minimal event integration for SSR components
     */
    _setupEventIntegration(instance) {
        // Find action elements and ensure they have event handlers
        const actionElements = instance.element.querySelectorAll(this._sel('action'));
        actionElements.forEach(el => {
            // Let normal framework handle action binding
            // We just ensure SSR protection doesn't interfere
            ssrAllowActionsElements.add(el);
        });
    }

    /**
     * Get current statistics for debugging
     */
    getStats() {
        return { ...this.stats };
    }

    /**
     * Reset SSR manager state
     * @internal Used for testing
     */
    reset() {
        this.protectedElements.clear();
        this.ssrComponents.clear();
        this.protectedLists.clear();
        this.stats = {
            elementsProtected: 0,
            listsProtected: 0,
            componentsProcessed: 0
        };
        __DEV__ && this._log('SSRManager reset');
    }

    /**
     * Internal logging with level control
     */
    _log(...args) {
        // Development builds only: production strips console.log.
        if (!__DEV__) return;
        if (this.config.logLevel === 'debug' || this.wildflower._debugOptIn) {
            console.log('[SSRManager]', ...args);
        }
    }

}

/**
 * SSRProtectionContext - Minimal context that protects DOM during SSR
 *
 * Unlike parsing contexts, these just prevent framework operations
 * without trying to recreate or synchronize anything.
 * Uses _ssrPhase for phase tracking.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURPOSE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * When the framework creates binding/action/list contexts during SSR component
 * initialization, SSRProtectionContext acts as a protective wrapper that:
 *
 * 1. Implements the context interface (update, isProtected, etc.)
 * 2. No-ops update calls during PROTECTED phase
 * 3. Allows activation to transition to normal framework behavior
 *
 * This enables the framework's normal context creation flow while preventing
 * any modifications to server-rendered content.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LIFECYCLE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   new SSRProtectionContext()
 *         │
 *         ▼ _phase = PROTECTED
 *   ┌─────────────────────────┐
 *   │  PROTECTED MODE         │
 *   │  • update() = no-op     │
 *   │  • isProtected() = true │
 *   └───────────┬─────────────┘
 *               │ activate()
 *               ▼ _phase = ACTIVATED
 *   ┌─────────────────────────┐
 *   │  ACTIVATED MODE         │
 *   │  • update() works       │
 *   │  • isProtected() = false│
 *   └─────────────────────────┘
 *
 * @class SSRProtectionContext
 */
export class SSRProtectionContext {
    constructor(type, id, data) {
        this.type = type;
        this.id = id;
        this.data = data;
        this.element = data.element;

        // Protection state using phase
        this._phase = SSRPhase.PROTECTED;
        this._allowActions = false; // Can be enabled for interactivity

        // Set phase on element
        if (this.element) {
            this.element._ssrPhase = SSRPhase.PROTECTED;
        }
    }

    /**
     * Get current phase
     */
    getPhase() {
        return this._phase;
    }

    /**
     * Enable minimal interactivity (actions, events)
     */
    enableInteractivity() {
        this._allowActions = true;
        if (this.element) {
            ssrAllowActionsElements.add(this.element);
        }
    }

    /**
     * Proxy method calls to support context interface during protection
     */
    update() {
        // During PROTECTED phase, updates are no-ops
        if (this._phase === SSRPhase.PROTECTED) {
            return;
        }
    }

    /**
     * Check if context is still in protection mode
     */
    isProtected() {
        return this._phase === SSRPhase.PROTECTED;
    }

    /**
     * Transition to activated state
     */
    activate() {
        this._phase = SSRPhase.ACTIVATED;
        if (this.element) {
            this.element._ssrPhase = SSRPhase.ACTIVATED;
        }
    }
}

export default SSRManager;
