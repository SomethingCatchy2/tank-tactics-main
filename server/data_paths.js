import * as path from "node:path";
import * as fs from "node:fs";

export function getDataDirectory() {
    return path.resolve(process.env.DATA_DIR || process.cwd());
}

export function getDataPath(filename) {
    return path.join(getDataDirectory(), filename);
}

export function appendPrivateLog(contents) {
    const fd = fs.openSync(getDataPath("log.txt"), "a", 0o600);
    try {
        fs.fchmodSync(fd, 0o600);
        fs.writeSync(fd, contents);
    } finally {
        fs.closeSync(fd);
    }
}
