/**
 * ReactiveGraph: the unified reactive graph core.
 *
 * This is a CLEAN-ROOM module: it imports nothing from the rest of the framework,
 * and only the EntityHandle facade imports from it.
 *
 * The model: reactivity is ONE global graph of nodes whose edges are object
 * references, whose freshness is decided by graph-coloring (CLEAN/CHECK/DIRTY)
 * plus value comparison: a push-pull validation engine under a proxy surface
 * with COARSE effect granularity (one render effect per component, one per
 * LIST) instead of one effect per binding.
 *
 * Two invariants enforced throughout:
 *   1. Source VALUES live on the raw object; nodes are sidecars. Keeps
 *      JSON.stringify / spread / devtools key-iteration working, and makes
 *      unread/unbound state cost ZERO nodes (lazy materialization).
 *   2. Effect granularity stays coarse. Node count scales with BOUND LEAVES,
 *      like a dep-map's entries, not with bindings. Rows carry no effect of
 *      their own: item-leaf writes route through a per-list dispatch sink
 *      (listSink) or the direct text writer, so a list of N rows holds ONE
 *      shared-deps effect plus the structural reconcile effect, not N.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Node kinds.
const SOURCE = 0;
const COMPUTED = 1;
const EFFECT = 2;

// Colors (ordered: a higher color subsumes a lower one).
const CLEAN = 0;
const CHECK = 1;
const DIRTY = 2;

// Node flags.
const F_STABLE = 1; // freeze source edges after first run (hot row effects)
const F_SYNC = 2;   // run synchronously on mark instead of on the microtask
const F_DISPOSED = 4;
const F_RUNNING = 8; // node.fn is on the stack (re-entrancy = a computed cycle)
const F_REENTERED = 16; // set on a COMPUTED node when runNode re-enters it while
                        // F_RUNNING (i.e. mid-cycle). The entity-handle computed
                        // wrapper tests-and-clears this one bit at entry as its
                        // cycle detection, replacing a per-eval O(depth) stack
                        // scan; the bit is only ever set on the rare cycle path.
const F_SHARED = 32; // set on a SOURCE node that more than one live list renders
                     // (through its listSink and/or the item's owner record).
                     // notifyNode then skips direct-writer suppression and runs
                     // every live list's sink; see notifyShared.
const F_PULL = 64;   // set by the entity-handle facade around a read-forced re-run
                     // of a source-less computed (its method semantics). A run that
                     // ends still source-less then keeps its new value without
                     // waking observers: a pull must not push, or two effects that
                     // read a computed returning a fresh object wake each other.

// Symbols stamped on raw targets. ONE nodes-map symbol carries all per-object
// node bookkeeping.
const NODES = Symbol('reactive-graph.nodes');
const RAW = Symbol('reactive-graph.raw');
// Iteration-dependency sentinel: ownKeys reads (Object.keys / for...in /
// spread / JSON.stringify) track this per-target node; key ADDs and DELETEs
// pulse it. Value updates to existing keys never touch it, so keys-only
// iterators stay quiet on hot-path field writes. Arrays alias to their
// 'length' node instead, which every structural path already pulses.
const ITERATE = Symbol('reactive-graph.iterate');
const hasOwnProp = Object.prototype.hasOwnProperty;
// Per-array operation log: stamped (non-enumerable) on a raw array that a
// mapArray manages, so the set trap records the exact index writes since the
// last reconcile. The structural effect's fastPath consumes them to classify a
// targeted operation (swap/move/...). Absent on unmanaged arrays → zero cost.
const ARR_OPS = Symbol('reactive-graph.arrOps');
// notifyNode return sentinel: a directWriter wrote the DOM and the set trap
// should skip its remaining work (length pulse + onStateChange dispatch).
const DIRECT_HANDLED = 2;

// ---------------------------------------------------------------------------
// Globals (module-level: the whole system shares ONE graph)
// ---------------------------------------------------------------------------

let RUN_ID = 0;          // monotonic; stamps edge links to dedupe within a run
let activeObserver = null; // the currently-evaluating computed/effect
let batchDepth = 0;        // >0 suppresses the auto microtask flush
let suppressTracking = false; // true while re-running a frozen (F_STABLE) node

// Effect scheduler: flag-deduped queue (node.queued), drained to fixpoint on a
// microtask. The per-node flag replaces a Set (no hashing per schedule/drain).
const queue = [];
// Boundary marker for batch-scoped discard. beginBatchScope() records the queue
// length when a framework batch opens; discardScheduled() then cancels only the
// effects scheduled DURING the batch (queue indices >= the boundary), leaving
// any work queued before the batch to flush normally. -1 means "no active
// scope" -> discardScheduled clears the whole queue (legacy behavior).
let batchScopeBoundary = -1;
let flushScheduled = false;

// Optional flush observer (DevTools timeline). this core stays clean-room (it
// imports nothing from the framework) so rather than reach into the timeline
// recorder here, the facade injects a callback in dev builds and flush() reports
// the per-drain node count to it. Null by default, so production pays nothing.
let _onFlush = null;
function setFlushObserver(fn) { _onFlush = fn; }

// Paint observer: called with the owner id of an effect that paints a
// component's DOM, just before it re-runs, and of a row sink or direct writer
// just before it writes. The facade uses it to run a component's update hooks
// once per repaint. Null while the facade has no hook to run, so a repaint
// then costs one test; a hook it runs may set it to null.
let _onPaint = null;
function setPaintObserver(fn) { _onPaint = fn; }
function paint(fn) {
  // A hook run for an earlier list of the same write may have been the last.
  if (_onPaint === null) return;
  const o = fn._wfPaintOwner;
  if (o !== undefined && o !== null) { _onPaint(o, true); return; }
  // A combined sink (two lists over one item): each member paints its own.
  const m = fn._wfSinks;
  if (m !== undefined) for (let i = 0; i < m.length; i++) paint(m[i]);
}
// An item's owner record, or a combined one of several lists.
function paintOwner(owner) {
  const m = owner._wfOwners;
  if (m === undefined) paint(owner.sink);
  else for (let i = 0; i < m.length; i++) paint(m[i].sink);
}

const proxyCache = new WeakMap(); // one proxy per raw object (identity)
// Per-object reactive-graph node maps, stored OFF the raw object (previously a
// defineProperty'd non-enumerable NODES symbol). A side-table avoids the
// per-object hidden-class transition Object.defineProperty forced on every item
// that ever gets a node; material on bulk create (10k rows each took a NODES
// slot + transition). The raw object's shape is now never touched; reads are a
// WeakMap.get in getNode/notifyNode/the traps.
const nodeTable = new WeakMap();
// Arrays keep their node maps (and, further down, their tree proxies) in
// side-tables of their own. V8 backs a WeakMap with an ephemeron hash table
// that keeps its capacity through a GC; the GC only marks dead keys deleted,
// and the first INSERT after that pays an O(capacity) rehash to compact them.
// The object tables gain one entry per rendered list item (sink stamp nodes,
// tree proxies), so after a list clears they hold thousands of dead keys, and
// the clear's own inserts (the new empty array's `length` node and tree proxy)
// would pay a ~50µs rehash of each big table when a GC has run right before
// the clear.
// Arrays are few, so their tables stay tiny and that insert costs ~1µs. Every
// lookup pays one Array.isArray; the item-path tables are otherwise unchanged.
const arrayNodeTable = new WeakMap();
function nodeTableFor(target) { return Array.isArray(target) ? arrayNodeTable : nodeTable; }

// ---------------------------------------------------------------------------
// Node: monomorphic, eagerly shaped for stable V8 hidden classes
// ---------------------------------------------------------------------------

class Node {
  constructor(kind, key, fn) {
    this.kind = kind;
    this.key = key;          // property name (for debugging / lazy path derivation)
    this.fn = fn || null;    // computed/effect body (null for sources)
    this.value = undefined;  // computed/effect result; SOURCES keep value on the raw object
    this.error = null;
    this.color = CLEAN;
    this.flags = 0;
    this.hasRun = false;
    // Edge bookkeeping (S.js-style index tracking: correct + O(deps)).
    this.sources = [];        // Node[] this node reads
    this.sourceSlots = [];    // index of THIS node within each source's observers
    this.observers = [];      // Node[] that read this node
    this.observerSlots = [];  // index of each observer within its own sources
    this._trackRun = -1;      // last RUN_ID that linked this node (dedupe)
    // Run id of this node's latest (re)tracking run; runNode assigns ++RUN_ID
    // per non-frozen run. Initialized here (0: RUN_ID starts at 1, and
    // _trackRun starts at -1, so no false dedupe match) to keep the hidden
    // class stable, since a fastPath can run before the first full run assigns it.
    this.__runId = 0;
    // Direct-writer hooks (list renderer fast paths).
    this.directWriter = null;
    // Element a shared directWriter writes to (text path): stored here instead of
    // captured in a per-row closure, so a single module-level writer serves all
    // rows. null for closure-style writers (attr/style) that capture their own el.
    this.dwEl = null;
    // Per-list dispatch sink (compiled row path). When set, notifyNode applies a
    // targeted row DOM update synchronously and then FALLS THROUGH to the normal
    // observer wake (it does not suppress, unlike directWriter).
    this.listSink = null;
    // Operation fast-path hook (structural list effects only). When set, runNode
    // calls it BEFORE cleanup/retrack: if it returns true the change was applied
    // targeted (O(k)) and the full body is skipped, leaving source edges intact.
    this.fastPath = null;
    // Scheduler membership flag: true while this effect sits in the flush queue.
    // Replaces a module-level Set (hash add/has/delete per schedule/drain) with an
    // O(1) field check; the scheduler was ~25% of reactive-graph self-time.
    this.queued = false;
    // Edge-reuse cursor: during a re-run, the position in `sources` being matched
    // against the deps the run re-reads (link reuse; see track). Invariant when
    // not mid-run: _depIndex === sources.length.
    this._depIndex = 0;
    // The component whose DOM this effect paints (its id), or null.
    this.owner = null;
  }
}

// ---------------------------------------------------------------------------
// Edge management (link on read, unlink on retrack): the S.js algorithm
// ---------------------------------------------------------------------------

function track(source) {
  const o = activeObserver;
  if (!o || suppressTracking) return;
  // Dedupe: same source read twice in one run links once.
  if (source._trackRun === o.__runId) return;
  source._trackRun = o.__runId;
  // Edge reuse (lever 2): if the dep at the current cursor is already this exact
  // source, the edge formed last run is still valid: advance the cursor and
  // mutate NOTHING. A stable dep set (the common case: deep chains, broad fan-out,
  // diamonds) thus rebuilds zero edges per run. On divergence (a dynamic dep
  // changed), trim the now-stale tail [i..end] and fall through to append the new
  // edge. The array representation is unchanged, so mark/updateIfNecessary/
  // discardScheduled need no changes.
  const i = o._depIndex;
  if (i < o.sources.length) {
    if (o.sources[i] === source) { o._depIndex = i + 1; return; }
    trimSourcesFrom(o, i);
  }
  if (__FEATURE_LISTS__ && listFrame !== null && o === listFrame.observer && linkFramed(o, source)) return;
  const sIdx = o.sources.length;          // where source lands in observer.sources
  const oIdx = source.observers.length;   // where observer lands in source.observers
  o.sources.push(source);
  o.sourceSlots.push(oIdx);
  source.observers.push(o);
  source.observerSlots.push(sIdx);
  o._depIndex = sIdx + 1;
}

// Remove `node`'s source edges from index `from` to the end (swap-remove each
// from its source's observer list). from=0 drops all edges; from>0 trims a tail
// the latest run no longer reads (edge reuse).
function trimSourcesFrom(node, from) {
  const srcs = node.sources;
  const slots = node.sourceSlots;
  while (srcs.length > from) {
    const source = srcs.pop();
    dropObserver(source, slots.pop());
  }
}

// Swap-remove one observer of a source.
function dropObserver(source, slot) {
  const obs = source.observers;
  const obsSlots = source.observerSlots;
  const lastObs = obs.pop();
  const lastSlot = obsSlots.pop();
  if (slot < obs.length) {
    // Move the popped tail into the hole and fix its back-pointer (a framed
    // link has none).
    obs[slot] = lastObs;
    obsSlots[slot] = lastSlot;
    if (lastSlot !== -1) lastObs.sourceSlots[lastSlot] = slot;
  }
}

// Links a source to a list effect that read it under a frame. The effect never
// retracks, so an ordinary edge to a leaf of a replaced object would keep that
// leaf for as long as the list lives. A framed link to a plain value is on the
// value's side alone: the leaf is held by the object it belongs to, and goes
// with it. The effect cannot unlink itself when it is disposed, so each time a
// source's observers double, the disposed ones are dropped. False for a
// computed not linked yet, whose edge the pull phase needs both ways.
const framedTo = new WeakMap(); // source with many observers -> { linked, sweepAt }
function linkFramed(o, source) {
  // Another observer that reads the source in between takes its _trackRun
  // stamp, so a link is looked for: among a few by hand, among many in a set.
  const obs = source.observers;
  if (obs.length > 8) {
    let many = framedTo.get(source);
    if (!many) framedTo.set(source, many = { linked: new WeakSet(obs), sweepAt: 16 });
    if (many.linked.has(o)) return true;
    many.linked.add(o);
    if (source.kind === SOURCE && obs.length >= many.sweepAt) {
      for (let i = obs.length - 1; i >= 0; i--) if (obs[i].flags & F_DISPOSED) dropObserver(source, i);
      many.sweepAt = Math.max(16, obs.length * 2);
    }
  } else if (obs.includes(o)) return true;
  if (source.kind !== SOURCE) return false;
  obs.push(o);
  source.observerSlots.push(-1);
  return true;
}

// Remove every source edge of `node` (dispose / full retrack).
function cleanupSources(node) { trimSourcesFrom(node, 0); }

// ---------------------------------------------------------------------------
// List tracking frame (hybrid one-sink, computed/external templates)
// ---------------------------------------------------------------------------
// While a frame is installed (runInListFrame), reads made DIRECTLY under the
// frame's observer are PARTITIONED: a leaf read on an object the frame owns
// (this list's row items, frame.owns) registers on the per-list dispatch sink
// (frame.stamp -> setListSink + bookkeeping) instead of forming a graph edge;
// every other read links to the observer as usual. This is how a
// computed/external row's apply distributes its dependency surface: item
// leaves -> rows-Map sink dispatch, shared deps (component state, stores,
// computed values) -> the ONE stable per-list effect. Reads inside a NESTED
// node run (a real computed evaluating) track normally to that node; the
// observer-identity guard keeps computed dependency graphs intact; the
// computed's VALUE read under the frame links the computed to the observer.
let listFrame = null;

// __FEATURE_LISTS__ (a build-time define, like __DEV__) gates every list-only
// path in this file: the tracking frame, direct writers, list sinks, list
// owners and the array-op log. Their only callers are ListRenderer,
// RowCompiler and the list reconciler, which builds without lists do not
// ship (nano, mini-pool, the thread extension's headless graph); with the
// define false the bodies fold out of those builds.
function trackRead(target, key) {
  if (__FEATURE_LISTS__ && listFrame !== null && activeObserver === listFrame.observer && listFrame.owns(target)) {
    listFrame.stamp(target, key);
    return;
  }
  track(getNode(target, key));
}

// Run `fn` with `node` installed as the active observer and `frame` as the
// read partition. Tracking is UN-suppressed for the duration: a plain value
// links on its own side alone (linkFramed), and a computed's edge appends to
// the node's existing source set (the reuse cursor sits at sources.length
// between runs, and _trackRun dedupe spans the node's last __runId, so a dep
// already linked by a previous frame apply links once). Designed for a STABLE
// effect whose own body never retracks; frame applies are the only edge
// source after its first (empty) run. Re-entrant safe: inside the effect's own
// frozen run this temporarily lifts suppressTracking with the cursor already
// at the append position.
function runInListFrame(node, frame, fn) {
  if (!__FEATURE_LISTS__) return fn();
  const prevObserver = activeObserver;
  const prevSuppress = suppressTracking;
  const prevFrame = listFrame;
  activeObserver = node;
  suppressTracking = false;
  listFrame = frame;
  try {
    return fn();
  } finally {
    activeObserver = prevObserver;
    suppressTracking = prevSuppress;
    listFrame = prevFrame;
  }
}

function disposeNode(node) {
  if (node.flags & F_DISPOSED) return;
  node.flags |= F_DISPOSED;
  cleanupSources(node);
  node.fn = null;
  node.value = undefined;
  node.queued = false;
}

// ---------------------------------------------------------------------------
// The three algorithms: mark (push), updateIfNecessary (pull), runNode (eval)
// ---------------------------------------------------------------------------

// Push phase: marking only, never evaluates. Direct observers of a changed
// node go DIRTY; everything downstream goes CHECK. The `color < state` guard
// stops re-walking subtrees already at-or-above that color.
function mark(node, state) {
  if (node.color < state) {
    const wasClean = node.color === CLEAN;
    node.color = state;
    if (node.kind === EFFECT && wasClean && !(node.flags & F_DISPOSED)) {
      if (node.flags & F_SYNC) updateIfNecessary(node);
      else schedule(node);
    }
    const obs = node.observers;
    for (let i = 0; i < obs.length; i++) mark(obs[i], CHECK);
  }
}

// Wake a node's direct observers DIRTY. Shared by the computed value-changed path
// and the two deleteProperty traps. notifyNode has its own wake loop (it runs
// the listSink first and wraps the wake in try/finally).
function wakeObservers(node) {
  const obs = node.observers;
  for (let i = 0; i < obs.length; i++) mark(obs[i], DIRTY);
}

// Mark the node for (target, key) dirty if it exists. Returns whether it did.
// Shared by both set traps (object set + array length pulse).
function notifyNode(target, key) {
  const map = nodeTableFor(target).get(target);
  const node = map && map.get(key);
  if (!node) {
    // No node for this leaf: a uniform-stamp list may still own the object
    // (one owner record per row item instead of a node per stamped prop, see
    // setListOwner). The owner sink applies the row's targeted DOM update;
    // with no node there are no observers to wake.
    if (__FEATURE_LISTS__) {
      const owner = listOwners.get(target);
      if (owner !== undefined && owner.keys.indexOf(key) !== -1) {
        if (_onPaint !== null) paintOwner(owner);
        owner.sink(target, key);
        return true;
      }
    }
    return false;
  }
  if (!__FEATURE_LISTS__) {
    wakeObservers(node);
    return true;
  }
  // Direct text writer: a pure-single-text list field (one bound text node, read
  // by no other binding) writes its node here and skips waking the per-item
  // effect entirely (the direct-writer fast path).
  // The writer returns false when its element is detached (row removed/reused);
  // we then clear the stale writer and fall through to the normal effect wake,
  // which re-stamps a fresh writer against the live DOM. By construction (the
  // renderer only stamps for fields read by no computed/other binding) skipping
  // observer marking here is safe; nothing else reads the node.
  const dw = node.directWriter;
  // Topological demotion guard (read AT WRITE TIME, never cached at stamp
  // time): the suppressing branch is only sound when nothing observes this
  // leaf through the graph. The static retire-safe gate is component-scoped
  // and cannot see a CROSS-component reader (another component's computed
  // reading this store-backed item field forms an observer edge here); the
  // topology decides per write instead. Suppression machinery itself never
  // appears in observers (directWriter/dwEl/listSink are dedicated Node
  // fields, and the list tracking frame partitions the stable effect's item
  // reads to stamps), so a healthy suppressed leaf reads observers.length
  // === 0 and the hot path pays one array-length check. When observers exist
  // the write falls through to the sink + wake path below (the dual sink
  // stamp performs the DOM write); the writer stays stamped so suppression
  // resumes if the observer set empties again (a conditional cross-component
  // reader makes suppression oscillate write-to-write — correct at every
  // instant, documented in the list-pipeline synopsis Appendix A#3).
  // TIMING NOTE (retention, not a leak): while observers exist the writer is
  // never INVOKED, so a writer whose element has since detached cannot
  // self-clear on those writes — the stale dwEl/closure element lives until
  // the first observer-free write invokes it (false -> cleared below), a
  // same-key replace re-stamps the leaf, or clearRowStamps runs on
  // row removal. All three bounds hold, and detached-but-LIVE rows retain
  // their elements anyway (placeholder revival), so there is no net new
  // retention — pinned white-box in direct-writer-guard.test.js.
  // A node two lists share (F_SHARED, set at stamp time) is never suppressed:
  // the writer serves one list's row, and the other list's sink must run too.
  const shared = (node.flags & F_SHARED) !== 0;
  if (dw !== null && node.observers.length === 0 && !shared) {
    // A leaf's owner is the component its direct writer paints (the text
    // writer is one function shared by every row).
    if (_onPaint !== null && node.owner !== null) _onPaint(node.owner, true);
    // Return DIRECT_HANDLED so the set trap also skips the onStateChange dispatch
    // (notify) for this write; the field is read by nothing else (the renderer's
    // _reactiveGraphPureLeaves gate + the observer check above), so there are no
    // watchers/computeds/component renders to drive. The fast path returns
    // before its onStateChange, cutting the per-write dispatch that otherwise
    // dominates the steady-state update cost.
    if (dw(target, node) === true) return DIRECT_HANDLED;
    node.directWriter = null;
    node.dwEl = null;
  }
  // Per-list dispatch sink (compiled-row path): apply this row's targeted
  // DOM update synchronously, then FALL THROUGH to the normal version bump +
  // observer wake below. Unlike directWriter this does NOT suppress; a computed
  // or watcher sharing this leaf must still be notified, because the sink
  // replaces only the row's own per-item effect, not every reader of the leaf.
  const ls = node.listSink;
  // Run the sink in a try/finally so a throwing sink (a row text/class/style/attr
  // evaluator blowing up on a bad value) does NOT skip the observer wake below.
  // Without this, a shared computed/watcher reading the same leaf is left at its
  // stale cached value until the next non-throwing write. The exception still
  // propagates after the finally (the app is already erroring); only the
  // bookkeeping is made throw-safe.
  try {
    if (shared) notifyShared(node, target, key);
    else if (ls !== null && !sinkIsDead(ls)) { if (_onPaint !== null) paint(ls); ls(target, key); }
    else {
      // A sink left behind by a disposed list (a full clear drops rows without
      // per-leaf clears, and a static dispatcher's stamps outlive it) must not
      // stand in front of a live list's owner record: drop it.
      if (ls !== null) node.listSink = null;
      // A node without a sink of its own (a direct-writer upgrade, or a
      // computed/watcher read that materialized the leaf) on an item a
      // uniform-stamp list owns: the owner sink still applies the row write.
      const owner = listOwners.get(target);
      if (owner !== undefined && owner.keys.indexOf(key) !== -1) {
        if (_onPaint !== null) paintOwner(owner);
        owner.sink(target, key);
      }
    }
  } finally {
    const obs = node.observers;
    for (let i = 0; i < obs.length; i++) mark(obs[i], DIRTY);
  }
  return true;
}

// A write to a node more than one list renders (F_SHARED): run one sink per
// LIVE list, whichever slot it stamped (the node's sink, or the item's owner
// record), each list once; one throwing does not stop the others. When at
// most one live list is left (the other was disposed, or released the item),
// the node heals: the flag clears and dead stamps are dropped, so the next
// write takes the single-list path again (direct-writer suppression included).
function notifyShared(node, target, key) {
  const calls = [];
  const lists = [];
  const ls = node.listSink;
  if (ls !== null) {
    const m = ls._wfSinks || [ls];
    for (let i = 0; i < m.length; i++) {
      const t = m[i]._wfList;
      if (t == null) calls.push(m[i]);
      else if (!t.disposed && lists.indexOf(t) === -1) { lists.push(t); calls.push(m[i]); }
    }
  }
  const owner = listOwners.get(target);
  if (owner !== undefined) {
    const m = owner._wfOwners || [owner];
    for (let i = 0; i < m.length; i++) {
      const o = m[i];
      if (o.keys.indexOf(key) === -1) continue;
      const t = o._wfList;
      if (t == null) { if (calls.indexOf(o.sink) === -1) calls.push(o.sink); }
      else if (!t.disposed && lists.indexOf(t) === -1) { lists.push(t); calls.push(o.sink); }
    }
  }
  if (calls.length <= 1) {
    node.flags &= ~F_SHARED;
    if (ls !== null) node.listSink = ls._wfSinks !== undefined ? liveSink(ls) : (sinkIsDead(ls) ? null : ls);
    if (owner !== undefined && owner._wfOwners !== undefined) pruneOwner(target, owner);
    // The direct writer carries no list tag, so it may be the departed
    // list's: drop it with the dead stamps. The surviving list's sink
    // (called below) stamps its own writer again.
    node.directWriter = null;
    node.dwEl = null;
  }
  if (_onPaint !== null) for (let i = 0; i < calls.length; i++) paint(calls[i]);
  if (calls.length === 1) calls[0](target, key);
  else if (calls.length > 1) callEach(calls, (s) => s(target, key));
}

// Is (target, key) stamped by more than one live list right now, through the
// node's sink and/or the item's owner record? Stamp-time check (allocation
// free); the write path reads the F_SHARED flag it sets.
function sharedNow(node, target, key) {
  let first = null;
  const ls = node.listSink;
  if (ls !== null) {
    const m = ls._wfSinks;
    if (m === undefined) first = stampId(ls, ls);
    else for (let i = 0; i < m.length; i++) {
      const id = stampId(m[i], m[i]);
      if (id === null) continue;
      if (first === null) first = id;
      else if (id !== first) return true;
    }
  }
  const owner = listOwners.get(target);
  if (owner === undefined || owner.keys.indexOf(key) === -1) return false;
  const om = owner._wfOwners;
  if (om === undefined) {
    const id = stampId(owner, owner.sink);
    return id !== null && first !== null && id !== first;
  }
  for (let i = 0; i < om.length; i++) {
    if (om[i].keys.indexOf(key) === -1) continue;
    const id = stampId(om[i], om[i].sink);
    if (id === null) continue;
    if (first === null) first = id;
    else if (id !== first) return true;
  }
  return false;
}

// A single (non-combined) sink whose list has been disposed.
function sinkIsDead(ls) {
  const t = ls._wfList;
  return t !== undefined && t !== null && t.disposed === true;
}

// A stamp's list identity: its live tag, the sink function itself when
// untagged, or null when its list is disposed.
function stampId(stamp, fn) {
  const t = stamp._wfList;
  if (t == null) return fn;
  return t.disposed ? null : t;
}

// Pull phase: answer "is this node fresh?" with the minimum work.
//   CLEAN -> O(1), return cached.
//   CHECK -> validate sources; re-eval only if one actually changed value.
//   DIRTY -> re-eval.
// This single function replaces the current core's three-layered staleness
// (per-dep version walk + globalEpoch short-circuit + transitive DIRTY BFS)
// and the cross-entity externalSources epoch capture.
function updateIfNecessary(node) {
  if (node.color === CLEAN) return;
  if (node.color === CHECK) {
    const srcs = node.sources;
    for (let i = 0; i < srcs.length; i++) {
      updateIfNecessary(srcs[i]);
      if (node.color === DIRTY) break; // a source re-eval marked us dirty
    }
  }
  if (node.color === DIRTY) runNode(node);
  node.color = CLEAN;
}

function runNode(node) {
  // A run of an effect that paints a component: the observer runs the
  // component's beforeUpdate here, before the effect writes and outside its
  // tracking (a first run counts once the component has mounted: a list
  // made later, or taken over at a write). The hook may destroy the
  // component, which disposes the effect.
  if (node.owner !== null && _onPaint !== null) {
    _onPaint(node.owner, node.hasRun);
    if (node.flags & F_DISPOSED) return;
  }
  // Operation fast path: a structural list effect can carry a fastPath() that,
  // given the exact mutations recorded at the write site (see recordArrayWrite),
  // applies a targeted O(k) DOM update and returns true, skipping the
  // cleanupSources + retrack + full re-eval of the body. Skipping the body
  // preserves the effect's source edges, which is correct when the operation
  // does NOT change the set of tracked nodes (length-preserving ops like a swap);
  // operations that add nodes (append) re-link them in O(k) via linkLeaf, run
  // here with the node as activeObserver. A throw or a `false` return falls
  // through to the normal full reconcile below, so the fallback is unchanged.
  if (node.fastPath !== null) {
    const fpObserver = activeObserver;
    activeObserver = node;
    let handled = false;
    try { handled = node.fastPath() === true; }
    catch (_) { handled = false; }
    finally { activeObserver = fpObserver; }
    if (handled) { node.hasRun = true; return; }
  }

  // Re-entrant evaluation guard: a computed CYCLE re-enters runNode for
  // a node whose outer frame is still mid-run (the facade's circular-dependency
  // wrapper detects the cycle inside this inner call and throws). The inner
  // frame must NOT touch the outer frame's tracking cursor (__runId/_depIndex)
  // and must NOT trim the outer frame's partially-rebuilt edges: doing so
  // dropped every dep the outer run had tracked before the cycle point (e.g.
  // the edge to the state that GATES a conditional cycle), leaving the pair
  // unable to recover once the cycle broke. Run the inner frame like a frozen
  // one: tracking suppressed, no cursor reset, no post-run trim.
  const reentrant = (node.flags & F_RUNNING) !== 0;
  // Mark the re-entered computed so its wrapper fn can detect the cycle with a
  // single bitmask test (effects have no wrapper reading the bit; skip them).
  if (reentrant && node.kind === COMPUTED) node.flags |= F_REENTERED;
  const frozen = ((node.flags & F_STABLE) && node.hasRun) || reentrant;
  const prevObserver = activeObserver;
  const prevSuppress = suppressTracking;

  if (frozen) {
    suppressTracking = true;        // keep existing edges, do not retrack
  } else {
    suppressTracking = false;       // a frozen effect may be what asked for this run
    node.__runId = ++RUN_ID;
    node._depIndex = 0;              // reuse cursor: re-link by diffing, not rebuild
    node.flags |= F_RUNNING;
  }
  activeObserver = node;

  let result;
  try {
    result = node.fn();
    node.error = null;
  } catch (e) {
    node.error = e;
    result = node.value; // keep last good value on error
  } finally {
    activeObserver = prevObserver;
    suppressTracking = prevSuppress;
    node.hasRun = true;
    if (!reentrant) node.flags &= ~F_RUNNING;
  }

  // Trim edges the run did not reuse/append; the node now reads fewer deps than
  // last run (or none). Restores the post-run invariant _depIndex === sources.length.
  if (!frozen && node._depIndex < node.sources.length) trimSourcesFrom(node, node._depIndex);

  if (node.kind === COMPUTED) {
    // Avoidable propagation: only a REAL value change bumps version and wakes
    // observers. A recompute that yields the same value stays contained.
    const pulled = node.flags & F_PULL;
    if (pulled) node.flags &= ~F_PULL;
    if (!Object.is(result, node.value)) {
      node.value = result;
      if (!pulled || node.sources.length) wakeObservers(node);
    }
  } else {
    // EFFECT: result may be a cleanup fn in a fuller impl; ignored here.
    node.value = result;
  }
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

// Queue a microtask as a promise job. queueMicrotask() is a call into the
// browser, and its first call after a full garbage collection costs several
// times what a promise job does. An error the job throws is still reported
// as an uncaught error (the global error event), not as an unhandled
// rejection.
const settled = Promise.resolve();
const reportUncaught = (e) => {
  if (typeof reportError === 'function') reportError(e);
  else setTimeout(() => { throw e; });
};
function microtask(job) {
  settled.then(job).then(undefined, reportUncaught);
}

function schedule(node) {
  if (node.queued) return;
  node.queued = true;
  queue.push(node);
  if (!flushScheduled && batchDepth === 0) {
    flushScheduled = true;
    microtask(flush);
  }
}

function flush() {
  flushScheduled = false;
  let i = 0;
  let guard = 0;
  let processed = 0; // DevTools timeline: nodes processed this drain (dev-only; DCE'd in prod)
  // Drain to fixpoint: effects scheduled during the flush extend the queue.
  while (i < queue.length) {
    if (++guard > 1000000) {
      let msg = '[WF-238] Reactive updates did not settle';
      if (__DEV__) {
        msg += ': one flush ran a million updates, so it stopped. Something keeps waking itself.';
        // Name the computeds the looping effects read: the queue's tail holds
        // the effects (unnamed), their sources carry the computed names.
        const names = new Set();
        for (let j = Math.max(0, i - 64); j < queue.length && names.size < 6; j++) {
          const srcs = queue[j].sources;
          for (let k = 0; k < srcs.length && names.size < 6; k++) {
            if (srcs[k].kind === COMPUTED && srcs[k].key) names.add(srcs[k].key);
          }
        }
        if (names.size) msg += ' Computeds read in the loop: ' + Array.from(names).join(', ') + '.';
      }
      console.error(msg);
      // Un-strand the unvisited suffix: queue.length = 0 below would
      // leave their queued flags true, and schedule() would then skip them
      // forever, a permanent reactivity freeze on top of an already-
      // pathological update loop.
      for (let j = i; j < queue.length; j++) queue[j].queued = false;
      break;
    }
    const node = queue[i++];
    node.queued = false;
    if (node.flags & F_DISPOSED) continue;
    if (node.color !== CLEAN) { updateIfNecessary(node); if (__DEV__) processed++; }
  }
  queue.length = 0;
  i = 0;
  if (__DEV__ && _onFlush) _onFlush(processed);
}

// Synchronous flush for tests/benches that want deterministic timing.
function flushSync() {
  if (queue.length) flush();
}

// Discard pending scheduled effects WITHOUT running them: the framework's
// cancelBatch() contract: a batch's mutations persist in state but its pending
// re-renders are dropped (the DOM keeps its pre-batch value until the next real
// change). ReactiveGraph marks the graph eagerly on write, so the batch already
// scheduled its effects; simply clearing the queue would strand them (and their
// source computeds) at DIRTY/CHECK, and a later `mark` would short-circuit on the
// already-dirty colour and never re-schedule them, freezing future reactivity.
// So reset each queued effect AND its transitive computed sources back to CLEAN:
// the cancelled marks are erased, no effect runs, and a subsequent source change
// re-marks from CLEAN and propagates normally. (evaluate-then-quiesce:
// those computeds are re-evaluated FIRST, so a post-cancel synchronous read is
// consistent with the persisted batch writes. Only the DOM stays stale, per the
// contract; data reads never do.)
// Open a discard scope: remember which effects are already pending so a later
// discardScheduled() (cancelBatch) only drops effects scheduled after this point.
function beginBatchScope() {
  batchScopeBoundary = queue.length;
}

// Close a discard scope without cancelling (the applyBatch path). Clears the
// boundary so a later unmatched discardScheduled() can't act on a stale marker.
function endBatchScope() {
  batchScopeBoundary = -1;
}

function discardScheduled() {
  const raw = batchScopeBoundary;
  batchScopeBoundary = -1;

  // Scoped cancel: effects queued before the batch opened (indices < boundary)
  // are unrelated pre-batch work and must still flush; only the batch's own
  // effects (>= boundary) are dropped. boundary === queue.length is legitimate
  // here: the batch's writes hit only nodes whose effects were ALREADY queued
  // pre-batch (the node.queued dedup pushes nothing new), so keep everything
  // and drop the empty suffix. With no active scope (or a stale boundary
  // strictly past the current queue after a mid-batch flush drained it) boundary
  // collapses to 0, i.e. preserve nothing / drop the whole queue (the legacy
  // whole-queue clear). Computeds reachable from a preserved effect must NOT
  // be reset to CLEAN (the preserved effect still needs their fresh-on-pull
  // value), so collect those first and skip them.
  const boundary = (raw >= 0 && raw <= queue.length) ? raw : 0;
  const keep = queue.slice(0, boundary);
  const drop = queue.slice(boundary);

  const protectedComputeds = new Set();
  const collect = (node) => {
    if (!node || (node.flags & F_DISPOSED)) return;
    const srcs = node.sources;
    for (let i = 0; i < srcs.length; i++) {
      const s = srcs[i];
      if (s.kind === COMPUTED && !protectedComputeds.has(s)) {
        protectedComputeds.add(s);
        collect(s);
      }
    }
  };
  for (let i = 0; i < keep.length; i++) collect(keep[i]);

  // Evaluate-then-quiesce: re-evaluate the dropped effects' transitive
  // computeds BEFORE quiescing, so their cached values match the persisted
  // batch writes and a post-cancel synchronous read is never stale. Ordering
  // matters: the dropped effects still carry queued=true and non-CLEAN colors
  // here, so the wakeObservers marks these evaluations emit can neither
  // re-push nor re-schedule them; the reset pass below erases those marks.
  // Protected computeds (sources of kept effects) are deliberately NOT
  // evaluated: the kept flush relies on their value-change wake to go DIRTY
  // and re-run, and a still-marked computed is already fresh-on-pull for any
  // direct read. Cold path (cancelBatch only).
  const refreshed = new Set();
  const gather = (node) => {
    if (!node || (node.flags & F_DISPOSED)) return;
    const srcs = node.sources;
    for (let i = 0; i < srcs.length; i++) {
      const s = srcs[i];
      if (s.kind === COMPUTED && !protectedComputeds.has(s) && !refreshed.has(s)) {
        refreshed.add(s);
        gather(s);
      }
    }
  };
  for (let i = 0; i < drop.length; i++) gather(drop[i]);
  for (const c of refreshed) updateIfNecessary(c);

  const seen = new Set();
  const reset = (node) => {
    if (!node || seen.has(node) || (node.flags & F_DISPOSED)) return;
    if (node.kind === COMPUTED && protectedComputeds.has(node)) return;
    seen.add(node);
    if (node.color !== CLEAN) node.color = CLEAN;
    const srcs = node.sources;
    for (let i = 0; i < srcs.length; i++) {
      if (srcs[i].kind === COMPUTED) reset(srcs[i]);
    }
  };
  for (let i = 0; i < drop.length; i++) reset(drop[i]);

  // Rebuild the queue with only the preserved effects and re-flush them.
  // Dropped effects: clear their queued flag so a later change can re-schedule
  // them; kept effects keep queued=true (they go straight back into the queue).
  for (let i = 0; i < drop.length; i++) drop[i].queued = false;
  queue.length = 0;
  for (let i = 0; i < keep.length; i++) {
    if (keep[i].flags & F_DISPOSED) { keep[i].queued = false; continue; }
    queue.push(keep[i]);
    keep[i].queued = true;
  }
  if (queue.length && !flushScheduled && batchDepth === 0) {
    flushScheduled = true;
    microtask(flush);
  }
}

// ---------------------------------------------------------------------------
// Proxy surface: reactive(obj)
// ---------------------------------------------------------------------------

function getNode(target, key) {
  const table = nodeTableFor(target);
  let map = table.get(target);
  if (!map) {
    map = new Map();
    table.set(target, map);
  }
  let node = map.get(key);
  if (!node) {
    node = new Node(SOURCE, key, null);
    map.set(key, node);
  }
  return node;
}

// Form a graph edge from the active observer to the (object, key) SOURCE node
// directly: getNode + track, bypassing the proxy get trap's branch checks. The
// facade's bulk-list first-run uses this to register a row effect's flat
// item-prop deps without N proxy get dispatches + the renderer's general
// consumeDep analysis. `objOrProxy` may be a tree proxy (unwrapped via RAW) or a
// raw object. No-op when nothing is observing (mirrors track's guard), so it is
// only meaningful when called inside a running effect/computed.
function linkLeaf(objOrProxy, key) {
  if (!activeObserver || suppressTracking) return;
  if (objOrProxy === null || typeof objOrProxy !== 'object') return;
  const raw = objOrProxy[RAW] || objOrProxy;
  track(getNode(raw, key));
}

// Stamp a direct-writer closure on the (object, key) SOURCE node. notifyNode
// then routes a write to that key straight through the closure, bypassing the
// observer mark/schedule. Used by the list renderer's targeted text path to
// retire the per-item effect wake for pure-single-text fields. `objOrProxy` may
// be a tree proxy (unwrapped via RAW) or a raw object. Pass `null` to clear.
function setDirectWriter(objOrProxy, key, writerFn, el, owner) {
  if (!__FEATURE_LISTS__) return;
  if (objOrProxy === null || typeof objOrProxy !== 'object') return;
  const raw = objOrProxy[RAW] || objOrProxy;
  if (writerFn === null) {
    // Clearing never materializes a node (a row whose leaf was never
    // upgraded has nothing to clear).
    const map = nodeTableFor(raw).get(raw);
    const node = map && map.get(key);
    if (node) { node.directWriter = null; node.dwEl = null; node.owner = null; }
    return;
  }
  const node = getNode(raw, key);
  node.directWriter = writerFn;
  node.owner = owner || null;
  // Shared-writer path stores the target element here; closure writers pass no
  // el (dwEl stays null). Clearing (writerFn===null) also drops the el ref so a
  // detached row isn't pinned through the node.
  node.dwEl = el || null;
  // A writer stamped on a leaf another live list also renders must not
  // suppress (the node may be new, or have had nothing to suppress before).
  if (liveLists > 1 && (node.flags & F_SHARED) === 0 && sharedNow(node, raw, key)) node.flags |= F_SHARED;
}

// Stamp a per-list dispatch sink on the (object, key) SOURCE node. notifyNode
// then applies a targeted row update synchronously through it and FALLS THROUGH
// to the normal wake (no suppression). Used by the compiled-row path to retire
// the per-item effect for eligible templates while keeping every other reader of
// the leaf correct. Pass `null` to clear (remove/clear/replace). `objOrProxy`
// may be a tree proxy (unwrapped via RAW) or a raw object.
//
// Two lists can render the same item objects (one store array listed by two
// components, a filtered view beside the full list). A sink carries its list's
// tag (`sink._wfList`, from listTag()); stamping over a LIVE other list's sink
// joins it (a combined sink holds both) instead of replacing it, so neither
// list goes deaf. A disposed list's sink, the same list's previous sink, or an
// untagged sink is replaced, as before. Clearing passes the caller's own sink
// (`own`) and removes only that one; without `own` it clears the slot.
function setListSink(objOrProxy, key, sinkFn, own) {
  if (!__FEATURE_LISTS__) return;
  if (objOrProxy === null || typeof objOrProxy !== 'object') return;
  const raw = objOrProxy[RAW] || objOrProxy;
  if (sinkFn === null) {
    // Clearing never materializes a node.
    const map = nodeTableFor(raw).get(raw);
    const node = map && map.get(key);
    if (node) node.listSink = liveLists > 1 && own !== undefined ? withoutSink(node.listSink, own) : null;
    return;
  }
  const node = getNode(raw, key);
  const cur = node.listSink;
  node.listSink = (cur === null || cur === sinkFn) ? sinkFn : joinSink(cur, sinkFn);
  // With more than one list live, the leaf may now be shared: with another
  // list's sink (joined above) or with another list that owns the item.
  if (liveLists > 1 && (node.flags & F_SHARED) === 0 && sharedNow(node, raw, key)) node.flags |= F_SHARED;
}

// ── Lists sharing items ──
// listTag()/releaseListTag() bracket a list's life (the renderer tags each
// list's dispatcher; dispose releases). While at most one list is live,
// stamping is the plain single-list code: no lookups, nothing can be shared.
// With more than one live, each stamp checks whether its leaf is now rendered
// by two live lists, through either slot (node sink, item owner), and sets
// F_SHARED on the node; the write path only reads that flag. No module state
// records that sharing ever happened: a node heals itself on the first write
// after sharing ends (notifyShared).
let liveLists = 0;

function listTag(el) {
  liveLists++;
  return { disposed: false, el: el || null };
}

function releaseListTag(tag) {
  if (tag && !tag.disposed) { tag.disposed = true; liveLists--; }
}

const isLive = (tag) => tag !== undefined && tag !== null && !tag.disposed;

// Call every member even if one throws; rethrow the first error after all ran.
function callEach(members, call) {
  let threw = false, err;
  for (let i = 0; i < members.length; i++) {
    try { call(members[i]); } catch (e) { if (!threw) { threw = true; err = e; } }
  }
  if (threw) throw err;
}

const isDead = (stamp) => stamp._wfList != null && stamp._wfList.disposed;

// A combined sink marks a node as stamped by several lists. A write to such a
// node goes through notifyShared (which reads the members); calling it
// directly still reaches every live member.
function makeCombinedSink(members) {
  const f = (target, key) => callEach(members, (m) => { if (!isDead(m)) m(target, key); });
  f._wfSinks = members;
  return f;
}

// Two lists sharing items share ONE combined sink across all those items'
// nodes (cached by the pair), not a closure per node.
const sinkPairs = new WeakMap();
function combinedSink(members) {
  if (members.length !== 2) return makeCombinedSink(members);
  let byB = sinkPairs.get(members[0]);
  if (byB === undefined) { byB = new WeakMap(); sinkPairs.set(members[0], byB); }
  let f = byB.get(members[1]);
  if (f === undefined) { f = makeCombinedSink(members); byB.set(members[1], f); }
  return f;
}

// The sinks of `cur` that stay: live, and not `next`'s list.
function keptSinks(cur, nextTag) {
  const members = cur._wfSinks || [cur];
  const out = [];
  for (let i = 0; i < members.length; i++) {
    const t = members[i]._wfList;
    if (isLive(t) && t !== nextTag) out.push(members[i]);
  }
  return out;
}

function joinSink(cur, next) {
  if (cur._wfSinks !== undefined && cur._wfSinks.indexOf(next) !== -1) return cur;
  const tag = next._wfList;
  if (!isLive(tag)) return next;
  const kept = keptSinks(cur, tag);
  if (kept.length === 0) return next;
  kept.push(next);
  return combinedSink(kept);
}

function withoutSink(cur, own) {
  if (cur === null) return null;
  const tag = own._wfList;
  if (cur === own || (tag != null && cur._wfList === tag)) return null;
  if (cur._wfSinks === undefined) return cur; // another list's
  const rest = cur._wfSinks.filter((m) => m !== own && (tag == null || m._wfList !== tag) && isLive(m._wfList));
  return rest.length === 0 ? null : rest.length === 1 ? rest[0] : combinedSink(rest);
}

// A combined sink minus its dead members (null, the one left, or combined).
function liveSink(cur) {
  const rest = cur._wfSinks.filter((m) => !isDead(m));
  return rest.length === 0 ? null : rest.length === 1 ? rest[0] : combinedSink(rest);
}

// Uniform-stamp lists (every reactive dep of the row template is a flat item
// prop, see the list renderer's fast-touch classifier) register ONE owner
// record per row item, `{ keys: string[], sink(raw, key) }`, instead of a
// node map plus a node per stamped prop. notifyNode consults it for a write
// to a leaf that has no node, or a node with no listSink of its own (a
// direct-writer upgrade, a materialized computed read), and calls the sink for
// the owned keys. Per row this is one WeakMap insert in place of a Map and
// two or more ~20-field Node allocations, which is most of a bulk create's
// framework-side allocation. Pass `null` to release (remove, same-key replace).
const listOwners = new WeakMap();

// Shared items follow the sink rules above: an owner tagged with a live other
// list joins (a combined owner calls each live member for its own keys);
// release with `own` removes only that member. While at most one list is live
// this is today's plain set/delete, with no lookup.
function setListOwner(objOrProxy, owner, own) {
  if (!__FEATURE_LISTS__) return;
  if (objOrProxy === null || typeof objOrProxy !== 'object') return;
  const raw = objOrProxy[RAW] || objOrProxy;
  if (owner === null) {
    if (liveLists <= 1 || own === undefined) { listOwners.delete(raw); return; }
    const cur = listOwners.get(raw);
    if (cur === undefined) return;
    const rest = keptOwners(cur, own);
    if (rest === null) return;           // another list's owner: leave it
    if (rest.length === 0) listOwners.delete(raw);
    else listOwners.set(raw, rest.length === 1 ? rest[0] : combinedOwner(rest));
    return;
  }
  if (liveLists <= 1) { listOwners.set(raw, owner); return; }
  const cur = listOwners.get(raw);
  listOwners.set(raw, (cur === undefined || cur === owner) ? owner : joinOwner(cur, owner));
  // Leaves of this item that already have a node carrying another list's sink
  // or a direct writer are now rendered by two lists: flag them. (A leaf with
  // no node, or a bare node, is served by the owner record itself.)
  const map = nodeTableFor(raw).get(raw);
  if (map !== undefined) {
    const keys = owner.keys;
    for (let i = 0; i < keys.length; i++) {
      const node = map.get(keys[i]);
      if (node !== undefined && (node.flags & F_SHARED) === 0
        && (node.listSink !== null || node.directWriter !== null)
        && sharedNow(node, raw, keys[i])) node.flags |= F_SHARED;
    }
  }
}

function makeCombinedOwner(members) {
  const keys = [];
  for (let i = 0; i < members.length; i++) {
    const k = members[i].keys;
    for (let j = 0; j < k.length; j++) if (keys.indexOf(k[j]) === -1) keys.push(k[j]);
  }
  return {
    keys,
    sink: (target, key) => callEach(members, (m) => { if (!isDead(m) && m.keys.indexOf(key) !== -1) m.sink(target, key); }),
    _wfOwners: members,
  };
}

// Replace a combined owner by its live members (delete, the one left, or
// combined).
function pruneOwner(raw, cur) {
  const rest = cur._wfOwners.filter((o) => !isDead(o));
  if (rest.length === cur._wfOwners.length) return;
  if (rest.length === 0) listOwners.delete(raw);
  else listOwners.set(raw, rest.length === 1 ? rest[0] : combinedOwner(rest));
}

const ownerPairs = new WeakMap();
function combinedOwner(members) {
  if (members.length !== 2) return makeCombinedOwner(members);
  let byB = ownerPairs.get(members[0]);
  if (byB === undefined) { byB = new WeakMap(); ownerPairs.set(members[0], byB); }
  let o = byB.get(members[1]);
  if (o === undefined) { o = makeCombinedOwner(members); byB.set(members[1], o); }
  return o;
}

function joinOwner(cur, next) {
  const members = cur._wfOwners || [cur];
  if (members.indexOf(next) !== -1) return cur;
  const tag = next._wfList;
  if (!isLive(tag)) return next;
  const kept = [];
  for (let i = 0; i < members.length; i++) {
    const t = members[i]._wfList;
    if (isLive(t) && t !== tag) kept.push(members[i]);
  }
  if (kept.length === 0) return next;
  kept.push(next);
  return combinedOwner(kept);
}

// Members of `cur` left after releasing `own`, or null when `own` is not in
// `cur` at all (cur belongs to another list).
function keptOwners(cur, own) {
  const tag = own._wfList;
  const mine = (o) => o === own || (tag != null && o._wfList === tag);
  if (cur._wfOwners === undefined) return mine(cur) ? [] : null;
  const rest = cur._wfOwners.filter((o) => !mine(o) && isLive(o._wfList));
  return rest.length === cur._wfOwners.length ? null : rest;
}

// Mark a raw array as operation-recording: subsequent bare index writes through
// the tree set trap append (index, newValue, oldValue) to its log so the
// structural effect's fastPath can classify a targeted operation. Pass the RAW
// array (unwrap proxies first). A list arms the array its full reconcile reads,
// once for as long as it reads that one, so a replaced array arms on the first
// full pass over it.
// Shared frozen empty list returned for an absent op channel, so matchers can
// read `.length`/index uniformly without a null check. Never mutated.
const EMPTY_OPS = [];

// The log counts the lists that armed it (`users`): each one releases it
// (releaseArrayOps) when it stops reading the array, and the log is dropped
// with the last, so writes to an array no list renders are not kept. Returns
// whether the array is armed for the caller, which then owes the release.
function enableArrayOps(rawArray) {
  if (!__FEATURE_LISTS__) return false;
  if (rawArray === null || typeof rawArray !== 'object') return false;
  const log = rawArray[ARR_OPS];
  if (log) { log.users++; return true; }
  // A frozen array (a shared Object.freeze([]) constant) cannot be mutated, so
  // there is nothing to record, and defining the log on it would throw.
  if (!Object.isExtensible(rawArray)) return false;
  Object.defineProperty(rawArray, ARR_OPS, { value: { writes: [], mutators: [], users: 1 }, enumerable: false, configurable: true, writable: true });
  return true;
}

// One list's hold on a raw array's log, given back. The slot is set to
// undefined when no list holds it, which is what the write sites test for.
// An array frozen since it was armed keeps its slot: it cannot be written
// to, the slot included, and nothing more can be recorded on it.
function releaseArrayOps(rawArray) {
  if (!__FEATURE_LISTS__) return;
  const log = rawArray[ARR_OPS];
  if (log && --log.users === 0 && !Object.isFrozen(rawArray)) rawArray[ARR_OPS] = undefined;
}

// Append one bare-index write to a managed array's log. No-op (one property
// read) for unmanaged arrays. `writes` is flat ([index, nv, ov, ...]) to avoid
// a per-write object allocation in the hot mutation path.
function recordArrayWrite(target, index, nv, ov) {
  if (!__FEATURE_LISTS__) return;
  const log = target[ARR_OPS];
  if (log !== undefined) log.writes.push(index, nv, ov);
}

// Record one normalized structural mutator as a flat [kind, start, deleteCount,
// addCount] tuple. Every supported mutator (splice/shift/pop/push/unshift)
// normalizes to splice semantics (kind 0); reverse/sort/copyWithin/fill record
// kind 1, which no fastPath matcher takes, so the full reconcile runs for the
// turn, whatever else the turn recorded beside it.
function recordArrayMutator(target, start, deleteCount, addCount, kind) {
  if (!__FEATURE_LISTS__) return;
  const log = target[ARR_OPS];
  if (log !== undefined) log.mutators.push(kind | 0, start, deleteCount, addCount);
}

// Normalize a structural mutator call into a splice descriptor and record it.
// Gated by the caller to ARR_OPS-managed arrays. `oldLen` is the length BEFORE
// the native call ran.
function recordMutatorFor(target, key, args, oldLen) {
  if (!__FEATURE_LISTS__) return;
  let start, dc, add;
  if (key === 'splice') {
    let s = args.length > 0 ? (args[0] | 0) : 0;
    if (s < 0) s = oldLen + s < 0 ? 0 : oldLen + s; else if (s > oldLen) s = oldLen;
    if (args.length < 2) dc = oldLen - s;
    else { dc = args[1] | 0; if (dc < 0) dc = 0; if (dc > oldLen - s) dc = oldLen - s; }
    add = args.length > 2 ? args.length - 2 : 0;
    start = s;
  } else if (key === 'shift') { start = 0; dc = oldLen > 0 ? 1 : 0; add = 0; }
  else if (key === 'pop') { start = oldLen > 0 ? oldLen - 1 : 0; dc = oldLen > 0 ? 1 : 0; add = 0; }
  else if (key === 'push') { start = oldLen; dc = 0; add = args.length; }
  else if (key === 'unshift') { start = 0; dc = 0; add = args.length; }
  else return recordArrayMutator(target, 0, 0, 0, 1); // reverse/sort/copyWithin/fill: no targeted descriptor
  recordArrayMutator(target, start, dc, add);
}

// Drain and return a managed array's recorded ops as {writes, mutators} (each a
// flat array; an empty channel is the shared frozen empty list). Returns null
// when nothing was recorded since the last drain; the fastPath then declines
// and the full reconcile runs. Clearing on every drain keeps a declined fast
// path from leaking stale ops into the next cycle.
function consumeArrayOps(rawArray) {
  if (!__FEATURE_LISTS__) return null;
  const log = rawArray && rawArray[ARR_OPS];
  if (!log) return null;
  const hasW = log.writes.length > 0;
  const hasM = log.mutators.length > 0;
  if (!hasW && !hasM) return null;
  const out = { writes: hasW ? log.writes : EMPTY_OPS, mutators: hasM ? log.mutators : EMPTY_OPS };
  if (hasW) log.writes = [];
  if (hasM) log.mutators = [];
  return out;
}

// Resolve the underlying raw object behind any proxy, unwrapping repeatedly. A
// `state.list = [...state.list, x]` spread captures WRAPPED children, so the raw
// array can hold proxies that re-wrap (double-wrap) on read; comparing such a
// read against a single-wrapped proxy by identity then fails. toRaw lets callers
// compare by stable raw identity instead. Non-objects pass through.
function toRaw(x) {
  let v = x;
  while (v !== null && typeof v === 'object') {
    const r = v[RAW];
    if (r === undefined || r === v) break;
    v = r;
  }
  return v;
}

// Wake what reads an array's entries by index, from index `from` up: every
// index after a mutator moved the entries, and the indices past the new end
// after a write to length made the array shorter (those entries are gone).
function wakeIndexReaders(target, from) {
  const nmap = arrayNodeTable.get(target);
  if (nmap === undefined) return;
  for (const k of nmap.keys()) {
    if (typeof k === 'string') { const ix = +k; if (ix >= from && (ix | 0) === ix) notifyNode(target, k); }
  }
}

// A slot that can no longer change (an entry of a frozen array, a locked
// field of an object) has to read as the object it holds: a proxy whose get
// gives anything else for it, the object's own proxy included, is a
// TypeError. That is a data property that is neither writable nor
// configurable; a getter's result is no such slot, and is wrapped as usual.
// The descriptor costs more than the rest of a nested read, so the state
// tree asks once for each parent and child (see `from` in wrapTree).
function isFixedSlot(target, key) {
  const d = Object.getOwnPropertyDescriptor(target, key);
  return d !== undefined && d.writable === false && d.configurable === false;
}

const handlers = {
  get(target, key) {
    if (key === RAW) return target;
    if (key === NODES) return nodeTableFor(target).get(target);
    const value = target[key];
    // Functions (array methods, etc.) pass through untracked in the core.
    if (typeof value === 'function') return value;
    // Reading under an observer links the source node (lazy materialization),
    // or, under a list frame, registers the leaf on the per-list sink instead.
    if (activeObserver && !suppressTracking) {
      trackRead(target, key);
    } else if (__DEV__ && !suppressTracking && typeof key === 'string') {
      devCountRead(target, key); // WF-216: sustained hot-loop read detection
    }
    // Wrap nested objects so deep reads track too (one proxy per raw object).
    // A fixed slot gives the object it holds, as it must (isFixedSlot).
    if (value !== null && typeof value === 'object' && !isFixedSlot(target, key)) return reactive(value);
    return value;
  },

  set(target, key, value) {
    // Unwrap proxies on write (see reactiveTree set): keep the raw graph free of
    // nested proxies so splice/reverse/sort can't corrupt path + NODES lookups.
    if (value !== null && typeof value === 'object' && value[RAW]) value = value[RAW];
    if (__DEV__) warnFacadeElements(value, key);
    const old = target[key];
    // No-op writes are free. Writing undefined to a key that is not there is
    // no no-op: it adds the key, as on a plain object.
    if (Object.is(old, value) && (old !== undefined || hasOwnProp.call(target, key))) return true;
    if (__DEV__ && activeObserver !== null) warnComputedWrite('wrote to reactive state ("' + String(key) + '")');
    const wasArray = Array.isArray(target);
    const oldLen = wasArray ? target.length : -1;
    // Genuine key ADD (not an update of an undefined-valued existing key):
    // checked only when old === undefined, so existing-field writes pay nothing.
    const isAdd = old === undefined && !hasOwnProp.call(target, key);
    target[key] = value;
    if (wasArray && key === 'length' && value < oldLen) wakeIndexReaders(target, value);
    notifyNode(target, key); // wakes observers if this leaf has a node
    // Index writes that extend (or implicitly resize) an array auto-change its
    // length without an explicit length set; pulse the length node so structural
    // readers (mapArray, list effects) wake. This covers index writes that extend
    // an array without an explicit length set (no intercepted array mutator here).
    // A write that fills a hole adds a key and leaves the length as it was:
    // whoever lists the array's keys reads the length node, so it is pulsed
    // for that too.
    if (wasArray && key !== 'length' && (target.length !== oldLen || (isAdd && typeof key === 'string'))) {
      notifyNode(target, 'length');
    }
    // New key: wake iteration readers (Object.keys / for...in / spread).
    // String keys only; symbol-keyed internal stamps are not enumerated.
    if (isAdd && !wasArray && typeof key === 'string') {
      notifyNode(target, ITERATE);
    }
    return true;
  },

  // `key in state` is a read of that key: a write that adds it, or a delete
  // that removes it, wakes whoever asked.
  has(target, key) {
    if (activeObserver && !suppressTracking) trackRead(target, key);
    return key in target;
  },

  ownKeys(target) {
    // Key iteration registers an iteration dependency. Arrays track their
    // 'length' node instead: every structural array path already pulses it.
    if (activeObserver && !suppressTracking) {
      track(getNode(target, Array.isArray(target) ? 'length' : ITERATE));
    }
    return Reflect.ownKeys(target);
  },

  deleteProperty(target, key) {
    if (!(key in target)) return true;
    delete target[key];
    const map = nodeTableFor(target).get(target);
    const node = map && map.get(key);
    if (node) wakeObservers(node);
    // Removed key: wake iteration readers (mirrors the set-trap add pulse).
    if (typeof key === 'string' && !Array.isArray(target)) {
      notifyNode(target, ITERATE);
    }
    return true;
  },
};

function reactive(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (obj[RAW]) return obj; // already a proxy
  // Prefer an existing path-aware tree proxy: consumers wrapping a raw object
  // that lives inside an entity-state tree must get the SAME proxy a facade
  // read (state.rows[i]) returns — identity stability — and its set trap
  // carries the entity's onStateChange dispatch. List items are tree-wrapped
  // during create (clone setter walk), so this is a cache hit for them.
  const tree = treeProxiesFor(obj).get(obj);
  if (tree) return tree.proxy;
  const existing = proxyCache.get(obj);
  if (existing) return existing;
  // A Date, Map or Set works only as itself: its methods throw on a proxy.
  if (!isTreeModelled(obj)) return obj;
  const p = new Proxy(obj, handlers);
  proxyCache.set(obj, p);
  return p;
}

// ---------------------------------------------------------------------------
// reactiveTree(obj, notify): path-aware variant used by the EntityHandle facade
// to emit onStateChange(path, newValue, oldValue) per leaf change. reactive()
// above is left untouched (shared handlers, no notify); the reactive graph
// (nodes/track/mark) is identical here, this just threads a dot-path and a notify
// callback through the SET trap. Paths are derived lazily, only when a subscriber
// exists; here the subscriber is the facade's onStateChange.
// ---------------------------------------------------------------------------

const treeProxies = new WeakMap(); // rawTarget -> { proxy, prefix, from }
// Arrays live in their own table for the same reason as arrayNodeTable above:
// every rendered list item is tree-wrapped, so this table carries thousands of
// dead keys after a clear, and the cleared list's replacement array would pay
// the post-GC rehash on its way into the cache.
const arrayTreeProxies = new WeakMap();
function treeProxiesFor(obj) { return Array.isArray(obj) ? arrayTreeProxies : treeProxies; }

// Sentinel a computedResolver returns to mean "this key is not a computed";
// the get trap then falls through to normal state resolution.
const COMPUTED_MISS = Symbol('reactive-graph.computed-miss');

// Array mutators that restructure the backing array. A native call on the
// PROXY would walk the raw elements (`arr[i] = arr[i+1]` for a splice shift,
// pairwise swaps for reverse), firing one SET trap per touched index, and each
// trap would emit its own onStateChange, which on a component is the
// framework's full _handleEntityStateChange (beforeUpdate hooks, binding sweep,
// watchers, render scheduling). For `splice(i,1)` on 1000 rows that is ~1000
// full state-change dispatches for a single logical removal.
//
// So the wrapper below runs the native mutator on the RAW target instead: no
// per-index trap fires at all. It then compensates explicitly by pulsing any
// existing per-index graph nodes (genuine absolute-index readers stay correct),
// pulsing `length` once (the structural list effect's wake signal), and
// emitting ONE coalesced `<path>.length` onStateChange. Unrelated state a
// `sort` comparator touches still goes through its own proxy and dispatches
// normally.
const ARRAY_MUTATORS = new Set(['splice', 'push', 'pop', 'shift', 'unshift', 'reverse', 'sort', 'copyWithin', 'fill']);

// __DEV__ diagnostic: computeds must be pure.
// Mutating tracked state from INSIDE a computed invalidates the computed while
// it runs (an in-place `sort()` routes through the mutator wrapper, whose
// `length` pulse re-enters the evaluating node), and everything bound to it
// breaks SILENTLY — a data-list bound to a `this.items.sort(...)` computed can
// render empty with no console output at all. Warn once per computed node,
// naming the computed and the write, with the copy-first fix inline. Writes
// inside untrack() are the sanctioned escape and stay silent; production
// builds compile the call sites out entirely.
// __DEV__ diagnostic (WF-966): facade-into-raw smuggling. The set traps
// unwrap the assigned VALUE, but a container's ELEMENTS can smuggle facade
// proxies into the raw graph — each later read then re-wraps them
// (proxy-over-proxy), which corrupts path + NODES routing (bindings wake
// the wrong fields) and deepens every ownKeys walk until reads crawl (one
// layer per write on a query ingest is enough to freeze the page).
// Bounded scan (first 20 elements/values), one warn per stored container.
// Write-time invariant: the raw graph never holds a facade. The set trap
// unwraps the assigned VALUE; this unwraps what the value CONTAINS, so the
// immutable idioms store raw elements without the author knowing facades
// exist: items.filter(...), [...items, x], items.map(i => ({ ...i, done })).
// Two levels are covered: the container's own values, and the values of any
// fresh plain object or array among them (the spread-a-facade case, whose
// nested objects arrive one level down). Facades found are replaced in place,
// which is safe because the container becomes the raw graph object itself.
// Frozen containers are left as they are. Anything deeper is the dev scan's
// job (warnFacadeElements below).
function unwrapContained(container) {
    if (Object.isFrozen(container)) return;
    if (Array.isArray(container)) {
        for (let i = 0; i < container.length; i++) unwrapSlot(container, i, true);
    } else {
        for (const k in container) unwrapSlot(container, k, true);
    }
}
function unwrapSlot(holder, key, descend) {
    const v = holder[key];
    if (v === null || typeof v !== 'object') return;
    const raw = v[RAW];
    if (raw !== undefined && raw !== v) { holder[key] = raw; return; }
    if (!descend || Object.isFrozen(v)) return;
    if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) unwrapSlot(v, i, false);
    } else if (Object.getPrototypeOf(v) === Object.prototype) {
        for (const k in v) unwrapSlot(v, k, false);
    }
}

// __DEV__ diagnostic (WF-966), now for what unwrapContained does not reach:
// a facade three or more levels inside the written container. Bounded scan
// (20 per level), one warn per stored container.
let _facadeElementWarned = null;
function warnFacadeElements(value, key) {
    if (value === null || typeof value !== 'object') return;
    if (_facadeElementWarned === null) _facadeElementWarned = new WeakSet();
    if (_facadeElementWarned.has(value)) return;
    const isFacade = (x) => x !== null && typeof x === 'object' && x[RAW] !== undefined && x[RAW] !== x;
    const childrenOf = (x) => {
        if (Array.isArray(x)) return x.slice(0, 20);
        if (x !== null && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) {
            const out = [];
            for (const k in x) { out.push(x[k]); if (out.length >= 20) break; }
            return out;
        }
        return [];
    };
    let hit = false;
    outer:
    for (const l1 of childrenOf(value)) {
        for (const l2 of childrenOf(l1)) {
            for (const l3 of childrenOf(l2)) {
                if (isFacade(l3)) { hit = true; break outer; }
            }
        }
    }
    if (hit) {
        _facadeElementWarned.add(value);
        console.warn(
            '[WF-966] The value written to reactive state ("' + String(key) + '") holds a ' +
            'facade-wrapped object three or more levels deep. The engine unwraps the first two ' +
            'levels on write; deeper copies of state must be unwrapped first (wildflower.toRaw) ' +
            'or the nested proxy corrupts update routing and slows every read.'
        );
    }
}

let _computedWriteWarned = null;
function warnComputedWrite(desc) {
    if (activeObserver === null || suppressTracking || activeObserver.kind !== COMPUTED) return;
    if (_computedWriteWarned === null) _computedWriteWarned = new WeakSet();
    if (_computedWriteWarned.has(activeObserver)) return;
    _computedWriteWarned.add(activeObserver);
    const name = activeObserver.key || (activeObserver.fn && activeObserver.fn.name) || '(anonymous)';
    console.warn(
        `[WF-217] Computed "${name}" ${desc} during its own evaluation. ` +
        'Computeds must be pure: mutating tracked state from inside a computed ' +
        'invalidates it while it runs, and anything bound to it (a data-list, a ' +
        'binding) can silently render empty or stale. If you are sorting or ' +
        'reversing an array, copy it first: return [...items].sort(...).'
    );
}

// __DEV__ diagnostic (WF-216, sealing row 6): hot-loop facade reads. A facade
// read costs ~100x a plain property read (proxy physics — every fine-grained
// framework pays it); the framework can't remove the cost, but it can catch
// the pattern that pays it thousands of times per frame. Untracked reads are
// counted per (object, property); each BURST-th read of one property is a
// "crossing", timestamped once (performance.now() per 1024 reads, not per
// read). Crossings in one turn of the event loop are one batch, however long
// the turn takes, so a one-shot init sweep stays silent on a slow machine too;
// a zero-delay timer set at the first crossing marks the end of the turn.
// Crossings closer than GAP_MIN ms apart are one batch as well; farther than
// GAP_MAX apart is not sustained (run resets). RUNS consecutive crossings =
// a sustained hot loop → warn once per property name, teaching the hoist.
// The warn text is emitted through a reporter the entity-handle facade
// installs (wfError/WF-216); this module stays clean-room (imports nothing),
// so a plain-console fallback covers standalone-core usage. Production
// builds compile the call sites out entirely.
const DEV_HOT_BURST = 1024;   // reads of one property per crossing
const DEV_HOT_GAP_MIN = 2;    // ms; closer crossings = same batch
const DEV_HOT_GAP_MAX = 250;  // ms; farther crossings = not sustained
const DEV_HOT_RUNS = 3;       // consecutive frame-scale crossings to warn
const devHotCounts = (typeof __DEV__ !== 'undefined' && __DEV__) ? new WeakMap() : null;
const devHotWarned = (typeof __DEV__ !== 'undefined' && __DEV__) ? new Set() : null;
let devHotReporter = null;
let devHotTurn = 0;           // goes up when a turn with a crossing in it ends
let devHotTurnOpen = false;

export function __setDevHotReadReporter(fn) { devHotReporter = fn; }

function devCountRead(target, key) {
    let m = devHotCounts.get(target);
    if (m === undefined) { m = new Map(); devHotCounts.set(target, m); }
    const rec = m.get(key);
    if (rec === undefined) { m.set(key, { n: 1, tPrev: 0, runs: 0, turn: -1 }); return; }
    if (++rec.n < DEV_HOT_BURST) return;
    rec.n = 0;
    const now = performance.now();
    const dt = now - rec.tPrev;
    rec.tPrev = now;
    if (!devHotTurnOpen) {
        devHotTurnOpen = true;
        setTimeout(() => { devHotTurnOpen = false; devHotTurn++; }, 0);
    }
    const sameTurn = rec.turn === devHotTurn;
    rec.turn = devHotTurn;
    if (sameTurn || dt < DEV_HOT_GAP_MIN) return;        // same batch
    if (dt > DEV_HOT_GAP_MAX) { rec.runs = 1; return; }  // idle gap: new run
    if (++rec.runs < DEV_HOT_RUNS) return;
    rec.runs = 0;
    if (devHotWarned.has(key)) return;
    devHotWarned.add(key);
    const perFrame = Math.round((DEV_HOT_BURST / dt) * 16.7);
    if (devHotReporter) {
        devHotReporter(key, perFrame);
    } else {
        console.warn(`[WF-216] state '${key}' is being read ~${perFrame} times per frame through the reactive facade, sustained across frames. Hoist it to a local outside the loop.`);
    }
}

// Whether the reactive tree proxies a value: arrays, plain objects and
// ordinary class instances (type tag [object Object]). Anything reporting its
// own tag (Date, Map, Set, URL, EventTarget, typed arrays, DOM nodes) keeps
// state in internal slots a proxy can't reach, so it is held by reference and
// is reactive by identity: reassign to notify. Same rule as @vue/reactivity.
// A class defining its own Symbol.toStringTag is held by reference too.
// Plain objects and arrays answer before the tag string is built.
const OBJECT_TAG = '[object Object]';
function isTreeModelled(v) {
  if (Array.isArray(v)) return true;
  const proto = Object.getPrototypeOf(v);
  if (proto === Object.prototype || proto === null) return true;
  return Object.prototype.toString.call(v) === OBJECT_TAG;
}

// `from` is the number of the parent this object was last read through and
// found not to be a fixed slot of. A repeat read through the same parent
// compares two numbers. A number, and not the parent itself, so a child that
// outlives its parent does not hold it.
let treeSeq = 0;

function wrapTree(obj, prefix, notify, computedResolver, from) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (!isTreeModelled(obj)) return obj;
  const cached = treeProxiesFor(obj).get(obj);
  if (cached) return cached.proxy;
  // A class instance may have getters and setters. They have to run with the
  // proxy as `this`: run on the raw object, the fields a getter reads are not
  // tracked and the fields a setter writes wake nobody.
  const proto = Object.getPrototypeOf(obj);
  const isClass = proto !== Object.prototype && proto !== null && !Array.isArray(obj);
  const id = ++treeSeq;

  const handler = {
    get(target, key, receiver) {
      if (key === RAW) return target;
      const value = isClass ? Reflect.get(target, key, receiver) : target[key];
      if (typeof value === 'function') {
        // Structural array mutator: return a wrapper that coalesces the per-index
        // onStateChange storm into a single `.length` structural notify (see
        // ARRAY_MUTATORS comment). Reads/writes still run through the proxy, so
        // graph nodes stay correct; only the framework dispatch is batched.
        // A frozen array's own function of that name is a fixed slot.
        if (typeof key === 'string' && ARRAY_MUTATORS.has(key) && Array.isArray(target) && !isFixedSlot(target, key)) {
          return function (...args) {
            if (__DEV__ && activeObserver !== null) warnComputedWrite('mutated a reactive array with .' + key + '()');
            const oldLen = target.length;
            // Unwrap any proxy arguments (inserted elements) to raw. The set trap
            // unwrapped on store; the RAW mutator below bypasses it, so unwrap here
            // (mirrors RSM's raw-array mutators). Numeric args (start/deleteCount)
            // are skipped by the object check.
            for (let i = 0; i < args.length; i++) {
              const a = args[i];
              if (a !== null && typeof a === 'object' && a[RAW]) args[i] = a[RAW];
            }
            // Run the native mutator on the RAW target, NOT the proxy. This avoids
            // ~N per-index set-trap round-trips (+ native [[Set]] dispatch) for the
            // shifted elements, the dominant splice/remove cost. Inserted items are
            // stored raw and proxied lazily on first read by the get trap. (RSM did
            // exactly this; the prior proxy-splice was the RG remove regression.)
            const result = value.apply(target, args);
            // The structural list effect wakes via the `length` pulse below (it
            // tracks length as its single structural signal, not per-index nodes).
            // Genuine absolute-index readers (e.g. a `rows.5` binding) DO observe
            // per-index nodes; the raw mutator didn't pulse them, so wake any that
            // exist. Post-untracked-structural-reads these are rare (the structural
            // effect no longer creates them), so this walk is cheap; a spuriously
            // pulsed unchanged index re-evaluates to the same value and stops.
            wakeIndexReaders(target, 0);
            // Wake structural readers (the list effect, length computeds) once,
            // then emit the single coalesced onStateChange for the array.
            notifyNode(target, 'length');
            notify(prefix + 'length', target.length, oldLen);
            // Record a normalized splice descriptor so the structural fastPath can
            // classify a targeted op (remove-one, append-k). Managed arrays only.
            if (__FEATURE_LISTS__ && target[ARR_OPS] !== undefined) recordMutatorFor(target, key, args, oldLen);
            // reverse/sort/fill/copyWithin return the array they ran on: the
            // caller gets the state array it called, never the raw one.
            return result === target ? receiver : result;
          };
        }
        return value;
      }
      // Root-level computed bridge: `this.state.<computedName>` resolves the
      // computed (a computed read via state, not just via `this.computed.X`).
      // The state proxy falls back to computeds for absent keys. Scoped to
      // the root tree (computeds are top-level names) and to keys absent from
      // raw state, so every normal state read is untouched. evaluateComputed
      // does its own graph tracking, so the reader links to the computed node
      // rather than a phantom state node; hence we return BEFORE track() and
      // skip getNode() for the non-existent key.
      if (value === undefined && prefix === '' && computedResolver
          && typeof key === 'string' && !(key in target)) {
        const resolved = computedResolver(key);
        if (resolved !== COMPUTED_MISS) return resolved;
      }
      if (activeObserver && !suppressTracking) {
        trackRead(target, key);
      } else if (__DEV__ && !suppressTracking && typeof key === 'string') {
        devCountRead(target, key); // WF-216: sustained hot-loop read detection
      }
      if (value !== null && typeof value === 'object' && isTreeModelled(value)) {
        if (typeof key === 'symbol') return value; // Symbol-keyed internals are not path-observable
        // On a cache HIT, return the existing child proxy WITHOUT building the
        // `prefix + key + '.'` path string; wrapTree would only use that string to
        // construct a NEW proxy on a miss, and discards it on a hit (it caches by raw
        // object identity, not path). Skipping the concat avoids a short-string
        // allocation + GC on every repeated nested read, which dominates steady-state
        // per-frame workloads (e.g. animating thousands of list rows). Behavior is
        // identical: a cached proxy keeps the prefix from its first access either way.
        const cached = treeProxiesFor(value).get(value);
        // Freezing an object fixes slots already read, so one that takes no new
        // keys is asked every time.
        if (cached && cached.from === id && Object.isExtensible(target)) return cached.proxy;
        if (isFixedSlot(target, key)) return value; // a fixed slot gives the object it holds
        if (cached) {
          cached.from = id;
          return cached.proxy;
        }
        return wrapTree(value, prefix + key + '.', notify, computedResolver, id);
      }
      return value;
    },
    set(target, key, value, receiver) {
      // A class setter runs with the proxy as `this`; its own writes go
      // through this trap and notify there.
      if (isClass && !hasOwnProp.call(target, key)) {
        for (let p = proto; p !== null; p = Object.getPrototypeOf(p)) {
          const d = Object.getOwnPropertyDescriptor(p, key);
          if (d !== undefined) {
            if (d.set !== undefined) return Reflect.set(target, key, value, receiver);
            break;
          }
        }
      }
      // Never store a proxy back into the raw graph: splice/reverse/sort read
      // elements THROUGH the proxy (get returns a wrapped child) and re-store
      // them, which would nest proxies and corrupt path + NODES lookups. Unwrap
      // to the raw target first (same stance as Vue toRaw / Solid unwrap).
      if (value !== null && typeof value === 'object') {
        if (value[RAW]) value = value[RAW];
        // ...and what it holds: items.filter(...) / [...items, x] / map with a
        // spread all carry facades in as elements. See unwrapContained.
        unwrapContained(value);
        if (__DEV__) warnFacadeElements(value, key);
      }
      const old = target[key];
      // undefined written to a key that is not there adds it (see the core set trap).
      if (Object.is(old, value) && (old !== undefined || hasOwnProp.call(target, key))) return true;
      if (__DEV__ && activeObserver !== null) warnComputedWrite('wrote to reactive state ("' + prefix + String(key) + '")');
      const wasArray = Array.isArray(target);
      const oldLen = wasArray ? target.length : -1;
      // Genuine key ADD (see the core set trap): checked only when
      // old === undefined, so existing-field writes pay nothing.
      const isAdd = old === undefined && !hasOwnProp.call(target, key);
      target[key] = value;
      if (wasArray && key === 'length' && value < oldLen) wakeIndexReaders(target, value);
      // A directWriter handling the write (DIRECT_HANDLED) already updated its one
      // bound text node and no graph observer reads the field. Whether the
      // onStateChange dispatch can ALSO be skipped is the OWNING entity's call,
      // not the rendering list's: the entity whose tree this object belongs to
      // marks its notify quiet only when nothing rides its dispatch (no
      // watchers, subscribers or autoSave; see EntityHandle.setDispatchQuiet).
      // A store is never quiet, so an item of a store listed by some component
      // still saves, watches and notifies.
      if (notifyNode(target, key) === DIRECT_HANDLED && notify._wfQuiet === true) return true;
      // A longer array, or a hole filled (see the core set trap).
      if (wasArray && key !== 'length' && (target.length !== oldLen || (isAdd && typeof key === 'string'))) {
        notifyNode(target, 'length');
      }
      // New key: wake iteration readers (Object.keys / for...in / spread).
      // A genuine ADD cannot carry a direct writer (writers are only stamped
      // on fields a rendered binding already read), so this sits safely after
      // the DIRECT_HANDLED early return above.
      if (isAdd && !wasArray && typeof key === 'string') {
        notifyNode(target, ITERATE);
      }
      // NOTE: structural mutators run against the RAW target (see the wrapper
      // above), so this trap never fires for a mutator's own element shifts;
      // every write reaching here is a genuine user-level write and dispatches
      // unconditionally.
      notify(prefix + key, value, old);
      // Record bare index writes on a managed array (outside any structural
      // mutator) so the structural effect's fastPath can classify a targeted
      // op. Integer non-negative keys only; 'length' and method writes excluded.
      if (__FEATURE_LISTS__ && wasArray && typeof key === 'string') {
        const idx = +key;
        if (idx >= 0 && (idx | 0) === idx) {
          recordArrayWrite(target, idx, value, old);
          // Structure signal (RSM-style coarse wake): on a bare index write
          // (swap/replace) to a managed list array, pulse `length` so the
          // structural list effect (which tracks `length` as its single
          // structural signal) wakes and drains the recorded op via its
          // fastPath. This decouples structural wake from per-index node
          // tracking (see the structural effect's untracked index reads), so a
          // splice need not pulse ~N index nodes. notifyNode on an unchanged
          // length value is a cheap version bump; length computeds re-eval to
          // the same value and stop at the graph's value-equality check.
          if (target[ARR_OPS] !== undefined) notifyNode(target, 'length');
        }
      }
      return true;
    },
    has(target, key) {
      // As the core has trap, for an object or array inside the state. The
      // state's own top level is left out: the framework asks it for a name
      // on every `this.name` it resolves, a method's or a hook's included,
      // and those lookups are not reads of state.
      if (prefix !== '' && activeObserver && !suppressTracking) trackRead(target, key);
      return key in target;
    },
    ownKeys(target) {
      // Key iteration registers an iteration dependency (see the core
      // handlers' ownKeys). Arrays alias to their 'length' node.
      if (activeObserver && !suppressTracking) {
        track(getNode(target, Array.isArray(target) ? 'length' : ITERATE));
      }
      return Reflect.ownKeys(target);
    },
    deleteProperty(target, key) {
      if (!(key in target)) return true;
      const old = target[key];
      delete target[key];
      const map = nodeTableFor(target).get(target);
      const node = map && map.get(key);
      if (node) wakeObservers(node);
      // Removed key: wake iteration readers (mirrors the set-trap add pulse).
      if (typeof key === 'string' && !Array.isArray(target)) {
        notifyNode(target, ITERATE);
      }
      notify(prefix + key, undefined, old);
      return true;
    },
  };

  const proxy = new Proxy(obj, handler);
  treeProxiesFor(obj).set(obj, { proxy, prefix, from });
  return proxy;
}

function reactiveTree(obj, notify, computedResolver) {
  return wrapTree(obj, '', notify || (() => {}), computedResolver);
}

// True while a computed/effect evaluation is tracking reads. Consumers that
// bridge non-reactive storage into the graph on demand (the pool's lazy
// aggregate node) use this to materialize their reactive surface exactly at
// the first tracked read and stay zero-cost for plain reads.
function isTracking() {
  return activeObserver !== null && !suppressTracking;
}

// Whether anything live reads a field of this object: an effect, directly or
// through computeds. A reader that has gone (a disposed effect, a computed
// nothing observes) does not count. For a caller that keeps work going only
// while its result is in use (a query's polling), where "was it read lately"
// misses a reader whose value has simply not changed.
function isObserved(objOrProxy) {
  const raw = toRaw(objOrProxy);
  const map = raw && nodeTableFor(raw).get(raw);
  if (!map) return false;
  const live = (node, depth) => node.observers.some((o) => !(o.flags & F_DISPOSED) &&
    (o.kind === EFFECT || (depth < 16 && live(o, depth + 1))));
  for (const node of map.values()) if (live(node, 0)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// computed(fn) / effect(fn, opts) / batch / untrack
// ---------------------------------------------------------------------------

function computed(fn) {
  const node = new Node(COMPUTED, null, fn);
  node.color = DIRTY; // unevaluated until first read
  const getter = function () {
    if (node.flags & F_DISPOSED) return node.value;
    updateIfNecessary(node);
    if (activeObserver && !suppressTracking) track(node);
    if (node.error) throw node.error;
    return node.value;
  };
  getter.__node = node;
  return getter;
}

// Dispose a computed when its entity is destroyed: unlink it from everything
// it read, so a source that outlives the entity (a store, a plugin, another
// component) no longer holds it, and through it the entity and its elements.
// The getter goes on returning the last value.
function disposeComputed(getter) {
  const node = getter && getter.__node;
  if (!node || (node.flags & F_DISPOSED)) return;
  node.flags |= F_DISPOSED;
  cleanupSources(node);
  node.fn = null;
}

function effect(fn, opts) {
  const node = new Node(EFFECT, null, fn);
  if (opts && opts.stable) node.flags |= F_STABLE;
  if (opts && opts.sync) node.flags |= F_SYNC;
  if (opts && opts.owner) node.owner = opts.owner;
  node.color = DIRTY;
  updateIfNecessary(node); // run immediately to collect deps
  const dispose = function () { disposeNode(node); };
  dispose.__node = node;
  return dispose;
}

// Force an effect to re-run on the next flush, re-tracking its sources. Use
// when an effect must re-read state the graph can't yet see it depends on:
// e.g. a list row whose item proxy was swapped for a new same-key object, so
// the row's effect needs to drop the old object's edges and link the new one's.
// runNode's cleanupSources + relink does the retracking; this only schedules it.
function refresh(node) {
  if (node && node.kind === EFFECT && !(node.flags & F_DISPOSED)) mark(node, DIRTY);
}

// Force an effect to re-run SYNCHRONOUSLY NOW (not on the next flush): mark it
// dirty, then pull. The _runEffect contract: the prop-propagation
// (EntitySystem) and cross-entity store-nudge (StoreManager) wake paths set
// effect.dirty then call _runEffect to re-read state the graph can't see it
// depends on (props are plain objects, not graph nodes) within the same
// synchronous turn, before onPropsChange / the computed flush run. Re-running
// here (vs scheduling) leaves the node CLEAN, so a later flush skips it.
function runEffect(node) {
  if (!node || node.kind !== EFFECT || (node.flags & F_DISPOSED)) return;
  mark(node, DIRTY);
  updateIfNecessary(node);
}

function batch(fn) {
  batchDepth++;
  try {
    return fn();
  } finally {
    batchDepth--;
    if (batchDepth === 0) flush();
  }
}

function untrack(fn) {
  const prev = activeObserver;
  activeObserver = null;
  try {
    return fn();
  } finally {
    activeObserver = prev;
  }
}

// ---------------------------------------------------------------------------
// Probes for tests / benches (not part of the eventual facade surface)
// ---------------------------------------------------------------------------

function __nodeOf(getterOrDispose) { return getterOrDispose && getterOrDispose.__node; }
function __nodeFor(target, key) { return nodeTableFor(target).get(target)?.get(key); }

export {
  reactive,
  reactiveTree,
  isTracking,
  isObserved,
  COMPUTED_MISS,
  computed,
  disposeComputed,
  effect,
  refresh,
  linkLeaf,
  setDirectWriter,
  setListSink,
  setListOwner,
  listTag,
  releaseListTag,
  runInListFrame,
  enableArrayOps,
  releaseArrayOps,
  consumeArrayOps,
  toRaw,
  isTreeModelled,
  runEffect,
  batch,
  untrack,
  flushSync,
  microtask,
  discardScheduled,
  beginBatchScope,
  endBatchScope,
  setFlushObserver,
  setPaintObserver,
  F_REENTERED,
  F_PULL,
  // probes
  __nodeOf,
  __nodeFor,
  // constants (for white-box tests)
  CLEAN,
  CHECK,
  DIRTY,
  SOURCE,
  COMPUTED,
  EFFECT,
};
