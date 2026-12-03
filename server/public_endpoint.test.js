import test from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import publicEndpoint from "./public_endpoint.js";

function request(pathname, method = "GET") {
    const response = new Writable({
        write(chunk, encoding, callback) {
            this.body = (this.body || "") + chunk.toString();
            callback();
        }
    });
    Object.assign(response, {
        status: null,
        headers: {},
        body: null,
        writeHead(status, headers = {}) {
            this.status = status;
            Object.assign(this.headers, headers);
        }
    });
    publicEndpoint({ pathname }, { method }, response);
    return response;
}

test("private files and removed console/log routes are not served", () => {
    assert.equal(request("/log").status, 404);
    assert.equal(request("/console").status, 404);
    assert.equal(request("/%2e%2e/db.json").status, 404);
    assert.equal(request("/%2e%2e/.env").status, 404);
});

test("static serving permits normal pages and rejects other methods", () => {
    const page = request("/account.html");
    assert.equal(page.status, 200);
    assert.equal(page.headers["Content-Type"], "text/html; charset=utf-8");
    assert.equal(page.headers["Cache-Control"], "no-cache");
    assert.equal(request("/account.html", "POST").status, 405);
});
