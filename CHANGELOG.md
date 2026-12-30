# Changelog

All notable changes to WildflowerJS will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

> **Per-entry detail lives at <https://www.wildflowerjs.com/changelog.html>.** Each entry below links to the full prose description on the website. Breaking changes are kept in full here so they are visible at upgrade time without leaving the package.


## [1.7.0] - 2026-12-29

### Added
- [A failed submit moves focus to the first failing field](https://www.wildflowerjs.com/changelog.html#submit-moves-focus)
- [More server-rendered rows stay in place when the page's data loads](https://www.wildflowerjs.com/changelog.html#ssr-rows-stay)
- [More bindings in a list row can use `$item`, the row's own value](https://www.wildflowerjs.com/changelog.html#row-item-value)
- [`data-render` is fully supported on a list row's own element](https://www.wildflowerjs.com/changelog.html#row-element-render)
- [A `data-with` template can also hold lists and components, and its `data-render` sections follow the object](https://www.wildflowerjs.com/changelog.html#data-with-content)
- [Actions and inputs in a `data-with` template take every modifier](https://www.wildflowerjs.com/changelog.html#data-with-modifiers)
- [`data-model="$item.name"` in a list row writes the row's `name`](https://www.wildflowerjs.com/changelog.html#model-item-field)
- [`component:onStateChange` runs for each write to a component's own state](https://www.wildflowerjs.com/changelog.html#on-state-change-hook)

### Changed
- [Every production build is about 10% smaller when minified](https://www.wildflowerjs.com/changelog.html#smaller-production-builds)
- [A form's error message clears sooner, while the user is still typing](https://www.wildflowerjs.com/changelog.html#message-clears-typing)
- [`beforeUpdate` and `onUpdate` run once for each frame in which the component changes](https://www.wildflowerjs.com/changelog.html#update-hooks-once-per-frame)
- [`component:beforeUpdate` and `component:afterUpdate` run with the component's own update hooks, and list the frame's writes in `changes`](https://www.wildflowerjs.com/changelog.html#plugin-update-hooks-per-frame)
- [Selecting a row is faster when a store holds the selection](https://www.wildflowerjs.com/changelog.html#store-selection-faster)
- [Text updates are faster on pages with no server-rendered component or data query](https://www.wildflowerjs.com/changelog.html#text-updates-faster)
- [List rows that read a store update on the same schedule as every other binding](https://www.wildflowerjs.com/changelog.html#list-store-schedule)
- [Server-rendered rows no longer get a `data-index` attribute](https://www.wildflowerjs.com/changelog.html#ssr-no-data-index)
- [A route guard that throws is reported once (WF-703)](https://www.wildflowerjs.com/changelog.html#guard-throw-once)

### Fixed
- [A `data-with` template follows its object in more cases](https://www.wildflowerjs.com/changelog.html#data-with-follows)
- [An input in a `data-with` template writes to one place](https://www.wildflowerjs.com/changelog.html#data-with-one-place)
- [A `data-with` template inside a `data-render` section stays connected when the section reopens](https://www.wildflowerjs.com/changelog.html#data-with-reopened)
- [More of a list row's `data-render` section is current when it reopens](https://www.wildflowerjs.com/changelog.html#row-render-current)
- [Submitting a form writes a child component's inputs to the child](https://www.wildflowerjs.com/changelog.html#submit-child-inputs)
- [Values go to the right elements when a server-rendered row leaves one out](https://www.wildflowerjs.com/changelog.html#ssr-row-omits-element)
- [A server-rendered list of strings or numbers is read back as those values](https://www.wildflowerjs.com/changelog.html#ssr-plain-values)

### Deprecated
- [`addBeforeContentUpdateHook()`](https://www.wildflowerjs.com/changelog.html#before-content-update-hook)


## [1.6.5] - 2026-12-28

### Added
- [Development builds warn when a binding calls a method on a store](https://www.wildflowerjs.com/changelog.html#store-method-warning)

### Fixed
- [A list row also updates when a field it looks up by key, such as `cells[col]`, changes](https://www.wildflowerjs.com/changelog.html#row-lookup-by-key)
- [In a list row, `data-show` and `data-render` follow an entry of a store's map, such as `$cart.picked[id]`](https://www.wildflowerjs.com/changelog.html#row-show-store-map)
- [A position such as `marks[0]` works as text and as a condition in list and pool rows](https://www.wildflowerjs.com/changelog.html#row-position)
- [An input bound to a position, such as `data-model="marks[0]"`, writes to that position](https://www.wildflowerjs.com/changelog.html#input-position)


## [1.6.4] - 2026-12-27

### Fixed
- [In the list draw fast path, a class that reads an optional field uses each row's own value](https://www.wildflowerjs.com/changelog.html#class-optional-field)
- [In the list draw fast path, a class in a list of strings or numbers can read the component's state](https://www.wildflowerjs.com/changelog.html#long-plain-value-lists)


## [1.6.3] - 2026-12-26

### Added
- [A form dispatches `submit-invalid` when a submit fails validation](https://www.wildflowerjs.com/changelog.html#submit-invalid)
- [Validation sets `aria-invalid` on a failing input, so a screen reader announces it as invalid](https://www.wildflowerjs.com/changelog.html#aria-invalid)

### Fixed
- [List rows also update on a change inside an object or array in component state, such as `picked.push(id)`](https://www.wildflowerjs.com/changelog.html#row-bindings-follow)
- [In a list of strings or numbers, a row's class, style, and attribute bindings can read a store or the component's state](https://www.wildflowerjs.com/changelog.html#plain-value-rows)
- [A row clears the text of a field that its new item does not have](https://www.wildflowerjs.com/changelog.html#row-field-cleared)
- [In a `data-template-key` list, an item replaced under the same key uses its own template's bindings](https://www.wildflowerjs.com/changelog.html#template-key-item-replaced)
- [Focus stays in the row being typed in when rows are added or removed above it](https://www.wildflowerjs.com/changelog.html#row-focus-stays)
- [A list whose rows read nested objects releases the objects that are replaced](https://www.wildflowerjs.com/changelog.html#list-replaced-objects-memory)
- [A form can run actions for other events, such as `reset:clear`, beside its submit action](https://www.wildflowerjs.com/changelog.html#form-other-actions)
- [Validation on blur and change updates the error marking of every field it checks](https://www.wildflowerjs.com/changelog.html#validation-marks)
- [A form validates and submits when it contains a custom element with `data-model` and no `validity` property](https://www.wildflowerjs.com/changelog.html#validation-custom-element)
- [Submitting a form writes to the component's field when a store has the same name](https://www.wildflowerjs.com/changelog.html#form-submit-shared-name)
- [`data-event-prevent` and `data-event-stop` take effect at once on a debounced action](https://www.wildflowerjs.com/changelog.html#debounced-action-timing)


## [1.6.2] - 2026-12-24

### Added
- [A route handler and a lazy component's `init()` receive the address's `hash`](https://www.wildflowerjs.com/changelog.html#handler-hash)
- [Development builds warn when an element is used inside a component that is not registered (WF-525)](https://www.wildflowerjs.com/changelog.html#unregistered-component-used)

### Changed
- [In TypeScript, `ComponentDefinition<T>` and `StoreConfig<T>` type the state fields on `this`](https://www.wildflowerjs.com/changelog.html#typed-definitions)
- [The router's typings cover named routes, view transitions, `beforeLeave`, and every callback argument](https://www.wildflowerjs.com/changelog.html#router-typings)
- [`navigate()` takes its `hash` option with or without the `#`, and a route's `redirect` carries the hash](https://www.wildflowerjs.com/changelog.html#hash-option-and-redirect)
- [A route guard that returns an object with no `path` blocks the navigation (WF-703)](https://www.wildflowerjs.com/changelog.html#guard-answers)
- [Development builds warn when `beforeEach()` is called after the router has started](https://www.wildflowerjs.com/changelog.html#late-guard-warning)

### Fixed
- [In hash mode, an address with both a query and a hash gives each its own value](https://www.wildflowerjs.com/changelog.html#hash-mode-query-and-hash)


## [1.6.1] - 2026-12-23

### Changed
- [The hot-loop warning in development builds stays silent for a single long loop (WF-216)](https://www.wildflowerjs.com/changelog.html#hot-loop-turns)

### Fixed
- [A page no longer freezes when a `data-use-template` slot on an ordinary element shows its inline fallback](https://www.wildflowerjs.com/changelog.html#slot-inline-fallback)
- [`abortNavigation()` during a route guard ends the navigation, even when the guard then redirects](https://www.wildflowerjs.com/changelog.html#abort-during-guard)
- [A component replaced from inside its own transition hook shows the new component's content](https://www.wildflowerjs.com/changelog.html#transition-replaced-component)
- [A `data-query` drops an out-of-date response's `ETag` along with its rows](https://www.wildflowerjs.com/changelog.html#late-query-response)
- [An object with a field locked by `Object.defineProperty()` can be assigned to state and read like any other object](https://www.wildflowerjs.com/changelog.html#locked-fields-in-state)


## [1.6.0] - 2026-12-22

### Added
- [Lists and bindings stay current when another library morphs the page, and after an htmx 4 swap](https://www.wildflowerjs.com/changelog.html#morphed-lists)
- [When another library's morph changes an element's `data-component`, the new component mounts on it](https://www.wildflowerjs.com/changelog.html#morphed-root-remounts)
- [Bindings, actions, and lists work in markup that htmx, Turbo, Unpoly, or Datastar puts into a component](https://www.wildflowerjs.com/changelog.html#inserted-markup)
- [A data-query's `streamEvent` option sets which named events it receives from its `'sse'` stream](https://www.wildflowerjs.com/changelog.html#query-stream-event)
- [A data-query's `stream: { url, withCredentials: true }` sends the browser's cookies to an sse stream on another origin](https://www.wildflowerjs.com/changelog.html#query-stream-credentials)
- [`data-wf-prefix` takes a list of attribute names, so a page beside Stimulus writes `data-wf-action` and leaves its other attributes unprefixed](https://www.wildflowerjs.com/changelog.html#wf-prefix-names)
- [Development builds warn when a server-rendered component or list will not start as the page shows it (WF-804 to WF-809)](https://www.wildflowerjs.com/changelog.html#ssr-adoption-warnings)
- [Development builds warn when a component inside a server-rendered one loses its server content because it has no `data-ssr` (WF-810)](https://www.wildflowerjs.com/changelog.html#ssr-nested-unmarked)
- [Development builds warn when a `$name` reference reads a component while a store or data-query has the same name (WF-524)](https://www.wildflowerjs.com/changelog.html#name-shadows-store)

### Changed
- [A server-rendered component reads its starting state from the page when it mounts](https://www.wildflowerjs.com/changelog.html#ssr-parse-at-mount)
- [Only a binding to a plain path gives a server-rendered component or data-query row a starting value](https://www.wildflowerjs.com/changelog.html#ssr-plain-paths)
- [Server-rendered checkboxes, radio groups, multiple selects, and number inputs give the same values as on the client](https://www.wildflowerjs.com/changelog.html#ssr-form-controls)
- [A form control's value wins over `data-seed`, and a `data-seed` array merges with the page's rows](https://www.wildflowerjs.com/changelog.html#ssr-seed-merge)
- [Text that is not a valid number or valid JSON in a `data-type="number"` or `"json"` element leaves the declared value, and `data-type="boolean"` reads `1` as true](https://www.wildflowerjs.com/changelog.html#ssr-data-type-unparsed)
- [A data-query's `fresh:N` window starts when the query takes its rows from server-rendered markup, so the query can skip the read at page load](https://www.wildflowerjs.com/changelog.html#query-fresh-at-adoption)
- [A page the browser restores on Back or Forward, or that Turbo, htmx 2, or Livewire restores on Back, refreshes its data-queries](https://www.wildflowerjs.com/changelog.html#query-bfcache-restore)
- [A data-query's focus refresh uses the read already running, so Firefox reads once at page load](https://www.wildflowerjs.com/changelog.html#query-focus-holds-read)
- [A burst of invalidations during a data-query's read sends only one more request](https://www.wildflowerjs.com/changelog.html#query-signal-burst)
- [Components mount after Turbo Drive or Livewire's `wire:navigate` replaces the `<body>`, however the framework script loads](https://www.wildflowerjs.com/changelog.html#body-element-swap)
- [A copy of a mounted component put back into the page, as an htmx or Turbo restore does, mounts as a component](https://www.wildflowerjs.com/changelog.html#restored-copy-mounts)
- [A data-query save that succeeds after a failed refresh reads again, and the error stays until a read succeeds](https://www.wildflowerjs.com/changelog.html#query-save-after-failed-read)

### Fixed
- [A data-query shows the rows in new server-rendered markup from an htmx swap or a Turbo Drive or Livewire visit](https://www.wildflowerjs.com/changelog.html#query-new-server-markup)
- [Inside a data-query record, a server-rendered form keeps its values, and a `data-list` renders the record's array field](https://www.wildflowerjs.com/changelog.html#query-record-form)
- [A data-query gets current data from the server when Back or Forward reloads the page](https://www.wildflowerjs.com/changelog.html#query-history-load-revalidates)
- [A server-rendered component reads the values the browser refills in its form when the user comes back to the page](https://www.wildflowerjs.com/changelog.html#ssr-restored-form-fields)
- [A server-rendered `data-bind-html` element keeps its markup](https://www.wildflowerjs.com/changelog.html#ssr-bind-html)
- [A `<script>`, `<style>`, `<noscript>`, `<link>`, or `<meta>` inside a server-rendered list is not a row](https://www.wildflowerjs.com/changelog.html#ssr-list-non-rows)
- [An array a server-rendered component binds by position (`rows.1.label`) keeps the declared rows and fields the page does not show](https://www.wildflowerjs.com/changelog.html#ssr-indexed-array-fields)
- [A server-rendered row's binding to a store that registers later keeps the server's content until the store registers](https://www.wildflowerjs.com/changelog.html#ssr-row-late-store)
- [A server-rendered empty data-query list shows no loading state](https://www.wildflowerjs.com/changelog.html#query-ssr-empty-list)
- [A list and a single-record view of one server-rendered data-query keep their rows and fields](https://www.wildflowerjs.com/changelog.html#query-record-before-list)
- [A server-rendered query row keeps its element when the page shows its key as text and the API returns a number](https://www.wildflowerjs.com/changelog.html#query-takeover-text-key)
- [`clearPersisted()` also clears saved rows held until a data-query's URL resolves](https://www.wildflowerjs.com/changelog.html#clear-persisted-waiting)
- [A `Date`, `Map`, or class instance in a write's confirmation keeps its type in the row](https://www.wildflowerjs.com/changelog.html#query-confirmation-value-types)
- [A row action clicked before its component's `init()` runs receives the row that was clicked](https://www.wildflowerjs.com/changelog.html#queued-row-action-replay)
- [An action receives its arguments after `data-render` shows its section again](https://www.wildflowerjs.com/changelog.html#render-action-arguments)
- [A component unregistered and registered again keeps working after `scan()`](https://www.wildflowerjs.com/changelog.html#reregister-actions)


## [1.5.12] - 2026-12-13

### Fixed
- [A nested object in a server-rendered row's `data-seed` keeps the fields the page binds](https://www.wildflowerjs.com/changelog.html#ssr-seed-nested-fields)


## [1.5.11] - 2026-12-12

### Fixed
- [A nested object in a server-rendered component keeps the fields the page does not bind](https://www.wildflowerjs.com/changelog.html#ssr-nested-state-fields)


## [1.5.10] - 2026-12-11

### Added
- [Development builds warn when a prop path in a list row matches a name on both the parent and the row's item (WF-523)](https://www.wildflowerjs.com/changelog.html#row-prop-path-warning)
- [A watcher that keeps changing the computed it watches is stopped after 100 calls in a row (WF-240)](https://www.wildflowerjs.com/changelog.html#watcher-loop-limit)
- [Development builds warn when two items in a list have the same key (WF-419)](https://www.wildflowerjs.com/changelog.html#list-duplicate-key-warning)

### Changed
- [A component that reads another by name reads the next component of that name when the first is destroyed](https://www.wildflowerjs.com/changelog.html#component-reader-follows-name)
- [`onStoreUpdate` is called for a change below a subscribed path](https://www.wildflowerjs.com/changelog.html#on-store-update-below-path)
- [Validation on blur and change writes `formValid` and `validationErrors`](https://www.wildflowerjs.com/changelog.html#form-valid-on-blur)
- [`beforeUpdate` and `onUpdate` run when a store, a prop, or another component the component reads changes](https://www.wildflowerjs.com/changelog.html#update-hooks-outside-changes)
- [The typings declare the parameters of `onUpdate` as optional, and the API reference shows the hook with none](https://www.wildflowerjs.com/changelog.html#on-update-no-parameters)
- [State writes no longer slow down as a component grows once a custom directive is registered on the page](https://www.wildflowerjs.com/changelog.html#directive-update-cost)

### Fixed
- [A function prop called in a child's computed returns its value on the first render](https://www.wildflowerjs.com/changelog.html#function-prop-in-computed)
- [A computed that calls `getComponent()` before the component is mounted runs again when it mounts](https://www.wildflowerjs.com/changelog.html#get-component-before-mount)
- [The record of which components read another is trimmed when a component is destroyed](https://www.wildflowerjs.com/changelog.html#component-read-record-trimmed)
- [A development build no longer keeps a removed component in memory until its settled-page check has run](https://www.wildflowerjs.com/changelog.html#dev-settle-check-release)
- [The object form of `data-bind-style`, `data-bind-class`, and `data-bind-attr` works in CSP-safe mode](https://www.wildflowerjs.com/changelog.html#csp-object-literal)
- [An unquoted hyphenated key in `data-bind-class` and `data-bind-style` works in list rows and pool rows](https://www.wildflowerjs.com/changelog.html#hyphen-key-in-rows)
- [In CSP-safe mode, an expression reads a state field that shares a browser global's name, such as `open`](https://www.wildflowerjs.com/changelog.html#csp-state-field-names)
- [A development build no longer prints WF-509 for a class, style, or render binding in a server-rendered list row](https://www.wildflowerjs.com/changelog.html#wf509-server-rendered-rows)
- [`beforeUpdate` runs before a write to a list row's field reaches the DOM](https://www.wildflowerjs.com/changelog.html#before-update-row-field)
- [A watcher on a computed is called for a change it causes itself](https://www.wildflowerjs.com/changelog.html#watcher-own-change)
- [A watcher on an array runs once for a write inside one of its entries](https://www.wildflowerjs.com/changelog.html#array-watcher-once)
- [A keyed list matches its array after `reverse()` or `sort()` followed by a removal before the page updates](https://www.wildflowerjs.com/changelog.html#list-reorder-and-remove-same-turn)
- [A keyed list with two items under one key removes the rows of items that leave](https://www.wildflowerjs.com/changelog.html#list-duplicate-keys)
- [A keyed list stops recording writes to its array when the list is removed](https://www.wildflowerjs.com/changelog.html#list-write-record-released)
- [`reverse()`, `sort()`, `fill()`, and `copyWithin()` on an array in state return the state array](https://www.wildflowerjs.com/changelog.html#array-method-returns-state)
- [A frozen array or object in state can be read](https://www.wildflowerjs.com/changelog.html#frozen-values-in-state)
- [Writing a shorter `length` to an array in state updates what read the removed entries](https://www.wildflowerjs.com/changelog.html#array-length-shrink)
- [A computed that tests a key with `in` updates when the key is added or removed](https://www.wildflowerjs.com/changelog.html#in-operator-tracked)
- [Writing `undefined` to a key that an object in state does not have adds the key](https://www.wildflowerjs.com/changelog.html#undefined-write-adds-key)
- [A string rule that reads a field by a variable in brackets uses that variable](https://www.wildflowerjs.com/changelog.html#rule-bracket-variable)
- [A component removed during its own `init()` gets no `tick()` calls and no `component:afterInit`](https://www.wildflowerjs.com/changelog.html#removed-during-init)
- [A pool's `onRemove` hook can clear the pool or add to it](https://www.wildflowerjs.com/changelog.html#pool-onremove-changes-pool)
- [Transition hooks no longer run for a component removed during the transition](https://www.wildflowerjs.com/changelog.html#transition-after-remove)
- [In CSP-safe mode, a malformed array literal is reported instead of hanging the page](https://www.wildflowerjs.com/changelog.html#csp-malformed-array)
- [In CSP-safe mode, `obj[key]` blocks `constructor` and `__proto__` when the key is an array or an object, as it does for a string](https://www.wildflowerjs.com/changelog.html#csp-blocked-key-any-type)
- [A query whose `select` throws keeps the ETag of the last response it accepted](https://www.wildflowerjs.com/changelog.html#query-select-throw-validator)
- [`abortNavigation()` during an async guard leaves the router on the route it was on](https://www.wildflowerjs.com/changelog.html#router-abort-during-guard)
- [`navigate()` to a path no route matches goes to the default route](https://www.wildflowerjs.com/changelog.html#router-default-route)
- [SSR adoption leaves a nested component's list out of the outer component's state](https://www.wildflowerjs.com/changelog.html#ssr-nested-component-list)
- [SSR adoption reads the value of a form control that has `data-type`](https://www.wildflowerjs.com/changelog.html#ssr-typed-form-control)
- [A plugin that declares `computed` and no `state` has its computed properties on `wildflower.$name`](https://www.wildflowerjs.com/changelog.html#plugin-computed-only)
- [Computeds and bindings that read a plugin follow the plugin that replaces it](https://www.wildflowerjs.com/changelog.html#plugin-replaced-readers)
- [`data-model` in portaled content honors `data-model-lazy`, `data-model-trim`, and `data-model-number`](https://www.wildflowerjs.com/changelog.html#portal-model-modifiers)


## [1.5.9] - 2026-11-24

### Added
- [Development builds warn about four markup mistakes that rendered wrong with no message (WF-509)](https://www.wildflowerjs.com/changelog.html#markup-mistake-warnings)
- [Development builds report a template that uses itself (WF-412)](https://www.wildflowerjs.com/changelog.html#template-uses-itself-warning)

### Changed
- [`onPropsChange` runs once after a block of writes, with the final values](https://www.wildflowerjs.com/changelog.html#props-refresh-per-flush)
- [The typings no longer declare the framework's internal registries](https://www.wildflowerjs.com/changelog.html#typings-internal-registries)
- [A prop at its default follows the parent once the parent has a value](https://www.wildflowerjs.com/changelog.html#prop-default-follows-parent)
- [A redirect replaces the history entry the browser arrived on](https://www.wildflowerjs.com/changelog.html#redirect-replaces-entry)
- [An import of the package is typed, and the default export is the instance](https://www.wildflowerjs.com/changelog.html#typings-default-export-instance)

### Fixed
- [Custom elements keep their own members in production builds](https://www.wildflowerjs.com/changelog.html#element-properties-production)
- [A prop fed by a parent's computed over a store updates in production builds](https://www.wildflowerjs.com/changelog.html#store-computed-child-prop-production)
- [A store no longer keeps a destroyed component in memory](https://www.wildflowerjs.com/changelog.html#destroy-disposes-computeds)
- [`wildflower.startBatch()` is defined in production builds](https://www.wildflowerjs.com/changelog.html#start-batch-production)
- [`wildflower.config({ useWfPrefixOnly: true })` takes effect in production builds](https://www.wildflowerjs.com/changelog.html#wf-prefix-option-production)
- [A prop from a parent's computed has its value on the first render](https://www.wildflowerjs.com/changelog.html#prop-parent-computed-page-load)
- [A getter or setter on a class instance in state is reactive](https://www.wildflowerjs.com/changelog.html#class-accessor-reactive)
- [`??`, `?.`, `typeof`, `in`, and `items[index]` work in a binding without parentheses](https://www.wildflowerjs.com/changelog.html#bare-expression-forms)
- [`data-bind-attr` sets `checked` and `value` as properties on form controls](https://www.wildflowerjs.com/changelog.html#bind-attr-form-control)
- [A list row writes `false` as `"false"` on a non-boolean attribute](https://www.wildflowerjs.com/changelog.html#list-row-attr-false)
- [A `null` or `undefined` entry in a list renders an empty row](https://www.wildflowerjs.com/changelog.html#list-null-entries)
- [`this.listItem` follows the row's item](https://www.wildflowerjs.com/changelog.html#list-item-follows-row)
- [An item-level computed on a server-rendered row follows component state](https://www.wildflowerjs.com/changelog.html#ssr-row-item-computed)
- [A blocked navigation leaves the address on the current route](https://www.wildflowerjs.com/changelog.html#blocked-navigation-address)
- [`navigate()` with `replace: true` adds no history entry in hash mode](https://www.wildflowerjs.com/changelog.html#hash-replace-no-entry)
- [A form rule's function can read `this` without breaking the component's types](https://www.wildflowerjs.com/changelog.html#rule-function-this-typings)
- [A list row follows its `data-template-key` field](https://www.wildflowerjs.com/changelog.html#template-key-row-follows-field)

## [1.5.8] - 2026-11-21

### Changed
- [The router leaves a link click alone when an earlier handler has called `preventDefault()` on it](https://www.wildflowerjs.com/changelog.html#router-click-prevented)
- [A `+` in a router query string reads as a space, so `?q=red+shoes` gives `q: 'red shoes'`](https://www.wildflowerjs.com/changelog.html#router-query-plus-space)

### Fixed
- [A write body sets its own `Content-Type`, and one declared for the query is not sent](https://www.wildflowerjs.com/changelog.html#write-content-type)
- [A `data-query` element in the rows of a list inside another list's rows fetches and shows its rows](https://www.wildflowerjs.com/changelog.html#query-in-nested-list-rows)
- [A `data-query` element with no `<template>` in a list row fetches and shows its record when the query is declared after the component has scanned](https://www.wildflowerjs.com/changelog.html#query-record-in-row-late-declaration)
- [A binding or computed that reads another component's state with `$other.count` or `external()` runs again when that component mounts later](https://www.wildflowerjs.com/changelog.html#external-late-mount)

## [1.5.7] - 2026-11-15

### Changed
- [A click on an action inside a list row runs less framework code](https://www.wildflowerjs.com/changelog.html#row-action-click-path)
- [A class value that is one name is applied without a regular expression](https://www.wildflowerjs.com/changelog.html#single-class-name)
- [Update and render passes are queued as promise jobs](https://www.wildflowerjs.com/changelog.html#update-render-promise-jobs)
- [A write to a list's array runs less framework code](https://www.wildflowerjs.com/changelog.html#list-write-path-check)

## [1.5.6] - 2026-11-13

### Fixed
- [A list over a prop re-renders when the parent replaces the array](https://www.wildflowerjs.com/changelog.html#props-list-replaced-array)
- [A `$store.path` prop repaints its component and fires `onPropsChange` when the store changes](https://www.wildflowerjs.com/changelog.html#store-prop-repaints)
- [JSON `data-props` keep array and object values instead of passing them as strings](https://www.wildflowerjs.com/changelog.html#json-props-arrays-objects)
- [Binding expressions can read a component's props, as in `data-bind-attr="{ href: props.next }"`](https://www.wildflowerjs.com/changelog.html#props-in-expressions)
- [A state field named `id` is what `this.id` reads and writes](https://www.wildflowerjs.com/changelog.html#state-id-wins)
- [Removing list rows destroys the components in them, including one on the row's own element](https://www.wildflowerjs.com/changelog.html#row-components-destroyed)
- [A binding inside a component nested in a list row reads that component's computed, not the host's](https://www.wildflowerjs.com/changelog.html#row-nested-computed)
- [A `data-list` over a frozen array, such as `Object.freeze([])`, renders it](https://www.wildflowerjs.com/changelog.html#frozen-array-list)
- [`data-render` over a store path inside a list row follows the store](https://www.wildflowerjs.com/changelog.html#row-render-store-path)
- [`data-render="x"` beside `data-render="!x"` in one list row shows one or the other](https://www.wildflowerjs.com/changelog.html#row-render-pair)
- [An error inside a list's update is logged to the console](https://www.wildflowerjs.com/changelog.html#list-update-error-logged)
- [WF-220 says what to do after an assignment to a computed](https://www.wildflowerjs.com/changelog.html#wf-220-advice)
- [Development builds warn about a getter in state, which is read once and never updates](https://www.wildflowerjs.com/changelog.html#state-getter-warning)
- [A binding that calls a method on a value, such as `data-bind="price.toFixed(2)"`, renders it](https://www.wildflowerjs.com/changelog.html#binding-calls-render)
- [Development builds warn when a binding names a component method or calls a computed (WF-522)](https://www.wildflowerjs.com/changelog.html#binding-method-warning)
- [`data-bind-html="_index"` in a list row renders the position, as `data-bind` does, and so do `_length`, `_first` and `_last`](https://www.wildflowerjs.com/changelog.html#bind-html-position-names)
- [After `$el().html()` writes into a list row's position-bound `data-bind-html` element, the next list change puts the binding back in every row](https://www.wildflowerjs.com/changelog.html#el-html-list-row-repaint)
- [Typing into a `data-model` input in a server-rendered list row updates the row's other bindings, and so does any batched write to that list](https://www.wildflowerjs.com/changelog.html#ssr-list-batch-write)
- [A server-rendered list over a store that already holds different data shows the store's rows at activation](https://www.wildflowerjs.com/changelog.html#ssr-store-list-mismatch)
- [A list inside a server-rendered `$store` row shows the store's array for it when that array is empty](https://www.wildflowerjs.com/changelog.html#ssr-store-row-empty-list)
- [Bindings over a store in server-rendered list rows follow the store](https://www.wildflowerjs.com/changelog.html#ssr-rows-follow-store)
- [A list nested in a server-rendered row over an item-level computed (`data-list="chips"` with `chips(item)`) follows the computed after activation](https://www.wildflowerjs.com/changelog.html#ssr-row-list-item-computed)
- [A `data-query` in server-rendered markup whose `wildflower.query()` runs after the page is scanned keeps and adopts its server content, as when the query is declared first](https://www.wildflowerjs.com/changelog.html#ssr-query-late-declaration)
- [A `data-query` list inside a server-rendered list row adopts its server rows and follows the query](https://www.wildflowerjs.com/changelog.html#ssr-query-in-list-row)
- [In server-rendered markup, a binding over a store that registers later keeps its server state (text, HTML, attributes, classes, styles, visibility) until the store arrives, outside list rows](https://www.wildflowerjs.com/changelog.html#ssr-bind-late-store)
- [Development builds say when a binding in server-rendered markup waits on a store, plugin, or query that never registers (WF-803)](https://www.wildflowerjs.com/changelog.html#ssr-entity-never-registers)
- [A `data-bind-class` object removes a class it names whose value is false, even when the markup already carried that class](https://www.wildflowerjs.com/changelog.html#bind-class-owns-named-keys)
- [A `data-bind-class` object key that names several classes, such as `{ 'a b': cond }`, toggles each of them](https://www.wildflowerjs.com/changelog.html#bind-class-multi-class-key)
- [A child component destroyed with `destroyComponent()` and then removed no longer keeps receiving its parent's writes to the bindings on its root](https://www.wildflowerjs.com/changelog.html#destroyed-child-root-released)
- [The development build no longer logs the SSR manager's progress lines on every page load; `data-debug` on the script tag turns them on](https://www.wildflowerjs.com/changelog.html#ssr-log-needs-debug)
- [A store with `storageKey`, a component with `data-storage-key`, and a `data-query` with `persist` work when the browser blocks site storage](https://www.wildflowerjs.com/changelog.html#storage-blocked)
- [A store with `storageKey` saves only its own state, so one with an async `init()` is no longer counted as ready early on a later visit](https://www.wildflowerjs.com/changelog.html#store-persist-ready)
- [A list's first render no longer slows the page's first row interactions, such as the first row selections, as it did in 1.5.5](https://www.wildflowerjs.com/changelog.html#list-first-render-shape)
- [A list keeps its rows, and what was typed in them, when a store or plugin its component reads registers late](https://www.wildflowerjs.com/changelog.html#late-entity-keeps-rows)
- [A binding over a plugin that registers after the page is scanned follows the plugin](https://www.wildflowerjs.com/changelog.html#late-plugin-bindings)
- [A computed that calls `getStore()` before the store registers runs again when it does](https://www.wildflowerjs.com/changelog.html#getstore-late-store)
- [Bindings and lists over a store that is unregistered and registered again read the new store](https://www.wildflowerjs.com/changelog.html#store-reregistered)
- [`data-model="store.field"` over a store that registers after the component follows the store](https://www.wildflowerjs.com/changelog.html#model-store-alias-late)
- [In server-rendered markup, an element with `data-cloak` and a `data-show` over a store that registers later stays as the server rendered it until the store arrives](https://www.wildflowerjs.com/changelog.html#ssr-cloak-show-late-store)
- [A server-rendered list over a `$store` path follows the store when its component has other bindings](https://www.wildflowerjs.com/changelog.html#ssr-store-list-follows)
- [A class binding in a list row that reads a store follows the store](https://www.wildflowerjs.com/changelog.html#row-class-reads-store)
- [In a list row, the bindings after a `data-render` element keep writing to their own elements while that element is out of the row](https://www.wildflowerjs.com/changelog.html#row-bindings-after-render)
- [A list row's `data-render` expression that starts with `!`, such as `!done && open`, is evaluated as written](https://www.wildflowerjs.com/changelog.html#row-render-negated-expression)
- [A class binding that names a class twice, such as `"x x"`, removes the classes that are no longer named](https://www.wildflowerjs.com/changelog.html#bind-class-duplicate-names)
- [Class names may be separated by any whitespace in a class binding's array entries, a pool entity's class string, a `root:` class key, and `$el().addClass()`](https://www.wildflowerjs.com/changelog.html#class-names-any-whitespace)
- [`data-bind-class` in portal content takes an array](https://www.wildflowerjs.com/changelog.html#portal-bind-class-array)
- [A query URL token whose value is `.` or `..` counts as missing, so a read waits and a write rejects](https://www.wildflowerjs.com/changelog.html#query-token-dot-segments)
- [A query watched through a `$name.` binding keeps polling while the binding is on the page, through responses that change nothing](https://www.wildflowerjs.com/changelog.html#query-binding-keeps-active)
- [Origin-scoped header defaults read a request's origin as the browser does, and a `config({ headers })` key that is not an origin is ignored in production builds too](https://www.wildflowerjs.com/changelog.html#query-header-origins)
- [Appended pages are no longer lost when another append, a poll, or an invalidation comes while one is in flight](https://www.wildflowerjs.com/changelog.html#query-append-in-flight)
- [The promise from `refresh()`, `invalidate()`, and `invalidateQueries()` resolves once the rows are current, when a later request replaced the one it started](https://www.wildflowerjs.com/changelog.html#query-refresh-promise-current)
- [After `unregister()`, a query's unfinished work no longer lands in a query registered again under the same name](https://www.wildflowerjs.com/changelog.html#query-unregister-reregister)
- [A destroyed component that subscribed to a query is no longer held by the query](https://www.wildflowerjs.com/changelog.html#query-subscriber-released)
- [`clearPersisted()` with no names removes every query snapshot in storage, including those saved by other pages](https://www.wildflowerjs.com/changelog.html#query-clear-persisted-all)
- [A custom `persist:` key that already holds something else is left alone, and the query runs without persistence](https://www.wildflowerjs.com/changelog.html#query-persist-key-taken)
- [A `null` entry in a query response is skipped, and a repeated key keeps one row](https://www.wildflowerjs.com/changelog.html#query-null-and-repeated-rows)
- [A `select` that throws on a pushed event is recorded in `syncError`, and no longer aborts the fetch in flight](https://www.wildflowerjs.com/changelog.html#query-select-throws-push)
- [A source or a write that rejects with a value that cannot become text still settles the query](https://www.wildflowerjs.com/changelog.html#query-rejection-any-value)
- [A query URL token named like a built-in member, such as `:toString`, waits for a value](https://www.wildflowerjs.com/changelog.html#query-token-inherited-name)
- [A restored query snapshot's validator is used only when it is a string stored against a URL](https://www.wildflowerjs.com/changelog.html#query-snapshot-validator)
- [Development builds no longer throw from a diagnostic when a query param cannot be serialized as JSON, such as a BigInt](https://www.wildflowerjs.com/changelog.html#query-param-not-serializable)
- [A query row key matches in either spelling, so a write keyed `'1'` edits the row keyed `1`](https://www.wildflowerjs.com/changelog.html#query-key-spelling)
- [A query read answered 204 means no rows, and an empty 200 is an error that says the response had no body](https://www.wildflowerjs.com/changelog.html#query-empty-read)
- [Registering a query name a second time no longer starts a fetch](https://www.wildflowerjs.com/changelog.html#query-duplicate-registration)
- [The page-revisit cache keeps its own copy of each row, so an unsaved edit made in a row does not come back as the server's answer](https://www.wildflowerjs.com/changelog.html#query-cache-row-copies)
- [A retry and `invalidateQueries()` no longer fetch for a query whose last view has left](https://www.wildflowerjs.com/changelog.html#query-unwatched-no-fetch)
- [A query's stored ETags are dropped with the cached pages they belong to](https://www.wildflowerjs.com/changelog.html#query-etags-follow-cache)
- [Development builds warn when a query param holds an object, which is sent as `[object Object]` (WF-943)](https://www.wildflowerjs.com/changelog.html#query-param-object-warning)
- [A malformed percent escape in the query string, such as `?q=100%`, no longer stops the router from starting](https://www.wildflowerjs.com/changelog.html#router-malformed-query-escape)
- [`getRouteUrl()` returns `null`, and a named `navigate()` stays put, when a route param cannot go in a URL: a missing required param, `null`, an empty string, an object, `.`, or `..` (WF-713)](https://www.wildflowerjs.com/changelog.html#router-param-refused)
- [The router leaves a link to the browser when the browser reads it as another origin, such as `/\host` or a link under a cross-origin `<base>`](https://www.wildflowerjs.com/changelog.html#router-link-origin)
- [A redirect's `:name` placeholder no longer fills inside a longer one, such as `:it` in `:item`](https://www.wildflowerjs.com/changelog.html#router-redirect-placeholder)
- [A router base path matches whole segments only, so base `/app` no longer claims `/application`](https://www.wildflowerjs.com/changelog.html#router-base-boundary)
- [`getRouteUrl()` writes an array query value as repeated keys, as `navigate()` does](https://www.wildflowerjs.com/changelog.html#router-query-arrays)
- [A query write whose `body` returns a `FormData`, `URLSearchParams`, or `Blob` sends it as it is, so file uploads arrive](https://www.wildflowerjs.com/changelog.html#query-form-bodies)
- [A component inside another component keeps its own slot content; the outer one no longer moves it into the wrong container](https://www.wildflowerjs.com/changelog.html#slots-own-component)

### Changed
- [Route params arrive decoded, however the navigation arrived, and a value round-trips through `getRouteUrl()`](https://www.wildflowerjs.com/changelog.html#router-params-decoded)
- [The nano and mini builds leave out pool code they cannot use, and nano leaves out the row template compiler](https://www.wildflowerjs.com/changelog.html#nano-mini-no-pool-code)
- [WF-409 no longer warns about an empty pool the component's `pools` block declares, since such a pool may fill later by design](https://www.wildflowerjs.com/changelog.html#wf409-declared-pools-quiet)
- [Every production build is smaller than in 1.5.5, by 0.4 KB (full) to 5.0 KB (nano) in Brotli](https://www.wildflowerjs.com/changelog.html#smaller-builds)
- [A query write refused before sending rejects with its code and docs link in production; development builds keep the sentence](https://www.wildflowerjs.com/changelog.html#query-refusal-codes)
- [Five router warnings and the server-rendered slow-path note print in development builds only; "No route matched" still prints in every build](https://www.wildflowerjs.com/changelog.html#router-notes-development)
- [A production build's `window.WF_ERRORS` holds the codes that build can raise](https://www.wildflowerjs.com/changelog.html#wf-errors-per-build)

## [1.5.5] - 2026-10-31

### Added
- [`wildflower.diagnostics` and the `wildflower:diagnostic` event (development builds)](https://www.wildflowerjs.com/changelog.html#wildflower-diagnostics)
- [A warning when a list-row binding calls an item-level computed (WF-237)](https://www.wildflowerjs.com/changelog.html#wf-237)
- [Item-level computeds are callable from component code as `this.name(item)`](https://www.wildflowerjs.com/changelog.html#item-computed-calling-from-code)
- [A warning when a list-row binding names a component method (WF-516)](https://www.wildflowerjs.com/changelog.html#wf-516)
- [A warning for `data-render` on a list row's root element (WF-517)](https://www.wildflowerjs.com/changelog.html#wf-517)
- [A warning for `data-event-capture` on an action in a list row (WF-607)](https://www.wildflowerjs.com/changelog.html#wf-607)
- [A warning for `data-list` or `data-pool` on a component element (WF-518)](https://www.wildflowerjs.com/changelog.html#wf-518)
- [A warning when a nested list's dotted path and its first row disagree about where the data lives (WF-519)](https://www.wildflowerjs.com/changelog.html#wf-519)
- [A `root:` block in a component definition sets `class`, `attr`, `style`, `show` and `directives` on the component's root element from its own state, merged with the bindings on its tag (WF-520)](https://www.wildflowerjs.com/changelog.html#root-definition-block)
- [`wildflower.diagnostic()` prints and records an extension's own coded diagnostic in the framework's format (development builds)](https://www.wildflowerjs.com/changelog.html#wildflower-diagnostic)
- [`wildflower.flushPools()` writes every pool's changes to the DOM now, synchronously, without waiting for a frame](https://www.wildflowerjs.com/changelog.html#flush-pools)
- [`wildflower.whenInitialized()` resolves once no component has an `init()` still to run, store waits and an async `init()`'s awaited work included](https://www.wildflowerjs.com/changelog.html#when-initialized)
- [A warning when a binding on a nested component's root uses a name only that component has (WF-521)](https://www.wildflowerjs.com/changelog.html#wf-521)

### Changed
- [A select whose options are rendered by a list selects nothing when its value matches no option, as a select with fixed options does (it showed the first option)](https://www.wildflowerjs.com/changelog.html#select-no-match-selects-nothing)
- [A binding on a child component's root element (`data-show`, `data-render`, `data-bind`, `data-bind-class`, `data-bind-attr`, `data-bind-style`, `data-model`, a custom directive) is read in the parent's scope, whether the element is in the parent's markup, inside a `data-render` that turns on later, or appended after the parent mounted; `data-action` on the root stays the component's own handler](https://www.wildflowerjs.com/changelog.html#root-bindings-read-parent)
- [Production builds carry only the `WF_ERRORS` entries a production build can raise, so `window.WF_ERRORS` lists those codes; development builds keep the full table](https://www.wildflowerjs.com/changelog.html#wf-errors-production-subset)
- [A development build's coded diagnostic starts with the code alone, `[WF-216]` (it was `[WF WF-216]`), so tooling that searches the console for `[WF WF-` needs `[WF-`](https://www.wildflowerjs.com/changelog.html#diagnostic-prefix)
- [The message printed when reactive updates do not settle has a code, WF-238, and development builds name the computeds read in the loop](https://www.wildflowerjs.com/changelog.html#wf-238)
- [In production builds, an action in a hand-written row of a `data-list` with no `<template>` no longer receives the row's `index` and `item`; give the list a `<template>`](https://www.wildflowerjs.com/changelog.html#template-less-list-row-action)

### Fixed
- [A computed that reads no reactive state and returns a new object no longer sets off an endless update loop when two lists and a binding read it](https://www.wildflowerjs.com/changelog.html#source-less-computed-no-loop)
- [A `data-prop-*` value that could not be a state name is passed as text on a component with no component around it](https://www.wildflowerjs.com/changelog.html#prop-literal-no-parent)
- [The `component:beforeInit` and `component:afterInit` hooks fire for a page-load component with no `init()`, as they do for a dynamically mounted one](https://www.wildflowerjs.com/changelog.html#page-load-no-init-hooks)
- [No type warning when a field that starts empty (`''`) receives a number from a number input](https://www.wildflowerjs.com/changelog.html#empty-number-field-no-warning)
- [Background cleanup no longer removes handlers added with `wildflower.on()`](https://www.wildflowerjs.com/changelog.html#background-cleanup-wildflower-on)
- [Two lists over the same items both update: one store array listed in two components, a filtered list beside the full list, or two lists over one array in a component (which also each render their own template)](https://www.wildflowerjs.com/changelog.html#two-lists-same-array-both-update)
- [Editing a list item's field reaches everything listening to its owner: a store's `autoSave`, watchers and subscribers, and a component's `onUpdate`, `beforeUpdate`, update hooks and child props (rows with a text binding on a child element skipped them)](https://www.wildflowerjs.com/changelog.html#list-item-edit-reaches-listeners)
- [A list row whose root element is itself a list renders and updates: `<tr data-list="cells">` as the row of a `<tbody data-list="members">`](https://www.wildflowerjs.com/changelog.html#list-row-root-is-list)
- [A `data-render` turning on elsewhere in a component no longer hides a nested list that has its own `data-show`](https://www.wildflowerjs.com/changelog.html#render-toggle-no-hide-nested-list)
- [Lists of ten or more rows: a `<form data-action>` in a row is submitted, `data-bind` on an input, textarea or select shows its value, and in `data-wf-` only mode another library's `data-*` attributes stay on the rows](https://www.wildflowerjs.com/changelog.html#list-ten-plus-rows-bindings)
- [A form's handler runs once per submit wherever the form is: as a row's root element, in a row after `rebindActions()` or in a component with `data-bind-html`, in a child component in a row, in portaled content, in a slot, in server-rendered rows](https://www.wildflowerjs.com/changelog.html#form-handler-once-per-submit)
- [A form in a list row: `data-validate-on="submit"` validates it, inputs in a nested row are written to that row before the handler runs, the `submit:` action runs when another action is listed first, and action arguments are passed](https://www.wildflowerjs.com/changelog.html#list-row-form-validation)
- [An action in a row of a store-sourced list receives the list, its length and `last` in `details`](https://www.wildflowerjs.com/changelog.html#row-action-details-list-length-last)
- [Event modifiers on an action in a list row are applied: `data-event-self`, `-prevent`, `-stop`, `-once`, `-debounce`, `-throttle`, `-delay` and `-if`](https://www.wildflowerjs.com/changelog.html#list-row-event-modifiers)
- [An action in a list row runs for any event type it declares (`dblclick`, `contextmenu`, `pointerdown`, `paste`, a custom event), not only click, focus, blur and the keyboard, input and mouse-over events](https://www.wildflowerjs.com/changelog.html#list-row-action-any-event-type)
- [In a list row, a click on an element that has only a key action reaches the click action of the element around it, and an inner button's action still runs after the row's own action has been used](https://www.wildflowerjs.com/changelog.html#list-row-nested-click-action)
- [`data-event-outside` on an element in a list row: a click inside the element no longer runs the handler](https://www.wildflowerjs.com/changelog.html#event-outside-list-row)
- [Modifiers on an action inside a `data-render` section keep working after the section has been hidden and shown](https://www.wildflowerjs.com/changelog.html#render-section-action-modifiers)
- [A `focus:` action on a list row no longer runs twice after `rebindActions()`](https://www.wildflowerjs.com/changelog.html#focus-action-list-row-once)
- [Two elements with the same debounced or throttled action each run their own call, with their own element and arguments](https://www.wildflowerjs.com/changelog.html#debounce-throttle-per-element)
- [Pools: an action with arguments (`pick(7)`) and several actions on one element (`click:a keydown:b`) run, and a bare action on a form runs on submit instead of on every click inside the form](https://www.wildflowerjs.com/changelog.html#pool-action-args-and-form-submit)
- [A nested list renders when its array is assigned after the row exists; a value that is not an array renders no rows](https://www.wildflowerjs.com/changelog.html#nested-list-assigned-later)
- [A row replaced by another object with the same key: its nested list follows the new object (emptied when the object has no array, rendered when one is assigned later), and a child component's `data-prop-x="."` prop is the new object](https://www.wildflowerjs.com/changelog.html#row-replaced-same-key-nested-list)
- [A child component's own list is no longer rendered by the parent when it has the same name as one of the parent's nested lists](https://www.wildflowerjs.com/changelog.html#child-list-name-collision)
- [A child component in a nested list row has its parent and its props when `init()` runs](https://www.wildflowerjs.com/changelog.html#child-component-nested-list-init)
- [A select whose options are rendered by a list shows its value: with `data-model` (single and multiple) or `data-bind`, with options in an optgroup or from a store, in a list row, and when the options arrive or change later](https://www.wildflowerjs.com/changelog.html#select-list-rendered-options-value)
- [A row's position (`_index`, `_first`, `_last`, `_length`) stays right in every binding when rows are added, removed or moved: a bare `data-bind="_index"`, a child element's `data-bind-attr`, `data-bind-style`, `data-bind-html`, and an expression in `data-render`](https://www.wildflowerjs.com/changelog.html#row-position-fields-stay-current)
- [An item-level computed that takes `(item, index, info)` stays current as text and as a class when rows shift, and `info.length` and `info.last` are current for a list over a computed or a store](https://www.wildflowerjs.com/changelog.html#item-computed-index-info-current)
- [A custom directive's `init` runs once for an element in a nested list row](https://www.wildflowerjs.com/changelog.html#directive-init-once-nested-list)
- [A component's own `watch` on the property named by `data-template-key` is called](https://www.wildflowerjs.com/changelog.html#watch-template-key-field)
- [Server-rendered lists: a nested list inside a server-rendered row follows edits, pushes, removals and replacements of its array, with the server-rendered nodes kept (the first row's nested list was emptied, and an edit inside a nested item was not painted)](https://www.wildflowerjs.com/changelog.html#ssr-nested-list-follows-edits)
- [Server-rendered lists: a row whose root element is itself a list (`<tr data-list="cells">`) is adopted with its cells](https://www.wildflowerjs.com/changelog.html#ssr-row-root-is-list)
- [Server-rendered lists: an edit to a nested object in a row repaints, writes inside `wildflower.batch()` reach the list, and a write to a state array from `init()` before activation is painted at activation](https://www.wildflowerjs.com/changelog.html#ssr-nested-object-edit-repaints)
- [Server-rendered lists: a second instance of a component with more rows than the first adopts its nested lists, and no binding warning (WF-509) is raised for a nested list in a server-rendered row](https://www.wildflowerjs.com/changelog.html#ssr-second-instance-more-rows)
- [Server-rendered lists: replacing one row repaints a binding on the row's root element](https://www.wildflowerjs.com/changelog.html#ssr-row-replace-repaints-binding)
- [A child component's list in a server-rendered row no longer overwrites the row item's array of the same name](https://www.wildflowerjs.com/changelog.html#ssr-child-list-no-overwrite)
- [`data-list="computed:menu.items"` renders, as `data-list="menu.items"` does; the `computed:` prefix changes nothing about where a list path reads from](https://www.wildflowerjs.com/changelog.html#computed-prefix-list-path)
- [Inside a list row, a `data-list` with a dotted path renders and updates: a path into the component's state or a computed (`settings.options`, `menu.items`) when the component declares its first segment, otherwise a path into the row item (`group.items`); server-rendered rows render the same data as rows added on the client](https://www.wildflowerjs.com/changelog.html#nested-list-dotted-path)
- [`data-show` on the root element of a top-level component reads the component's state](https://www.wildflowerjs.com/changelog.html#top-level-root-data-show)
- [No WF-509 for a `data-action` on a child component's root when the child defines the method; when neither component defines it, the warning names the child](https://www.wildflowerjs.com/changelog.html#wf-509-child-root-action)
- [Server-rendered lists: a list in a component that holds a `data-use-template`, or in a second instance whose markup differs from the first's, adopts its rows and follows later changes](https://www.wildflowerjs.com/changelog.html#ssr-list-every-instance-adopts)
- [Server-rendered lists: a list over a computed (`data-list="visibleItems"`) follows changes to the computed's sources and edits to its items](https://www.wildflowerjs.com/changelog.html#ssr-list-over-computed)
- [Server-rendered lists: a nested list in the rows of a `data-query` list is parsed into its row, and one over a component path (`settings.options`) reads the component, whose state stays as declared](https://www.wildflowerjs.com/changelog.html#ssr-query-row-nested-lists)
- [A custom directive inside a child component is initialized once and updated from the child's state; one on the child's root is the parent's, once](https://www.wildflowerjs.com/changelog.html#directive-child-component-once)
- [`data-model` in a row of a list over a store (`data-list="$store.items"`) writes to the store's item, also when the list is nested in another list's row](https://www.wildflowerjs.com/changelog.html#model-store-list-row)
- [`tick(dt)` under a controlled clock: a first frame at time 0 starts the clock, and a clock that moves backward ticks with `dt` 0](https://www.wildflowerjs.com/changelog.html#tick-controlled-clock)
- [A list row binding that names a store field (`data-bind="$clock.time"`, or the same in `data-bind-style`, `-class`, `-attr`, `data-show` or an expression) updates when the field changes, also when the component reads that store elsewhere](https://www.wildflowerjs.com/changelog.html#list-row-store-field-binding)
- [A subscription to a computed reports a change made in the same task as the subscription: a store's or plugin's `subscribe()` and `watch:`, a component's `watch:` and `subscribe:`, and `subscribePath`](https://www.wildflowerjs.com/changelog.html#subscribe-computed-same-task-change)
- [An async computed takes in a finished request's result at once, so an input that changes before the next read starts a new request, also when the input comes through another computed or a store registers during the request](https://www.wildflowerjs.com/changelog.html#async-computed-finished-result-taken-in)
- [A store that declares `subscribe:` on a store registered after it follows that store: `subscribe()`, `watch:` and `onStoreUpdate` on a computed reading it fire, and `$store.computed` bindings update](https://www.wildflowerjs.com/changelog.html#store-follows-later-registered-store)
- [A store that declares `subscribe:` on another store reads, through `this.stores.X`, the store registered again after X was unregistered, and `null` once X is unregistered and not registered again](https://www.wildflowerjs.com/changelog.html#store-subscribe-reregistered-store)
- [A list removes the whitespace around its `<template>` when it mounts; it stayed until the list was first emptied, so a list in an inline element showed a space before its first row until then](https://www.wildflowerjs.com/changelog.html#list-container-whitespace)
- [An error thrown inside an async `init()` reaches the component's `onError`, as one thrown by a plain `init()` does](https://www.wildflowerjs.com/changelog.html#async-init-error-on-error)
- [A server-rendered component whose definition registers after the page has loaded (from a later script, or from the inline one on a slow device) adopts its server-rendered rows instead of replacing them with its empty initial state](https://www.wildflowerjs.com/changelog.html#ssr-late-registration-keeps-rows)


## [1.5.4] - 2026-09-29

### Added
- [Pools in stores and plugins](https://www.wildflowerjs.com/changelog.html#store-plugin-pools)
- [A `key` option in the pools block (WF-417, WF-418)](https://www.wildflowerjs.com/changelog.html#pool-key-option)
- [A warning for a component pool declared with no container (WF-416)](https://www.wildflowerjs.com/changelog.html#pool-declared-no-container)
- [Plugins run `beforeDestroy()` and `destroy()`](https://www.wildflowerjs.com/changelog.html#plugin-destroy)
- [Warnings for `storageKey` beside pools (WF-911) and unread query config keys (WF-942)](https://www.wildflowerjs.com/changelog.html#wf-911-wf-942)
- [A warning for an underscore key in `state` (WF-236)](https://www.wildflowerjs.com/changelog.html#state-underscore-key)
- [`wildflower.tier` and `wildflower.features`](https://www.wildflowerjs.com/changelog.html#tier-and-features)
- [`pool.version`](https://www.wildflowerjs.com/changelog.html#pool-version)
- [Trillium, an extension that draws stores and pools with three.js](https://www.wildflowerjs.com/docs/three/)

### Changed
- [Plugin `watch` works as a component's](https://www.wildflowerjs.com/changelog.html#plugin-watch-shared)
- [Store and plugin errors go to their `onError`](https://www.wildflowerjs.com/changelog.html#store-plugin-onerror)
- [Pool hook and entity action errors go to the owner's `onError`](https://www.wildflowerjs.com/changelog.html#pool-hook-errors)
- [Query `from` and `params` errors print in every build](https://www.wildflowerjs.com/changelog.html#query-author-errors)
- [Stores warn for component render hooks (WF-219)](https://www.wildflowerjs.com/changelog.html#store-render-hooks)
- [`toRaw()` copies the plain data behind reactive state](https://www.wildflowerjs.com/changelog.html#to-raw-plain-walk)
- [WF-409 identifies a store or plugin pool](https://www.wildflowerjs.com/changelog.html#wf-409-store-pool)
- [Directive names cannot start with `wf-`](https://www.wildflowerjs.com/changelog.html#directive-wf-names)

### Fixed
- [Watchers and subscriptions fire when a parent object is replaced](https://www.wildflowerjs.com/changelog.html#replaced-parent)
- [Server-rendered components adopt only their own bindings](https://www.wildflowerjs.com/changelog.html#ssr-adopt-own-bindings)
- [No WF-505 for an inline class object inside a portal](https://www.wildflowerjs.com/changelog.html#portal-class-inline)
- [No type warning for an emptied number field](https://www.wildflowerjs.com/changelog.html#type-check-empty-number)
- [Stores run their `watch` block; `watch` is reserved on every entity](https://www.wildflowerjs.com/changelog.html#store-watch)
- [`pool.length` updates after a push with several arguments](https://www.wildflowerjs.com/changelog.html#pool-length-varargs)
- [A throwing pool render no longer stops the frame loop](https://www.wildflowerjs.com/changelog.html#pool-flush-isolation)
- [A throwing `tick()` no longer stops the others](https://www.wildflowerjs.com/changelog.html#tick-error-isolation)
- [Store and plugin errors reach the console in production](https://www.wildflowerjs.com/changelog.html#store-errors-in-production)
- [Component computed errors reach the console in production, once](https://www.wildflowerjs.com/changelog.html#component-computed-errors)
- [`query()` refuses a name a store already uses (WF-952)](https://www.wildflowerjs.com/changelog.html#query-store-name-collision)
- [`unregister()` removes a query completely](https://www.wildflowerjs.com/changelog.html#query-unregister)
- [A query registered after its subscriber still fetches](https://www.wildflowerjs.com/changelog.html#query-late-subscribe)
- [A plugin with `watch` and no state sets up its watchers](https://www.wildflowerjs.com/changelog.html#plugin-watch-only)
- [Replacing a plugin stops the old instance in every case](https://www.wildflowerjs.com/changelog.html#plugin-replacement)
- [Subscribers re-attach to a store registered again](https://www.wildflowerjs.com/changelog.html#store-reregister-reattach)
- [Development warning adjustments (WF-213, WF-219, WF-950)](https://www.wildflowerjs.com/changelog.html#dev-warning-fixes)
- [Stores and plugins registered again are built fresh](https://www.wildflowerjs.com/changelog.html#reregister-fresh)
- [`pool.length` is current inside `onAdd`](https://www.wildflowerjs.com/changelog.html#pool-length-in-onadd)
- [Lists of strings or numbers render their values at every size](https://www.wildflowerjs.com/changelog.html#primitive-list-bulk)
- [Every attribute accepts the `data-wf-` prefix](https://www.wildflowerjs.com/changelog.html#wf-prefix-all-attributes)
- [Store subscriptions follow a computed by its bare name](https://www.wildflowerjs.com/changelog.html#subscribe-computed-bare-name)


## [1.5.3] - 2026-09-23

### Added
- [A warning when `data-query` is on the `<template>` element itself (WF-941)](https://www.wildflowerjs.com/changelog.html#query-template-attribute): the attribute belongs on the container, with `<template>` as its child; on the template tag directly, nothing bound and nothing said why.
- [A warning for `data-bind`, `data-show`, `data-model`, or `data-action` with no component ancestor (WF-513)](https://www.wildflowerjs.com/changelog.html#binding-orphan): bindings only process inside a component, and one outside never initialized without saying why.
- [A warning when a presence-only modifier carries a falsy value (WF-514)](https://www.wildflowerjs.com/changelog.html#modifier-falsy-value): `data-model-lazy="false"` and similar read as present, turning the modifier on instead of off.
- [`wildflower.whenIdle()` and the `wildflower:idle` event](https://www.wildflowerjs.com/changelog.html#when-idle): a promise, and a document event, for the moment no deferred initialization is pending, covering the page-load scan and any chunked late registration.
- [A warning when a late registration crosses into chunked initialization (WF-515)](https://www.wildflowerjs.com/changelog.html#late-init-warning): fires once per registration, with the number of elements left for the chunks and how to wait for them.
- [Threads, an extension that runs a store on a Web Worker](https://www.wildflowerjs.com/docs/threads/): declare state, computed properties, and methods once with `thread(name, {...})`; the worker runs them as a store and the page binds to a mirror. A separate script, loaded after the framework.

### Fixed
- [A query with many simultaneously bound views no longer slows down as they grow](https://www.wildflowerjs.com/changelog.html#query-observe-sweep): each new view re-swept every existing one to prune disconnected nodes, so binding N views cost O(n²).
- [`write()`'s confirming reconcile no longer risks a stack overflow](https://www.wildflowerjs.com/changelog.html#query-write-confirmation-recursion): a self-referential or very deeply nested confirmation object crashed instead of applying.
- [`wildflower.destroy()` now fully tears down the framework](https://www.wildflowerjs.com/changelog.html#destroy-incomplete-teardown): it left the dynamic-component-detection observer running and every registered query's timers, streams, and in-flight requests alive.
- [`wildflower.destroy()` could delete unrelated internal state in a minified build](https://www.wildflowerjs.com/changelog.html#destroy-plugin-accessor-scan): a step meant to remove plugin accessors matched other internal fields by name coincidence and deleted those too.
- [A page opened in a background tab now initializes without waiting to be focused](https://www.wildflowerjs.com/changelog.html#init-hidden-tab): startup waited for an animation frame, which browsers withhold from hidden tabs, so the page stayed parsed but inert until it was brought forward.
- [A component registered after page load no longer blocks in proportion to how many elements it matches](https://www.wildflowerjs.com/changelog.html#late-registration-chunked): the first 64 elements and up to 20 ms are handled before `component()` returns, the remainder in 8 ms chunks, the same shape the page-load scan already had.
- [A `__proto__` path segment can no longer write to `Object.prototype`](https://www.wildflowerjs.com/changelog.html#proto-path-segment): `data-bind` in SSR markup, `data-model` (web components included), and `update('__proto__.x', v)` walked into `Object.prototype` and set the field on every object in the page.
- [A `__proto__` key in JSON data stays data](https://www.wildflowerjs.com/changelog.html#proto-key-data): several copies and merges, from `update()` and `reset()` to query `patch()`, `data-seed`, and `pool.update()`, assigned the key and replaced the object's prototype, so its fields read the payload's values.
- [A pool with `props` no longer shows one entity's fields on another](https://www.wildflowerjs.com/changelog.html#pool-props-stale-fields): an entity missing a field rendered the previous entity's value for it.
- [State fields named `constructor`, `toString`, or `valueOf` render as data](https://www.wildflowerjs.com/changelog.html#state-field-object-member-names): they were mistaken for computed properties or, in CSP-safe mode, for literals, so `data-bind="constructor"` showed `[object Object]` or the function's source, and `data-show` on a list item or query row field of that name stayed hidden.
- [URL query keys named like built-in object members parse as plain keys](https://www.wildflowerjs.com/changelog.html#router-query-builtin-names): `?toString=a` became an array holding a native function, which the router then wrote back into the URL, and `?__proto__=x` replaced the query object's prototype.


## [1.5.2] - 2026-09-15

### Fixed
- [A `data-render` turning on no longer clears a pool's bindings](https://www.wildflowerjs.com/changelog.html#pool-render-bindings): when a `data-render` condition started false and later became true, rows in a `data-pool` elsewhere in the same component lost their `data-bind-attr` values, while the pool entities kept the correct data.
- [`undefined` and `null` query values are left out of the URL](https://www.wildflowerjs.com/changelog.html#router-query-undefined): `navigate(path, { query: { q: undefined } })` wrote the literal string `undefined`, so the key came back as a real value on the next page load.


## [1.5.1] - 2026-09-12

### Added
- [`wildflower.version`](https://www.wildflowerjs.com/changelog.html#wildflower-version): the framework version string, stamped from the package version at build time, in every tier and build.
- [ES-module bundles for every tier](https://www.wildflowerjs.com/changelog.html#esm-bundles): `wildflower.<tier>.esm.min.js` (and an `.esm.dev.js` twin) beside each script-tag file; default export is the instance, the `wildflower` global is still registered, and the package's `import` condition resolves it (`import wildflower from 'wildflowerjs/full'`).
- [Object plugins no longer need an `install()` method](https://www.wildflowerjs.com/changelog.html#plugin-install-optional): a plugin that is only state, computed, and methods registers like a component or store; `install(wf, options)`, when present, runs as before.
- [Opt-in typings for the script-tag global](https://www.wildflowerjs.com/changelog.html#global-typings): `types/wildflower.global.d.ts` infers `this` inside a definition from the literal you pass, for plain JavaScript projects; the module typings remain the `types` entry.

### Fixed
- [The published typings compile under `strict` and cover the 1.5 surface](https://www.wildflowerjs.com/changelog.html#published-typings): a trailing export block gave strict consumers thirty-two errors from the file itself, and its content had stopped at 1.2.0 (it still declared the removed `pool()` and had no query layer). Clean now, with the 1.5 API declared and phantom declarations removed.
- [Unsanitized `data-bind-html` warns in production too](https://www.wildflowerjs.com/changelog.html#html-sanitizer-production-warning): the one-time "no sanitizer installed" warning was development-only; it now fires in every build.
- [`tick()` runs for a page-load component that has no `init()`](https://www.wildflowerjs.com/changelog.html#tick-without-init): the batched page-load path registered the frame hook only for components that defined `init()`, so a component with `tick()` alone never ticked; dynamically mounted components were unaffected.
- [Minified builds keep the license banner](https://www.wildflowerjs.com/changelog.html#min-license-banner): the MIT notice and version now open every `.min.js`, as they always did the unminified builds.
- [Development builds stay quiet about SSR on pages without it](https://www.wildflowerjs.com/changelog.html#ssr-activation-log): the two activation lines no longer print when a page has no `data-ssr` markup.

### Performance
- [Faster list create, replace and clear](https://www.wildflowerjs.com/changelog.html#list-create-clear-path): bulk create registers rows in one pass and builds a row's element array only when something reads it, a delegated list action resolves its target in a single walk, and the clear path drops a per-change component sweep. Against the 1.5.0 bundle on the js-framework-benchmark rig, create, replace and clear run 4 to 9% faster end to end, and the standard entry's script time falls by about a fifth.

## [1.5.0] - 2026-09-11

### Added
- [`confirmation` receives the item that was written](https://www.wildflowerjs.com/docs/data-query-writes#what-comes-back): an `ok` response can mean the row came back, the write was refused, or the write was accepted with nothing to report, and only the body can tell them apart. The callback now takes `(body, item)`, so returning a record reconciles it, throwing rejects and rolls back, and returning the item keeps what was written without a refetch. Existing one-argument callbacks are unaffected.
- [The `mini-pool` tier](https://www.wildflowerjs.com/changelog.html#mini-pool-tier): mini with entity pools in place of the list cluster, at 55&nbsp;KB brotli, for games, simulations, and per-frame visualization that render through `data-pool` and never use `data-list`. Available as `wildflower.mini-pool.min.js` and the package export `wildflowerjs/mini-pool`.
- [Declarative writes: `to:` and `write()`](https://www.wildflowerjs.com/changelog.html#declarative-writes): a query that declares where data comes from can now declare where it goes, with `to:` as the write transport and `write(item)` as the call. The item applies to its row immediately, the server's answer reconciles it, and a rejection rolls back field by field.
- [Declarative transport: `to:` as a URL, named operations, and `create:`](https://www.wildflowerjs.com/changelog.html#declarative-transport): `to:` accepts a URL string or a map of named operations, `create:` is its own key for the operation that creates a row's identity, and `select:`, `body:`, and `confirmation:` carry the payload shapes. The function form of `to:` is unchanged.
- [URL templates: `:token` segments in `from:` and `to:`](https://www.wildflowerjs.com/changelog.html#query-url-templates): a query URL may carry `:token` path segments, resolved from `params` on a read and from the item's own fields on a write. A read with an unresolved token waits and loads when the value arrives; a write with one rejects (WF-972).
- [Request headers: `headers:` and origin-scoped defaults](https://www.wildflowerjs.com/changelog.html#query-headers): a query can declare the headers its requests carry, as an object or a function called once per attempt. `wildflower.config({ headers })` sets defaults per origin, so a credential is never sent to a third-party host.
- [Returning to a page you have already seen no longer waits](https://www.wildflowerjs.com/changelog.html#query-result-cache): a query keeps the rows of recently resolved URLs in memory, so a revisited page, filter, or detail view paints immediately, marked `isStale`, while the query revalidates. Nothing to declare. Fifteen URLs are held per query under a five thousand row budget, both adjustable through `wildflower.config()`.
- [Query cache persistence with `persist:`](https://www.wildflowerjs.com/changelog.html#query-persist): `persist: true` keeps a query's last confirmed rows in `localStorage`, so the next visit paints them before any request leaves the machine and revalidates in the background. `wildflower.clearPersisted(...names)` removes them; call it at logout.
- [`invalidateQueries(...names)`](https://www.wildflowerjs.com/changelog.html#query-invalidate-many): one call invalidates several named queries and resolves once every triggered refetch has settled. Names only; inactive queries are skipped.
- [`$q.pendingWrites`](https://www.wildflowerjs.com/changelog.html#query-pending-writes): a reactive count of writes dispatched but not yet settled, for saving indicators and unload checks.
- [A warning when a `confirmation:` callback throws (WF-998)](https://www.wildflowerjs.com/changelog.html#query-confirmation-threw): a `confirmation:` that throws after an ok response rejects the write like a server rejection; development builds now identify the callback and the operation.
- [A warning when a write's response body is not JSON (WF-999)](https://www.wildflowerjs.com/changelog.html#query-write-body-unparsed): with `confirmation:` declared, an ok response whose body is present but not JSON has nothing to hand the callback, so the write stands and the query refetches; development builds now identify the operation and the status. An empty body stays silent, since `204 No Content` is the ordinary answer to a delete.
- [A warning when a named operation does not inherit the query-level `confirmation` (WF-940)](https://www.wildflowerjs.com/changelog.html#query-confirmation-not-inherited): a query-level `confirmation:` reaches `update` and `create` only, the rule `body:` already follows, so a named operation such as `favorite` discarded its response and refetched the whole collection with no sign of it. Development builds now warn once per query; `delete` is exempt.
- [A warning for a refresh rung token that matches nothing (WF-967)](https://www.wildflowerjs.com/changelog.html#query-rung-token-diagnostic): a typoed refresh token, or a malformed suffix like `'etag:abc'`, previously dropped the rung silently; development builds now warn once per bad token.
- [Computed properties may return a promise](https://www.wildflowerjs.com/changelog.html#async-computeds): a computed that returns a promise resolves through the normal binding surface, keeping the last settled value while a new one is in flight.
- [A freshness window for event rungs](https://www.wildflowerjs.com/changelog.html#query-freshness-window): `refresh: ['focus', 'fresh:30']` keeps the focus and reconnect rungs from refetching while the last sync is younger than N seconds.
- [Development builds catch reactive values written back into state](https://www.wildflowerjs.com/changelog.html#facade-in-raw-detector): development builds warn (WF-966) when a container holding already-reactive elements is written back into state, most often `state.list = [...state.list, item]`.
- [Nested lists accept shared sources](https://www.wildflowerjs.com/changelog.html#nested-list-shared-sources): a list inside a row template can name `$store.path` or `$query.rows`, or carry `data-query`, and every row renders that source. Previously such a list rendered nothing and warned nothing.
- [A warning for a `retry:` value that is not a count (WF-983)](https://www.wildflowerjs.com/changelog.html#query-retry-shape-diagnostic): a `retry:` that is not a plain count (such as `{ max: 3 }`) silently disabled retry; development builds now warn at registration.
- [`refresh({ clear: true })` for a change of list](https://www.wildflowerjs.com/changelog.html#query-refresh-clear): `clear: true` drops the current rows before the request departs, for a refresh whose params name a different list rather than the next page of the same one. The query reports `isLoading` until the new rows land.
- [Pool templates inside `<svg>`](https://www.wildflowerjs.com/changelog.html#pool-svg-templates): a `data-pool` container can be an SVG element with SVG primitives in its template, so entities share one coordinate space and `data-bind-attr` writes geometry directly. Previously the parser's inert `<template>` made the pool report WF-401; `data-list` inside `<svg>` is unchanged.

### Fixed
- [A binding on a child root stays the parent's under the `data-wf-` prefix](https://www.wildflowerjs.com/changelog.html#wf-prefix-child-root-binding): a binding written on a child component's root element belongs to the parent, and the child's own binding scan excluded it only when it could see a parent declared with the bare attribute or already initialized. With the child declared first on a prefixed page, the child claimed the binding in its own scope and each of its renders undid the parent's paint. The check now reads both prefixes.
- [A child component declared before its parent receives its props](https://www.wildflowerjs.com/changelog.html#child-declared-before-parent): registering the child's definition first initialized it while the parent element had no instance, so its props resolved to nothing and were never retried, in every build and under both attribute prefixes. The child now attaches when the parent initializes, and its props, `this.parent`, and the parent's `children` resolve then.
- [A server-rendered list in a component registered after page load hydrates its rows](https://www.wildflowerjs.com/changelog.html#ssr-late-registration-list-hydration): for a component registered after the framework initialized, SSR activation could run before the first render pass and mark the list as rendered with its rows never adopted, so a component inside a row never received the row through `data-prop-x="."`. Activation now hydrates a list the render pass has not reached, in the order page load already uses.
- [`data-wf-*` holds through SSR adoption, nested lists, and exclusive mode](https://www.wildflowerjs.com/changelog.html#wf-prefix-ssr-nested-exclusive): on a prefixed page a component treated its own list rows as component bindings and blanked server-rendered text in place, a nested `data-wf-list` never rendered, `data-ssr="true"` was read only in its bare spelling, and with `data-wf-prefix="true"` a bare `data-action` belonging to another library threw inside the dispatcher. Every check now honors both prefixes, and exclusive mode leaves bare attributes alone.
- [A permanent `4xx` no longer climbs the retry ladder](https://www.wildflowerjs.com/changelog.html#query-retry-permanent-4xx): `retry: N` re-ran a `404` or a `422` on the doubling curve, delaying a terminal answer it could not change. A permanent `4xx` now fails at once; `401`, `408`, and `429` still retry, since a refreshed credential or a cleared rate limit can succeed on the next attempt, and `5xx` and network errors are unchanged.
- [A `data-model` root the component's state declares stays in the component (WF-512)](https://www.wildflowerjs.com/changelog.html#model-root-component-first): when a component state key and a store shared a name, `data-model` wrote to the store and read from component state, so the input reset on the next unrelated repaint. One rule now decides both directions. A root the component's own state declares is component state, and an undeclared root is the store; development builds warn on the collision.
- [A stream the browser closed on an error status reopens with the next fetch](https://www.wildflowerjs.com/changelog.html#query-stream-dead-reopen): the browser closes an `EventSource` for good after a `401` or `404` and reconnects on its own only after a network error, and the closed object stayed installed, so no later fetch reopened the stream and only a full teardown recovered it. A closed stream now reads as no connection, and the fetch that finds it reopens it.
- [An appended page cannot add one key twice](https://www.wildflowerjs.com/changelog.html#query-append-duplicate-keys): two rows sharing a key in one appended page both entered the list, and every later write resolved against the first copy. One key now yields one row, and a page that mixes keyed and unkeyed rows, which slipped the keyed-payload check and dropped its unkeyed rows from every later page, now warns (WF-960) and applies as a replace.
- [A write whose response has no body no longer rolls itself back](https://www.wildflowerjs.com/changelog.html#write-empty-body): with `confirmation` declared, a successful response was parsed as JSON, so `204 No Content` from a delete, or any empty body, failed to parse and looked like a refusal. The change rolled back although the server had accepted it. An empty body now means what it says, and the query refetches.
- [An error thrown by your code reaches the console in production too](https://www.wildflowerjs.com/changelog.html#app-errors-visible-in-production): the framework catches errors from action handlers, lifecycle hooks, and computed properties so one of them cannot take the page down, but the default `errorHandling: 'log'` wrote them to the console only in development builds. A typo in a handler left a dead control and an empty console in production. The log now runs in every build; `errorHandling: 'silent'` still discards.
- [Immutable list updates store plain objects](https://www.wildflowerjs.com/changelog.html#immutable-writes-unwrap): `this.items = this.items.filter(...)`, `[...this.items, item]`, and `items.map(i => ({ ...i, done: true }))` copied reactive wrappers into state, which degraded update routing and slowed reads with every write, silently in production and with a WF-966 warning in development. The engine now unwraps the first two levels of any written container in every build, so those forms work as they do elsewhere; WF-966 remains for a wrapper three or more levels deep.
- [`data-wf-component` initializes on a plain page, and portals accept the `data-wf-` prefix](https://www.wildflowerjs.com/changelog.html#wf-prefix-component-paths): a prefixed component root rendered nothing unless `wildflower.scan()` was called by hand, and the portal system read only the bare `data-*` attributes. The page-load scan, late registration, the mutation observer, `emit()`, portals, `data-wf-prop-*`/`data-wf-props`, and `data-wf-cloak` now honor both prefixes.
- [A `$queryName.path` markup binding now activates its query](https://www.wildflowerjs.com/changelog.html#query-shorthand-activation): a query referenced only through `data-bind`, `data-list`, or another `$`-shorthand binding stayed empty with no error; every binding type now activates the query it references.
- [A leading `!` on a compound conditional now negates only its own term](https://www.wildflowerjs.com/changelog.html#compound-show-negation): `data-show="!a && b"` was evaluated as `!(a && b)`; a compound expression now keeps its `!` where it was written.
- [Store-backed `data-model` paths repaint on a programmatic store write](https://www.wildflowerjs.com/changelog.html#store-model-state-to-dom): a store field bound with `data-model="storeName.field"` and set from outside the input never repainted the input; the read direction now routes through the store like the write.
- [SSR-hydrated and query-adopted list rows survive their first update as the same DOM nodes](https://www.wildflowerjs.com/changelog.html#ssr-adopted-row-identity): the first update after hydration rebuilt every row from the template, discarding focus, selection, and third-party enhancements; rows are now patched in place from the first update on.
- [A `data-render` insertion no longer misreads list rows as component-level bindings](https://www.wildflowerjs.com/changelog.html#render-rescan-list-row-scope): the binding rescan a `data-render` insertion triggers could sweep up rendered list rows and re-evaluate them at component scope, overwriting correct row values with fallbacks.
- [Development validation no longer flags a store-routed `data-model` path](https://www.wildflowerjs.com/changelog.html#wf509-store-alias-model): WF-509 reported a working `data-model="storeName.field"` binding as undefined; a registered store name is now a valid root.
- [A computed that calls one of the component's own methods no longer gets `undefined`](https://www.wildflowerjs.com/changelog.html#computed-method-return): a computed that called one of the component's methods got `undefined` on the first render and cached it, because the pre-init action queue intercepted the call. Computed evaluations now run the method immediately.
- [Item-level computeds can reach the component's methods](https://www.wildflowerjs.com/changelog.html#item-computed-methods): an item-level computed could not call the component's own methods (the row binding rendered empty); methods now resolve in the row context.
- [Internal refetches keep the query's parameters](https://www.wildflowerjs.com/changelog.html#query-params-internal-refetch): engine-initiated refetches (polls, focus, reconnect, post-write) fell back to the declaration's static `params`, so a query on page two silently refetched page one. `params:` may now be a function, resolved on every request.
- [A cached validator is sent only for the resource it describes](https://www.wildflowerjs.com/changelog.html#query-etag-keying): a query kept one ETag for every URL it requested, so a `304` could confirm the wrong content as current; validators are now keyed by the resolved request URL.
- [`computed:`-prefixed bindings inside list rows track their dependencies](https://www.wildflowerjs.com/changelog.html#list-computed-prefix-deps): a `data-bind="computed:name"` binding inside a list row evaluated once and went stale; every prefixed form now tracks its dependencies like the unprefixed spelling.
- [`patch()` with a partial row merges instead of replacing](https://www.wildflowerjs.com/changelog.html#patch-partial-field-merge): `patch()` replaced a keyed row wholesale, dropping fields the partial did not name; partials now merge field by field as documented.
- [Development suggestions catch case-only typos and rank by distance](https://www.wildflowerjs.com/changelog.html#dev-suggestion-ranking): a name wrong only in letter case produced a warning with no suggestion; suggestions now rank by edit distance everywhere.
- [A list removed by `data-render` is released, and a query bound only there goes idle](https://www.wildflowerjs.com/changelog.html#render-subtree-lists-released): a list inside a `data-render` subtree was never disposed when the subtree left, so each toggle leaked a reconciling list and a `data-query` list kept its query polling. Removed lists are now disposed, and an off-page list no longer counts as query observation.
- [A `data-pool` inside a `data-render` block renders again after a toggle](https://www.wildflowerjs.com/changelog.html#pool-render-reinsert): a `data-pool` inside a `data-render` block stayed empty after a hide and reveal; re-insertion now adopts the pool's live entities.
- [A `data-query` record subtree resolves every expression against the record](https://www.wildflowerjs.com/changelog.html#query-record-subtree-scope): in a `data-query` record subtree only bare `data-bind` paths reached the record; expressions and the other binding attributes resolved to undefined. The subtree now evaluates like a list row, and a bare field name in `data-show` or the class, style, attr and html bindings reads the record as well.
- [A binding compiled before its store or query registered renders once it does](https://www.wildflowerjs.com/changelog.html#late-entity-wakes-bindings): a `$name.path` binding compiled before its store or query registered stayed empty for the life of the page; registration now re-renders the waiting bindings and lists.
- [Overlapping optimistic operations no longer flash each other's rows](https://www.wildflowerjs.com/changelog.html#patch-invalidate-coordination): overlapping optimistic operations each triggered their own invalidation, so a deleted row reappeared and an added row flashed; one invalidation now runs when all outstanding operations settle.
- [A validator vouches only for a response that was applied](https://www.wildflowerjs.com/changelog.html#query-etag-after-parse): an ETag was stored before the body parsed, so a response that failed to parse left a validator that could later confirm stale rows as fresh; the validator is now stored after the parse.
- [A `304` before the first successful sync clears the loading flag](https://www.wildflowerjs.com/changelog.html#query-304-before-sync): a `304` landing before any full sync left `isLoading` true for the life of the tab; both `304` branches now clear `isLoading` and `error` like a full sync.
- [Activation no longer re-issues a read already in flight](https://www.wildflowerjs.com/changelog.html#query-activation-inflight): a query's activation fetch aborted and repeated a request the app had just started, so a `refresh()` called before the section mounted cost two identical requests. Activation now leaves a read in flight alone.
- [A `data-render` section gated on a store is no longer removed and re-inserted during init](https://www.wildflowerjs.com/changelog.html#render-store-condition-init): a `$store` condition that was true at init was answered false by a second evaluator, so the section was removed and put back as a clone, and a slot template inside it never rendered. One evaluator serves every condition read now.
- [A re-inserted `data-render` section brings its nested sections and portals with it](https://www.wildflowerjs.com/changelog.html#render-insertion-parity): a nested `data-render` inside a returned section was frozen at its insertion-time state, and a portal inside it was never teleported on reveal or withdrawn on hide.
- [Two instances of a component that name different pools no longer share a container](https://www.wildflowerjs.com/changelog.html#compiled-snapshot-pool-name): the compiled binding snapshot's structural match ignored `data-pool`, so the second instance bound the first instance's pool.
- [A portal shown and hidden repeatedly no longer accumulates binding metadata](https://www.wildflowerjs.com/changelog.html#portal-deferred-meta-growth): portal content teleported after init queued effect metadata nothing read, one set per teleport.
- [A query inside a hidden `data-render` section no longer fetches at init](https://www.wildflowerjs.com/changelog.html#query-hidden-section-activation): a `data-query` element or `$query` binding in a section whose condition starts false was observed before the section was removed, so the query fetched for a view nobody could see. Revealing the section fetches once.

### Performance
- [Framework-rendered rows skip the component scanner](https://www.wildflowerjs.com/changelog.html#scanner-skip-rendered-rows): the mutation observer no longer rescans framework-rendered list rows for nested components; a 10,000-row create saves about a millisecond.
- [A store write no longer costs one DOM scan per list row](https://www.wildflowerjs.com/changelog.html#store-write-list-walks): a store write reaching a component with a `data-list` ran two refresh passes that scaled with the row count; an 800-row list went from about 153 to about 3.4 microseconds per field write.


## [1.4.1] - 2026-08-11

### Fixed
- [Lists no longer double their rows after a `data-render` re-insertion](https://www.wildflowerjs.com/changelog.html#list-dirty-container-sweep): `data-render` re-inserts its subtree from a snapshot, normally captured before any list inside has rendered. A cold-load timing race could capture it after, carrying the rendered rows as inert copies with no bindings; the fresh mount then rendered the array again beside them, so every row appeared twice and the duplicate set ignored clicks. Intermittent by nature and cleared by a reload. A list now sweeps every non-template child once its template resolves, before first render, the same cleanup the SSR path already performed. Only lists under the bulk-create threshold of 10 rows were affected; larger lists replace their children wholesale. Present since v1.2.0.
- [Components wait for stores registered later in the document](https://www.wildflowerjs.com/changelog.html#subscribe-wait-late-registration): a component whose `subscribe:` store was not yet registered received an immediate, permanent not-found and ran `init()` without it, with no recovery when the store arrived moments later. That ordering is ordinary in a streamed response where a later chunk carries the store. While the document is still parsing, the wait now holds until the store lands, up to `subscribeTimeout`; once loading completes, a missing store still fails fast, so a mistyped name is reported at parse end instead of stalling init for the full timeout.
- [Streaming adoption works with the framework loaded from `<head>`](https://www.wildflowerjs.com/changelog.html#head-streaming-observation): loading from `<head>` deferred component observation until DOMContentLoaded, which a streamed response only fires at its final chunk, so every component in the stream waited for the response to close before initializing. Observation now starts immediately against the document root, and `<head>` placement behaves identically to `<body>`.


## [1.4.0] - 2026-08-08

### Added
- [Cross-field validation rules](https://www.wildflowerjs.com/changelog.html#cross-field-validation-rules): a `rules:` block on a component declares facts about the form as a whole ("the return date must be on or after departure"), running on the existing `data-validate` surface: same submit gate, same invalid class, same `data-error-for` plumbing. Three dev-mode diagnostics (WF-228/229/234) catch invalid declarations, throwing checks, and non-boolean returns.
- [`**` in the CSP-safe expression evaluator](https://www.wildflowerjs.com/changelog.html#csp-exponent-operator): the exponentiation operator now parses at precedence 11, right-associative, matching JavaScript, in every build including CSP-locked pages. Previously an expression using `**` parsed as something else entirely instead of being refused.
- [`getItemFromEvent` resolves pool entities](https://www.wildflowerjs.com/changelog.html#pool-get-item-from-event): a delegated event handler on a pool container can now resolve the entity and its element that the event originated from. `index` is deliberately left `undefined`. Pool storage is index-unstable by design (swap-with-last removal), so reporting a position would be a lie.
- [Variadic `add()` / `push()` on pools](https://www.wildflowerjs.com/changelog.html#pool-variadic-push): both methods now accept multiple arguments like `Array.prototype.push`, instead of silently dropping every argument after the first.
- [Auto-retry with backoff for data queries](https://www.wildflowerjs.com/changelog.html#query-auto-retry): an opt-in `retry: N` (clamped 0-10) on a query declaration re-runs a failed fetch on a fixed doubling curve (1s base, 30s cap) before the failure ever reaches `error` or `syncError`. Rows on screen are never wiped while the ladder runs. Going offline suspends the ladder without burning an attempt; the pending call resumes on the browser's `online` event. Any successful response, including a 304, resets the ladder for the next failure.
- [`patch()` for sanctioned optimistic writes](https://www.wildflowerjs.com/changelog.html#query-optimistic-patch): `getQuery(name).patch(data)` writes local data through the same choke point as a fetch: keyed rows update in place, unseen keys append, a declared `deleted:` field removes by key, and an unkeyed payload replaces wholesale. The store is marked `isStale` until the next confirming sync; nothing else about the query (`lastSync`, `error`, `syncError`, pagination state) changes. Formalizes the `WF-950` interim pattern (mutate-then-invalidate) into a named, engine-owned write.
- [`data-expect` shape-drift warning for data queries](https://www.wildflowerjs.com/changelog.html#query-data-expect) (WF-962): a dev-only `data-expect="field:type, …"` declaration on a query element warns once per query per field when incoming rows drift from it: a declared field missing, or present with the wrong primitive type. `null` is treated as data, never drift, and a token with no type checks presence only. Nothing is coerced, transformed, or rejected, and rendering proceeds unchanged; it's a console tripwire for development. Stripped entirely from production builds.
- [Diagnostic for a `data-query` with no component ancestor](https://www.wildflowerjs.com/changelog.html#query-orphan-diagnostic) (WF-963): a `[data-query]` element outside any component previously failed silently. The transform runs during component binding, so nothing ever processed it, and even dev builds said nothing. A post-scan sweep now warns and names the fix. Dev-mode only.

### Fixed
- [A form's `data-action` no longer double-fires as a click handler](https://www.wildflowerjs.com/changelog.html#form-data-action-click-leak): a form's `data-action` is its submit handler, but the binding path also registered it a second time as a default click action, so a form re-inserted by `data-render` fired its submit handler on any click inside it, including a label. Present since v1.3.0.

### Performance
- [CSP-safe expressions compile to closures](https://www.wildflowerjs.com/changelog.html#csp-closure-compiled-evaluator): the CSP-safe evaluator now compiles each parsed expression once into a tree of plain closures instead of re-walking the AST on every evaluation. Per-call overhead versus the standard `new Function` path drops from 46x to under 3x, and typical expression shapes evaluate 2.4x to 4.7x faster. Security semantics are unchanged; dynamic `obj[key]` property access keeps its per-call guard. Cross-field validation rules evaluate through this path in every build, so they inherit the speedup everywhere.


## [1.3.0] - 2026-07-26

### Added
- [Live server data with `data-query`](https://www.wildflowerjs.com/changelog.html#data-query): declare a named data source (a URL or a function) with a freshness policy, point an element at it with the `data-query` attribute, and the view stays current. A `<template>` child renders the result as a keyed list through the existing reconciler; a plain subtree binds the single result record. Query state (`rows`, `count`, `isLoading`, `error`, `syncError`, `isStale`, `lastSync`) is bindable anywhere via the `$name` accessor and readable in JS via `wildflower.getQuery()`, with automatic dependency tracking in computeds. The freshness ladder covers one-shot fetch, polling, conditional GET (ETag/304), refetch on tab focus and on reconnect, and Server-Sent Events with an optional dedicated `stream:` endpoint. The engine owns race correctness (last call wins, superseded requests abort), splits hard load errors from background sync errors (rows on screen are never wiped by a failed refresh), and stands queries down automatically shortly after their last observer leaves the page. There is no query language; refinement is an ordinary computed property. Full build, alongside SSR.
- [SSR pages hand off to data queries](https://www.wildflowerjs.com/changelog.html#ssr-query-handoff): inside `data-ssr="true"`, server-rendered markup is adopted as a query's first result. Rows and records parse back out of the DOM (the document is the seed; no hydration payload re-describes the page), no loading state flashes over content the user can see, and the freshness ladder keeps the page live from there. The server's render is the first result of a standing query.
- [`data-seed` carries unrendered fields into hydrated state](https://www.wildflowerjs.com/changelog.html#data-seed): a JSON attribute on an SSR component root, a list item, or a query row holding fields the page's text does not display (row ids, machine-precision values). It merges into the DOM-parsed state and wins overlaps, so `<span data-bind="count">250+</span>` can hydrate as the number 250. Works for plain SSR components and data queries alike.
- [Paged and infinite results for data queries](https://www.wildflowerjs.com/changelog.html#data-query-pagination): `refresh({ params, append: true })` accumulates a page into the existing keyed list instead of replacing the window, deduping by key. After the first append, background refreshes (`invalidate()`, the focus/reconnect/poll rungs, and SSE messages) merge into what is shown, adding new rows at the head and updating existing rows in place so the user keeps their scroll position, while an explicit `refresh()` without `append` replaces everything and resets the query to plain. A declared `deleted:` field removes flagged rows by key wherever they arrive (fetches, appends, or SSE), so soft-delete sources stay consistent without hand-filtering. Numbered pages need no new surface: `refresh({ params })` swaps the window with the previous rows held during the transition. The app owns the pagination scheme and the params; the engine interprets only row identity (`key`) and existence (`deleted`), never position or conflict resolution. Full build.
- [State-preserving list and pool reorders via `Element.moveBefore`](https://www.wildflowerjs.com/changelog.html#movebefore-reorders): keyed reorders move existing DOM nodes atomically where the browser supports `Element.moveBefore`, preserving focus, selection, and CSS animation state through the move. Browsers without it get the previous insert-based behavior, unchanged.
- [Page-load initialization yields with `scheduler.yield`](https://www.wildflowerjs.com/changelog.html#scheduler-yield): large page-load scans yield to the browser with continuation priority where `scheduler.yield` is available, keeping input handling responsive during heavy initialization without changing init order. Browsers without it use the previous scheduling, unchanged.
- [`$entity.path` values in props](https://www.wildflowerjs.com/changelog.html#props-entity-paths): `data-prop-*` and `data-props` values resolve external entity paths, so a child can receive `data-prop-total="$cart.total"` directly from any store or query without the parent mirroring the value into its own state.
- [Every warning now carries an error code](https://www.wildflowerjs.com/changelog.html#error-codes-complete): all user-facing development warnings route through a `WF-` code with an entry in the error-codes reference, which now spans 96 entries including a new Security section. Every diagnostic links to its explanation, cause, and fix.
- [The `nano` build tier](https://www.wildflowerjs.com/changelog.html#nano-tier): a below-`mini` variant, the smallest at roughly 45 KB brotli, that ships the core reactive UI without the `data-list` render cluster: `data-bind` / `data-show` / `data-render` / `data-model`, computed properties, `external()`, props, forms, error boundaries, custom directives and lifecycle hooks, and WildQuery. Aimed at interactive widgets and single-file pages that never render a list. Extracting the tier also surfaced and fixed two real bugs listed under Fixed.
- [`pool.length` and `pool.size` are reactive](https://www.wildflowerjs.com/changelog.html#pool-reactive-aggregates): a computed that reads a pool aggregate now re-evaluates when entities are added, removed, or cleared, including computeds that first run before the pool finishes registering. Previously it evaluated once and stayed silently stale; the old workaround (mirroring the count into state at each mutation site) is obsolete, and the WF-212 warning that guarded the trap is retired. The reactivity is on demand: pools never read from a computed carry zero reactive machinery, plain reads stay a bare map lookup, and per-frame entity field mutation remains outside reactivity, so pool performance is unchanged.
- [Releases ship with signed SLSA provenance](https://www.wildflowerjs.com/changelog.html#trusted-publishing): starting with this release, `wildflowerjs` is published exclusively by the tag-triggered CI workflow in the public repository via npm trusted publishing. npm generates a Sigstore-signed build attestation automatically, token-based publishing is disabled on the package, and no publish credential exists anywhere. Verify with `npm audit signatures`. The CDN path inherits the guarantee, since jsDelivr and unpkg serve from npm. Details and the full trust model in PROVENANCE.md.
- [Dev-mode diagnostics for nine silent failure modes](https://www.wildflowerjs.com/changelog.html#dev-diagnostics-sweep): development builds now warn, with the fix inline, where the framework previously failed silently: state written at the top level of a definition instead of inside `state: {}` (and `methods:`/`actions:` blocks), lifecycle hook names wired as `data-action` handlers, lists whose `<template>` could not resolve (with the cause named, including the SVG parser case), a method name shadowing a state or computed field, `destroyComponent()` while the element is still in the document, index-based array methods and direct `items` mutation on pools, and `preventDefault()` inside an action replayed after init. All warnings are compiled out of production builds.
- [Releases publish with npm trusted publishing and attested provenance](https://www.wildflowerjs.com/changelog.html#npm-trusted-publishing): starting with this release, the npm package is published by a GitHub workflow via OIDC trusted publishing with automatic Sigstore-signed SLSA provenance. No npm token exists anywhere in the pipeline, and the CDN inherits the attested artifact since it serves from npm.

### Breaking Changes
- [`this.pool(name)` is renamed to `this.getPool(name)`](https://www.wildflowerjs.com/changelog.html#getpool-rename): the component method that fetches a pool handle by name now matches `this.getStore(name)` for stores. `this.pools.name` and `this.stores.name` are the declared-collection containers; `getPool(name)` and `getStore(name)` fetch any instance by name, including a markup-only pool declared without a `pools:` block. The old `this.pool()` spelling is removed, not aliased. Prefer the container `this.pools.name` in most code, and reach for `getPool` only for a markup-only or imperatively created pool.

### Under the hood
- [One applier engine for list bindings](https://www.wildflowerjs.com/changelog.html#list-applier-engine): templates now compile to a flat applier program executed by three engine entry points (initial paint, targeted rebind, positional re-evaluation), replacing seven typed executors, three re-evaluation sweeps, and a triplicated rebind filter whose divergent copies had produced a real bug class. Class, style, and attribute paint is single-owner at every call site, which also removed a double class write on initial list render (row-selection updates measure about 10% faster in our krausest rig). Behavior-identical DOM.

### Fixed
- [Emptying a list no longer strands a row that a DOM library moved elsewhere](https://www.wildflowerjs.com/changelog.html#list-clear-external-move): when a drag library such as SortableJS physically moves a row into another list and the state update then empties the source list, the clear operated on the source container only, so the moved element survived beside the destination list's own render of the same item as a visible duplicate. The clear now removes every tracked row wherever it currently lives. Cross-list drag needs no manual `evt.item` cleanup, in any mutation style.
- [Store `destroy()` and `beforeDestroy()` lifecycle hooks now run](https://www.wildflowerjs.com/changelog.html#store-teardown-hooks): stores accepted teardown hooks in their definition and silently discarded them at registration, so no store teardown ever ran user cleanup and intervals started in `init()` outlived the store. Both hooks now fire on `wildflower.unregister()` and every other teardown path, with `this` bound to store state and methods, matching components.
- [Runtime binding validation no longer flags configurable-template bindings](https://www.wildflowerjs.com/changelog.html#slot-template-validation): the development-mode validator checked a `data-use-template` expansion's bindings against the host component's state instead of the `data-with` scope they actually resolve in, reporting working bindings as undefined properties. Slot-template subtrees are now excluded, matching every runtime binding path. Development builds only.
- [`data-bind-attr` values are sanitized in every build](https://www.wildflowerjs.com/changelog.html#bind-attr-sanitizer-every-build): the attribute-value sanitizers lived inside the list cluster, so builds without it (`lite`, `mini`) could write unsanitized attribute values. The sanitizers now ship in every tier and apply on every path.
- [Props that feed computed properties track reliably](https://www.wildflowerjs.com/changelog.html#props-computed-reactivity): a reactivity gap in the props-binding update path was surfaced and fixed while extracting it from the list cluster.
- [`data-bind-class` on a list row resolves the item field first](https://www.wildflowerjs.com/changelog.html#list-class-item-precedence): a class binding whose name was both a list-item field and a same-name component computed or state resolved to the component value, diverging from text, style, and attribute bindings (all item-first, the documented rule). All class paths are now item-field-first; computed-over-state precedence is preserved for names with no item field.
- [A `<template>` inside `<svg>` no longer crashes component initialization](https://www.wildflowerjs.com/changelog.html#svg-template-init-crash): the HTML parser turns a template inside an SVG subtree into an inert foreign element with no content fragment; the component's list discovery read through it and threw, taking down the whole component's init. It now skips the impostor, and development builds explain what the parser did and what to use instead.
- [`tick()` on a build without the pool module no longer crashes init](https://www.wildflowerjs.com/changelog.html#tick-without-pool-loop): components, stores, and plugins defining `tick()` on a tier that excludes the pool frame loop crashed initialization through a missing internal call. The registration is now guarded, and development builds warn that `tick` will not run on that tier.

- [A markup portal in a component with no `init()` teleports on page load](https://www.wildflowerjs.com/changelog.html#portal-noinit-pageload): a component whose portal was declared in its initial markup, with no `init()` method, never had the portal teleported on the normal page-load path; only components that defined an `init()` did. The markup-portal pass now runs for every component on that path.
- [Array-form `subscribe:` registers in production builds](https://www.wildflowerjs.com/changelog.html#subscribe-prod-parity): a component declaring `subscribe: ['cart']`, the array "wait only" form, picked up its store dependency through a development-only path. It re-rendered correctly in dev builds and silently stopped in minified production builds. Both builds now register the dependency the same way, and stores created after the component are covered.
- [A computed with no reactive sources no longer caches forever](https://www.wildflowerjs.com/changelog.html#sourceless-computed-cache): a computed that ran before the data it reads existed tracked no sources, so nothing could ever wake it, and it returned that first value for the life of the component. Source-less computeds now re-evaluate on each read and correct themselves once the data lands. Computeds that track sources cache exactly as before.
- [Props passed to a child refresh when a store drives the parent's computed](https://www.wildflowerjs.com/changelog.html#child-props-store-refresh): when a store update flowed through a parent's computed property into a child's prop, the child kept its initial value while the parent's own bindings updated. The dependents sweep now refreshes child props on that path, so a child sees the new value at the same time the parent does.

### Performance
- [Large-list creation defers per-item reactive proxies](https://www.wildflowerjs.com/changelog.html#list-create-lazy-proxies): bulk list creation (create, replace, append) reads raw items instead of allocating a reactive proxy per row up front; consumers that need the proxy resolve it on demand through the entity-state facade, with handler items staying identity-stable against user state reads and item writes still firing the component update dispatch. In our krausest rig this cut large-list creation script cost by roughly 10% and left every other operation flat or better, with memory at parity, and it moves `data-list` creation into the same performance band as the fastest frameworks we test against.


## [1.2.0] - 2026-07-07

### Under the hood
- [Reactivity rebuilt as a single dependency graph](https://www.wildflowerjs.com/changelog.html#unified-reactive-graph): state, computeds, effects, and bindings are now nodes in one unified graph resolved in a single pass, replacing the split between the reactive state manager and a parallel binding-context system. No API change and nothing to migrate; the result is a smaller core, faster reads of unchanged values, leaner scheduling and dependency re-tracking, and one place where dependency tracking is defined.
- [List rendering rebuilt on targeted updates](https://www.wildflowerjs.com/changelog.html#list-pipeline-rebuilt): `data-list` no longer creates a reactive effect per row; each list registers its rows' bound fields on one per-list dispatcher, and an in-place field change routes to exactly the bindings that read it, down to a single direct DOM write for plainly bound fields. No API change and nothing to migrate: roughly 20 to 25% less memory per row on lists whose templates use item-level computed properties, faster targeted updates and removals, and one update path where there used to be four, which let this cycle's unification surface and fix several latent inconsistencies before they could ever ship.

### Added
- [`wildflower.unregister(name)` unified component/store teardown](https://www.wildflowerjs.com/changelog.html#unregister-api): removes a component definition (destroying its live instances and disposing their reactive resources) and/or disposes a store of that name, freeing the name for a fresh registration. Fills the gap where registration was first-write-wins with no way to replace a definition. Useful for live-preview and HMR teardown, dynamic apps that swap components, and tests. Safe for an unknown name; handles a name used by both a component and a store.
- [Dev-mode warning (WF-215) when a component or store is re-registered with a different definition](https://www.wildflowerjs.com/changelog.html#duplicate-registration-warning): re-registering an existing name is silently skipped (the original kept); when the incoming definition actually differs, development builds now warn and point at `wildflower.unregister`. Identical re-registrations stay quiet; the check compares method source, not just shape. Development builds only.
- [Iteration dependencies are tracked](https://www.wildflowerjs.com/changelog.html#iteration-dependencies): a computed or binding that iterates a reactive object's keys (`Object.keys`, `for...in`, spread) now re-runs when a key is added or removed. Previously only reassigning the object woke iteration readers. Updating an existing key's value still does not re-run keys-only readers, so hot-path field writes stay quiet.
- [Dev-mode warning (WF-214) when a zero-arg computed in a list row reads an item property via `this`](https://www.wildflowerjs.com/changelog.html#item-computed-this-miss-warning): item-level computeds receive the item as their first argument; a computed declared without parameters evaluates at component scope, so `this` reads of item fields silently resolve undefined. The warning fires only when the read misses on the component but the current item has that property, names the computed and property, and suggests the `(item)` signature. Development builds only; fires once per component and computed.
- [The `data-csp-safe` script attribute](https://www.wildflowerjs.com/changelog.html#data-csp-safe): on pages with a strict Content Security Policy, add `data-csp-safe` to the framework script tag and WildflowerJS starts directly in CSP-safe mode, never attempting dynamic code evaluation, so the page produces zero CSP violations and zero `report-uri` reports. Without it the framework still auto-detects and falls back, at the cost of one benign violation report from the startup capability probe.
- [Custom directives and lifecycle hooks now ship in every build](https://www.wildflowerjs.com/changelog.html#directives-hooks-every-build): the declarative `data-*` custom-directive API and component lifecycle hooks, previously bundled only with the plugin system, are now available in all five build variants including `lite` and `mini`. `plugin()` and dependency injection stay gated to the full / spa / standard builds.
- [DevTools timeline observability](https://www.wildflowerjs.com/changelog.html#devtools-timeline): development-build per-frame timeline recording (microtask drains, effect runs, render-sweep duration). Stripped entirely from production builds; surfaces in the companion DevTools extension.
- [Dev-mode warning when a computed reads `pool.length` / `pool.size`](https://www.wildflowerjs.com/changelog.html#pool-aggregate-computed-warning): these are non-reactive getters, so a computed that reads one caches a single value and never re-runs, leaving the bound UI silently stale. The warning names the computed and suggests the mirror-in-`tick()` fix. Development builds only; fires at most once per pool.

### Breaking Changes
- **`data-bind-attr` renders a non-boolean attribute bound to `false` as the literal `attr="false"` instead of removing it.** Previously the component binding path removed a non-boolean attribute when its bound value was `false`; it now writes the literal string, matching the list path and the documented contract that non-boolean attributes hold their literal value. Boolean attributes are unchanged: `false` still removes them, since for a boolean attribute presence is the value. For most bindings the new behavior is more correct. `aria-expanded`, `aria-hidden`, `aria-checked` and similar now emit `="false"` instead of vanishing, which is the accessible form (an absent `aria-expanded` conveys no state; `aria-expanded="false"` says "collapsed"). The one place it can bite is a CSS attribute-presence selector used as a flag. `[data-active] { ... }` matches whenever the attribute exists regardless of its value, so an element bound `{ 'data-active': isActive }` with `isActive === false` now matches `[data-active]` (it renders `data-active="false"`) where before the attribute was absent and did not match. **Migration:** if you relied on a falsey bind removing such an attribute, bind the value as `null` or `undefined` (both still remove the attribute) instead of `false`, or select on the value (`[data-active="true"]`) rather than on presence.

### Fixed
- [`wildflower.config({ forceCSPMode: true })` now takes effect at runtime](https://www.wildflowerjs.com/changelog.html#force-csp-mode-runtime): the documented call updated the option without switching the live evaluator, and a switched evaluator would then have failed on its first compile; expressions compiled after the call now use the CSP-safe parser. For zero-violation pages, prefer the new `data-csp-safe` attribute.
- [`data-action` on a component's own root element now binds](https://www.wildflowerjs.com/changelog.html#data-action-component-root): `<div data-component="x" data-action="click:save">` was silently skipped because the action scan used `querySelectorAll`, which by spec excludes the receiver element.
- [`data-bind-html` expression bindings re-apply on a targeted single-prop update](https://www.wildflowerjs.com/changelog.html#bind-html-targeted-rebind): an html-expression binding referencing the changed prop resolved the new value but skipped the `innerHTML` write, leaving stale markup; the targeted-rebind filter checked only the binding path, not its expression variables.
- [A nested item prop read only through an expression binding now reacts](https://www.wildflowerjs.com/changelog.html#nested-expression-only-dep): `data-bind-class="user.active ? 'on' : 'off'"` (and style/attr/show/render expressions) where no other binding co-read the nested leaf did not update on mutation, because only root identifiers were registered, not the full dotted path.
- [Expression and component-root bindings register their dependencies consistently](https://www.wildflowerjs.com/changelog.html#binding-dep-tracking-unified): a single dependency descriptor now drives all four dependency consumers, closing drift where some passes handled path bindings but missed html/show expressions or root-element bindings.
- [Removed an orphaned profiling timer in the `data-render`-in-list re-run path](https://www.wildflowerjs.com/changelog.html#data-render-list-orphaned-timer): it referenced an uninitialized timer and threw a swallowed `TypeError` on every re-run, with two stray `performance.now()` calls per item shipping in production.
- [Reactivity gaps closed in item-level-computed and `data-render` paths in lists](https://www.wildflowerjs.com/changelog.html#item-computed-data-render-reactivity-hardening): a per-item computed reading component-level state behind a `&&` short-circuit now wakes when that state mutates; a stale render-cache read no longer immediately undoes a per-item `data-render` insert; a `data-render` placeholder comment node no longer triggers a swallowed `TypeError`.
- [`data-pool` binding errors surface in dev instead of failing silently](https://www.wildflowerjs.com/changelog.html#pool-binding-error-dev-warn): a `data-bind` / `-class` / `-style` / `-attr` expression in a pool template that threw was caught and skipped on every flush with nothing logged. Development builds now warn once per offending binding, naming the pool and the error; production builds carry zero runtime cost.
- [Passive `data-pool`s filled one item at a time no longer wake the animation loop](https://www.wildflowerjs.com/changelog.html#passive-pool-raf-skip): a passive pool populated via single `add()` calls still started the shared `requestAnimationFrame` loop, an idle-CPU wakeup with no work to do. Single-add now respects the passive guard the bulk-add path already had.
- [`data-show` toggles the `.wf-show` class on every path, not only inside reactive contexts](https://www.wildflowerjs.com/changelog.html#data-show-wf-show-universal): the documented anti-flash rule `[data-show]:not(.wf-show) { display: none }` relied on the `.wf-show` class being present once an element is visible, but `data-show` inside components and list rows toggled `display` without ever adding the class, so the CSS guard kept those elements hidden. The class is now written wherever a `data-show` verdict is applied, so the anti-flash contract holds in components and lists, not just context-bound elements.
- [`data-bind-attr` clears keys dropped from a bound attribute object on the component path](https://www.wildflowerjs.com/changelog.html#bind-attr-dropped-key-clearing): a key removed from a bound attribute object now removes its attribute from the element instead of leaving the previous value behind. The list path already did this; the component effect path did not, so a stale attribute could linger after the bound object stopped including it. (The related change to how a non-boolean `false` value renders is listed under Breaking Changes.)
- [`data-bind-style` applies `!important` and CSS custom properties on every path](https://www.wildflowerjs.com/changelog.html#bind-style-important-on-update): style values assigned through `element.style[prop]` drop `!important` priority and no-op for CSS custom properties (`--x`). Both the component update path and the list-row writers now route through `setProperty`, so `!important` survives reactive updates and custom properties apply; a property dropped from the bound object on a later update is cleared instead of left in place.
- [`subscribe` store-wait timeout is bounded by elapsed time, not poll count](https://www.wildflowerjs.com/changelog.html#subscribe-wait-wallclock-timeout): the timeout for a component waiting on a subscribed store counted polling iterations rather than wall-clock time, so on a busy page where the poll ran less often the effective wait could stretch past the configured `subscribeTimeout`. It now fires at the configured millisecond bound regardless of how frequently the poll runs.
- [Memory leaks on list clear and row removal closed](https://www.wildflowerjs.com/changelog.html#list-memory-leaks): clearing a list left scope-captured references to the old array alive, and a retired row's update-dispatch entry was not released when the row was removed; both are now freed, so repeated build-and-clear cycles no longer accumulate memory.
- [Server-rendered nested lists hydrate into their parent item's state](https://www.wildflowerjs.com/changelog.html#ssr-nested-list-hydration): a nested `data-list` inside a server-rendered row was parsed into a flattened top-level shape instead of the parent item's nested array; it now reads from the correct nested state.
- [`$this` / `$item` primitive lists now render](https://www.wildflowerjs.com/changelog.html#primitive-lists): a `data-list` over an array of primitives (strings or numbers) referenced with `$this` or `$item` threw and rendered nothing; these lists now render their values.
- [Nested `data-list`s update when their parent item's identity changes](https://www.wildflowerjs.com/changelog.html#nested-list-parent-identity): reassigning a parent row to a new object now reconciles its nested lists against the new parent instead of leaving them stale.
- [Portal bindings re-evaluate on store changes](https://www.wildflowerjs.com/changelog.html#portal-store-reactivity): a portal driven by store state now re-evaluates when that store changes, and no longer over-invalidates unrelated portals.
- [The class-shape dev warning (WF-505) fires only for computeds](https://www.wildflowerjs.com/changelog.html#wf505-computed-only): it no longer flags inline `data-bind-class` expressions, where the shape guidance does not apply; stripped from production like every WF-NNN warning.

### Performance
- [`data-list` / `data-pool` create path rebuilt (clone + setter)](https://www.wildflowerjs.com/changelog.html#clone-setter-create-path): rows are built by cloning a cached row prototype and writing each text binding to `textContent`, batched into one `DocumentFragment`, replacing the previous serialize-all-rows-to-HTML-then-reparse path. Substantially faster row creation, most visibly on large lists.
- [Second pass on the `data-list` / `data-pool` create path](https://www.wildflowerjs.com/changelog.html#large-list-create-second-pass): each row reads its values from the underlying raw array instead of through the reactive proxy (skipping a per-row proxy and its access traps), resolves its bound child elements by walking element node pointers instead of indexing a live element collection, and copies only the item properties its class expressions reference. Builds without server-side rendering also drop an unused legacy list path. Most visible when building or replacing large lists.
- [Single-text-binding update fast-path](https://www.wildflowerjs.com/changelog.html#single-text-update-fast-path): a targeted single-prop change to an item prop bound to exactly one plain text node writes `textContent` directly, skipping the generic per-item bind dispatch. Once such a field is identified, later writes to it update the text node directly at assignment time, bypassing the update-batching step entirely.
- [Nested-path targeted rebind](https://www.wildflowerjs.com/changelog.html#nested-path-targeted-rebind): a deep item-prop change (`rows[i].user.name`) now skips the unaffected bindings on the row instead of rebinding the whole row. Shallow (flat) item-prop updates are unchanged.
- [Leaner `data-list` update path](https://www.wildflowerjs.com/changelog.html#list-update-class-skip-no-rescan): redundant per-item class re-evaluation is skipped when the changed prop is not referenced by any class binding, and the per-update DOM re-scan for nested `[data-list]` elements is eliminated, dropping the per-update `querySelectorAll` calls to zero.
- [Faster item insertion and removal on reactive lists](https://www.wildflowerjs.com/changelog.html#reactive-array-insert-remove): adding items with `push`, `unshift`, or `splice` and removing them now operate on the underlying raw array, skipping a layer of reactive-proxy traversal, and single-item removal drops a redundant proxy lookup while re-indexing the remaining rows.
- [Faster cross-store computed reads and writes on shallow chains](https://www.wildflowerjs.com/changelog.html#cross-store-computed-reads-writes): direct property access in the proxy set traps (instead of receiver-form `Reflect`), single-proxy cross-store reads (eliminating a double-proxy hop), and skipping dependency re-tracking on lean re-evaluation of static-dependency cross-store computeds.
- [Targeted updates extended beyond text to class, style, and attribute bindings](https://www.wildflowerjs.com/changelog.html#targeted-update-class-style-attr): eligible list rows retire their per-item update effect and apply changes through a direct per-binding writer, updating a single target without re-running the row's bindings (the single-text fast path is the special case).
- [Replacing a list's array with new objects updates each row once](https://www.wildflowerjs.com/changelog.html#same-key-array-replace-single-apply): a keyed list reassigned a fresh array whose items carry the same keys (the swap-in-a-new-page-of-results pattern) now applies each reused row's bindings a single time instead of twice.
- [Targeted structural updates for swap, move, and single removal](https://www.wildflowerjs.com/changelog.html#targeted-structural-list-ops): each applies a minimal DOM update classified from the exact array operation instead of re-diffing the whole list.
- [Reactive updates flush on the microtask](https://www.wildflowerjs.com/changelog.html#microtask-flush): pending effects drain after a state change rather than waiting for the next animation frame, removing up to a frame of latency before the DOM reflects an update.
- [Lower per-row memory and allocation on large lists](https://www.wildflowerjs.com/changelog.html#large-list-row-allocation): per-object reactive bookkeeping moved off the row objects into a side table, repeated per-row metadata was de-duplicated, and the per-row text writer is now shared.

## [1.1.0] - 2026-05-18

### Build & Toolchain
- [Vendored, npm-free build pipeline](https://www.wildflowerjs.com/changelog.html#vendored-npm-free-build-pipeline): rollup + terser fetched as SHA-512-pinned tarballs; zero `npm install` for the framework build. See [PROVENANCE.md](./PROVENANCE.md) for the layered trust model.

### Added
- [Pool entity model](https://www.wildflowerjs.com/changelog.html#pool-entity-model): pools accept `entity: { state, computed, methods }` matching component shape.
- [Pool array-like API](https://www.wildflowerjs.com/changelog.html#pool-array-like-api): `push`, `pop`, `at(i)`, `find`, `filter`, `map`, etc. on `PoolHandle`.
- [`mini` build variant](https://www.wildflowerjs.com/changelog.html#mini-build-variant): `lite` minus the data-pool renderer; new smallest tier.
- [Pool-level props](https://www.wildflowerjs.com/changelog.html#pool-level-props): parent components inject shared data accessible to all pool entities via the `props.` prefix.
- [Browser DevTools integration](https://www.wildflowerjs.com/changelog.html#browser-devtools-integration): `__WF_DEVTOOLS_GLOBAL_HOOK__` introspection API; companion `@wildflowerjs/devtools` package and MV3 extension.
- [jQuery 3.x and 4.x coexistence verified](https://www.wildflowerjs.com/changelog.html#jquery-coexistence): 34-test matrix locks drop-in safety in WordPress / legacy-CMS pages.
- [Item-level computed properties in binding expressions](https://www.wildflowerjs.com/changelog.html#item-level-computeds-in-bindings): `fn(item)` computeds now resolve in `data-bind`, `data-bind-class`, `data-bind-style`, `data-bind-attr`, `data-show`, and `data-render`, including compound expressions and nested lists.
- [`wildflower.batch(fn)` callback wrapper](https://www.wildflowerjs.com/changelog.html#wildflower-batch-callback): exception-safe batched mutations without manual try/catch.
- [`wildflower.toRaw(value)`](https://www.wildflowerjs.com/changelog.html#wildflower-toraw): deep plain-JS snapshot of any reactive value. Required when WF state crosses a structured-clone boundary (IndexedDB, `postMessage`, Web Workers, BroadcastChannel, Cache API, History state) which would otherwise throw `DataCloneError`.

### Breaking Changes

- **Action handlers no longer stop event propagation by default.** Click events (and other DOM events dispatched via `data-action`) now bubble naturally past the action handler. To opt back in to the v1.0 behavior on a specific element, add `data-event-stop` (e.g., `<button data-action="save" data-event-stop>`). This change makes WildflowerJS coexist cleanly with external delegation systems on the same page, most importantly jQuery's `$(document).on(...)` style delegation, which v1.0 silently consumed events from. Internal nested-component double-fire is still prevented via a per-event marker (`event._wfHandled`) without relying on `stopPropagation`. The v1.0 behavior was undocumented and not on the API surface, so most apps will see no change; if you specifically relied on action handlers stopping the bubble chain (common in modal/dropdown click-outside guards), add `data-event-stop` to the affected elements.
- **Removed `data-model-debounce` attribute**: debouncing user input now belongs on the action that receives it. Migrate any `data-model-debounce="Xms"` usage to the corresponding action with a debounce modifier (`data-action="input.debounce.Xms:handleInput"`). The attribute was experimental and its semantics collided with list re-render timing; routing debounce through the action layer is simpler and avoids the stale-value hazards of capturing state at keydown.
- **Bare-form item-level computeds removed.** The function signature alone declares scope: `fn(item, index, info) { ... }` is item-level (runs per row); `fn() { ... }` is component-level (runs once per component). In v1.0 a zero-arg computed referenced inside a list-template binding was reinterpreted as item-level, with `this.X` resolving to the current row's field. That dual interpretation is removed: zero-arg computeds always evaluate at component scope. A zero-arg computed referenced inside a list-template binding produces the same value for every row. **Migration:** change `fn() { return this.assignee }` (intended as item-level) to `fn(item) { return item.assignee }`. The new `info` third arg gives parameterised forms access to list-context vars: `fn(item, index, info) { if (info.first) ...; if (info.last) ...; const len = info.length; }`. The bare-form pattern had silent failure modes: name shadowing (if state and item shared a field name, item won silently), and scope-dependent semantics (same code returning different values depending on whether it was rendered inside a list or at component scope). The illusory advantage was "shape-polymorphic dual-scope reuse" (one computed serving both group-header and row contexts in nested lists), which parameterised form handles equally well as long as both row shapes share the field the computed reads. v1.0 had no documented item-level computeds (they didn't appear in lists.html, llms.txt, or ai-assistant.html), so user-facing impact is bounded; the only known internal consumer was the project-management demo for v1.1, migrated alongside this change.

### Fixed
- [Item-level computed bindings reactively update on per-row state mutations](https://www.wildflowerjs.com/changelog.html#item-level-computed-targeted-rebind): computed-name bindings no longer get falsely filtered out by the targeted-rebind path-equality check. Covers every targeted-rebind site, including `data-show` via `_executeShows`.
- [Item-level computeds in class binding expressions](https://www.wildflowerjs.com/changelog.html#item-level-computeds-class-bindings): `data-bind-class="isOn ? 'a' : 'b'"` no longer evaluates to `undefined`.
- [Nested `data-list` source resolves item-level computeds](https://www.wildflowerjs.com/changelog.html#nested-list-item-computed-source): inner-list source paths fall back to item-level computeds the way `data-bind` already did.
- [Multi-component scan init race that left nested `data-list` inner items unrendered](https://www.wildflowerjs.com/changelog.html#multi-component-scan-init-race): `_listRelationships` is pre-populated before render-effect firing.
- [Pool entity binding and dispatch issues](https://www.wildflowerjs.com/changelog.html#pool-entity-binding-dispatch): boolean-prop sync, `data-bind` on form inputs, dotted-path bindings.
- [Bindings on `data-list` root elements](https://www.wildflowerjs.com/changelog.html#data-list-root-element-bindings): `data-bind-style`/`-class`/`-attr`/`data-model` on a list root no longer silently skipped.
- [`data-cloak` retained on dynamically-added list items](https://www.wildflowerjs.com/changelog.html#data-cloak-list-template-strip): rows added after the initial scan, or moved between sibling lists, no longer inherit `data-cloak` from the cached template and stay hidden.
- [Hover events on `data-list` row templates](https://www.wildflowerjs.com/changelog.html#list-row-hover-event-delegation): `data-action="mouseenter:..."`, `mouseleave:...`, `mouseover:...`, and `mouseout:...` declarations on elements inside a `data-list` template now wire up correctly through the delegated event system. Closes a gap where hover handlers on list-row children silently did nothing.
- [Multiple actions on a single list-row element](https://www.wildflowerjs.com/changelog.html#list-row-multi-action-dispatch): `data-action="click:open mouseenter:hover mouseleave:unhover"` on an element that's a direct child of a `data-list` template now fires every declared handler. Previously only the first declared action wired up; subsequent ones were silently dropped during per-row context creation.
- [`data-event-outside` on `data-list` row children](https://www.wildflowerjs.com/changelog.html#list-row-event-outside-dispatch): a `data-event-outside` declaration on an element inside a `data-list` template (e.g. an inline-edit popover that should close on outside-click) now wires the document-level outside-click handler. Previously the row context-creation path didn't read the attribute and the regular `_setupActions` path skipped list-row children, so it was a silent no-op.
- [`data-event-outside` row-child handlers receive a `details` object](https://www.wildflowerjs.com/changelog.html#list-row-event-outside-details): outside-click handlers on a `data-list` row child are now called with `(event, el, details)` where `details.item` is the row's data, matching regular row action handlers. Non-list handlers are unaffected.
- [Idempotent attribute writes in list and effect paths](https://www.wildflowerjs.com/changelog.html#idempotent-attribute-writes): fixes `<video>` reload flashes from identical `src` writes during reconciliation.
- [Debounce writeback regression](https://www.wildflowerjs.com/changelog.html#debounce-writeback-regression): stale debounced state no longer overwrites typed input.
- [Binding validator false positives](https://www.wildflowerjs.com/changelog.html#binding-validator-false-positives): dev-mode validator no longer flags `user.name` as unknown when `user` is defined.
- [Pool sub-array `remove()` O(n²) on bulk clear](https://www.wildflowerjs.com/changelog.html#pool-sub-array-remove-on-bulk-clear): constant-time `subIdx`-based removal.
- [ListRenderer fingerprint collisions on arrays between 100 and 1000 items](https://www.wildflowerjs.com/changelog.html#list-fingerprint-collisions): full-item hashing up to 1000; 7-position sampling beyond.
- [SSR state parser for `<input>` / `<textarea>` / `<select>`](https://www.wildflowerjs.com/changelog.html#ssr-state-parser-form-elements): hydration reads `element.value`, not `textContent`.
- [Portaled event listener leaks on component destroy](https://www.wildflowerjs.com/changelog.html#portaled-listener-leaks): listeners on portaled elements explicitly removed before detach.
- [Reactivity correctness in expression cache and sync-effect reentrancy](https://www.wildflowerjs.com/changelog.html#expression-cache-sync-effect-reentrancy): snapshot-before-iterate guard in `_notifyEffectDependents`, plus per-instance `_reusableEffectSet`.
- [Computed properties that delegate to branching helper functions now re-track dependencies on every evaluation](https://www.wildflowerjs.com/changelog.html#computed-branching-helpers-redeptrack): function calls in computed bodies block STATIC-mode promotion.
- [Action handlers fired before `init()` completes are queued and replayed](https://www.wildflowerjs.com/changelog.html#action-handlers-pre-init-queue): events arriving during async `init` no longer drop or throw.
- [Composed computed properties no longer drop dependencies in nested evaluations](https://www.wildflowerjs.com/changelog.html#composed-computeds-nested-deps): dep-tracking buffer saved/restored across nested evaluator calls.
- [Effect cleanup on component destroy walks all three places effects can live](https://www.wildflowerjs.com/changelog.html#effect-cleanup-three-locations): `instance._effects`, `context._effects`, AND `stateManager._effects`.
- [`data-bind-style` and `data-bind-attr` clear keys that drop out of the bound result](https://www.wildflowerjs.com/changelog.html#bind-style-attr-key-dropout): diff against per-element tracking sets and clear dropped keys.
- [`data-bind-class` shape mismatch no longer crashes deep in the framework (WF-505)](https://www.wildflowerjs.com/changelog.html#bind-class-shape-mismatch-WF-505): non-string class values coerce instead of throwing `t.split is not a function`.
- [List click delegation no longer drops row clicks when an ancestor element carries `data-action`](https://www.wildflowerjs.com/changelog.html#list-click-delegation-ancestor-action): metadata fallback retried after out-of-scope `closest()`.
- [Item-level computed properties inside list rows now re-evaluate when an external store/plugin mutates](https://www.wildflowerjs.com/changelog.html#item-level-computed-external-store-mutation): per-item effects woken from `_handleEntityStateChange` via `_listItemEffects`.
- [Dev-mode warning for cross-subtree state proxy aliasing](https://www.wildflowerjs.com/changelog.html#dev-warn-cross-subtree-proxy-aliasing): surfaces aliasing bugs where a nested object is reachable from two unrelated subtrees.
- [Components subscribing via `subscribe: { storeName: ['path'] }` + `onStoreUpdate`](https://www.wildflowerjs.com/changelog.html#subscribe-onstoreupdate-no-read-path): `subscribePath` now invalidates the `_hasNotifyTargets` cache; subscribe-only components no longer silently miss updates.
- [Subscribe-block components are now registered as entity dependents of their store](https://www.wildflowerjs.com/changelog.html#subscribe-block-entity-dep-registration): closes a Chrome-specific cascade gap where `subscribe: { store: ['path'] }` registered only as a path-subscriber, so post-init store mutations called `onStoreUpdate` but never dirtied dependent computeds. The detail-pane on async-hydrated stores (PM demo on Chrome soft reload) stopped updating until an unrelated mutation woke the cascade.
- [LEAN re-eval path now sets `_computedTrackingContext`](https://www.wildflowerjs.com/changelog.html#lean-path-tracking-context): cross-entity computeds re-evaluated through the lean path (after their first full eval) now register cross-store deps via the tracking proxy. Previously the lean path skipped tracking-context setup on the assumption that "external deps are stable after first eval" — but that assumption broke when the first eval early-returned before the cross-store read. Subsequent lean re-evals would never register the missing dep, leaving the computed permanently disconnected from its source store.
- [`_resolvePendingStoreDependencies` now resets `_externalEvalCount` on dependents](https://www.wildflowerjs.com/changelog.html#resolve-pending-store-deps-reset-eval-count): when a late-arriving store resolves and the cache-clear runs, all computed nodes' lean-eval counter is also reset so the next eval takes the full path and re-establishes cross-store dependency tracking cleanly. Without the reset, dependents stayed on the lean path with the pre-resolve dep graph (which usually lacked the just-resolved store).
- [Component-level computeds referenced inside list templates no longer get falsely flagged item-level](https://www.wildflowerjs.com/changelog.html#item-level-marking-scope-fn-length): `_evaluateComputedInListContext` now scopes the item-level marking to `fn.length > 0`, so component-level computeds stay cascade-targets instead of being silently skipped on subsequent state mutations.
- [`_setupStoreSubscriptions` hoisted ahead of computed setup in the scanner](https://www.wildflowerjs.com/changelog.html#scanner-subscribe-before-computed): both sync and async orchestrators register `subscribePath` as a pre-pass before initial computed evaluations enqueue — closes a Firefox-only blank-detail-pane race on soft reload where an async store mutation landed between scanner yields and missed the not-yet-subscribed component.
- [List-row click delegation now bounds `closest()` to the list element](https://www.wildflowerjs.com/changelog.html#list-row-closest-boundary): closes a silent dead-click bug where a row's stripped `data-action` (innerHTML fast-path optimization) caused `closest()` to walk past the empty row and latch onto an unrelated outer ancestor (e.g. a wrapping `<form data-action="submit">`), bailing before the compiled-metadata fallback could fire.
- [Per-row field precedence honoured by `data-bind-style` and `data-bind-class`](https://www.wildflowerjs.com/changelog.html#list-row-field-precedence): in a `data-list` template, `item[expression]` now correctly wins over a same-name component-level computed, matching the documented contract. Companion fix removes a duplicate component-level effect on in-list elements that raced the list-row update path.
- [`wildflower.createRouter()` staged-init pattern no longer emits spurious warnings](https://www.wildflowerjs.com/changelog.html#create-router-staged-init): factory only auto-initializes when `routes:` is provided.
- [`router.navigate(path, { replace: true })` updates the address bar](https://www.wildflowerjs.com/changelog.html#router-navigate-replace): `replace` now performs `history.replaceState` instead of skipping the URL update entirely.
- [`data-cloak` strip for components registered after framework init](https://www.wildflowerjs.com/changelog.html#cloak-strip-late-registered-components): closes a Chrome-only "appear then hide" flash on default-hidden elements inside defer-loaded components.
- [Nested-list and refresh-effect cleanup on list re-render](https://www.wildflowerjs.com/changelog.html#nested-list-dispose-cascade): list re-render now also disposes nested `[data-list]` mapArrays in the subtree and the list's own refresh effect, fixing a per-re-render effect leak that ballooned subsequent state-change cost.

### Performance
- [Cross-store computed cache-hit fast path](https://www.wildflowerjs.com/changelog.html#cross-store-computed-cache-fast-path): cached computed reads skip re-evaluation when source stores are unchanged. 8.7x Firefox / 4x Chrome on the microbenchmark.
- [Portal binding lookup](https://www.wildflowerjs.com/changelog.html#portal-binding-lookup): `_renderPortalBindings` per-component context index replaces O(all-bindings) scan.
- [Reactivity batch change-detection rebuilt around the proxy](https://www.wildflowerjs.com/changelog.html#reactivity-batch-rebuilt): `startBatch` constant-time per batch; ~600 lines of legacy serialization removed; data-pool benchmarks gain `swap1k` ~25% / `remove-one-1k` ~20%.
- [Path-scoped entity invalidation](https://www.wildflowerjs.com/changelog.html#path-scoped-entity-invalidation): a store mutation to a path a subscribing component does not read no longer re-dirties that component's computeds or force-runs its per-item effects. Cross-entity invalidation matches the changed path (prefix-aware) against declared `subscribe` paths and runtime-tracked dependencies; unmatched dependents are skipped.
- [Portal visibility update skipped for portal-free components](https://www.wildflowerjs.com/changelog.html#portal-visibility-skip-portal-free): cached `_hasPortals` flag avoids a descendant `querySelectorAll` per entity state change on subtrees that have no portals.
- [Class-binding eager item-computed eval gated on merged-context need](https://www.wildflowerjs.com/changelog.html#class-binding-eager-eval-gate): `_applyClassBindingsToRow` skips eager evaluation of all item-level computeds when no class evaluator needs the merged context, eliminating 2 Proxy allocations per computed per row per update on simple-property bindings.

### Security
- [`xlink:href` sanitizer coverage](https://www.wildflowerjs.com/changelog.html#xlink-href-sanitizer): adds `xlink:href` to the URL-attribute allow-list, blocking `javascript:` URIs on SVG `<a>`/`<use>`.
- [Narrowed `data:image/` allowlist to raster formats only](https://www.wildflowerjs.com/changelog.html#data-image-allowlist-raster-only): `data:image/svg+xml` blocked; raster subtypes (`png`, `jpe?g`, `gif`, `webp`, `avif`, `bmp`, `ico`, `tiff?`, `x-icon`) allowed.

## [1.0.0] - 2026-04-10

### Added
- Core reactive framework with component system
- Reactive state management with computed properties and dependency tracking
- Store system for cross-component state sharing
- List rendering with automatic keyed reconciliation
- Conditional rendering (data-show, data-render)
- Event handling with modifiers (throttle, debounce, self, outside, once, passive, capture)
- Two-way data binding (data-model) with modifiers (trim, number, debounce, lazy)
- Attribute, style, and class binding (data-bind-attr, data-bind-style, data-bind-class)
- Client-side routing with history and hash modes
- Server-side rendering with hydration
- Plugin system architecture
- Portal, modal, and transition systems
- Entity pools (data-pool) for high-frequency DOM rendering
- Anti-FOUC data-cloak system
- `wildflower.whenSettled()` API for deterministic async waits
- 4 build variants (core, lite, spa, full)
- Comprehensive test suite (3,646 tests in real Chromium)

### Security
- Expression evaluator blocklist for unsafe patterns (eval, Function, globalThis, window)
- Pool renderer attribute blocklist and URL protocol sanitization
- HTML sanitizer routing for data-bind-html and router outlet
- data: URI blocking (except data:image/) in URL-bearing attributes
