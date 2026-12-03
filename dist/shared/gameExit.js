"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.classifyGameExit = classifyGameExit;
/**
 * @param expectedStop true if stop was requested by the launcher's Stop button
 * @param code process exit code (null means terminated by a signal)
 * @param sig signal name (null for a normal exit)
 */
function classifyGameExit(expectedStop, code, sig) {
    const manual = !expectedStop && code === 0 && sig === null;
    const crashed = expectedStop ? false : (code !== null && code !== 0) || sig !== null;
    return { crashed, manual };
}
//# sourceMappingURL=gameExit.js.map