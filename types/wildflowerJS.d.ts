/**
 * WildflowerJS TypeScript Definitions
 * A lightweight reactive framework with no build step required
 *
 * @version 1.7.0
 * @license MIT
 *
 * The script-tag bundles assign `window.wildflower`. The ESM bundles export
 * the same instance as `wildflower` and as their default export, and the
 * class as `WildflowerJS`. Surface: components, stores, plugins, pools,
 * routing (spa/full), data queries (full).
 */

// =============================================================================
// OPTIONS & CONFIGURATION
// =============================================================================

/** The framework file's tier (wildflower.tier). */
export type WildflowerTier = 'nano' | 'mini' | 'mini-pool' | 'lite' | 'core' | 'spa' | 'full';

/** The capabilities that differ between tiers (wildflower.features). */
/** One coded diagnostic, as development builds record it (wildflower.diagnostics). */
export interface WildflowerDiagnostic {
  /** The code, such as 'WF-236' */
  readonly code: string;
  readonly severity: 'warning' | 'error';
  /** What the code means */
  readonly message: string;
  /** What was being done, with the names involved */
  readonly context: string | null;
  /** How to fix it */
  readonly suggestion: string | null;
  /** The message of the error the framework caught, when there was one */
  readonly cause: string | null;
  /** The code's entry in the error reference */
  readonly docs: string;
  /** Date.now() when it was recorded */
  readonly time: number;
}

export interface WildflowerFeatures {
  /** data-list rendering */
  lists: boolean;
  /** Pools, and the frame loop that runs every tick() */
  pools: boolean;
  /** wildflower.plugin() */
  plugins: boolean;
  /** data-portal */
  portals: boolean;
  /** data-transition */
  transitions: boolean;
  /** The router (wildflower.createRouter) */
  router: boolean;
  /** wildflower.query() and data-query */
  query: boolean;
  /** Adoption of server-rendered markup */
  ssr: boolean;
}

/**
 * Options for initializing WildflowerJS
 */
export interface WildflowerOptions {
  /** Enable debug mode for detailed logging */
  debug?: boolean;

  /** Automatically initialize components on DOM ready (default: true) */
  autoInit?: boolean;

  /** Error handling strategy: 'log' | 'throw' | 'silent' */
  errorHandling?: 'log' | 'throw' | 'silent';

  /** When true, only process data-wf-* attributes (ignore data-*) */
  useWfPrefixOnly?: boolean;

  /** When true, throw on prop validation failures even in production */
  strictProps?: boolean;

  /** Enable automatic performance optimizations (default: true) */
  autoOptimize?: boolean;

  /** Milliseconds to wait for subscribed stores before init() runs (default: 5000) */
  subscribeTimeout?: number;

  /** Always evaluate binding expressions with the CSP-safe parser, never `new Function` */
  forceCSPMode?: boolean;

  /** Sanitizer applied to data-bind-html content before insertion (default: none) */
  htmlSanitizer?: ((html: string) => string) | null;

  /**
   * Move focus to the first failing field after a failed submit; where touch
   * is the main input and the on-screen keyboard is closed, scroll to it
   * instead (default: true)
   */
  focusInvalid?: boolean;

  /**
   * Default request headers for data queries, keyed by origin
   * ('https://api.example.com') or 'self' for the document's own origin.
   * A query's own `headers:` declaration wins over these.
   */
  headers?: Record<string, Record<string, string> | (() => Record<string, string>)>;

  /** Request URLs whose rows each query keeps in memory (default: 15; 0 turns the result cache off) */
  queryCacheEntries?: number;

  /** Rows retained across a query's cached URLs (default: 5000) */
  queryCacheRows?: number;

  /** Milliseconds a URL must stay current to be worth caching (default: 0, off) */
  queryCacheMinDwell?: number;
}

// =============================================================================
// STATE & COMPONENT TYPES
// =============================================================================

/**
 * Component state - can be any object with string keys
 */
export type ComponentState = Record<string, any>;

/**
 * A watch handler. `path` is the path that changed, which differs from the
 * key for a wildcard (`'*'`) or a parent path.
 */
export type WatchHandler<TCtx> = (this: TCtx, newValue: any, oldValue: any, path: string) => void;

/**
 * A watch block, shared by components, stores and plugins. Keys are state
 * paths, computed names, `'*'`, or `'store:name.path'`; append `:immediate`
 * to run once at setup. A value is a handler or `{ handler }`.
 */
export type WatchBlock<TCtx> = Record<string, WatchHandler<TCtx> | { handler: WatchHandler<TCtx> }>;

/** Options for `subscribe()` on a component, store or plugin context. */
export interface SubscribeOptions {
  /** Call once right away with the current value */
  immediate?: boolean;
  /** Unsubscribe after the first call */
  once?: boolean;
}

/**
 * `this` inside a component's hooks, computeds, watchers and methods: the
 * state fields directly, plus the context API. A state field with the name of
 * a context member has the state field's type. The component's own methods and
 * computeds are reachable untyped.
 */
export type ComponentThis<TState extends ComponentState = ComponentState> =
  (string extends keyof TState
    ? ComponentContext<TState>
    : Omit<ComponentContext<TState>, keyof TState> & TState) & Record<string, any>;

/**
 * Component definition structure
 * @template TState - The type of the component's state
 */
export type ComponentDefinition<TState extends ComponentState = ComponentState> =
  ComponentDefinitionFields<TState> & ThisType<ComponentThis<TState>>;

/** The fields of a `ComponentDefinition`. */
export interface ComponentDefinitionFields<TState extends ComponentState = ComponentState> {
  /** Initial state for the component */
  state?: TState;

  /** Computed properties derived from state */
  computed?: Record<string, (this: ComponentThis<TState>) => any>;

  /** Lifecycle: called before bindings are processed */
  beforeInit?: (this: ComponentThis<TState>) => void;

  /** Lifecycle: called when component is initialized */
  init?: (this: ComponentThis<TState>) => void;

  /**
   * Lifecycle: called once in the frame after one in which the component
   * changed, when every change of that frame has reached the DOM. It is
   * passed nothing: read what the hook needs from `this`, or use `watch` to
   * act on one value's change.
   */
  onUpdate?: (this: ComponentThis<TState>) => void;

  /** Lifecycle: called before component is destroyed (while bindings still active) */
  beforeDestroy?: (this: ComponentThis<TState>) => void;

  /** Lifecycle: called when component is destroyed */
  destroy?: (this: ComponentThis<TState>) => void;

  /** Optional explicit type declarations for state properties (for runtime validation) */
  types?: Record<string, 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function' | 'any'>;

  /** Props configuration for parent-to-child data passing */
  props?: Record<string, PropConfig | string>;

  /** Store dependencies - names of stores this component uses */
  stores?: string[];

  /**
   * Entity pools for high-frequency reactive rendering.
   * Each pool renders plain-object data via template binding without reactive proxy overhead.
   * Access at runtime via `this.pools.poolName` inside component methods.
   * The array form declares pool names only.
   */
  pools?: Record<string, PoolConfig> | string[];

  /** Watch handlers keyed by state path; append `:immediate` to run once on init */
  watch?: WatchBlock<ComponentThis<TState>>;

  /** Stores to inject on `this.stores`; init() waits for them (see subscribeTimeout) */
  subscribe?: string[] | Record<string, string[] | boolean>;

  /** Per-component override of the store wait, in milliseconds */
  subscribeTimeout?: number;

  /** Cross-field form rules; the key is the user-facing message */
  rules?: Record<string, string | RuleConfig>;

  /** Services from plugins, injected on `this` */
  uses?: string[];

  /**
   * The component's own side of its root element. Every value is an
   * expression in the component's scope. Merged with the bindings on the tag
   * (which read the scope the tag was written in): classes are a union, the
   * root is hidden while either side hides it, and an attribute, style
   * property or directive set on both sides is the tag's.
   */
  root?: RootBlock;

  /** Lifecycle: called once for a frame in which the component changes, before the frame's first change reaches its DOM */
  beforeUpdate?: (this: ComponentThis<TState>) => void;

  /** Lifecycle: receives errors thrown by this component's methods and lifecycle hooks */
  onError?: (this: ComponentThis<TState>, error: Error, info?: any) => void;

  /** Called every animation frame, before pool flush. dt in ms (clamped to 250), now from performance.now() */
  tick?: (this: ComponentThis<TState>, dt: number, now: number) => void;

  /** Called when a subscribed store changes */
  onStoreUpdate?: (this: ComponentThis<TState>, storeName: string, path: string, newValue: any, oldValue: any) => void;

  /** Called when props passed from the parent change */
  onPropsChange?: (this: ComponentThis<TState>, info: { changed: string[]; props: Record<string, any>; previous: Record<string, any> }) => void;

  /** Called after a route change (spa and full builds); `from` is null on the first load */
  onRouteChange?: (this: ComponentThis<TState>, to: Route, from: Route | null) => void;

  /** Custom methods - available on this.context */
  [key: string]: any;
}

/** A component's `root:` block. Each value is an expression in the component's scope. */
export interface RootBlock {
  /** Class name to expression; the class is on while the expression is truthy */
  class?: Record<string, string>;
  /** Attribute name to expression, with the `data-bind-attr` rules */
  attr?: Record<string, string>;
  /** Style property (camelCase, kebab-case or `--custom`) to expression */
  style?: Record<string, string>;
  /** Shown while the expression is truthy */
  show?: string;
  /** Registered directive name to its value */
  directives?: Record<string, string>;
}

/**
 * Pool configuration — declared on a component's `pools` field.
 * Pools render collections of plain objects (no reactive proxy overhead)
 * via declarative template binding, with optional culling, FPS throttling,
 * and DOM recycling.
 */
/** Hooks passed to `getPool(name, options)`. Functions only; `this` is the owner. */
export interface PoolHookOptions<T extends Record<string, any> = Record<string, any>> {
  onAdd?: (item: T) => void;
  onRemove?: (item: T) => void;
  /** Called once on clear(), skipping onRemove */
  onClear?: (items: T[]) => void;
}

export interface PoolConfig<T extends Record<string, any> = Record<string, any>> {
  /** Initial entities to populate the pool */
  items?: T[];

  /**
   * The entity property that identifies each entity (default `id`). For a
   * component pool, a `data-key` attribute on the container wins when both
   * are given. Store and plugin pools have no container, so this is their
   * only way to set it.
   */
  key?: string;

  /** Shared props object (parent-injected data accessible from pool item templates via `props.`) */
  props?: Record<string, any>;

  /** Called when an entity is added: a component method name, or a function */
  onAdd?: string | ((item: T) => void);

  /** Called before each removal: a component method name, or a function */
  onRemove?: string | ((item: T) => void);

  /** Called once on clear(), skipping onRemove */
  onClear?: string | ((items: T[]) => void);

  /** Shape shared by every entity in the pool: state defaults, per-entity computeds, methods */
  entity?: PoolEntityShape<T>;
}

/**
 * Shared shape for every entity in a pool. Methods and computeds run with
 * `this` bound to the entity. Spawn-provided values win over `state` defaults.
 */
export interface PoolEntityShape<T extends Record<string, any> = Record<string, any>> {
  state?: Partial<T>;
  computed?: Record<string, (this: T & Record<string, any>) => any>;
  [method: string]: any;
}

/**
 * Cross-field form rule, declared under a component's `rules` field.
 * The rule's key is the user-facing message.
 */
export interface RuleConfig {
  /** Expression string, or a predicate run with the component as `this`, that must hold */
  check: string | ((this: any) => boolean);

  /** Expression string or predicate; the rule applies only while it is truthy */
  when?: string | ((this: any) => boolean);

  message?: string;

  /** Fields the message is reported against */
  fields?: string[];
}

/**
 * Runtime pool handle — returned by `this.getPool(name)` or accessed via `this.pools.name`.
 * Entities are plain objects: mutate them and let the frame loop flush, or call markDirty().
 * @template T - Shape of entities stored in this pool
 */
export interface PoolHandle<T extends Record<string, any> = Record<string, any>> {
  /** Add one entity or many (bulk add via array is a single DOM op) */
  add(item: T | T[]): T | T[];

  /** Alias of add() */
  push(item: T | T[]): T | T[];

  /** Entity count; reactive when read inside a computed (`items.length` is not) */
  readonly length: number;

  /** Iterates the entities in storage order */
  [Symbol.iterator](): Iterator<T>;

  filter(fn: (item: T) => boolean): T[];
  map<R>(fn: (item: T) => R): R[];
  find(fn: (item: T) => boolean): T | undefined;
  forEach(fn: (item: T) => void): void;
  some(fn: (item: T) => boolean): boolean;
  every(fn: (item: T) => boolean): boolean;
  reduce<R>(fn: (acc: R, item: T) => R, initial: R): R;

  /** Remove an entity by its key value */
  remove(key: string | number): void;

  /** Get an entity by its key value, or undefined if not found */
  get(key: string | number): T | undefined;

  /** Get an entity by DOM position (visual order) */
  at(index: number): T | undefined;

  /** Patch properties on an entity (sync for static pools) */
  update(key: string | number, patch: Partial<T>): void;

  /** Mark an entity as dirty — its bindings will re-evaluate on next flush */
  markDirty(key: string | number): void;

  /**
   * Goes up whenever the pool changes through its API (add/push, remove, clear,
   * update, swap, markDirty). Compare it with a value you kept to learn whether
   * the pool changed. It only increases, and the size of a step means nothing:
   * several changes may share one. A change made to an entity in place is not
   * counted until markDirty() or update() reports it. Not a reactive source:
   * markup bound to it does not update; bind `length` for markup.
   */
  readonly version: number;

  /** Swap two entities' DOM positions */
  swap(key1: string | number, key2: string | number): boolean;

  /** Remove all entities */
  clear(): void;

  /** Raw array of entities — mutate properties freely */
  readonly items: T[];

  /** Current entity count */
  readonly size: number;

  /** Shared props object (parent-injected data, accessible in templates via `props.`) */
  props: Record<string, any>;

  /** Get the DOM element for an entity by key */
  getElement(key: string | number): HTMLElement | undefined;

  /** Callback fired when the pool's contents change (add/remove/clear) */
  onChange: ((pool: PoolHandle<T>) => void) | null;
}

/**
 * Prop configuration for component props
 */
export interface PropConfig {
  /** The type of the prop */
  type?: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function' | 'any';

  /** Whether the prop is required */
  required?: boolean;

  /** Default value if not provided */
  default?: any;

  /** Custom validation function */
  validator?: (value: any) => boolean;
}

/**
 * jQuery-like wrapper returned by `this.$el()`, scoped to the component element.
 * Event handlers registered through it are removed when the component is destroyed.
 */
export interface DollarEl {
  /** First matched element, or null */
  readonly el: HTMLElement | null;
  readonly length: number;
  get(index: number): HTMLElement | undefined;
  each(fn: (el: HTMLElement, index: number) => void): DollarEl;
  addClass(names: string): DollarEl;
  removeClass(names: string): DollarEl;
  toggleClass(name: string): DollarEl;
  css(prop: string, value: string): DollarEl;
  css(props: Record<string, string>): DollarEl;
  attr(name: string, value: string): DollarEl;
  text(value: string): DollarEl;
  /** Sets innerHTML and scans the result for components */
  html(value: string): DollarEl;
  /** Sets the value and dispatches `input`, so `data-model` sees it */
  val(value: string): DollarEl;
  show(): DollarEl;
  hide(): DollarEl;
  on(event: string, handler: (event: Event) => void): DollarEl;
  off(event: string, handler?: (event: Event) => void): DollarEl;
  trigger(event: string): DollarEl;
  find(selector: string): DollarEl;
  parent(): DollarEl;
  closest(selector: string): DollarEl;
  children(): DollarEl;
}

/**
 * Component context - the 'this' context inside component methods
 * @template TState - The type of the component's state
 */
export interface ComponentContext<TState extends ComponentState = ComponentState> {
  /** Component ID */
  id: string;

  /** Component name */
  name: string;

  /** Reactive state object */
  state: TState;

  /** Reference to the root DOM element */
  element: HTMLElement;

  /** Parent component instance (if nested) */
  parent?: ComponentInstance;

  /** Child component instances */
  children: ComponentInstance[];

  /** Read-only props from data-prop-* / data-props */
  readonly props: Record<string, any>;

  /**
   * Pool handles for any pools declared in the component definition's `pools` field.
   * Access as `this.pools.poolName` inside component methods.
   */
  pools: Record<string, PoolHandle>;

  /**
   * Get a pool handle by name, including markup-only pools (a `data-pool`
   * element with no entry in the `pools` field). Renamed from `pool()` in 1.3.0.
   * `options` sets the pool's hooks.
   */
  getPool<T extends Record<string, any> = Record<string, any>>(name: string, options?: PoolHookOptions<T>): PoolHandle<T> | null;

  /** Stores declared in `subscribe`, keyed by name, available once init() runs */
  stores: Record<string, StoreContext & Record<string, any>>;

  /** A store by name. State fields, computeds, and methods sit directly on the handle */
  getStore<TStore extends Record<string, any> = Record<string, any>>(
    name?: string
  ): (StoreContext<TStore> & TStore & Record<string, any>) | undefined;

  /**
   * Read, or with a value write, another entity's state by name or id
   * @param entityNameOrId - Component, store, or plugin name, or a component id
   * @param path - Property path (e.g., 'count', 'computed:total')
   * @param value - When given, the value to write
   */
  external(entityNameOrId: string, path: string, value?: any): any;

  /**
   * Emit an event to parent components
   * Parent receives via onEventName handler (e.g., emit('save') -> parent.onSave())
   * @param eventName - Name of the event
   * @param detail - Optional data to pass with the event
   */
  emit(eventName: string, detail?: any): boolean;

  /**
   * Access or update a store's state
   * @param storeName - Name of the store
   * @param path - Property path (for get) or path to set
   * @param value - Value to set (if setting)
   */
  store(storeName: string, path?: string, value?: any): any;

  /** Partial state update: a path and value, or an object of paths */
  update(pathOrUpdates: string | Partial<TState>, value?: any): void;

  /** Subscribe to state changes on a path ('' for every change). Returns an unsubscribe function */
  subscribe(
    path: string,
    callback: (newValue: any, oldValue: any, path: string) => void,
    options?: SubscribeOptions
  ): () => void;

  /** True once init() has completed */
  isReady(): boolean;

  /** Resolves once init() has completed */
  waitForReady(): Promise<void>;

  /** jQuery-like wrapper scoped to the component element */
  $el(selector?: string | Element): DollarEl;

  /** querySelector scoped to the component element */
  find(selector: string): Element | null;

  /** querySelectorAll scoped to the component element */
  findAll(selector: string): NodeListOf<Element>;

  /** closest() from the component element */
  closest(selector: string): Element | null;

  /** The list row (or pool entity) whose element an event came from, or null */
  getItemFromEvent(event: Event): any;

  /** Re-bind data-action handlers after markup inside the component was replaced */
  rebindActions(): void;

  /** Persist state to localStorage under the component's `data-storage-key` */
  saveToStorage(): void;

  /** Restore state from localStorage */
  loadFromStorage(): void;

  /** Clear the component's error-boundary state so it renders normally again */
  resetError(): void;

  /** The list row this component was rendered inside, if any */
  readonly listItem: any;

  /** Set by data-validate-on forms */
  formValid: boolean;

  /** Field validation messages, set by data-validate-on forms */
  validationErrors: Record<string, string>;
}

/**
 * Component instance returned by getComponent methods
 * @template TState - The type of the component's state
 */
export interface ComponentInstance<TState extends ComponentState = ComponentState> {
  /** Component ID */
  id: string;

  /** Component name */
  name: string;

  /** Reactive state object */
  state: TState;

  /** Reference to the root DOM element */
  element: HTMLElement;

  /** Parent component instance (if nested) */
  parent?: ComponentInstance;

  /** Child component instances */
  children: ComponentInstance[];

  /** The component's context object with methods */
  context: ComponentContext<TState>;

  /** The component definition */
  definition: ComponentDefinition<TState>;

  /** Internal. Its members are not part of the public API. */
  stateManager: object;
}

// =============================================================================
// ROUTE MANAGER
// =============================================================================

/**
 * Options for initializing the RouteManager
 */
export interface RouteManagerOptions {
  /** Routing mode: 'history' (pushState) or 'hash' (hash-based) */
  mode?: 'history' | 'hash';

  /** Base path for the application */
  base?: string;

  /** Default route to navigate to if no match */
  defaultRoute?: string;

  /**
   * Custom scroll behavior. `savedPosition` is the position saved for the
   * entry on Back and Forward, or null. Return a position or an element's
   * selector to scroll there, or nothing to scroll in the function itself.
   */
  scrollBehavior?: (to: Route, from: Route | null, savedPosition: { x: number; y: number } | null) => ScrollTarget | null | undefined | false | void;

  /** Timeout for lazy component loading (ms) */
  loadingTimeout?: number;

  /** Callback when component loading starts */
  onLoadingStart?: (to: Route, from: Route | null) => void;

  /** Callback when component loading ends */
  onLoadingEnd?: (to: Route, from: Route | null) => void;

  /** Callback when component loading fails */
  onLoadingError?: (to: Route, error: Error) => void;

  /** Callback when component loading times out */
  onLoadingTimeout?: (to: Route, from: Route | null) => void;

  /** Run route changes inside the browser's View Transitions, where it has them */
  viewTransitions?: boolean;

  /** Centralized route configuration array */
  routes?: RouteConfig[];
}

/** Where `scrollBehavior` asks the page to scroll: a position, or an element by selector */
export type ScrollTarget = { x?: number; y?: number } | { selector: string } | { el: string };

/**
 * Route configuration object
 */
export interface RouteConfig {
  /** URL pattern (e.g., '/users/:id') */
  path: string;

  /** Optional named route identifier */
  name?: string;

  /** Route handler function */
  handler?: (context: RouteContext) => void;

  /** Lazy-loaded component factory */
  component?: () => Promise<any>;

  /** Route metadata (accessible in guards and handlers) */
  meta?: Record<string, any>;

  /** Runs before the route is entered; also receives the new route's params and query */
  beforeEnter?: (context: {
    to: Route;
    from: Route | null;
    params: Record<string, string>;
    query: Record<string, string>;
  }) => RouteGuardResult | Promise<RouteGuardResult>;

  /** Runs before the route is left */
  beforeLeave?: RouteGuard;

  /** Path to redirect to */
  redirect?: string;

  /** View transition type, passed to `viewTransitionStart`; false turns the transition off for this route */
  transition?: string | false;

  /** Route aliases */
  alias?: string | string[];

  /** Default parameter values */
  defaults?: Record<string, string>;

  /** Nested child routes */
  children?: RouteConfig[];
}

/**
 * Current route information
 */
export interface Route {
  /** Full path */
  path: string;

  /** Route name, or null when the route has none */
  name?: string | null;

  /** Extracted route parameters */
  params: Record<string, string>;

  /** Query string parameters */
  query: Record<string, string>;

  /** Route metadata, `{}` when the route has none */
  meta: Record<string, any>;

  /** Hash fragment with its '#', or '' when the address has none */
  hash?: string;
}

/**
 * Context passed to route handlers
 */
export interface RouteContext {
  /** Extracted route parameters */
  params: Record<string, string>;

  /** Query string parameters */
  query: Record<string, string>;

  /** Full path */
  path: string;

  /** Hash fragment with its '#', or '' when the address has none */
  hash: string;

  /** The matched route's metadata */
  meta?: Record<string, any>;

  /** The route being left, or null on the first load */
  from: Route | null;
}

/** What a guard answers: nothing or true to proceed, false to cancel, a path (with or without a query) to redirect */
export type RouteGuardResult = void | undefined | boolean | string | { path: string; query?: Record<string, unknown> };

/**
 * Navigation guard function; may be async
 */
export type RouteGuard = (context: {
  to: Route;
  from: Route | null;
}) => RouteGuardResult | Promise<RouteGuardResult>;

/**
 * After-navigation hook
 */
export type AfterHook = (context: { to: Route; from: Route | null }) => void;

/** Options for `router.navigate()` */
export interface NavigateOptions {
  /** Replace the current history entry instead of adding one */
  replace?: boolean;
  /** Query parameters, added to any in the URL */
  query?: Record<string, unknown>;
  /** Hash fragment, with or without its '#' */
  hash?: string;
  /** Data saved with the history entry; must be structured-cloneable */
  state?: Record<string, any>;
  /** Skip the view transition for this navigation */
  skipTransition?: boolean;
}

/** The router's view transition events and the data each listener receives */
export interface RouterEvents {
  viewTransitionStart: { from: string | null; to: string | null; transition: any; transitionType: string };
  viewTransitionEnd: { from: string | null; to: string | null };
  viewTransitionError: { error: unknown; from: string | null; to: string | null };
}

/**
 * Route Manager class for client-side routing
 */
export interface RouteManager {
  /** Current route */
  readonly currentRoute: Route | null;

  /** Previous route */
  readonly previousRoute: Route | null;

  /** Whether the router has been initialized */
  readonly isInitialized: boolean;

  /** Whether the browser has the View Transition API */
  readonly viewTransitionsAvailable: boolean;

  /** Whether view transitions are turned on and available */
  readonly viewTransitionsEnabled: boolean;

  /** The browser's ViewTransition while one is running, or null */
  readonly currentTransition: any;

  /** Turn view transitions on or off */
  setViewTransitions(enabled: boolean): void;

  /**
   * Listen for a view transition event
   * @returns A function that removes the listener
   */
  on<K extends keyof RouterEvents>(eventName: K, callback: (data: RouterEvents[K]) => void): () => void;

  /**
   * Load routes from configuration array
   * @param routes - Array of route configurations
   */
  loadRoutes(routes: RouteConfig[]): this;

  /**
   * Register a route handler
   * @param pattern - URL pattern (e.g., '/users/:id')
   * @param handlerOrConfig - Handler function or route config
   */
  onRoute(pattern: string, handlerOrConfig: ((context: RouteContext) => void) | Omit<RouteConfig, 'path'>): this;

  /**
   * Register a global before-navigation guard. Register it before `init()`
   * for it to run on the first page.
   * @param guard - Guard function
   */
  beforeEach(guard: RouteGuard): void;

  /**
   * Register a global after-navigation hook
   * @param hook - Hook function
   */
  afterEach(hook: AfterHook): void;

  /**
   * Add a route alias
   * @param aliasPath - The alias path
   * @param targetPath - The target path to redirect to
   */
  alias(aliasPath: string, targetPath: string): this;

  /**
   * Start the router and match the current URL. `createRouter()` with a
   * `routes` array calls it for you.
   */
  init(): void;

  /**
   * Generate URL for a named route
   * @param name - Route name
   * @param params - Route parameters
   * @param query - Query parameters
   * @param hash - Hash fragment, with or without its '#'
   */
  getRouteUrl(name: string, params?: Record<string, string | number>, query?: Record<string, unknown>, hash?: string): string | null;

  /**
   * Check if the current path is a path or below it
   * @param path - The path, such as '/docs'
   * @param options - `exact` matches the path alone
   */
  isActive(path: string, options?: { exact?: boolean }): boolean;

  /**
   * Get the current route
   */
  getCurrentRoute(): Route | null;

  /**
   * Navigate to a URL or a named route
   * @param to - URL, or a route's name with its params and query
   * @param options - Navigation options
   */
  navigate(
    to: string | { name: string; params?: Record<string, string | number>; query?: Record<string, unknown> },
    options?: NavigateOptions
  ): Promise<void>;

  /** Cancel a navigation that is still waiting on its guards */
  abortNavigation(): void;

  /**
   * Destroy the router (remove event listeners)
   */
  destroy(): void;
}

// =============================================================================
// STORE MANAGER
// =============================================================================

/**
 * `this` inside a store's hooks, computeds, watchers and methods: the state
 * fields directly, plus the store API. A state field with the name of a store
 * member has the state field's type. The store's own methods and computeds
 * are reachable untyped.
 */
export type StoreThis<TState extends Record<string, any> = Record<string, any>> =
  (string extends keyof TState
    ? StoreContext<TState>
    : Omit<StoreContext<TState>, keyof TState> & TState) & Record<string, any>;

/**
 * Store configuration object
 */
export type StoreConfig<TState extends Record<string, any> = Record<string, any>> =
  StoreConfigFields<TState> & ThisType<StoreThis<TState>>;

/** The fields of a `StoreConfig`. */
export interface StoreConfigFields<TState extends Record<string, any> = Record<string, any>> {
  /** Initial store state */
  state: TState;

  /** Computed properties derived from state */
  computed?: Record<string, (this: StoreThis<TState>) => any>;

  /** Watch handlers for state changes, as a component's */
  watch?: WatchBlock<StoreThis<TState>>;

  /** Lifecycle: called when store is initialized; may be async */
  init?: (this: StoreThis<TState>) => void | Promise<void>;

  /** Called for changes on the paths named in `subscribe` */
  onStoreUpdate?: (this: StoreThis<TState>, storeName: string, path: string, newValue: any, oldValue: any) => void;

  /**
   * Receives errors from the store's init(), computeds, watchers, tick() and
   * methods. With it, a throwing method returns undefined; without it, the
   * error is thrown to the caller.
   */
  onError?: (this: StoreThis<TState>, error: Error, info?: any) => boolean | void;

  /** Other stores this store reads through `this.stores` */
  subscribe?: string[] | Record<string, string[] | boolean>;

  /** localStorage key. With autoSave, state is written on every change and restored on load */
  storageKey?: string;
  autoSave?: boolean;

  /** Lifecycle: called before the store is destroyed */
  beforeDestroy?: (this: StoreThis<TState>) => void;

  /** Lifecycle: called when the store is destroyed */
  destroy?: (this: StoreThis<TState>) => void;

  /** Called every animation frame. dt in ms (clamped to 250), now from performance.now() */
  tick?: (this: StoreThis<TState>, dt: number, now: number) => void;

  /**
   * Entity pools. A store has no DOM, so its pools are data only: the pool
   * API without rendering, keyed on `id`. Access as `this.pools.poolName`.
   */
  pools?: Record<string, PoolConfig> | string[];

  /** Store methods (actions) - defined at top level, not in separate 'actions' block */
  [key: string]: any;
}

/**
 * Store context - the 'this' context inside store methods
 */
export interface StoreContext<TState extends Record<string, any> = Record<string, any>> {
  /** Reactive state object */
  state: TState;

  /**
   * Bulk update state
   * @param pathOrUpdates - Path string or updates object
   * @param value - Value if path string provided
   */
  update(pathOrUpdates: string | Partial<TState>, value?: any): void;

  /**
   * Reset state to initial values
   */
  reset(): void;

  /**
   * Subscribe to state changes
   * @param path - Path to watch ('' for every change)
   * @param callback - Callback function
   * @param options - Subscription options
   * @returns Unsubscribe function
   */
  subscribe(
    path: string,
    callback: (newValue: any, oldValue: any, path: string) => void,
    options?: SubscribeOptions
  ): () => void;

  /**
   * Check if store is ready/initialized
   */
  isReady(): boolean;

  /**
   * Wait for store to be ready
   */
  waitForReady(): Promise<void>;

  /** The stores named in the store's `subscribe` field. */
  stores: Record<string, StoreContext & Record<string, any>>;

  /** Data-only pool handles for the pools declared in the store's `pools` field. */
  pools: Record<string, PoolHandle>;

  /** Get one of the store's pool handles by name. `options` sets the pool's hooks. */
  getPool<T extends Record<string, any> = Record<string, any>>(name: string, options?: PoolHookOptions<T>): PoolHandle<T> | null;
}

// =============================================================================
// PLUGIN SYSTEM
// =============================================================================

/**
 * Plugin install function
 */
export type PluginInstallFn = (framework: WildflowerJS, options?: any) => void;

/**
 * Plugin object with install method
 */
export interface PluginObject {
  /** Install function called when plugin is registered. Optional since 1.5.1: a plugin that is only state, computed, and methods needs none */
  install?: PluginInstallFn;

  /** Plugin name (for identification) */
  name?: string;

  /** Plugin version */
  version?: string;

  /** Dependencies on other plugins */
  uses?: string[];

  /** Initial plugin state */
  state?: Record<string, any>;

  /** Computed properties */
  computed?: Record<string, () => any>;

  /** Plugin methods */
  methods?: Record<string, Function>;

  /** Watch handlers, as a component's; a `'store:name.path'` key watches a store */
  watch?: WatchBlock<any>;

  /** Called every animation frame on the shared loop. dt in ms (clamped to 250), now from performance.now() */
  tick?: (dt: number, now: number) => void;

  /** Called before the plugin is replaced under the same name, or the framework is torn down */
  beforeDestroy?: () => void;

  /** Called when the plugin is replaced under the same name, or the framework is torn down */
  destroy?: () => void;

  /**
   * Receives errors from the plugin's computeds, watchers, tick() and
   * methods. With it, a throwing method returns undefined; without it, the
   * error is thrown to the caller.
   */
  onError?: (error: Error, info?: any) => boolean | void;

  /**
   * Entity pools. A plugin has no DOM, so its pools are data only, as a
   * store's are. Access as `this.pools.poolName` in the plugin's methods.
   */
  pools?: Record<string, PoolConfig> | string[];

  /** Top-level functions become plugin methods, callable as `wildflower.$name.method()` */
  [key: string]: any;
}

/**
 * Plugin type - can be install function or plugin object
 */
export type Plugin = PluginInstallFn | PluginObject;

// =============================================================================
// DATA QUERIES (full build)
// =============================================================================

/**
 * A refresh rung. A number polls every N seconds; 'etag:N' re-checks
 * conditionally at most every N seconds; 'fresh:N' skips event-driven
 * refetches while the last sync is younger than N seconds.
 */
export type RefreshRung =
  | number | 'focus' | 'reconnect' | 'sse' | 'once'
  | `etag:${number}` | `fresh:${number}`;

/**
 * One entry in a query's `to` map, or its `create` entry
 */
export interface WriteOperation<T = any> {
  /** `:token` placeholders are filled from the item and from params */
  url: string;

  /** Defaults: PATCH for update, DELETE for delete, POST for create and any named operation */
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | (string & {});

  /** Builds the request body from the item. Nothing is sent without it */
  body?: (item: Partial<T> & Record<string, any>) => any;

  /**
   * Decides what the ok response meant. Receives the parsed body and the
   * item that was written. Return a record to reconcile it, return `item`
   * to keep what was written with no refetch, throw to reject and roll
   * back. Absent, the query refetches instead.
   */
  confirmation?: (responseBody: any, item: Partial<T> & Record<string, any>) => Partial<T> | null | undefined | void;
}

/**
 * Declaration passed to `wildflower.query(name, config)`
 */
export interface QueryConfig<T = any> {
  /** Read source: a URL with `:token` placeholders, or a function, called with no arguments, returning the rows (or a promise of them) */
  from: string | (() => any);

  /** Row identity field (default: 'id') */
  key?: string;

  /** Fills URL tokens; anything left over joins the read query string */
  params?: Record<string, any> | (() => Record<string, any>);

  /** Sent with reads and writes, never with the 'sse' stream. A function runs once per attempt */
  headers?: Record<string, string> | (() => Record<string, string>);

  /** Shapes the response, e.g. unwraps an envelope */
  select?: (data: any) => any;

  /** Rows shown before the first fetch resolves */
  initial?: T[];

  refresh?: RefreshRung | RefreshRung[];

  /** Event-stream URL for the 'sse' rung (defaults to `from` when `from` is a URL). The object form's withCredentials sends the browser's cookies to a stream on another origin */
  stream?: string | { url?: string; withCredentials?: boolean };

  /** The stream's event names the query hears, in place of unnamed messages ('message'), e.g. 'update' */
  streamEvent?: string | string[];

  /** Retries after a failed read, with backoff (default: 0) */
  retry?: number;

  /** true, or a storage key: the last confirmed rows survive a reload */
  persist?: boolean | string;

  /** Tombstone field: a truthy value on a written item removes the row and sends the delete */
  deleted?: string;

  /** Write destination: a URL string, a map of named operations, or a function doing the request */
  to?: string
    | Record<string, string | WriteOperation<T>>
    | ((item: Partial<T> & Record<string, any>) => any);

  /** Query-level body builder for update and create */
  body?: (item: Partial<T> & Record<string, any>) => any;

  /** Query-level record extractor for update and create. Receives `(body, item)` */
  confirmation?: (responseBody: any, item: Partial<T> & Record<string, any>) => Partial<T> | null | undefined | void;

  /** The operation that creates a row. The URL is the collection; a rejection removes the row */
  create?: string | WriteOperation<T>;
}

export interface RefreshOptions {
  params?: Record<string, any>;

  /** Add a page instead of replacing */
  append?: boolean;

  /** Drop current rows before the request */
  clear?: boolean;
}

/**
 * A query as returned by `getQuery()`, or bound as `$name` in markup
 */
export interface QueryHandle<T = any> {
  readonly rows: T[];
  readonly count: number;

  /** A fetch is in flight with no usable data yet */
  readonly isLoading: boolean;

  /** Data on screen the server has not yet confirmed */
  readonly isStale: boolean;

  /** The initial load failed: the failure's message */
  readonly error: string | null;

  /** A later refresh or a write failed; existing rows were kept */
  readonly syncError: string | null;

  /** Date.now() of the last confirming sync */
  readonly lastSync: number | null;

  /** Writes dispatched but not yet settled */
  readonly pendingWrites: number;

  refresh(options?: RefreshOptions): Promise<void>;

  /** Conditional refetch */
  invalidate(): Promise<void>;

  /** Apply local data with no transport */
  patch(data: Partial<T> | Partial<T>[]): void;

  /** Save the key plus the changed fields. Delete when the `deleted` field is truthy, update otherwise. Resolves once settled (the row is read from `rows`); rejects on failure */
  write(item: Partial<T> & Record<string, any>): Promise<void>;

  /** Run a named operation from the `to` map */
  write(operation: string, item: Partial<T> & Record<string, any>): Promise<void>;

  /** Add a row through the `create` entry. The temporary key is minted for you */
  create(item: Partial<T> & Record<string, any>): Promise<void>;
}

/**
 * How `data-model` reads and writes a web component: its value property and change event
 */
export interface AdapterConfig {
  prop: string;
  event: string;
  [key: string]: any;
}

// =============================================================================
// DIRECTIVE SYSTEM
// =============================================================================

/**
 * Directive context passed to directive handlers
 */
export interface DirectiveContext {
  /** The component instance */
  component: ComponentInstance;

  /** The directive's binding path */
  path: string;

  /** The resolved value */
  resolvedValue: any;

  /** Current list item (if in list context) */
  listItem?: any;

  /** Current list index (if in list context) */
  listIndex?: number | null;

  /** Parent contexts */
  parentContexts: any[];
}

/**
 * Custom directive handlers
 */
export interface DirectiveHandlers {
  /**
   * Called when directive is first bound to element
   * @param element - The DOM element
   * @param value - The directive value
   * @param context - Directive context
   */
  init?: (element: HTMLElement, value: string, context: DirectiveContext) => void;

  /**
   * Called when the directive value updates
   * @param element - The DOM element
   * @param value - The new directive value
   * @param context - Directive context
   * @param oldValue - The previous value
   */
  update?: (element: HTMLElement, value: string, context: DirectiveContext, oldValue: string) => void;

  /**
   * Called when element is removed from DOM
   * @param element - The DOM element
   * @param value - The directive value
   * @param context - Directive context
   */
  destroy?: (element: HTMLElement, value: string, context: DirectiveContext) => void;
}

// =============================================================================
// HOOK SYSTEM
// =============================================================================

/**
 * Available hook names
 */
export type HookName =
  | 'component:beforeInit'
  | 'component:afterInit'
  | 'component:beforeUpdate'
  | 'component:afterUpdate'
  | 'component:beforeDestroy'
  | 'component:afterDestroy'
  | 'component:onPropsChange'
  | 'component:onStateChange';

/**
 * Hook handler function
 */
export type HookHandler = (...args: any[]) => void;

// =============================================================================
// EVENT DELEGATION
// =============================================================================

/**
 * Options for event delegation
 */
export interface EventDelegationOptions {
  /** Only trigger for exact element matches (not descendants) */
  exact?: boolean;

  /** Debounce delay in milliseconds */
  debounce?: number;

  /** Throttle delay in milliseconds */
  throttle?: number;

  /** Capture phase instead of bubble */
  capture?: boolean;

  /** Passive event listener */
  passive?: boolean;

  /** Remove after first trigger */
  once?: boolean;
}

/**
 * Event handler function for delegation
 */
export type DelegatedEventHandler = (event: Event, element: HTMLElement) => void;

// =============================================================================
// SSR MANAGER
// =============================================================================

/**
 * SSR Manager for server-side rendering support
 */
export interface SSRManager {
  /**
   * Activate SSR-rendered content (hydration)
   * @param element - Root element with SSR content
   */
  activate(element: HTMLElement): void;

  /**
   * Check if element has SSR content
   * @param element - Element to check
   */
  hasSSRContent(element: HTMLElement): boolean;

  /**
   * Get SSR state from element
   * @param element - Element with SSR state
   */
  getSSRState(element: HTMLElement): Record<string, any> | null;
}

// =============================================================================
// MAIN WILDFLOWERJS CLASS
// =============================================================================

/**
 * Main WildflowerJS class
 */
export class WildflowerJS {
  /**
   * Create a new WildflowerJS instance
   * @param root - Root element, document, or selector for the app
   * @param options - Configuration options
   */
  constructor(root: HTMLElement | Document | string, options?: WildflowerOptions);

  /** The root DOM element for this instance */
  readonly root: HTMLElement | Document;

  /** Configuration options */
  readonly options: Required<WildflowerOptions>;

  /** Debug mode flag */
  readonly debug: boolean;

  /** Framework version string, stamped from the package version at build time */
  readonly version: string;

  /** The tier this file was built as, stamped at build time */
  readonly tier: WildflowerTier;

  /**
   * The eight capabilities that differ between tiers, stamped at build time.
   * `pools` includes the frame loop that runs every tick(). Frozen.
   */
  readonly features: Readonly<WildflowerFeatures>;

  /**
   * Development builds only (undefined in production builds): every coded
   * diagnostic the framework printed, as data, newest last, keeping the
   * newest 200. Clear it with `diagnostics.length = 0`. Each entry is also
   * dispatched as a `wildflower:diagnostic` event on document.
   */
  readonly diagnostics?: WildflowerDiagnostic[];

  /**
   * Development builds only (undefined in production builds): print a coded
   * diagnostic in the framework's format and record it in `diagnostics`.
   * For extensions with their own codes; the docs link is derived from the
   * code. Returns the frozen entry.
   */
  readonly diagnostic?: (d: {
    code: string;
    severity?: 'warning' | 'error';
    message?: string;
    context?: string;
    suggestion?: string;
    data?: unknown;
    cause?: Error | string;
  }) => WildflowerDiagnostic;

  /** Internal. Its members are not part of the public API. */
  readonly contextRegistry: object;

  /** SSR manager (if enabled) */
  readonly ssrManager: SSRManager | null;

  // =========================================================================
  // COMPONENT METHODS
  // =========================================================================

  /**
   * Register a component definition
   * @param name - Unique name for the component
   * @param definition - Component configuration
   * @returns The WildflowerJS instance for chaining
   */
  component<TState extends ComponentState = ComponentState>(
    name: string,
    definition: ComponentDefinition<TState>
  ): this;

  /**
   * Get a component's context proxy by name (first match).
   * Returns a proxy where state properties are accessible directly (e.g., ctx.count).
   * @param name - Component name
   */
  getComponent(name: string): (Record<string, any> & { element: HTMLElement; id: string; name: string }) | null;

  /**
   * Get all component context proxies by name.
   * @param name - Component name
   */
  getComponents(name: string): Array<Record<string, any> & { element: HTMLElement; id: string; name: string }>;

  /**
   * Get all instances of a component type
   * @param name - Component name
   */
  getComponentsByType(name: string): ComponentInstance[];

  /**
   * Get a component instance by its id
   * @param componentId - Component ID
   */
  getComponentInstance(componentId: string): ComponentInstance | undefined;

  /**
   * Check if a component instance exists
   * @param componentId - Component ID
   */
  hasComponentInstance(componentId: string): boolean;

  /**
   * Destroy a specific component. Remove its element from the DOM as well,
   * or the next scan re-creates it.
   * @param componentId - Component ID to destroy
   */
  destroyComponent(componentId: string): void;

  /**
   * Free a component or store name so it can be registered again
   * @param name - Component or store name
   */
  unregister(name: string): void;

  // =========================================================================
  // ROUTING METHODS (spa and full builds)
  // =========================================================================

  /**
   * Create and configure a router. With a `routes` array the router
   * initializes itself; without one, register routes with onRoute() and
   * call init() yourself.
   * @param options - Router configuration
   */
  createRouter(options?: RouteManagerOptions): RouteManager;

  /** The RouteManager class, for `new wildflower.RouteManager(options)` */
  readonly RouteManager: new (options?: RouteManagerOptions) => RouteManager;

  // =========================================================================
  // STORE METHODS
  // =========================================================================

  /**
   * Create a new store
   * @param name - Store name
   * @param config - Store configuration
   */
  store<TState extends Record<string, any> = Record<string, any>>(
    name: string,
    config: StoreConfig<TState>
  ): StoreContext<TState> & TState & Record<string, any>;

  /**
   * Get an existing store by name. State fields, computeds, and methods sit
   * directly on the handle (`store.count`), alongside the StoreContext API.
   * @param name - Store name
   */
  getStore<TState extends Record<string, any> = Record<string, any>>(
    name: string
  ): (StoreContext<TState> & TState & Record<string, any>) | undefined;

  // =========================================================================
  // DATA QUERY METHODS (full build)
  // =========================================================================

  /**
   * Declare a query: where rows come from, how fresh they stay, and where
   * changes go. Markup binds it with `data-query="name"` and reads state as `$name`.
   * @param name - Query name (a noun: the data it delivers)
   * @param config - Query declaration
   * @returns The query's handle (a repeated name returns the existing
   *   handle). A declaration that is refused, because a store already has the
   *   name or `from` is neither a URL nor a function, returns null, and a
   *   development build reports why. The type leaves null out, so a valid
   *   declaration needs no check.
   */
  query<T = any>(name: string, config: QueryConfig<T>): QueryHandle<T>;

  /**
   * Get a declared query's handle
   * @param name - Query name
   */
  getQuery<T = any>(name: string): QueryHandle<T> | undefined;

  /**
   * Mark several queries out of date and refetch them. Resolves once every
   * triggered refetch has settled; inactive queries are skipped.
   */
  invalidateQueries(...names: string[]): Promise<void[]>;

  /**
   * Remove persisted query rows from localStorage. No names clears every
   * query's. Returns the number of snapshots removed.
   */
  clearPersisted(...names: string[]): number;

  // =========================================================================
  // PLUGIN METHODS
  // =========================================================================

  /**
   * Register a plugin
   * @param plugin - Plugin function or object
   * @param options - Plugin options
   */
  plugin(plugin: Plugin, options?: any): this;

  /**
   * Get a registered plugin by name
   * @param name - Plugin name
   */
  getPlugin(name: string): PluginObject | undefined;

  /**
   * Check if a plugin is registered
   * @param name - Plugin name
   */
  hasPlugin(name: string): boolean;

  /**
   * Get list of registered plugin names
   */
  listPlugins(): string[];

  // =========================================================================
  // DIRECTIVE METHODS
  // =========================================================================

  /**
   * Register a custom directive
   * @param name - Directive name (used as data-{name})
   * @param handlers - Directive lifecycle handlers
   */
  directive(name: string, handlers: DirectiveHandlers): this;

  // =========================================================================
  // HOOK METHODS
  // =========================================================================

  /**
   * Register a lifecycle hook
   * @param hookName - Name of the hook
   * @param handler - Handler function
   */
  hook(hookName: HookName, handler: HookHandler): this;

  // =========================================================================
  // DEPENDENCY INJECTION
  // =========================================================================

  /**
   * Provide a service for dependency injection
   * @param key - Service key
   * @param value - Service value
   */
  provide(key: string, value: any): this;

  /**
   * Get a provided service
   * @param key - Service key
   */
  getService(key: string): any | undefined;

  /**
   * Check if a service is provided
   * @param key - Service key
   */
  hasProvider(key: string): boolean;

  // =========================================================================
  // EVENT DELEGATION
  // =========================================================================

  /**
   * Register a delegated event handler
   * @param eventType - Event type (e.g., 'click')
   * @param selector - CSS selector to match
   * @param handler - Event handler function
   * @param options - Delegation options
   * @returns Cleanup function
   */
  on(
    eventType: string,
    selector: string,
    handler: DelegatedEventHandler,
    options?: EventDelegationOptions
  ): () => void;

  // =========================================================================
  // BATCH UPDATES
  // =========================================================================

  /**
   * Start a batch update (defers DOM updates). The returned object applies
   * or cancels the batch; `applyBatch()` and `cancelBatch()` do the same.
   */
  startBatch(): { apply(): void; cancel(): void };

  /**
   * Apply batched updates
   */
  applyBatch(): void;

  /**
   * Cancel batched updates
   */
  cancelBatch(): void;

  /**
   * Run a function as one batch: DOM updates are deferred until it returns
   * @param fn - Function performing the state changes
   */
  batch(fn: () => void): void;

  // =========================================================================
  // ERROR HANDLING
  // =========================================================================

  /**
   * Register a global error handler
   * @param handler - Error handler function
   */
  onError(handler: (error: Error, context?: any) => void): this;

  /**
   * Remove a global error handler
   * @param handler - Handler to remove
   */
  offError(handler: Function): this;

  // =========================================================================
  // UTILITY METHODS
  // =========================================================================

  /**
   * Manually rescan for item templates in a component
   * @param elementOrId - Component element or ID
   */
  rescanItemTemplates(elementOrId: HTMLElement | string): void;

  /**
   * Change options after initialization (debug, errorHandling, forceCSPMode,
   * htmlSanitizer, per-origin query headers, ...)
   * @param options - Options to merge into the current configuration
   */
  config(options?: Partial<WildflowerOptions>): WildflowerOptions;

  /**
   * Deep plain-object snapshot of reactive state, for structured clone
   * (IndexedDB, postMessage, JSON)
   * @param value - Reactive value
   */
  toRaw<T>(value: T): T;

  /**
   * Install (or with null, remove) the sanitizer applied to data-bind-html content
   * @param fn - Sanitizer function
   */
  setHtmlSanitizer(fn: ((html: string) => string) | null): this;

  /**
   * Tell data-model how a web component exposes its value
   * @param tagName - Custom element tag name (e.g. 'sl-input')
   * @param config - Its value property and change event
   */
  registerAdapter(tagName: string, config: AdapterConfig): this;

  /**
   * Get the adapter registered for a tag name
   * @param tagName - Custom element tag name
   * @param element - Optional element, for adapters that inspect the instance
   */
  getAdapter(tagName: string, element?: Element): AdapterConfig | undefined;

  /**
   * Inspect the running application, or all instances of one component type.
   * Logs a structured summary and returns the data.
   * @param componentName - Optional component name
   */
  inspect(componentName?: string): any;

  /**
   * Clean up orphaned components and contexts
   */
  garbageCollect(): void;

  /**
   * Completely destroy the framework instance
   */
  destroy(): void;

  /**
   * Initialize the framework (called automatically if autoInit is true)
   */
  init(): void;

  /**
   * Scan for new components in the DOM. Call after dynamically adding
   * HTML that contains data-component elements (e.g., after a third-party
   * library renders content, or after inserting HTML via innerHTML).
   * @param scope - Optional element or selector to limit the scan area.
   *                If omitted, scans the entire document.
   */
  scan(scope?: HTMLElement | string): void;
  /**
   * Resolves once no deferred initialization is pending: the page-load scan,
   * and the chunked remainder of a component registered after it. Resolves
   * immediately when nothing is pending. The same moment fires a
   * `wildflower:idle` event on document.
   */
  whenIdle(): Promise<void>;
  /**
   * Resolves once no component has an init() still to run: scheduled,
   * waiting on its subscribed stores (up to subscribeTimeout), or running
   * through the afterInit hook and the work an async init() awaits.
   * Resolves immediately when none is pending. On page load, await
   * whenIdle() and then this.
   */
  whenInitialized(): Promise<void>;
  /**
   * Pool tiers only: flush every drawn pool now, synchronously, the flush the
   * frame loop would run on its next frame, without the ticks. For code that
   * moves time itself, where no animation frame comes.
   */
  flushPools?(): void;

  /**
   * Returns a Promise that resolves when all pending reactive updates,
   * effect flushes, and microtasks have settled. Useful in tests and
   * after programmatic state changes that need the DOM to be up to date.
   */
  whenSettled(): Promise<void>;

  /**
   * Set exclusive WildflowerJS prefix mode
   * @param exclusive - When true, only process data-wf-* attributes
   */
  setWfPrefixMode(exclusive: boolean): void;

  /**
   * Does nothing: a registered function is never called.
   * @deprecated It will be removed in 2.0.
   */
  addBeforeContentUpdateHook(hookFn: (element: HTMLElement, content: string) => boolean): void;
}

// =============================================================================
// GLOBAL AUGMENTATION
// =============================================================================

/** `event.detail` of the `submit-invalid` event a form dispatches when a submit fails validation. */
export interface SubmitInvalidDetail {
  /** Messages by model path or rule name, as in `validationErrors`. */
  errors: Record<string, string>;
  /** The failing inputs, in document order. */
  fields: HTMLElement[];
}

declare global {
  interface HTMLElementEventMap {
    'submit-invalid': CustomEvent<SubmitInvalidDetail>;
  }

  interface Window {
    /** Global WildflowerJS class */
    WildflowerJS: typeof WildflowerJS;

    /** Global wildflower instance (if using CDN) */
    wildflower: WildflowerJS;
  }
}

// =============================================================================
// MODULE EXPORTS
// =============================================================================
//
// Every type above is exported inline where it is declared. A trailing
// `export { ... }` block re-exporting them would give a strict consumer
// (skipLibCheck off) TS2484 on each name.

/**
 * The instance every build creates: the default export of the ESM builds
 * and the `wildflower` global of the script-tag builds.
 */
export const wildflower: WildflowerJS;
export default wildflower;
