// Paper Motion (Host half).
//
// The plugin is intentionally client-only at runtime: the entire stylesheet is
// embedded into the generated `src/client.js` bundle (see build.mjs), so the
// host half only needs to make the Loader entry real. Keeping it empty means
// the client cannot be broken by a missing host service (webServer, theme, …).
export const name = 'chameleon-motion'
export const inject = []

export function apply() {}
