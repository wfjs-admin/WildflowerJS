/**
 * RowCompiler: per-template row-build specialization for data-list.
 *
 * One emitter set, multiple assembly modes.
 * Each emitter is derived once per template from the compiled metadata and emits
 * a closure that produces the row's DOM effect. The composed path (this file's
 * v1 scope) runs those closures in a JS loop; later phases add a `new Function`
 * codegen assembly of the same emitters.
 *
 * v1 scope is deliberately narrow: the TEXT-write step of the create path for
 * flat item-property text bindings (the `!needsProxy` shape: a plain text row).
 * Class/style/attr/show/model/render and any expression, dotted, context, state
 * or computed binding are left to the generic path. The compiled path owns only
 * the text write; the onBulkCreate post-pass (class/style/attr) and the per-row
 * update effect (onDeferredEffects) are untouched, so create stays decoupled
 * from update and reactivity is unchanged.
 *
 * Text coercion + the write itself route through the shared wfUtils primitives,
 * so the compiled output is byte-identical to the generic path by construction.
 */

import { __wf_str } from '../core/wfUtils.js';

/**
 * Runtime mode override (test/validation hook). Unset = auto (compiled path used
 * for eligible templates). 'generic' forces the unchanged per-row text loop
 * everywhere: the escape hatch and the shadow-compare oracle. 'composed' is the
 * explicit opt-in name for the auto behavior (parity with the forced-mode gate
 * the rollout plan runs the suite under).
 */
export function getRowCompileMode() {
    return (typeof globalThis !== 'undefined' && globalThis.__WF_FORCE_ROWCOMPILE__) || null;
}

/**
 * Build (and cache on the metadata) the per-template text-emitter spec, or null
 * when the template has no compilable text binding. Called only from the
 * `!needsProxy` branch, so every binding path here is a flat item property; the
 * checks below are belt-and-suspenders against future callers.
 *
 * @returns {{emitters: Array, rootProp: (string|null)}|null}
 */
export function getTextEmitters(compiledMetadata) {
    let cached = compiledMetadata._rowTextEmitters;
    if (cached !== undefined) return cached;
    cached = buildTextEmitters(compiledMetadata);
    compiledMetadata._rowTextEmitters = cached;
    return cached;
}

function buildTextEmitters(md) {
    const bindings = md.bindings || [];
    const emitters = [];
    for (let i = 0; i < bindings.length; i++) {
        const b = bindings[i];
        // Flat item-prop text only in v1: no expressions, no computed bindings.
        if (b.isExpression || b.isComputed) return null;
        const prop = b.path;
        if (!prop || typeof prop !== 'string') return null;
        // Pure-data emitter (no per-binding closure): applyRowText
        // iterates this inline, as the pool path does. A closure per binding
        // would add a `.apply()` call per binding per row, a cost that shows
        // when many rows are created.
        // `path` is the target's compiled element path (child hops from the
        // row root) for the create-time write that runs without the row's
        // binding-element array (applyRowTextByPath).
        emitters.push({ kind: 'text', elementIndex: b.index, reads: [prop],
            path: md.elementPaths ? md.elementPaths[b.index] : null });
    }

    let rootProp = null;
    if (md.rootBindings && md.rootBindings.hasBind) {
        rootProp = md.rootBindings.bindPath || null;
        if (rootProp) {
            emitters.push({ kind: 'rootText', elementIndex: 0, reads: [rootProp], path: null });
        }
    }

    if (emitters.length === 0) return null;
    // byPath: every child target has a compiled path, so the create path may
    // write by path and skip the elements array.
    let byPath = true;
    for (let i = 0; i < emitters.length; i++) {
        if (emitters[i].kind !== 'rootText' && !Array.isArray(emitters[i].path)) { byPath = false; break; }
    }
    return { emitters, rootProp, byPath };
}

/**
 * Run the emitter set against one freshly-cloned row. `els` is the row's
 * binding-element array (same array the generic path stashes on
 * row._bindingElements).
 */
export function applyRowText(spec, els, item, row) {
    const emitters = spec.emitters;
    for (let j = 0; j < emitters.length; j++) {
        const e = emitters[j];
        const prop = e.reads[0];
        // Create-time: direct assign (the cloned row's target text is empty).
        if (e.kind === 'rootText') row.textContent = __wf_str(item[prop]);
        else { const el = els[e.elementIndex]; if (el) el.textContent = __wf_str(item[prop]); }
    }
}

/**
 * Create-time text write without the row's binding-element array: each
 * emitter's target is reached by its compiled element path (element-child
 * hops from the row root, the same hops _buildElementsArrayFromMetadata
 * takes), so a bulk-created row of a plain text template pays no array
 * allocation and no walk over the paths it never reads. Output is identical
 * to applyRowText over the array.
 */
export function applyRowTextByPath(spec, row, item) {
    const emitters = spec.emitters;
    for (let j = 0; j < emitters.length; j++) {
        const e = emitters[j];
        if (e.kind === 'rootText') { row.textContent = __wf_str(item[e.reads[0]]); continue; }
        const path = e.path;
        let el = row;
        for (let p = 0; p < path.length; p++) {
            let next = el.firstElementChild;
            for (let k = path[p]; k > 0 && next; k--) next = next.nextElementSibling;
            if (!next) { el = null; break; }
            el = next;
        }
        if (el) el.textContent = __wf_str(item[e.reads[0]]);
    }
}

/**
 * Dev-only identity oracle: rebuild one row through the generic text loop and
 * assert it is structurally equal to the compiled row. On mismatch, log and
 * disable the compiled path for this template (the generic path then takes over
 * for subsequent creates). Stripped from production builds.
 *
 * @param resolveEls (row) => Element[]  the caller's _buildElementsArrayFromMetadata bound to this template
 */
export function shadowCompareRow(md, compiledRow, item, proto, resolveEls) {
    const genRow = proto.cloneNode(true);
    const els = resolveEls(genRow);
    const bindings = md.bindings || [];
    for (let j = 0; j < bindings.length; j++) {
        const b = bindings[j];
        const el = els[b.index];
        if (el) el.textContent = __wf_str(item[b.path]);
    }
    if (md.rootBindings && md.rootBindings.hasBind && md.rootBindings.bindPath) {
        genRow.textContent = __wf_str(item[md.rootBindings.bindPath]);
    }
    if (!compiledRow.isEqualNode(genRow)) {
        // eslint-disable-next-line no-console
        console.error('[WildflowerJS] RowCompiler shadow-compare mismatch; disabling compiled row path for this template.', { compiled: compiledRow.outerHTML, generic: genRow.outerHTML });
        md._rowCompileDisabled = true;
        return false;
    }
    return true;
}
