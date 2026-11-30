import test from "node:test";
import assert from "node:assert/strict";
import publicEndpoint from "./public_endpoint.js";

test("static file endpoint rejects traversal paths, including encoded traversal", async () => {
    for (const pathname of ["/../package.json", "/%2e%2e/package.json"]) {
        const response = {
            status: null,
            writeHead(status) {
                this.status = status;
            },
            end() {}
        };

        await publicEndpoint({ pathname }, {}, response);
        assert.equal(response.status, 400);
    }
});
