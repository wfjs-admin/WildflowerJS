/**
 * WildflowerJS Core
 *
 * Main class definition with constructor, configuration, and public API.
 * Additional methods are added via prototype mixins from other source files.
 *
 * @module
 */

// Import core dependencies
import { StoreManager } from '../state/StoreManager.js';
import { diagnosticLog, reportDiagnostic, parseWfPrefix } from './wfUtils.js';
// Script-tag globals (window.WF_ERRORS, wfError, ...): a side-effect import
// here, so every tier keeps them and headless bundles of the graph do not.
import './wfGlobals.js';

const WILDFLOWER_DEBUG = false;

// WF_ERRORS, wfError(), pathResolver, objectUtils, and arrayDetector are defined in wfUtils.js (loaded first in build)


export class WildflowerJS
{

    /**
     * Create a new WildflowerJS instance
     * @param {HTMLElement|Document|string} root - Root element, document, or selector for the app
     * @param {Object} options - Configuration options
     */
    constructor(root, options = {})
    {
        // Store reference to the root element.
        //
        // Headless: `root === null` with no `document` in scope (a Web Worker,
        // a DOM-less test host) creates an instance that never scans, never
        // installs document listeners and never auto-initialises. Stores,
        // computeds, methods and subscriptions work exactly as on a page; that
        // is what the thread extension's worker half runs on. A null root WITH
        // a document is still the error it always was.
        this._headless = root === null && typeof document === 'undefined';
        this.root = typeof root === 'string' ? document.querySelector(root) : root;

        if (!this.root && !this._headless)
        {
            throw new Error(`Root element not found: ${root}`);
        }

        // Initialize options
        // In minified builds, __DEV__ is defined by Terser (true for dev, false for prod)
        // In unminified source, __DEV__ is undefined so we default to false
        // The ...options spread allows data-debug attribute to override this default
        this.options = {
            debug: typeof __DEV__ !== 'undefined' ? __DEV__ : false,
            autoInit: true,
            errorHandling: 'log', // 'log', 'throw', or 'silent'
            useWfPrefixOnly: false, // When true, only process data-wf-* attributes (ignore data-*)
            wfPrefixNames: null, // A list of base names ('action'): only those are read as data-wf-* alone
            strictProps: false, // When true, throw on prop validation failures even in production
            subscribeTimeout: 5000, // Default timeout (ms) for waiting on subscribed stores
            forceCSPMode: false, // When true, always use CSP-safe expression evaluation
            htmlSanitizer: null, // Optional function to sanitize data-bind-html content
            ...options
        };

        // HTML sanitizer hook for data-bind-html (XSS protection)
        this._htmlSanitizer = this.options.htmlSanitizer || null;
        this._htmlSanitizerWarned = false;

        // =============================================================================
        // CSP Detection - MUST happen before ANY expression evaluation
        // This enables WildflowerJS to work in environments with strict Content Security
        // Policy headers that block `unsafe-eval`.
        // =============================================================================
        this._useCSPSafeEvaluation = this.options.forceCSPMode || this._detectCSPRestrictions();

        // Cache for AST-based evaluators when in CSP mode
        if (this._useCSPSafeEvaluation) {
            this._astCache = new Map();
            if (typeof __DEV__ !== 'undefined' && __DEV__) {
                console.info('[WF] CSP-safe expression evaluation enabled');
            }
        }

        // Debug mode
        this.debug = this.options.debug;
        // Debug asked for (data-debug, or debug: true), not the dev build's
        // default: the SSR manager's progress lines print only then. A
        // production build prints none (console.log is stripped), so it
        // keeps no record.
        if (__FEATURE_SSR__ && __DEV__) this._debugOptIn = !!options && options.debug === true;

        // Framework version, stamped from package.json at build time (__VERSION__
        // is a build-time define, like __DEV__). Read it as wildflower.version.
        this.version = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';

        // Which tier file this is ('nano', 'mini', 'mini-pool', 'lite',
        // 'core', 'spa' or 'full'), and the eight capabilities that differ
        // between tiers: lists, pools (with the frame loop that runs tick()),
        // plugins, portals, transitions, router, query, ssr. Both are stamped
        // at build time from the output file (__TIER__, __CAPS__). Extensions
        // read features to learn what the build can do.
        this.tier = typeof __TIER__ !== 'undefined' ? __TIER__ : null;
        this.features = Object.freeze(Object.assign({}, typeof __CAPS__ !== 'undefined' ? __CAPS__ : null));

        // Development builds: every coded diagnostic as data, newest last
        // (see diagnosticLog in wfUtils), and diagnostic(d), which an
        // extension calls to print and record its own coded diagnostic in
        // the framework's format. Neither is present in production builds;
        // an extension feature-detects diagnostic and prints its own line.
        if (__DEV__) {
            this.diagnostics = diagnosticLog;
            this.diagnostic = reportDiagnostic;
        }

        // Deferred init() sequences scheduled, waiting on stores, or running;
        // whenInitialized() resolves when it returns to 0 (FrameworkInit).
        this._initsPending = 0;

        // Strict props mode (throw on validation failure even in production)
        this.strictProps = this.options.strictProps;

        // Track all registered components (definitions and instances)
        this.componentDefinitions = new Map();
        this.componentInstances = new Map();

        // Track active portals for cleanup - componentId -> [{ source, target, content }]
        // Only initialized when portal feature is enabled
        if (__FEATURE_PORTALS__) {
            this._activePortals = new Map();
        }

        // Track component hierarchy
        this.componentParents = new Map(); // child ID -> parent ID
        this.componentChildren = new Map(); // parent ID -> [child IDs]

        // Consolidated template cache - single structure for all template-related caching
        this._templateCache = {
            lists: new Map(),         // List-specific templates
            compiled: new Map(),      // Pre-compiled template metadata
            extracted: new Map(),     // Pre-extracted template content
            fragmentPools: new Map(), // Pool of pre-cloned fragments
            stats: new Map()          // Pool statistics
        };
        this._listRelationships = new Map();

        // WeakMap for caching resolved configurable templates per list container
        // Using WeakMap allows automatic GC when list containers are removed from DOM
        this._resolvedTemplateCache = new WeakMap();

        this._contextRecords = null; // Created by _ensureContextSystem()
        this._contextSystemInitialized = false;

        // SSR support
        this.ssrManager = null;

        // DOM references for binding
        this.domElements = {
            bindings: [],
            conditionals: [],
            lists: [],
            models: [],
            pools: [],
        };

        // Hook for external code to prevent content updates (e.g., preserve syntax highlighting)
        this._beforeContentUpdateHooks = [];

        // Global error boundary handlers - called when errors bubble past all component boundaries
        this._globalErrorHandlers = [];

        // Event handlers
        this.eventHandlers = new Map();

        this._delegationState = new WeakMap();

        this._listParentCache = new WeakMap();

        // Store reference to RAF for cancellation
        this._renderScheduled = null;

        // Pool rendering loop state
        this._poolLoopRunning = false;
        this._poolLoopId = null;
        this._boundPoolLoopTick = null;

        // Flag to prevent HTML binding updates during component initialization
        this._isInitializingComponents = false;
        
        // Track which specific components are currently initializing (defers reactive updates during init)
        this._initializingComponentIds = new Set();

        // Components whose beforeUpdate has run ahead of a row write in the
        // write now in progress (see _beforeRowWrite).
        if (__FEATURE_LISTS__) this._earlyBefore = null;

        // How many registered components define beforeUpdate or onUpdate.
        this._updateHookDefs = 0;

        // Queue for deferred reactive updates during component initialization
        this._deferredReactiveUpdates = new Map(); // componentId -> Array of {path, newValue, oldValue}

        this.storeManager = new StoreManager(this);

        // Directive + hook state: these features ship in every build.
        this._customDirectives = new Map();
        this._directiveContexts = new WeakMap(); // element -> directive contexts
        this._hooks = new Map();

        // Plugin + dependency-injection state: only when the plugin feature is enabled.
        if (__FEATURE_PLUGINS__) {
            this._plugins = [];
            this._pluginsByName = new Map();
            this._pluginStates = new Map(); // Plugin reactive state storage
            this._providers = new Map(); // Service providers (for uses: [...])
        }
        // Entity dependents tracking is always needed (for stores and components)
        this._entityDependents = new Map(); // Unified entity->dependents tracking (components, stores, plugins)

        // Initialize when DOM is ready.
        //
        // Init is deferred one step so that every script still running in the
        // current turn (stores, components, a script's own onload handler, the
        // other DOMContentLoaded listeners) has registered before the scan.
        // Both a frame callback and a zero-delay timer give that guarantee; the
        // difference is what happens when no frame comes. Browsers suspend
        // requestAnimationFrame for a tab that is not visible, so a page opened
        // in a background tab (cmd-click, "open in new tab", session restore)
        // used to sit fully parsed and uninitialized until it was first brought
        // forward: measured 15.6 s from DOMContentLoaded on the home page, and
        // exactly as long as the tab stayed hidden. The timer is throttled in a
        // hidden tab too, but a zero-delay one still fired within 3 ms in the
        // same measurement, so the two are raced and the first to fire wins.
        // _initialize() has its own re-entry guard; the flag here just keeps the
        // loser from doing a redundant call.
        // whenIdle() must cover the deferred page-load scan from construction,
        // or a script awaiting it before init resolves early. Released by
        // _completeInitialization(), or by a throw from _initialize().
        if (!this._headless)
        {
            this._trackIdle(new Promise(resolve => { this._initIdleRelease = resolve; }));
        }

        const initAfterScripts = () => {
            let started = false;
            const go = () => {
                if (started) return;
                started = true;
                try
                {
                    this._initialize();
                }
                catch (error)
                {
                    if (this._initIdleRelease)
                    {
                        const release = this._initIdleRelease;
                        this._initIdleRelease = null;
                        release();
                    }
                    throw error;
                }
            };
            requestAnimationFrame(go);
            setTimeout(go, 0);
        };

        if (this._headless)
        {
            // Nothing to scan and no DOM to watch; entities register on demand.
        } else if (document.readyState === 'loading')
        {
            document.addEventListener('DOMContentLoaded', initAfterScripts);
        } else
        {
            initAfterScripts();
        }

        if (!this._headless) this._setupDynamicComponentDetection();


        this._expressionEvaluator = new Map(); // Stores pre-bound evaluators
        this._expressionVarsCache = new Map(); // Per-instance cache for _extractExpressionVars

        // Reserved words for expression evaluation (should not be extracted as state variables)
        this._expressionReservedWords = new Set([
            'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
            'if', 'else', 'return', 'typeof', 'instanceof', 'in', 'void', 'new', 'this',
            'Math', 'Date', 'String', 'Number', 'Boolean', 'Array', 'Object'
            // NOTE: 'external' is NOT reserved - it needs to be passed to compiled expressions
        ]);

        // Pre-initialize all lazily-created properties to stabilize V8 hidden class.
        // These are used across prototype mixins (EntitySystem, RenderingCore,
        // ComponentLifecycle, PropsSystem). Initializing here avoids hidden class
        // transitions when first assigned on hot paths.
        this._renderCounter = 0;
        this._bindingUpdateCount = 0;
        this._expressionCache = new Map();
        this._componentsToUpdate = new Set();
        this._contextsToUpdate = new Set();
        this._externalDependencies = new Map();
        this._notifyingPaths = new Set();
        this._initialRenderQueue = new Set();
        this._instanceIdCounter = 0;

        // Web Component adapter registry
        // Maps custom element tag names to { prop, event } configurations
        this._webComponentAdapters = new Map();

        // _attrSelector's per-mode caches of value-less selectors
        this._wfSelectorsDual = null;
        this._wfSelectorsExclusive = null;
    }


    /**
     * Get attribute value checking both standard and wf-prefixed versions
     * @param {HTMLElement} el - Element to check
     * @param {string} baseName - Base attribute name (e.g., 'bind', 'action', 'component')
     * @returns {string|null} - Attribute value or null if not present
     * @private
     */
    _getAttr(el, baseName) {
        // In exclusive mode, only check wf-prefixed attributes
        if (this._wfOnly(baseName)) {
            return el.getAttribute(`data-wf-${baseName}`);
        }
        // Default: the wf-prefixed version wins when present (explicit namespace
        // takes precedence), even with an empty value: data-wf-X="" is present,
        // which presence attributes (data-wf-pool-static) rely on.
        const wf = el.getAttribute(`data-wf-${baseName}`);
        return wf !== null ? wf : el.getAttribute(`data-${baseName}`);
    }

    /**
     * The base name of a framework attribute, for code that walks an element's
     * attributes (directives, key filters): 'data-wf-X' gives 'X', 'data-X'
     * gives 'X' unless exclusive mode is on, anything else null. When an
     * element carries both forms, callers skip the plain one (see
     * _wfTwinWins) so the wf form takes precedence, as in _getAttr.
     * @param {string} name - Attribute name
     * @returns {string|null}
     * @private
     */
    _wfBase(name) {
        if (name.startsWith('data-wf-')) return name.slice(8);
        if (name.startsWith('data-') && !this._wfOnly(name.slice(5))) return name.slice(5);
        return null;
    }

    /**
     * True when the base name is read only in its data-wf- form: every name
     * in exclusive mode, or a name listed in options.wfPrefixNames.
     * @param {string} baseName - Base attribute name (e.g., 'action')
     * @returns {boolean}
     * @private
     */
    _wfOnly(baseName) {
        const names = this.options.wfPrefixNames;
        return !!this.options.useWfPrefixOnly || (Array.isArray(names) && names.includes(baseName));
    }

    /**
     * True when a plain data-X attribute should be skipped because the same
     * element also carries data-wf-X (the wf form wins).
     * @private
     */
    _wfTwinWins(el, name) {
        return !name.startsWith('data-wf-') && el.hasAttribute('data-wf-' + name.slice(5));
    }

    /**
     * Check if element has either standard or wf-prefixed attribute
     * @param {HTMLElement} el - Element to check
     * @param {string} baseName - Base attribute name (e.g., 'bind', 'action', 'component')
     * @returns {boolean} - True if element has either version of the attribute
     * @private
     */
    _hasAttr(el, baseName) {
        // In exclusive mode, only check wf-prefixed attributes
        if (this._wfOnly(baseName)) {
            return el.hasAttribute(`data-wf-${baseName}`);
        }
        // Default: Check both
        return el.hasAttribute(`data-wf-${baseName}`) || el.hasAttribute(`data-${baseName}`);
    }

    /**
     * Generate CSS selector matching both standard and wf-prefixed attributes
     * @param {string} baseName - Base attribute name (e.g., 'bind', 'action', 'component')
     * @param {string} [value] - Optional attribute value to match
     * @returns {string} - CSS selector string
     * @private
     */
    _attrSelector(baseName, value) {
        const exclusive = this._wfOnly(baseName);
        if (value !== undefined) {
            // In exclusive mode, only generate wf-prefixed selector
            return exclusive
                ? `[data-wf-${baseName}="${value}"]`
                : `[data-${baseName}="${value}"],[data-wf-${baseName}="${value}"]`;
        }
        // Value-less selectors are cached per mode: some run per list row
        // (row removal, per-row closest lookups), where rebuilding the
        // string each call would cost more than the plain literal it replaces.
        // Keyed by the name's mode rather than cleared on change, so a direct
        // write to options.useWfPrefixOnly or options.wfPrefixNames stays correct.
        const cache = exclusive
            ? (this._wfSelectorsExclusive || (this._wfSelectorsExclusive = new Map()))
            : (this._wfSelectorsDual || (this._wfSelectorsDual = new Map()));
        let sel = cache.get(baseName);
        if (sel === undefined) {
            sel = exclusive ? `[data-wf-${baseName}]` : `[data-${baseName}],[data-wf-${baseName}]`;
            cache.set(baseName, sel);
        }
        return sel;
    }

    /**
     * Set the attribute prefix mode
     * @param {boolean|string|string[]} mode - true: only process data-wf-* attributes (ignore data-*).
     *                              false: process both data-* and data-wf-* (default).
     *                              A list of base names (['action'], or 'action, model' as
     *                              data-wf-prefix takes them): only those are read as
     *                              data-wf-* alone; every other attribute works in both forms.
     *
     * Use it when integrating with third-party libraries that use data-action,
     * data-bind, or other data-* attributes that conflict with WildflowerJS.
     *
     * @example
     * // Stimulus uses data-action: leave it to Stimulus, keep the rest plain
     * wildflower.setWfPrefixMode(['action']);
     * // <button data-action="click->menu#open">Stimulus</button>
     * // <button data-wf-action="myMethod">WildflowerJS</button>
     *
     * // Every attribute: data-wf-* only
     * wildflower.setWfPrefixMode(true);
     */
    setWfPrefixMode(mode) {
        const prefix = parseWfPrefix(mode);
        this.options.useWfPrefixOnly = prefix.only;
        this.options.wfPrefixNames = prefix.names;
    }

    /**
     * Register a Web Component adapter for data-model and data-bind integration.
     * Adapters map custom element tag names to their value property and change event.
     * @param {string} tagName - Custom element tag name (e.g., 'sl-input')
     * @param {Object} config - Adapter configuration
     * @param {string} [config.prop='value'] - JS property name for reading/writing the element's value
     * @param {string} [config.event='input'] - Event name fired when the element's value changes
     */
    registerAdapter(tagName, config) {
        this._webComponentAdapters.set(tagName.toLowerCase(), {
            prop: config.prop || 'value',
            event: config.event || 'input'
        });
    }

    /**
     * Get a Web Component adapter by tag name.
     * Returns a registered adapter if one exists, otherwise auto-detects
     * a smart default for custom elements based on element capabilities.
     * @param {string} tagName - Custom element tag name
     * @param {HTMLElement} [element] - Optional element instance for auto-detection
     * @returns {Object|undefined} Adapter config or undefined
     */
    getAdapter(tagName, element) {
        tagName = tagName.toLowerCase();
        const registered = this._webComponentAdapters.get(tagName);
        if (registered) return registered;

        // Smart default for unregistered custom elements:
        // Auto-detect property based on element capabilities.
        // Most web component libraries use native input/change events
        // and standard value/checked properties.
        if (element && tagName.includes('-')) {
            if (typeof element.checked === 'boolean') {
                return { prop: 'checked', event: null };
            }
            if ('value' in element) {
                return { prop: 'value', event: null };
            }
            // Fallback: check the registered class prototype.
            // Elements cloned from <template> may not be upgraded yet,
            // so instance property checks above fail. Check the class directly.
            const Ctor = customElements.get(tagName);
            if (Ctor) {
                const proto = Ctor.prototype;
                if ('checked' in proto && typeof proto.checked !== 'undefined') {
                    return { prop: 'checked', event: null };
                }
                if ('value' in proto) {
                    return { prop: 'value', event: null };
                }
            }
        }
        return undefined;
    }

    /**
     * Get or set framework configuration options
     * @param {Object} [newOptions] - Options to merge with current config (optional)
     * @returns {Object} Current configuration options
     *
     * @example
     * // Get current config
     * const config = wildflower.config();
     *
     * @example
     * // Set config options
     * wildflower.config({ subscribeTimeout: 10000 });
     */
    config(newOptions) {
        if (newOptions && typeof newOptions === 'object') {
            // Merge new options with existing
            Object.assign(this.options, newOptions);
            // The same spellings as data-wf-prefix: an array or a string of names
            if ('wfPrefixNames' in newOptions) {
                this.options.wfPrefixNames = parseWfPrefix(newOptions.wfPrefixNames).names;
            }
            // forceCSPMode must take effect at RUNTIME, not just land in the
            // options bag: every evaluation site reads the
            // _useCSPSafeEvaluation snapshot computed at construction, so
            // update it here or the documented `config({ forceCSPMode: true })`
            // call is a silent no-op. One-way switch: already-compiled
            // fast-path evaluators keep working, new compilations go through
            // the CSP-safe parser. (To skip the construction-time capability
            // probe entirely — zero CSP violation reports — set the
            // `data-csp-safe` attribute on the framework script tag instead.)
            if (newOptions.forceCSPMode === true) {
                this._useCSPSafeEvaluation = true;
                // The AST-evaluator cache is normally created in the
                // constructor's CSP branch; a runtime flip must create it too
                // or the first CSP-path compile crashes on the missing Map.
                if (!this._astCache) this._astCache = new Map();
            }
        }
        // Return a copy of current options
        return { ...this.options };
    }


    /**
     * Set a sanitizer function for data-bind-html content.
     * When configured, all HTML content rendered via data-bind-html will be
     * passed through this function before being set as innerHTML.
     *
     * @param {Function|null} fn - Sanitizer function that accepts an HTML string
     *   and returns a sanitized HTML string, or null to disable sanitization.
     *
     * @example
     * // Using DOMPurify
     * wildflower.setHtmlSanitizer(html => DOMPurify.sanitize(html));
     *
     * @example
     * // Clear sanitizer
     * wildflower.setHtmlSanitizer(null);
     */
    setHtmlSanitizer(fn) {
        this._htmlSanitizer = typeof fn === 'function' ? fn : null;
    }

    /**
     * Sanitize HTML content or pass through unchanged.
     * If a sanitizer is configured, routes content through it.
     * In dev mode, logs a one-time warning when no sanitizer is set.
     *
     * @param {string} htmlValue - The HTML string to sanitize
     * @returns {string} Sanitized (or unchanged) HTML string
     * @private
     */
    _sanitizeOrPassHTML(htmlValue) {
        if (this._htmlSanitizer) {
            return this._htmlSanitizer(htmlValue);
        }
        // One-time warning in EVERY build (console.warn survives minification).
        // Until 1.5.1 this was dev-only, so a production page rendered raw
        // HTML with no sign of it; the warning is the only hint a deployer gets.
        if (!this._htmlSanitizerWarned) {
            this._htmlSanitizerWarned = true;
            console.warn(
                '[WF] data-bind-html is rendering unsanitized HTML. ' +
                'To prevent XSS, configure a sanitizer: wildflower.setHtmlSanitizer(html => DOMPurify.sanitize(html))'
            );
        }
        return htmlValue;
    }

    /**
     * Generate a unique ID for component instances
     * @private
     */
    _generateInstanceId(componentName)
    {
        return `${componentName}-${++this._instanceIdCounter}`;
    }


    /**
     * Log a message with the specified level
     * @private
     */
    _log(level, ...args)
    {
        if (!WILDFLOWER_DEBUG && level === 'debug') return;

        const prefix = `[WF] `;

        switch (level)
        {
            case 'error':
                console.error(prefix, ...args);
                break;
            case 'warn':
                console.warn(prefix, ...args);
                break;
            case 'info':
            case 'debug':
            default:
                if (WILDFLOWER_DEBUG)
                {
                    console.log(prefix, ...args);
                }
        }
    }

    /**
     * Log an error with structured error code, context, and suggestions.
     * Delegates to the global wfError() function defined in wfUtils.js
     *
     * @param {Object} errorDef - Error definition from WF_ERRORS
     * @param {Object} options - Additional error context
     * @private
     */
    _error(errorDef, options = {}) {
        wfError(errorDef, options);
    }

    /**
     * Detect if Content Security Policy restricts dynamic code execution.
     * This must be called before any expression evaluation to enable CSP-safe mode.
     *
     * @returns {boolean} True if CSP blocks `new Function()`, false otherwise
     * @private
     */
    _detectCSPRestrictions() {
        try {
            // Attempt to create a simple function dynamically
            // If CSP blocks unsafe-eval, this will throw
            new Function('return true')();
            return false; // CSP allows new Function
        } catch (e) {
            // CSP is blocking dynamic code execution
            return true;
        }
    }



    // _setupListContexts and _handleListStateChange live in
    // rendering/ListRenderer.js. They reach WildflowerJS.prototype
    // via the mixin assembly in each index.*.js entry point.

    // ========================================================================
    // STORE FUNCTIONALITY
    // ========================================================================

    /**
     * Create a new reactive store for global state management.
     *
     * Stores are like components without DOM elements - they provide reactive
     * state that can be accessed from any component via `this.store()` or
     * `this.external()`.
     *
     * Store definitions follow the same pattern as components:
     * - `state`: Initial reactive state object
     * - `computed`: Computed properties derived from state
     * - `watch`: Watchers for state changes
     * - `init()`: Initialization lifecycle hook
     * - Custom methods at the top level (not in an actions block)
     *
     * @param {string} name - Unique name for the store
     * @param {Object} config - Store configuration object
     * @param {Object} [config.state] - Initial reactive state
     * @param {Object} [config.computed] - Computed property functions
     * @param {Object} [config.watch] - Watch handlers for state paths
     * @param {Function} [config.init] - Initialization hook
     * @returns {Object} Store context with state, methods, and utilities
     *
     * @example
     * // Create a cart store
     * const cart = wildflower.store('cart', {
     *   state: {
     *     items: [],
     *     total: 0
     *   },
     *   computed: {
     *     itemCount() { return this.state.items.length; }
     *   },
     *   addItem(item) {
     *     this.state.items.push(item);
     *     this.state.total += item.price;
     *   }
     * });
     *
     * @example
     * // Access store from component
     * wildflower.component('cart-button', {
     *   computed: {
     *     count() { return this.store('cart', 'itemCount'); }
     *   }
     * });
     */
    store(name, config = {})
    {
        return this.storeManager.store(name, config);
    }

    /**
     * Unregister a component and/or store definition by name.
     *
     * The unified teardown entry point: removes a component definition (and
     * destroys its live instances) and/or disposes a store of that name,
     * freeing the name for a fresh registration. A name can be both a component
     * and a store; both are handled. Safe to call for an unknown name.
     *
     * Primary uses: live-preview / HMR teardown before re-registering the same
     * name with a different definition, dynamic apps that swap components, and
     * tests. See also WF-215, the dev warning for a re-registration that skipped
     * this step.
     *
     * @param {string} name - The component, store and/or query name to unregister
     * @returns {boolean} True if a component or a store was removed
     *
     * @example
     * wildflower.unregister('task-manager'); // before re-registering the name
     */
    unregister(name)
    {
        if (!name || typeof name !== 'string') return false;
        // A query's controller (poll, stream, window listeners) goes with its
        // store, or a second query(name) is taken for a duplicate.
        const queryController = __FEATURE_QUERY__ && this._queryControllers && this._queryControllers.get(name);
        if (queryController) {
            this._queryTeardown(queryController);
            this._queryControllers.delete(name);
        }
        const removedComponent = this.unregisterComponent ? this.unregisterComponent(name) : false;
        const removedStore = this.storeManager && this.storeManager.unregisterStore
            ? this.storeManager.unregisterStore(name) : false;
        return removedComponent || removedStore;
    }

    /**
     * Get an existing store by name.
     *
     * @param {string} [name='app-store'] - Name of the store to retrieve
     * @returns {Object|undefined} The store context, or undefined if not found
     *
     * @example
     * const cart = wildflower.getStore('cart');
     * console.log(cart.state.items);
     *
     * @example
     * // Access default app store
     * const appStore = wildflower.getStore();
     */
    getStore(name = 'app-store')
    {
        return this.storeManager.getStore(name);
    }

    // method for tests
    _forceCompleteRender()
    {

        // Cancel any pending render. _renderScheduled is a boolean flag, not an
        // rAF handle: clearing it makes the queued microtask early-return; the
        // synchronous _render() below then commits. (No cancelAnimationFrame; it
        // would coerce the boolean to handle 1 and cancel an unrelated frame.)
        this._renderScheduled = null;

        // Mount any lists whose scheduled discovery-time mount hasn't fired yet
        // (this helper is called synchronously between scan and the initial-render
        // macrotask); "complete render" must include list bootstrap.
        if (__FEATURE_LISTS__ && this._mountLists)
        {
            this._mountLists(this.domElements.lists);
        }

        // Force render now
        if (typeof this._render === 'function')
        {
            this._render();
        }

        // Return a promise for async usage
        return Promise.resolve();
    }

    /**
     * Returns a promise that resolves when the framework has finished processing
     * all pending work: microtask effect flushes, rAF render cycles, and pool
     * flushes. Use in tests instead of arbitrary setTimeout waits, or in app
     * code when you need to read DOM after a state change.
     *
     * @returns {Promise<void>} Resolves when all pending updates are applied
     * @public
     */
    whenSettled()
    {
        return new Promise(resolve => {
            // The framework has four async layers that must all drain:
            //
            //   1. Microtask queue  : EffectScheduler.flush() is scheduled here
            //   2. setTimeout(0)    : Component init() is deferred here
            //   3. rAF              : _scheduleRender and pool flushes fire here
            //   4. Final microtask  : Effects triggered by render/pool flush
            //
            // We chain through all four layers so the returned promise
            // resolves only after the entire pipeline has quiesced.
            queueMicrotask(() => {
                setTimeout(() => {
                    requestAnimationFrame(() => {
                        queueMicrotask(resolve);
                    });
                }, 0);
            });
        });
    }

    /**
     * Get a component instance by its ID.
     * @param {string} componentId - The component's unique identifier
     * @returns {Object|undefined} The component instance, or undefined if not found
     * @public
     */
    getComponentInstance(componentId) {
        return this.componentInstances.get(componentId);
    }

    /**
     * Check if a component instance exists.
     * @param {string} componentId - The component's unique identifier
     * @returns {boolean} True if the component exists
     * @public
     */
    hasComponentInstance(componentId) {
        return this.componentInstances.has(componentId);
    }

    /**
     * Dispose the framework instance and release all resources.
     * Clears intervals, disposes registries, and removes event listeners.
     * @private
     */
    _dispose() {
        // Stop pool rendering loop
        if (this._poolLoopRunning) {
            this._poolLoopRunning = false;
            if (this._poolLoopId) {
                cancelAnimationFrame(this._poolLoopId);
                this._poolLoopId = null;
            }
        }

        // Remove the DevTools global-hook document listeners (registered in
        // Bootstrap._createDevToolsHook). The hook closes over `framework: wf`,
        // so leaving these attached pins this instance for the page's lifetime.
        if (this._devToolsListeners) {
            for (const { event, handler } of this._devToolsListeners) {
                document.removeEventListener(event, handler);
            }
            this._devToolsListeners = null;
        }

        // Dispose the records factory
        if (this._contextRecords && this._contextRecords.dispose) {
            this._contextRecords.dispose();
        }
    }

    /**
     * Inspect the application or a specific component type.
     *
     * Called with no arguments, prints a full application summary (components,
     * stores, counts) and returns { components, stores }.
     *
     * Called with a component name string, lists all instances of that component
     * with their DOM elements and state, and returns the instances array.
     *
     * @param {string} [componentName] - Optional component name to inspect
     * @returns {Object|Array} Application summary object, or array of instances
     *
     * @example
     * wildflower.inspect()          // full app summary
     * wildflower.inspect('kpi-widget')  // all instances of kpi-widget
     *
     * @public
     */
    inspect(componentName) {
        // --- Single component inspection ---
        if (componentName) {
            const instances = [];
            this.componentInstances.forEach((instance) => {
                if (instance.isVirtual) return;
                if (instance.name === componentName) {
                    instances.push(instance);
                }
            });

            console.warn(`[Wildflower] Inspecting: ${componentName} (${instances.length} instance${instances.length !== 1 ? 's' : ''})`);

            if (instances.length === 0) {
                console.warn('  No instances found.');
                return [];
            }

            instances.forEach((instance, i) => {
                const el = instance.element || instance.rootElement;
                const ctx = instance.context;
                console.warn(`  #${i + 1}`, el || '(no element)');
                if (ctx && ctx._state) {
                    const { _internal, ...visibleState } = ctx._state;
                    console.warn('     state:', visibleState);
                }
            });

            return instances;
        }

        // --- Full application inspection ---
        const componentCounts = {};
        let totalInstances = 0;

        this.componentInstances.forEach((instance) => {
            if (instance.isVirtual) return;
            const name = instance.name || 'unknown';
            componentCounts[name] = (componentCounts[name] || 0) + 1;
            totalInstances++;
        });

        const componentNames = Object.keys(componentCounts);
        const componentCount = componentNames.length;

        const storeNames = [];
        const storeStates = {};

        if (this.storeManager && this.storeManager._namedStores) {
            this.storeManager._namedStores.forEach((store, name) => {
                storeNames.push(name);
                if (store.state) {
                    const { _internal, ...visibleState } = store.state;
                    storeStates[name] = visibleState;
                }
            });
        }

        const storeCount = storeNames.length;

        // --- Output ---
        console.warn('[Wildflower] Application Inspector');

        console.warn('  Components');
        if (componentCount > 0) {
            const tableData = componentNames.map(name => ({
                Component: name,
                Instances: componentCounts[name]
            }));
            console.table(tableData);
        } else {
            console.warn('    (none)');
        }

        console.warn('  Stores');
        if (storeCount > 0) {
            storeNames.forEach(name => {
                console.warn(`    ${name}:`, storeStates[name]);
            });
        } else {
            console.warn('    (none)');
        }

        const compWord = componentCount === 1 ? 'component' : 'components';
        const instWord = totalInstances === 1 ? 'instance' : 'instances';
        const storeWord = storeCount === 1 ? 'store' : 'stores';
        console.warn(
            `  Summary: ${componentCount} ${compWord} (${totalInstances} ${instWord}), ${storeCount} ${storeWord}`
        );

        return { components: componentCounts, stores: storeStates };
    }


}

// Additional methods are added via Object.assign from mixin files
