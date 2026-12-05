"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LOG4J_HARDENING_ARGS = exports.FONT_GUARD = void 0;
exports.needsFontGuard = needsFontGuard;
exports.isVulnerableLog4j = isVulnerableLog4j;
exports.log4jCoreVersion = log4jCoreVersion;
exports.FONT_GUARD = {
    version: '2.3.0',
    file: 'm2sfix-agent-2.3.0.jar',
    url: 'https://github.com/sunrisemc-tw/minecraft2shell-fix/releases/download/v2.3.0/m2sfix-agent-2.3.0.jar',
    sha256: 'c073f82a460559151f720f635266077248807eb6939a0eee4aa10d5081405bbe',
    size: 184623,
};
/** These JVM options stay effective on patched Log4j too and cost nothing. */
exports.LOG4J_HARDENING_ARGS = [
    '-Dlog4j2.formatMsgNoLookups=true',
    '-Dlog4j2.enableJndiLookup=false',
    '-Dlog4j2.enableJndiJms=false',
    '-Dlog4j2.enableJndiJdbc=false',
    '-Dlog4j2.enableJndiContextSelector=false',
    '-Dcom.sun.jndi.ldap.object.trustURLCodebase=false',
    '-Dcom.sun.jndi.rmi.object.trustURLCodebase=false',
    '-Dcom.sun.jndi.cosnaming.object.trustURLCodebase=false',
];
function parseVersion(value) {
    const parts = value.split(/[.\-_]/).filter((p) => /^\d+$/.test(p)).map(Number);
    return parts.length ? parts : null;
}
function atLeast(value, target) {
    const parts = parseVersion(value);
    if (!parts)
        return false;
    for (let i = 0; i < target.length; i += 1) {
        const a = parts[i] ?? 0;
        if (a !== target[i])
            return a > target[i];
    }
    return true;
}
/** FreeType exists from 1.20.5 onwards; older clients need no font guard. */
function needsFontGuard(mcVersion, javaMajor) {
    if (javaMajor < 21)
        return false;
    return atLeast(mcVersion, [1, 20, 5]);
}
/**
 * Log4Shell was fixed in 2.15.0, but 2.15/2.16 had follow-up RCEs; 2.17.1 is the
 * first version we consider safe. Unknown versions fail closed.
 */
function isVulnerableLog4j(version) {
    return !atLeast(version, [2, 17, 1]);
}
/** `org.apache.logging.log4j:log4j-core:2.8.1` -> `2.8.1`. */
function log4jCoreVersion(libraryName) {
    return /^org\.apache\.logging\.log4j:log4j-core:(.+)$/.exec(libraryName)?.[1] ?? null;
}
//# sourceMappingURL=security.js.map