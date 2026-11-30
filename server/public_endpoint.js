import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import * as path from "node:path";

const MIME_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".ico": "image/x-icon",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".woff2": "font/woff2"
};

function resolveInside(baseDir, requestPath) {
    let decodedPath;
    try {
        decodedPath = decodeURIComponent(requestPath);
    } catch {
        return null;
    }
    if (decodedPath.includes("\0")) {
        return null;
    }
    const resolved = path.resolve(baseDir, `.${decodedPath}`);
    const relative = path.relative(baseDir, resolved);
    if (relative == ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        return null;
    }
    return resolved;
}

async function findFile(filepath, allowHtmlFallback) {
    try {
        const stats = await fsPromises.stat(filepath);
        if (stats.isFile()) {
            return filepath;
        }
    } catch (error) {
        if (error.code != "ENOENT" && error.code != "ENOTDIR") {
            throw error;
        }
    }
    if (!allowHtmlFallback) {
        return null;
    }
    const htmlPath = `${filepath.replace(/\/$/, "")}.html`;
    try {
        const stats = await fsPromises.stat(htmlPath);
        return stats.isFile() ? htmlPath : null;
    } catch (error) {
        if (error.code == "ENOENT" || error.code == "ENOTDIR") {
            return null;
        }
        throw error;
    }
}

function streamFile(filepath, res) {
    const extension = path.extname(filepath).toLowerCase();
    const contentType = MIME_TYPES[extension];
    const headers = {
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": extension == ".html" ? "no-cache" : "public, max-age=300"
    };
    if (contentType) {
        headers["Content-Type"] = contentType;
    }
    res.writeHead(200, headers);
    const stream = fs.createReadStream(filepath);
    stream.on("error", error => {
        console.error("Failed to stream static file", error);
        if (!res.headersSent) {
            res.writeHead(500);
            res.end("Internal server error.");
        } else {
            res.destroy(error);
        }
    });
    stream.pipe(res);
}

export default async function public_endpoint(parsed, req, res) {
    const baseDir = process.cwd();
    const { pathname } = parsed;
    if (pathname == "/") {
        const defaultPage = {
            "registration": "account",
            "in-game": "game",
            "post-game": "list"
        };
        res.writeHead(302, "Found", { Location: `/${defaultPage[db.status]}.html` });
        return res.end();
    }
    if (pathname == "/log") {
        const logFilePath = path.join(baseDir, "log.txt");
        try {
            const stats = await fsPromises.stat(logFilePath);
            if (!stats.isFile()) {
                res.writeHead(404);
                return res.end("File not found.");
            }
        } catch (error) {
            if (error.code == "ENOENT") {
                res.writeHead(404);
                return res.end("File not found.");
            }
            throw error;
        }
        res.writeHead(200, {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-cache"
        });
        const stream = fs.createReadStream(logFilePath);
        stream.on("error", error => {
            console.error("Failed to stream game log", error);
            if (res.headersSent) {
                res.destroy(error);
            }
        });
        return stream.pipe(res);
    }

    const isLibraryRequest = pathname == "/lib" || pathname.startsWith("/lib/");
    const basePath = path.resolve(baseDir, isLibraryRequest ? "lib" : "public");
    const requestPath = isLibraryRequest ? pathname.slice(4) || "/" : pathname;
    const filepath = resolveInside(basePath, requestPath);
    if (!filepath) {
        res.writeHead(400);
        return res.end("Invalid file path.");
    }

    try {
        const foundFile = await findFile(filepath, true);
        if (!foundFile) {
            res.writeHead(404);
            return res.end(`<h1 style="color:red">Error 404</h1><p style="color:darkred">File not found.</p>`);
        }
        return streamFile(foundFile, res);
    } catch (error) {
        console.error("Failed to locate static file", error);
        res.writeHead(500);
        return res.end("Internal server error.");
    }
}
