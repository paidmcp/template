import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { FakeFacilitator, TestServer } from "./harness.js";

const facilitator = new FakeFacilitator();
before(() => facilitator.start());
after(() => facilitator.stop());

test("a port already in use stops the server with the reason", async () => {
  const busyPort = new URL(facilitator.url).port;
  const server = new TestServer(facilitator.url, { PORT: busyPort });
  try {
    await assert.rejects(server.start(), (error: Error) => {
      assert.match(error.message, /server exited early/);
      assert.match(
        error.message,
        new RegExp(`Could not listen on port ${busyPort}`),
      );
      assert.doesNotMatch(error.message, /running on/);
      return true;
    });
  } finally {
    await server.stop();
  }
});
