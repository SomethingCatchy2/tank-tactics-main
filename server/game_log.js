import { appendFile } from "node:fs/promises";

let logQueue = Promise.resolve();

export function appendGameLog(line) {
    const nextWrite = logQueue
        .catch(error => {
            console.error("Previous game log write failed; continuing with the next entry", error);
        })
        .then(() => appendFile("log.txt", line));
    logQueue = nextWrite;
    return nextWrite;
}
