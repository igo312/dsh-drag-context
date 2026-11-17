/**
 * Host half of the drag-context bundle.
 *
 * The feature is browser-only: the drop gesture, the chips and the settings
 * page all live in `client.js`, and the context itself is produced by the
 * shipped Host services (session-reference snapshots and quote serialization).
 * The Web client half receives no Cordis Config, so the preferences are
 * browser-scoped instead of a Host Config; this row exists so the bundle has a
 * loadable Host entry and a visible inventory row.
 */
export function apply() {}
