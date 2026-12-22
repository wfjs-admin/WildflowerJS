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
 * 2. Definition setup    → enhanceDefinition() - Parse the page, merge with declared state
 * 3. Init complete       → completeIntegration() - Setup event handlers
 * 4. Framework ready     → activateAllComponents() - Full activation
 *
 * SSRManager checks framework at these points:
 * 1. List clearing       → _initialRenderDone flag prevents re-clearing SSR lists
 * 2. Content updates     → Content protection hook - Block empty values
 *
 * @class SSRManager
 */

import { ssrAdoptedElements, ssrAllowActionsElements, boundActionsCache } from '../core/DomMetadata.js';
import { pathResolver, mergeNested, isPlainObject, wfError, WF_ERRORS } from '../core/wfUtils.js';

// A plain path to state: names and indexes joined by dots, after a bracket
// index is turned into a dot (items[0].name is items.0.name). A name is a
// JavaScript identifier (café, _x, a$b); the head does not start with $.
const PLAIN_PATH = /^[\p{ID_Start}_][\p{ID_Continue}$]*(\.(\d+|[\p{ID_Start}_$][\p{ID_Continue}$]*))*$/u;
const PROTO_SEGMENT = /(^|\.)(__proto__|constructor|prototype)(\.|$)/;
// Fields WF-804 already named, per component name.
const warnedNoSource = __DEV__ ? new Set() : null;
// A parsed object's form-control values, by path (_mergeSeed).
const controlsOf = new WeakMap();
// Children of a server-rendered list that are never rows (_rowsOf).
const NOT_A_ROW = /^(TEMPLATE|SCRIPT|STYLE|NOSCRIPT|LINK|META)$/;

// Arrays the page parse built from indexed paths (_parseSSRState).
const pageArrays = new WeakSet();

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

        // A browser that restores form fields when the user comes back to a
        // page writes them with no input event (Chromium after the load
        // event), so a component adopted before then would keep the server's
        // values. At that page load's pageshow, each data-model control that
        // no longer holds what the server wrote goes to the model handler, as
        // a change would.
        if (document.readyState !== 'complete') {
            addEventListener('pageshow', (e) => { if (!e.persisted) this._takeRestoredControls(); }, { once: true });
        }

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
            let listItem = element.parentElement;
            while (listItem && listItem !== ssrComponent) {
                if (ssrAdoptedElements.has(listItem)) {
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

        // Protect all lists within this component. The state is parsed when
        // the component mounts (enhanceDefinition), from the page as it is
        // then: what the user typed before the definition arrived, and the
        // rest of the markup if the parser had not finished it here.
        this._protectListsInComponent(element);

        this.ssrComponents.set(element, {
            phase: SSRPhase.PROTECTED,
            timestamp: Date.now()
        });

        // Activation is handled by the caller:
        // - Page-load path: activateAllComponents() after all components initialized
        // - Late-registration path: activateComponent() after component setup

        return true;
    }

    /**
     * While the document is loading, an SSR element the HTML parser has not
     * finished (no node follows it or any of its ancestors yet) is held: it is
     * mounted once its markup is complete, so its state holds all of it.
     * Returns true when the element is held. A held element is mounted by the
     * scan after a later mutation finds it complete (heldReady), or by the
     * scan at DOMContentLoaded.
     */
    holdIfIncomplete(element) {
        if (document.readyState !== 'loading' || !element.isConnected || !this.isSSRElement(element)) return false;
        if (this._isComplete(element)) return false;
        if (!this._held) {
            this._held = new Set();
            document.addEventListener('DOMContentLoaded', () => {
                this._held = null;
                this.wildflower._scanForDynamicComponents();
            }, { once: true });
        }
        this._held.add(element);
        return true;
    }

    /** True when a held element's markup is complete, so a scan would mount it. */
    heldReady() {
        if (!this._held) return false;
        let ready = false;
        for (const el of this._held) {
            if (!el.isConnected) this._held.delete(el);
            else if (this._isComplete(el)) { this._held.delete(el); ready = true; }
        }
        return ready;
    }

    _isComplete(element) {
        for (let n = element; n && n !== document.documentElement; n = n.parentNode) {
            if (n.nextSibling) return true;
        }
        return false;
    }

    /**
     * Forget an SSR element whose component is destroyed, so a component
     * mounted on it again adopts what the page shows then. Its own lists are
     * released by the list renderer (_releaseComponentLists).
     */
    releaseElement(element) {
        if (!element._ssrPhase) return;
        element._ssrPhase = null;
        this.protectedElements.delete(element);
        this.ssrComponents.delete(element);
    }

    /**
     * Protect lists within SSR component from clearing
     * Sets lists to PROTECTED phase
     */
    _protectListsInComponent(element, ownNewOnly) {
        // [data-query] elements transform into data-list during component
        // init (after this protection pass), so they must be protected by
        // their own attribute here for the SSR handoff to hold.
        // With ownNewOnly, only this component's lists not protected yet.
        const listElements = element.querySelectorAll(this._sel('list') + ',' + this._sel('query'));
        const componentSel = ownNewOnly && this._sel('component');
        listElements.forEach(listEl => {
            if (ownNewOnly && (listEl._ssrPhase || listEl.parentElement.closest(componentSel) !== element)) return;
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

        // Parse state from the page as it is now. Its own lists the parser
        // added after the element was prepared are protected first. Rows of
        // lists nested in a row over a dotted path wait in `deferred` for the
        // definition (below): such a list may read the component.
        this._protectListsInComponent(element, true);
        const deferred = [];
        const parsedState = this._parseSSRState(element, deferred, originalDefinition);

        // A binding that names a computed (bare: the computed: prefix is
        // optional) shows a derived value, which is not state. The parse does
        // not read the definition, so it is dropped here, unless state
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
        const unused = __DEV__ ? new Set() : null;
        for (const d of deferred) {
            if (d._rowEls) continue;
            if (d.rowsOf) { this._dropComputedFields(d, originalDefinition); continue; }
            if (!d.path.includes('$') && !this.wildflower._declaresListHead(originalDefinition, d.path) &&
                !this._rowListIsComputed(originalDefinition, d.path)) {
                this._setNestedRows(d);
            } else if (__DEV__) unused.add(d.rows);
        }
        if (__DEV__) this._warnListRows(deferred, unused, originalDefinition, this._attr(element, 'component'));

        // The page's values override the declared ones; a nested object keeps
        // the declared fields the page does not show, and an array the page
        // binds by position keeps the declared rows and fields it does not show.
        const enhanced = {
            ...originalDefinition,
            state: mergeNested({ ...originalDefinition.state }, parsedState, pageArrays),
            _ssrPhase: this.getPhase(element),
            _ssrElement: element
        };
        if (__DEV__) this._warnVisibility(element, enhanced.state, originalDefinition.computed || {});

        return enhanced;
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
                    this._rowsOf(listEl).forEach((itemEl, index) => {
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
    _parseSSRState(element, deferred = [], definition = {}) {
        const state = {};
        const declared = definition.state || {};
        const rootSeed = this._readSeedAttribute(element);

        // First, parse lists (they need special handling)
        this._parseListsIntoState(element, state, deferred, definition);

        // Then parse individual bindings that are NOT inside lists
        const bindElements = element.querySelectorAll(this._sel('bind') + ',' + this._sel('model') + ',' + this._sel('bind-html'));

        // When one path is bound more than once, a form control's value wins
        // over text, then an element with data-type over one without, then
        // the first in the document.
        const rankOf = new Map();
        const expressions = __DEV__ ? [] : null;
        const lengths = [];

        // Set nested value in state object using shared pathResolver utility.
        // An array this creates for an indexed path (rows.1.label) holds
        // only the positions the page shows, so it goes in pageArrays and
        // the declared array fills in the rest (enhanceDefinition). Arrays
        // already there (a list's rows) are whole and are not marked.
        const write = (path, el) => {
            const value = this._rankedValue(rankOf, path, el);
            if (value === undefined) return;
            const parts = path.split('.');
            let cur = state, i = 0;
            while (i < parts.length - 1 && cur[parts[i]] != null) cur = cur[parts[i++]];
            if (pathResolver.set(state, path, value)) {
                for (; i < parts.length - 1; i++) {
                    cur = cur[parts[i]];
                    if (Array.isArray(cur)) pageArrays.add(cur);
                }
            }
        };

        bindElements.forEach(el => {
            const raw = this._attr(el, 'bind') || this._attr(el, 'model') || this._attr(el, 'bind-html');

            // Skip computed properties (they're calculated, not stored), and
            // a prop or a computed read as a negation (no field of this state)
            if (raw.startsWith('computed:') || /^!?(computed|props):/.test(raw)) {
                return;
            }

            // Skip if this element is inside a list (already parsed)
            if (el.closest(this._sel('list'))) {
                return;
            }

            // Skip bindings that belong to something else: a data-query's rows
            // (the query adopts them), a data-pool's rows (the pool's), and a
            // nested component's markup (that component's own state). A
            // data-model control in a record (a data-query with no
            // <template>) binds this component's state, so it is read here.
            const query = el.closest(this._sel('query'));
            if ((query && !(this._attr(el, 'model') && !this._attr(query, 'list') && !query.querySelector(':scope > template')))
                || el.closest(this._sel('pool'))) {
                return;
            }
            // A binding on a nested component's own root reads the component
            // around it (_rootOwnerElement), so it is this one's when that is us.
            const owner = el.closest(this._sel('component'));
            if (owner && owner !== element
                && !(owner === el && this.wildflower._rootOwnerElement(el) === element)) {
                return;
            }

            // Only a plain path to this component's state gives it a value.
            // A final .length waits until every binding and the seed are in.
            const path = this._statePath(raw);
            if (path === null) {
                if (__DEV__) expressions.push([el, raw]);
            } else if (path.endsWith('.length')) {
                lengths.push([path, el, raw]);
            } else {
                write(path, el);
            }
        });
        for (const [path, el, raw] of lengths) {
            if (this._isDerivedLength(path, state, rootSeed, declared)) {
                if (__DEV__) expressions.push([el, raw]);
            } else {
                write(path, el);
            }
        }

        // data-seed on the component root: state fields the page does not
        // render (the DOM parse can only recover displayed values).
        if (__DEV__ && expressions.length) this._warnNoSource(element, expressions, state, rootSeed, definition);
        return rootSeed ? this._mergeSeed(state, rootSeed, rankOf) : state;
    }

    /**
     * Merge a data-seed into the values parsed from the page. The seed is
     * the machine value and wins over display text, field by field in a
     * nested object and position by position in an array; a form control's
     * value is data the user may have edited and wins over the seed.
     * @param {Object} state - the parsed values (written into)
     * @param {Object} seed - the parsed data-seed
     * @param {Map} rankOf - each parsed path's rank (_rankedValue)
     */
    _mergeSeed(state, seed, rankOf) {
        const controls = [];
        for (const [path, rank] of rankOf) if (rank >= 2) controls.push([path, pathResolver.get(state, path)]);
        if (controls.length) controlsOf.set(state, controls);
        if (seed) this._mergeInto(state, seed);
        return state;
    }

    /**
     * Merge `src` into `target` in place: an object into an object field by
     * field, an array into an array position by position; any other value of
     * `src` replaces. In place, because every object written into was made
     * by this parse, and rows waiting for their nested lists (`deferred`)
     * hold references to them. A form control's value, recorded by
     * _mergeSeed, is written back over whatever a seed gave its object.
     */
    _mergeInto(target, src) {
        for (const k of Object.keys(src)) {
            if (k === '__proto__') continue;
            const t = target[k], s = src[k];
            if (Array.isArray(t) ? Array.isArray(s) : isPlainObject(t) && isPlainObject(s)) this._mergeInto(t, s);
            else target[k] = s;
        }
        const controls = controlsOf.get(target);
        if (controls) for (const [path, value] of controls) pathResolver.set(target, path, value);
    }

    /**
     * Give a row the server rows of a list nested in it. Rows its data-seed
     * gave the same field merge into them position by position, the seed
     * winning each field.
     */
    _setNestedRows(d) {
        const seeded = pathResolver.get(d.item, d.path);
        if (Array.isArray(seeded)) this._mergeInto(d.rows, seeded);
        pathResolver.set(d.item, d.path, d.rows);
    }

    /**
     * The state path a binding names, or null when it names none: an
     * expression (an operator, a call, `!x`), a store's or plugin's path
     * (`$cart.count`), the parent's props (`props.title`, `props:title`), a
     * path from `this`, or a path through `__proto__`, `constructor` or
     * `prototype`. A bracket index counts as a dotted one.
     * @param {string} raw - the binding as written
     */
    _statePath(raw) {
        const path = pathResolver.normalize(raw);
        if (!PLAIN_PATH.test(path) || PROTO_SEGMENT.test(path)) return null;
        const dot = path.indexOf('.');
        const head = dot > 0 ? path.slice(0, dot) : path;
        if (head === 'props' || head === 'this') return null;
        return path;
    }

    /**
     * A final `.length` is derived (the length of an array or a string)
     * unless one of the given objects holds a plain object at its parent.
     */
    _isDerivedLength(path, ...sources) {
        const parent = path.slice(0, path.lastIndexOf('.'));
        return !sources.some(s => s && isPlainObject(pathResolver.get(s, parent)));
    }

    /**
     * The value an element gives a path, or undefined when it gives none (an
     * unchecked radio) or when an element already counted for the path ranks
     * as high: a form control (its value is data the user may have edited),
     * then an element with data-type, then the first.
     */
    _rankedValue(rankOf, path, el) {
        const rank = (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || this._attr(el, 'model') ? 2 : 0) + (this._attr(el, 'type') ? 1 : 0);
        if (rankOf.get(path) >= rank) return;
        const value = this._parseValueFromElement(el);
        if (value !== undefined) rankOf.set(path, rank);
        return value;
    }

    /**
     * WF-804 (development builds): an expression binding reads a declared
     * field that nothing on the page fills (no plain binding, no data-seed),
     * so the field starts from its declared value while the page shows the
     * server's. Once per field and component name.
     */
    _warnNoSource(element, expressions, state, seed, definition) {
        if (!__DEV__) return;
        const name = this._attr(element, 'component');
        const declared = definition.state || {};
        const computed = definition.computed || {};
        for (const [el, raw] of expressions) {
            const attr = ['bind', 'model', 'bind-html'].find(a => this._attr(el, a));
            // What a template literal's ${} holds is read; string text is not.
            const code = raw
                .replace(/`((?:[^`\\]|\\.)*)`/g, (m, body) => ' ' + (body.match(/\$\{[^}]*\}/g) || []).map(s => s.slice(2, -1)).join(' ') + ' ')
                .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, '');
            for (const m of code.matchAll(/(?<![\p{ID_Continue}$.:])([\p{ID_Start}_][\p{ID_Continue}$]*)/gu)) {
                const field = m[1];
                if (!Object.prototype.hasOwnProperty.call(declared, field) || field in computed) continue;
                if (Object.prototype.hasOwnProperty.call(state, field) || (seed && Object.prototype.hasOwnProperty.call(seed, field))) continue;
                const key = name + ':' + field;
                if (warnedNoSource.has(key)) continue;
                warnedNoSource.add(key);
                wfError(WF_ERRORS.SSR_FIELD_NO_SOURCE, {
                    warn: true,
                    context: `Component "${name}": data-${attr}="${raw}" reads "${field}", which no plain binding and no data-seed on the page fills, so "${field}" starts from its declared value`,
                    suggestion: `Put the server's value in data-seed on the component: data-seed='{"${field}": …}'`
                });
            }
        }
    }

    /**
     * WF-805 (development builds): a data-show or data-render on a plain
     * path (or its negation) in this component's own markup disagrees with
     * the starting state, so activation hides or removes what the server
     * showed, or shows what it hid. Visibility is not read back from the page;
     * declared state and data-seed decide it. Once per path and component name.
     */
    _warnVisibility(element, state, computed) {
        if (!__DEV__) return;
        const name = this._attr(element, 'component');
        const componentSel = this._sel('component');
        // A row of a list, a data-query or a data-pool reads its own fields
        // (the container's own binding reads this component), and an element
        // under data-cloak shows nothing before activation.
        const cloakSel = this._sel('cloak');
        const skipSel = [this._sel('list'), this._sel('query'), this._sel('pool'), cloakSel].join(',');
        for (const kind of ['show', 'render']) {
            element.querySelectorAll(this._sel(kind)).forEach(el => {
                if (el.closest(componentSel) !== element || el.parentElement.closest(skipSel) || el.matches(cloakSel)) return;
                const expr = this._attr(el, kind).trim();
                const m = /^(!?)\s*([\p{ID_Start}_][\p{ID_Continue}$]*(?:\.[\p{ID_Continue}$]+)*)$/u.exec(expr);
                if (!m) return;
                const path = m[2];
                const head = path.split('.')[0];
                if (!Object.prototype.hasOwnProperty.call(state, head) || head in computed) return;
                // Only inline display and the hidden attribute are read: what
                // a stylesheet hides is not checked.
                const shown = kind === 'render' || !(el.style.display === 'none' || el.hidden);
                const wanted = !!pathResolver.get(state, path) === !m[1];
                if (wanted === shown) return;
                const key = name + ':' + kind + ':' + expr;
                if (warnedNoSource.has(key)) return;
                warnedNoSource.add(key);
                // data-show writes inline display, which the hidden attribute
                // overrides, so an element the server hid that way stays hidden.
                const viaHidden = !shown && el.hidden;
                wfError(WF_ERRORS.SSR_VISIBILITY_MISMATCH, {
                    warn: true,
                    context: viaHidden
                        ? `Component "${name}": the server hides data-${kind}="${expr}" with the hidden attribute, and "${head}" starts as ${JSON.stringify(state[head])}, but data-show cannot undo hidden, so the element stays hidden`
                        : `Component "${name}": the server ${shown ? 'shows' : 'hides'} data-${kind}="${expr}", but "${head}" starts as ${JSON.stringify(state[head])}, so activation ${shown ? (kind === 'render' ? 'removes' : 'hides') : 'shows'} it`,
                    suggestion: viaHidden
                        ? `Hide it with style="display:none" instead of hidden`
                        : `Put the server's value in data-seed on the component: data-seed='{"${head}": …}'`
                });
            });
        }
    }

    /**
     * Hand each data-model control of an adopted component that the browser
     * restored to the model handler, as a change event would. A control is
     * restored when it holds neither what the server's markup gave it nor
     * what state shows, so a value the app wrote (init(), a store, a seed) is
     * left alone. Every control is read first: handing one in a list redraws
     * the rows, so each is put back as it was just before it is handed.
     * See the constructor.
     */
    _takeRestoredControls() {
        const wf = this.wildflower;
        if (!wf._handleInputChange) return;
        const restored = [];
        document.querySelectorAll(this._sel('ssr', 'true')).forEach(root => {
            if (!root.dataset.componentId) return;
            root.querySelectorAll(this._sel('model')).forEach(el => {
                const check = el.type === 'checkbox' || el.type === 'radio';
                const opts = el.tagName === 'SELECT' && Array.from(el.options);
                const held = check ? el.checked : opts ? opts.map(o => o.selected) : el.value;
                if (check ? held === el.defaultChecked
                    : opts ? opts.every(o => o.selected === o.defaultSelected)
                    : !('defaultValue' in el) || held === el.defaultValue) return;
                const read = wf._getInputValue(el);
                const shown = this._modelStateValue(el);
                if (read === undefined || String(read) === String(shown == null ? '' : shown)) return;
                restored.push([el, held, opts]);
            });
        });
        for (const [el, held, opts] of restored) {
            if (opts) opts.forEach((o, i) => { o.selected = held[i]; });
            else if (typeof held === 'boolean') el.checked = held;
            else el.value = held;
            wf._handleInputChange({ target: el, type: 'change', preventDefault() {} });
        }
    }

    /**
     * The value state holds for a data-model control: its row's item field
     * in a list row, else its component's state path.
     */
    _modelStateValue(el) {
        const wf = this.wildflower;
        const path = this._attr(el, 'model');
        const row = wf._findListItemAncestor && wf._findListItemAncestor(el);
        if (row && row._itemData) return pathResolver.get(row._itemData, path);
        const host = el.closest('[data-component-id]');
        const inst = host && wf.componentInstances.get(host.dataset.componentId);
        return inst ? pathResolver.get(inst.state, path) : undefined;
    }

    /**
     * The rows of a server-rendered list: its element children, except a
     * template, script, style, noscript, link, or meta.
     */
    _rowsOf(listEl) {
        return Array.from(listEl.children).filter(child => !NOT_A_ROW.test(child.tagName));
    }

    /**
     * WF-807, WF-808, and WF-809 (development builds), once per list path and
     * component name. WF-807: a server row holds none of the template's
     * bindings and no data-seed, as a "No items" message inside the list
     * does, so it adopts as an empty item. WF-808: data-list is on a <table>
     * with a <tr> template, whose rows the HTML parser moved into a <tbody>,
     * so the tbody adopts as one row. WF-809: a row's own element has a data-bind and holds other
     * elements, which the binding replaces, as it does on the client. A
     * data-query list gets the same checks; its row with no bindings is not
     * adopted at all.
     */
    _warnListStructure(listEl, rows) {
        if (!__DEV__) return;
        const host = listEl.closest(this._sel('component'));
        const name = host && this._attr(host, 'component');
        const query = this._attr(listEl, 'query');
        const path = query || this._attr(listEl, 'list');
        const attr = query ? 'data-query' : 'data-list';
        const once = (kind) => {
            const key = kind + ':' + name + ':' + attr + path;
            if (warnedNoSource.has(key)) return false;
            warnedNoSource.add(key);
            return true;
        };
        const template = listEl.querySelector(':scope > template');
        // Only a <tr> template: a table whose items are each a <tbody> is
        // a list of tbody rows, as written.
        const trRows = template && template.content.firstElementChild && template.content.firstElementChild.tagName === 'TR';
        if (listEl.tagName === 'TABLE' && trRows && rows.some(r => /^T(BODY|HEAD|FOOT)$/.test(r.tagName)) && once('table')) {
            wfError(WF_ERRORS.SSR_LIST_ON_TABLE, {
                warn: true,
                context: `Component "${name}": ${attr}="${path}" is on a <table>, so the HTML parser put the server's rows in a <tbody>, which adopts as one row`,
                suggestion: `Put ${attr} on the <tbody>: <table><tbody ${attr}="${path}">…</tbody></table>`
            });
            return;
        }
        const rootBound = rows.find(r => r.firstElementChild && r.matches(this._sel('bind')));
        if (rootBound && once('rootbind')) {
            const field = this._attr(rootBound, 'bind');
            const tag = rootBound.tagName.toLowerCase();
            const child = rootBound.firstElementChild.tagName.toLowerCase();
            wfError(WF_ERRORS.SSR_ROW_ROOT_BIND_CHILDREN, {
                warn: true,
                context: `Component "${name}": a server row of ${attr}="${path}" has data-bind="${field}" on its own <${tag}> and holds a <${child}>; data-bind replaces the row's contents, the <${child}> included, as it does on the client`,
                suggestion: `Bind a child element instead: <${tag}><span data-bind="${field}">…</span><${child}>…</${child}></${tag}>`
            });
        }
        const bindSel =this._sel('bind') + ',' + this._sel('model') + ',' + this._sel('bind-html');
        if (!template || !template.content.querySelector(bindSel)) return;
        const empty = rows.find(r => !r.matches(bindSel) && !r.querySelector(bindSel) && !this._attr(r, 'seed'));
        if (empty && once('row')) {
            wfError(WF_ERRORS.SSR_ROW_NO_BINDINGS, {
                warn: true,
                context: `Component "${name}": a server row of ${attr}="${path}" (<${empty.tagName.toLowerCase()}> "${empty.textContent.trim().slice(0, 40)}") holds none of the template's bindings, so ${query ? 'it is not adopted, and it stays on screen only until the query has rows' : 'it adopts as an empty item'}`,
                suggestion: `Put an empty-state message outside the list, shown with data-show="!${query ? '$' + path + '.rows' : path}.length"`
            });
        }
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
    _parseListsIntoState(element, state, deferred, definition) {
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
            // A list in a record reads the record's field (the record's
            // adoption parses it), unless the component declares the name.
            if (__FEATURE_QUERY__ && query && element.contains(query) && !this._attr(query, 'list')) {
                const path = this._listPath(listEl);
                if (path.startsWith('$' + this._attr(query, 'query') + '.rows.0.') || this.wildflower._recordListReadsRecord(definition, path)) return;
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
     * (enhanceDefinition). Rows the row's data-seed gives the same field
     * merge with them (_setNestedRows).
     * @param {HTMLElement} rowEl - the server row
     * @param {HTMLElement} queryEl - the data-query element
     * @param {Object} row - the parsed row
     * @param {Object} instance - the owning component instance, if known
     * @param {boolean} isRecord - the query element is a record (rowEl is
     *   queryEl): its lists follow the record's rule (_recordListReadsRecord)
     */
    _parseQueryRowLists(rowEl, queryEl, row, instance, isRecord) {
        const containers = this._sel('list') + ',' + this._sel('query');
        const deferred = [];
        // A record's list path, rewritten already when the query was declared
        // late, is read without the record's prefix.
        const prefix = '$' + this._attr(queryEl, 'query') + '.rows.0.';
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
            let path = this._listPath(nl);
            if (isRecord && path.startsWith(prefix)) path = path.slice(prefix.length);
            deferred.push({ item: row, path, rows: this._parseListElement(nl, deferred) });
        }
        const def = instance && (this.wildflower.componentDefinitions.get(instance.name) || instance.definition);
        const unused = __DEV__ ? new Set() : null;
        for (const d of deferred) {
            if (d._rowEls) continue;
            if (d.rowsOf) { this._dropComputedFields(d, def); continue; }
            const own = isRecord && d.item === row
                ? this.wildflower._recordListReadsRecord(def, d.path)
                : !this.wildflower._rowListReadsComponent(instance, d.path) && !this._rowListIsComputed(def, d.path);
            if (own) this._setNestedRows(d);
            else if (__DEV__) unused.add(d.rows);
        }
        if (__DEV__) this._warnListRows(deferred, unused, def, instance && instance.name);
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
        const itemElements = this._rowsOf(listEl);
        if (__DEV__) this._warnListStructure(listEl, itemElements);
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
            const bindOrModel = this._sel('bind') + ',' + this._sel('model') + ',' + this._sel('bind-html');
            // A data-query inside the row is a container of its own: what is
            // in it belongs to the query's rows (its adoption parses them),
            // not to this item.
            const containers = this._sel('list') + ',' + this._sel('query');
            const itemBindings = [
                ...(itemEl.matches(bindOrModel) ? [itemEl] : []),
                ...itemEl.querySelectorAll(bindOrModel)
            ];
            // As for a component: plain paths only, and for a path bound more
            // than once, a control, then data-type, then the first.
            const rankOf = new Map();
            const lengths = [];
            const itemSeed = this._readSeedAttribute(itemEl);
            const write = (path, bindEl) => {
                const value = this._rankedValue(rankOf, path, bindEl);
                if (value === undefined) return;
                pathResolver.set(itemState, path, value);
                const dot = path.indexOf('.');
                bound.add(dot < 0 ? path : path.slice(0, dot));
            };
            itemBindings.forEach(bindEl => {
                const raw = this._attr(bindEl, 'bind') || this._attr(bindEl, 'model') || this._attr(bindEl, 'bind-html');
                if (raw.startsWith('computed:')) return;
                if (bindEl.closest(containers) !== listEl) return;
                const path = this._statePath(raw);
                if (path === null) return;
                if (path.endsWith('.length')) lengths.push([path, bindEl]);
                else write(path, bindEl);
            });
            for (const [path, bindEl] of lengths) {
                if (!this._isDerivedLength(path, itemState, itemSeed)) write(path, bindEl);
            }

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
            // The row's control values are recorded even with no seed of its
            // own, for a root seed that gives this row.
            this._mergeSeed(itemState, itemSeed, rankOf);
            if (itemSeed) for (const name in itemSeed) seeded.add(name);

            listItems.push(itemState);
        });

        if (bound.size > 0) deferred.push({ rowsOf: listItems, bound, seeded });
        // The row checks (WF-804, WF-805) wait for the definition, and for
        // the verdict on whether these rows become state at all.
        if (__DEV__) deferred.push({ _listEl: listEl, rows: listItems, _rowEls: itemElements });
        return listItems;
    }

    /**
     * The row checks for the lists one parse collected: each list whose rows
     * became state, other than one over a $ source or a component computed
     * (its rows come from there).
     * @param {Array} deferred - the parse's records
     * @param {Set} unused - rows arrays the definition kept out of state
     * @param {Object} definition - the component's definition, if known
     * @param {string} owner - the component's name
     */
    _warnListRows(deferred, unused, definition, owner) {
        if (!__DEV__) return;
        for (const d of deferred) {
            if (!d._rowEls || unused.has(d.rows)) continue;
            const path = this._listPath(d._listEl);
            if (path.startsWith('$') || this._rowListIsComputed(definition, path)) continue;
            const label = `Component "${owner}", data-list="${path}"`;
            d._rowEls.forEach((rowEl, i) => this._warnRowFields(rowEl, d._listEl, d.rows[i], definition, label));
        }
    }

    /**
     * WF-804 and WF-805 for one row (development builds). A row starts with
     * the fields its plain bindings and its data-seed give, and has no
     * declared state to fall back on. A data-show or data-render on a plain
     * path whose starting value disagrees with what the server showed, and
     * an expression, attribute, class, or style binding that reads a field
     * the row starts without, change at activation what the server rendered.
     * A name the component declares (state, a computed, a method) is the
     * component's, and a name starting with _ or $ is the row's own (_index,
     * $item). Once per field and container.
     * @param {HTMLElement} rowEl - the row's root element
     * @param {HTMLElement} containerEl - the list or query element
     * @param {Object} row - the row's parsed fields
     * @param {Object} definition - the owning component's definition, if known
     * @param {string} label - names the container in the message
     */
    _warnRowFields(rowEl, containerEl, row, definition, label) {
        if (!__DEV__) return;
        const def = definition || {};
        const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
        // Not the row's to fill: the row's own names and the component's.
        const notRows = (name) => name[0] === '_' || name[0] === '$' ||
            has(def.state, name) || has(def.computed, name) || typeof def[name] === 'function';
        // An expression also reads keywords and globals: the built-in
        // constructors and namespaces (Math, Date, JSON) and a few functions.
        // A lowercase window property (name, status, open) is not one: the
        // row's field of that name is what the expression reads.
        const skip = (name) => notRows(name) ||
            /^(true|false|null|undefined|typeof|instanceof|new|in|of|void|delete|this|props|function|return|async|await|if|else|let|const|var|for|while|do|switch|case|break|continue|try|catch|finally|throw|parseInt|parseFloat|isNaN|isFinite|encodeURIComponent|decodeURIComponent|encodeURI|decodeURI|console|window|document)$/.test(name) ||
            (/^[A-Z]/.test(name) && name in globalThis);
        // A binding through the computed: or props: prefix reads the
        // component, not the row.
        const viaComponent = (raw) => /^!?(computed|props):/.test(raw);
        const containers = this._sel('list') + ',' + this._sel('query');
        const componentSel = this._sel('component');
        // An element under data-cloak shows nothing before activation.
        const cloakSel = this._sel('cloak');
        const owner = containerEl.closest(componentSel);
        const say = (code, field, context) => {
            const key = label + ':' + field;
            if (warnedNoSource.has(key)) return;
            warnedNoSource.add(key);
            wfError(code, {
                warn: true,
                context: `${label}: ${context}`,
                suggestion: `Put the server's value in the row's data-seed: data-seed='{"${field}": …}'`
            });
        };
        const scan = (attr, raw) => {
            // What a template literal's ${} holds is read; string text, a
            // regex literal (a / where a value starts, not after one), and
            // an object literal's keys are not. A spread reads its operand.
            const code = raw
                .replace(/`((?:[^`\\]|\\.)*)`/g, (m, body) => ' ' + (body.match(/\$\{[^}]*\}/g) || []).map(s => s.slice(2, -1)).join(' ') + ' ')
                .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, '')
                .replace(/(^|[(,=:?!&|[{;]\s*)\/(?:[^/\\\n]|\\.)+\/[a-z]*/g, '$1 ')
                .replace(/\.\.\./g, ' ')
                .replace(/([{,]\s*)[\p{ID_Start}_$][\p{ID_Continue}$]*\s*:/gu, '$1');
            // The parameters of an arrow function or a function expression.
            const params = new Set();
            for (const m of code.matchAll(/([\p{ID_Start}_$][\p{ID_Continue}$]*)\s*=>|\(([^()]*)\)\s*=>|function\s*[\p{ID_Continue}$]*\s*\(([^()]*)\)/gu)) {
                for (const p of (m[1] || m[2] || m[3] || '').match(/[\p{ID_Start}_$][\p{ID_Continue}$]*/gu) || []) params.add(p);
            }
            for (const m of code.matchAll(/(?<![\p{ID_Continue}$.])([\p{ID_Start}_$][\p{ID_Continue}$]*)/gu)) {
                const field = m[1];
                if (has(row, field) || params.has(field) || skip(field)) continue;
                say(WF_ERRORS.SSR_FIELD_NO_SOURCE, field,
                    `a row's data-${attr}="${raw}" reads "${field}", which no plain binding and no data-seed in the row gives, so the row renders without it at activation`);
            }
        };
        for (const n of [rowEl, ...rowEl.querySelectorAll('*')]) {
            if (n !== rowEl && n.parentElement.closest(containers) !== containerEl) continue;
            if (n.closest(componentSel) !== owner || n.closest(cloakSel)) continue;
            for (const kind of ['show', 'render']) {
                const expr = (this._attr(n, kind) || '').trim();
                if (!expr || viaComponent(expr)) continue;
                const m = /^(!?)\s*([\p{ID_Start}_][\p{ID_Continue}$]*(?:\.[\p{ID_Continue}$]+)*)$/u.exec(expr);
                if (!m) { scan(kind, expr); continue; }
                const head = m[2].split('.')[0];
                if (notRows(head)) continue;
                const shown = kind === 'render' || !(n.style.display === 'none' || n.hidden);
                const wanted = !!pathResolver.get(row, m[2]) === !m[1];
                if (wanted === shown) continue;
                say(WF_ERRORS.SSR_VISIBILITY_MISMATCH, head, has(row, head)
                    ? `the server ${shown ? 'shows' : 'hides'} a row's data-${kind}="${expr}", but "${head}" starts as ${JSON.stringify(row[head])}, so activation ${shown ? (kind === 'render' ? 'removes' : 'hides') : 'shows'} it`
                    : `the server ${shown ? 'shows' : 'hides'} a row's data-${kind}="${expr}", but no plain binding and no data-seed in the row gives "${head}", so activation ${shown ? (kind === 'render' ? 'removes' : 'hides') : 'shows'} it`);
            }
            for (const attr of ['bind-attr', 'bind-class', 'bind-style']) {
                const raw = this._attr(n, attr);
                if (raw && !viaComponent(raw)) scan(attr, raw);
            }
            for (const attr of ['bind', 'model', 'bind-html']) {
                const raw = this._attr(n, attr);
                if (!raw || viaComponent(raw)) continue;
                const path = this._statePath(raw);
                if (path === null) { scan(attr, raw); continue; }
                // A .length of an array or string the row starts without
                // reads nothing, as an expression does.
                const head = path.split('.')[0];
                if (path.endsWith('.length') && !has(row, head) && !notRows(head)) {
                    say(WF_ERRORS.SSR_FIELD_NO_SOURCE, head,
                        `a row's data-${attr}="${raw}" reads the length of "${head}", which no plain binding and no data-seed in the row gives, so the row renders without it at activation`);
                }
            }
        }
    }

    /**
     * A row binding that names a computed of the component, bare, shows a
     * derived value, which is not a field of the item: with the field on the
     * item, the row reads it first and the computed never runs again. The row
     * parse does not read the definition, so it writes every bound value and
     * records the names; the ones that turn out to be computeds are removed
     * here. A name a row's data-seed gives stays on the list's items:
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
        // A data-bind-html element's value is its markup ('' when that is
        // only whitespace). The element keeps the value it was adopted with,
        // so the component's first write leaves equal markup, and any
        // component mounted in it, in place. List rows do not read the mark.
        if (!this._attr(element, 'bind') && !this._attr(element, 'model') && this._attr(element, 'bind-html')) {
            const html = element.innerHTML.trim() ? element.innerHTML : '';
            element._wfAdoptedHtml = html;
            return html;
        }
        // A data-model control gives what the client reads from it when the
        // user changes it: a checkbox its checked state, a radio group the
        // checked radio's value (an unchecked radio gives none, so with none
        // checked the declared value stays), a multiple select its selected
        // values, a number or range input a number, with data-model-number and
        // data-model-trim applied. A data-type still decides the value. A
        // data-bind on a control binds its value, as its writer does.
        if (control && this._attr(element, 'model')) {
            if (element.type === 'radio' && !element.checked) return undefined;
            if (!dataType && this.wildflower._getInputValue) return this.wildflower._getInputValue(element);
        }
        const content = (control ? element.value : element.textContent).trim();

        // A number or JSON that does not parse gives no value, so the
        // declared value stays. An empty number element gives 0.
        if (dataType === 'number') {
            const num = Number(content);
            if (!isNaN(num)) return num;
            if (__DEV__) {
                const field = this._attr(element, 'bind') || this._attr(element, 'model');
                const host = element.closest(this._sel('component'));
                const name = host && this._attr(host, 'component');
                const key = 'number:' + name + ':' + field;
                if (!warnedNoSource.has(key)) {
                    warnedNoSource.add(key);
                    wfError(WF_ERRORS.SSR_NUMBER_UNREADABLE, {
                        warn: true,
                        context: `Component "${name}": data-type="number" on "${field}" shows "${content}", which is not a number, so the element gives "${field}" no value`,
                        suggestion: `Bind the formatted text without data-type, and carry the number in data-seed on the component or the row: data-seed='{"${field}": …}'`
                    });
                }
            }
            return;
        }

        // A checkbox gives its checked state; text gives true for "true" in
        // any case and for "1".
        if (dataType === 'boolean') {
            if (element.type === 'checkbox') {
                return element.checked;
            }
            return /^(true|1)$/i.test(content);
        }

        if (dataType === 'json') {
            try {
                return JSON.parse(content);
            } catch (e) {
                console.warn('[SSRManager] Invalid JSON in SSR element:', content);
                return;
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
 * WF-810 (development builds), once per component name: a component inside a
 * data-ssr="true" component, with no data-ssr of its own, does not adopt, so
 * markup text is a default its state replaces. Notes the text and list rows
 * it shows as it mounts, and speaks when some of them are gone, with nothing
 * in their place, once the page has settled. Only what data-ssr="true" would
 * have kept counts: a plain path to declared state. Markup that arrives after
 * the outer component went live is the client's, as are the rows of a list
 * that is not server-rendered. Attached here so production carries no method.
 */
if (__DEV__) SSRManager.prototype._watchUnmarked = function (element, name, definition) {
    const key = 'unmarked:' + name;
    if (this.wildflower._hasAttr(element, 'ssr') || warnedNoSource.has(key)) return;
    const outer = element.parentElement && element.parentElement.closest(this._sel('ssr', 'true'));
    if (!outer || (outer._ssrPhase && outer._ssrPhase !== SSRPhase.PROTECTED)) return;
    const component = this._sel('component');
    const lists = this._sel('list') + ',' + this._sel('query');
    const row = element.closest(lists);
    if (row && !row.closest(component)?.matches(this._sel('ssr', 'true'))) return;
    const own = (el) => el.closest(component) === element && !el.parentElement.closest(lists + ',' + component).matches(lists);
    const statePath = (raw) => {
        const path = this._statePath(raw);
        return path && !(definition.computed && path.split('.')[0] in definition.computed) ? path : null;
    };
    const shown = [];
    const bound = this._sel('bind');
    element.querySelectorAll(bound).forEach(el => {
        const path = own(el) && statePath(this._attr(el, 'bind'));
        const text = path && el.textContent.trim();
        if (text) shown.push([el, () => !el.textContent.trim(), `data-bind="${path}" (it showed "${text.slice(0, 40)}")`]);
    });
    const rows = (el) => this._rowsOf(el).filter(r => r.matches(bound) || r.querySelector(bound)).length;
    element.querySelectorAll(this._sel('list')).forEach(el => {
        const path = own(el) && !this.wildflower._hasAttr(el, 'query') && statePath(this._attr(el, 'list'));
        const count = path && rows(el);
        if (count) shown.push([el, () => !rows(el), `data-list="${path}" (it showed ${count} row${count > 1 ? 's' : ''})`]);
    });
    if (!shown.length) return;
    setTimeout(() => {
        const lost = shown.find(([el, gone]) => el.isConnected && gone());
        if (!lost || warnedNoSource.has(key)) return;
        warnedNoSource.add(key);
        wfError(WF_ERRORS.SSR_NESTED_UNMARKED, {
            warn: true,
            context: `Component "${name}": ${lost[2]} is empty now. The component is inside a data-ssr="true" component and has no data-ssr of its own, so it started from its declared state`,
            suggestion: `Put data-ssr="true" on the element with data-component="${name}" if the server rendered this content, or data-ssr="false" if it was a placeholder`
        });
    }, 1500);
};

/**
 * An empty class, exported so that code importing the name loads. The
 * framework creates none.
 */
export class SSRProtectionContext {}

export default SSRManager;
