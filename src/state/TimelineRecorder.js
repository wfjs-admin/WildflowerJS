/**
 * TimelineRecorder: DevTools per-frame timeline (coarse).
 *
 * Records, per browser frame in which effects ran: how many times the effect
 * queue drained and how many effects ran. This is the data behind the DevTools
 * "Timeline" tab. The framework does no work of its own in the frame callback,
 * so a record's `rafMs` is 0; the panel reads the field.
 *
 * Discipline (this is the framework's hottest path):
 *   - Off by default. Engaged only by the DevTools hook (startTimelineRecording),
 *     i.e. when the panel opens.
 *   - The hot-path writer (the graph's flush) gates its call behind
 *     `if (__DEV__ && recording)`. In production __DEV__ folds to false, the
 *     call strips, the `recording` import goes unused, and this whole module
 *     is tree-shaken out; zero production footprint.
 *   - No per-frame allocation in steady state: the frame ring is preallocated on
 *     start and its records are overwritten in place.
 *
 * @module
 */

const _now = (typeof performance !== 'undefined' && performance.now)
    ? () => performance.now()
    : () => Date.now();

// Live binding read by the hot-path call sites. ES module imports are live, so
// flipping it here is visible to importers with no function-call overhead.
export let recording = false;

let _frames = null;   // preallocated ring of frame records
let _max = 600;
let _head = 0;        // ring write cursor
let _count = 0;       // total frames recorded (drives frameNo + wrap detection)
let _drains = 0;      // flush() calls since the last finalized frame
let _effects = 0;     // effects dequeued since the last finalized frame
let _startT = 0;

/**
 * Begin recording. Preallocates the frame ring; safe to call repeatedly (resets).
 * @param {{maxFrames?: number}} [opts]
 */
export function startTimelineRecording(opts) {
    _max = Math.max(1, (opts && opts.maxFrames) || 600);
    _frames = new Array(_max);
    for (let i = 0; i < _max; i++) {
        _frames[i] = { frameNo: 0, t0: 0, drains: 0, effectCount: 0, rafMs: 0 };
    }
    _head = 0; _count = 0; _drains = 0; _effects = 0;
    _startT = _now();
    recording = true;
}

/**
 * Stop recording and return the frames in chronological order.
 * @returns {Array<{frameNo:number,t0:number,drains:number,effectCount:number,rafMs:number}>}
 */
export function stopTimelineRecording() {
    const out = _snapshot();
    recording = false;
    return out;
}

/** Snapshot the frames recorded so far without stopping (for live polling). */
export function getTimelineSnapshot() {
    return _snapshot();
}

/** @returns {boolean} whether recording is currently engaged. */
export function isTimelineRecording() {
    return recording;
}

// ── hot-path writer (only ever called inside `if (__DEV__ && recording)`) ──

/**
 * Note one flush: +1 drain, +N effects run. The first one since the last
 * frame asks for the frame that will close the record.
 * @param {number} effects
 */
export function timelineNoteFlush(effects) {
    if (_drains === 0) requestAnimationFrame(_closeFrame);
    _drains++;
    _effects += effects;
}

// Store what ran since the previous frame, and start the next record.
function _closeFrame() {
    if (!recording || _drains === 0) return;
    const slot = _frames[_head];
    slot.frameNo = _count;
    slot.t0 = _now() - _startT;
    slot.drains = _drains;
    slot.effectCount = _effects;
    slot.rafMs = 0;
    _head = (_head + 1) % _max;
    _count++;
    _drains = 0;
    _effects = 0;
}

function _snapshot() {
    if (!_frames || _count === 0) return [];
    const n = Math.min(_count, _max);
    const out = new Array(n);
    // Oldest-first: once the ring has wrapped, the oldest record sits at _head.
    const start = _count > _max ? _head : 0;
    for (let i = 0; i < n; i++) {
        const f = _frames[(start + i) % _max];
        out[i] = { frameNo: f.frameNo, t0: f.t0, drains: f.drains, effectCount: f.effectCount, rafMs: f.rafMs };
    }
    return out;
}
