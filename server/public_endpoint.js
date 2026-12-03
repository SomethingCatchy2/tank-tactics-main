import * as fs from "node:fs";
import * as path from "node:path";

const MIME_TYPES = new Map([
    [".html", "text/html; charset=utf-8"],
    [".css", "text/css; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".svg", "image/svg+xml"],
    [".png", "image/png"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".ico", "image/x-icon"]
]);

function isWithinDirectory(directory, filename) {
    return filename === directory || filename.startsWith(`${directory}${path.sep}`);
}

function sendNotFound(res) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found.");
}

export default function publicEndpoint(parsed, req, res) {
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { Allow: "GET, HEAD" });
        res.end();
        return;
    }

    let pathname;
    try {
        pathname = decodeURIComponent(parsed.pathname || "/");
    } catch {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Invalid request path.");
        return;
    }
    if (pathname.includes("\0")) {
        sendNotFound(res);
        return;
    }

    if (pathname === "/") {
        const defaultPage = {
            registration: "account",
            "in-game": "game",
            "post-game": "list"
        };
        res.writeHead(302, { Location: `/${defaultPage[db.status] || "account"}.html` });
        res.end();
        return;
    }

    const isLibrary = pathname === "/lib" || pathname.startsWith("/lib/");
    const rootDirectory = path.resolve(process.cwd(), isLibrary ? "lib" : "public");
    const relativePath = isLibrary ? pathname.slice(4) : pathname;
    let filePath = path.resolve(rootDirectory, `.${relativePath}`);
    if (!isWithinDirectory(rootDirectory, filePath)) {
        sendNotFound(res);
        return;
    }

    if (!fs.existsSync(filePath)) {
        if (filePath.endsWith(path.sep)) {
            filePath = filePath.slice(0, -1);
        }
        filePath += ".html";
    }
    if (!fs.existsSync(filePath)) {
        sendNotFound(res);
        return;
    }

    try {
        filePath = fs.realpathSync(filePath);
    } catch {
        sendNotFound(res);
        return;
    }
    if (!isWithinDirectory(rootDirectory, filePath) || !fs.statSync(filePath).isFile()) {
        sendNotFound(res);
        return;
    }

    res.writeHead(200, {
        "Content-Type": MIME_TYPES.get(path.extname(filePath).toLowerCase()) || "application/octet-stream",
        "Content-Length": fs.statSync(filePath).size,
        "Cache-Control": "no-cache"
    });
    if (req.method === "HEAD") {
        res.end();
        return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on("error", () => {
        if (!res.headersSent) {
            sendNotFound(res);
        } else {
            res.destroy();
        }
    });
    stream.pipe(res);
}
