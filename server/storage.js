import * as fs from "node:fs/promises";
import * as path from "node:path";

let tempFileSequence = 0;

export async function writeFileAtomically(filePath, contents) {
    const absolutePath = path.resolve(filePath);
    const tempPath = `${absolutePath}.${process.pid}.${++tempFileSequence}.tmp`;

    try {
        await fs.writeFile(tempPath, contents, { mode: 0o600 });
        await fs.rename(tempPath, absolutePath);
    } catch (error) {
        try {
            await fs.unlink(tempPath);
        } catch (cleanupError) {
            if (cleanupError.code != "ENOENT") {
                console.error("Failed to remove temporary database file", cleanupError);
            }
        }
        throw error;
    }
}
