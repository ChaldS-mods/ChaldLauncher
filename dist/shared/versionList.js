"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isOldMcVersion = isOldMcVersion;
exports.filterVersions = filterVersions;
/** Pre-1.7 versions are still ordinary Minecraft releases. */
function isOldMcVersion(version) {
    return version.type === 'old_beta' || version.type === 'old_alpha';
}
/** One filter for the Versions page, the create wizard and the change-version dialog. */
function filterVersions(versions, options = {}) {
    const { filter, showSnapshots = false, showOld = true, query = '', pinned = [] } = options;
    const q = query.trim().toLowerCase();
    const pins = new Set(pinned);
    return versions.filter((version) => {
        if (filter) {
            if (filter === 'release' && version.type !== 'release')
                return false;
            if (filter === 'snapshot' && version.type !== 'snapshot')
                return false;
            if (filter === 'old' && !isOldMcVersion(version))
                return false;
        }
        else if (version.type !== 'release' &&
            !pins.has(version.id) &&
            !(showOld && isOldMcVersion(version)) &&
            !(showSnapshots && version.type === 'snapshot')) {
            return false;
        }
        return !q || version.id.toLowerCase().includes(q);
    });
}
//# sourceMappingURL=versionList.js.map