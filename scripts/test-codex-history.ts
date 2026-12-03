import { mock } from "node:test";
import { CodexBridge, ThreadResumeError } from "../server/codexBridge";
import type { CodexProfile, JsonRpcMessage } from "../server/types";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const profile: CodexProfile = {
  id: "test-profile",
  name: "Test",
  mode: "local",
  sshTarget: "",
  projectPath: "/tmp",
  codexBin: "codex",
  approvalPolicy: "never",
  sandboxMode: "danger-full-access",
  createdAt: "2026-08-03T00:00:00.000Z",
  updatedAt: "2026-08-03T00:00:00.000Z"
};

type TestBridge = {
  rpcStream?: unknown;
  handleLine: (line: string) => void;
};

type RecordedRequest = {
  id: number | string;
  method: string;
  params: Record<string, unknown>;
};

function bridgeWithResponses(
  respond: (request: RecordedRequest) => { result?: unknown; error?: { code: number; message: string } } | undefined,
  initialProfile = profile
) {
  const bridge = new CodexBridge(initialProfile);
  const testBridge = bridge as unknown as TestBridge;
  const requests: RecordedRequest[] = [];
  const stream = {
    destroyed: false,
    writable: true,
    write(line: string) {
      const request = JSON.parse(line) as RecordedRequest;
      requests.push(request);
      const response = respond(request);
      if (!response) return true; // simulate a response still in transit
      queueMicrotask(() => {
        testBridge.handleLine(JSON.stringify({ id: request.id, ...response } satisfies JsonRpcMessage));
      });
      return true;
    },
    end() {
      this.destroyed = true;
      this.writable = false;
    }
  };
  testBridge.rpcStream = stream;
  return { bridge, requests };
}

async function testPaginatedHistory() {
  const { bridge, requests } = bridgeWithResponses((request) => {
    if (request.method === "thread/read") {
      return { result: { thread: { id: "thread-1", preview: "History", turns: [] } } };
    }
    if (request.method === "thread/turns/list") {
      if (request.params.cursor === "older-turns") {
        return { result: { data: [{ id: "turn-0", items: [{ type: "agentMessage", id: "oldest", text: "Earlier" }] }], nextCursor: null } };
      }
      return {
        result: {
          data: [
            {
              id: "turn-2",
              status: "completed",
              itemsView: "summary",
              items: [{ type: "agentMessage", id: "item-3", text: "Next" }]
            },
            {
              id: "turn-1",
              status: "completed",
              itemsView: "summary",
              items: [
                { type: "userMessage", id: "item-1", content: [] },
                { type: "agentMessage", id: "item-2", text: "Done" }
              ]
            }
          ],
          nextCursor: "older-turns"
        }
      };
    }
    throw new Error(`Unexpected method: ${request.method}`);
  });

  const result = await bridge.readThread("thread-1") as {
    nextCursor: string;
    thread: { turns: Array<{ id: string; items: Array<{ id: string }>; itemsView: string }> };
  };

  assert(result.thread.turns.length === 2, "turn pagination did not preserve every turn");
  assert(result.thread.turns[0].items.map((item) => item.id).join(",") === "item-1,item-2", "turn pagination lost item order or data");
  assert(result.thread.turns[1].items[0]?.id === "item-3", "items were assigned to the wrong turn");
  assert(result.thread.turns.every((turn) => turn.itemsView === "summary"), "assembled turns are not marked as summary history");
  assert(
    requests.filter((request) => request.method === "thread/turns/list").every((request) => request.params.itemsView === "summary"),
    "turn pages did not request summary items"
  );
  assert(requests.filter((request) => request.method === "thread/turns/list").length === 1, "history waited for more than one turn page");
  assert(
    requests.find((request) => request.method === "thread/turns/list")?.params.sortDirection === "desc",
    "history did not request the newest turn page first"
  );
  assert(!requests.some((request) => request.method === "thread/items/list"), "unsupported thread/items/list was requested");
  assert(
    requests.filter((request) => request.method === "thread/read").every((request) => request.params.includeTurns === false),
    "paginated history unexpectedly requested a monolithic transcript"
  );
  assert(result.nextCursor === "older-turns", "older turns cursor was discarded");
  const older = await bridge.readThreadTurns("thread-1", result.nextCursor);
  assert(older.turns[0]?.id === "turn-0" && older.nextCursor === null, "older page did not reach the first turn");
  bridge.dispose();
}

async function testSteerContract() {
  const { bridge, requests } = bridgeWithResponses(({ method, params }) => {
    if (method === "thread/resume") return { result: { thread: { id: params.threadId } } };
    if (method === "turn/start") return { result: { turn: { id: "running" } } };
    if (method === "turn/interrupt") return { result: {} };
    if (method === "turn/steer") return { result: { turnId: "running" } };
    throw new Error(method);
  });
  const verbatim = "    subtotal = 2\n    total = subtotal + 3\n";
  await bridge.sendTurn(verbatim, "fixture");
  assert(requests[0].method === "thread/resume" && requests[0].params.excludeTurns === true &&
    requests[1].method === "turn/start", "a historical send must attach without downloading history");
  const expectedInput = JSON.stringify([{ type: "text", text: verbatim, text_elements: [] }]);
  assert(JSON.stringify(requests[1].params.input) === expectedInput, "text-only turn/start changed indentation");
  for (const [thread, turn] of [["other", "running"], ["fixture", "finished"]]) {
    await bridge.steerTurn(thread, turn, "Clarification").then(() => { throw new Error("steer accepted a stale identity"); }, () => undefined);
  }
  await bridge.steerTurn("fixture", "running", verbatim);
  const steers = requests.filter(r => r.method === "turn/steer");
  assert(steers.length === 1 && steers[0].params.expectedTurnId === "running" && steers[0].params.threadId === "fixture", "wrong steer identity");
  assert(JSON.stringify(steers[0].params.input) === expectedInput, "turn/steer changed the submitted text");
  await bridge.resumeThread("other");
  const rpc = bridge as unknown as TestBridge;
  const completed = (threadId: string, turnId?: string) => rpc.handleLine(JSON.stringify({
    method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } }
  }));
  const rejected = async (thread: string, turn: string) => {
    const failed = await bridge.interrupt(thread, turn).then(() => false, () => true);
    assert(failed, "interrupt accepted the wrong or completed turn");
  };
  await rejected("other", "running");
  completed("fixture"); completed("other", "running");
  await bridge.interrupt("fixture", "running");
  completed("fixture", "running"); await rejected("fixture", "running");
  const interrupts = requests.filter(r => r.method === "turn/interrupt");
  assert(interrupts.length === 1 && interrupts[0].params.threadId === "fixture" && interrupts[0].params.turnId === "running",
    "interrupt followed the displayed chat instead of the running turn");
  bridge.dispose();
}

async function testTurnModelSelection() {
  const { bridge, requests } = bridgeWithResponses(({ method, params }) => method === "turn/start"
    ? { result: { turn: { id: "turn" } } }
    : { result: { thread: { id: params.threadId || "new" } } }, { ...profile, model: "fixture-old" });
  await bridge.sendTurn("New", undefined, [], { model: "fixture-medium", effort: "medium" });
  assert(requests.map(r => r.method).join(",") === "thread/start,turn/start" &&
    requests.every(r => r.params.model === "fixture-medium") && requests[1].params.effort === "medium",
    "new chat reused the model from connection time");
  await bridge.sendTurn("History", "restored", [], { model: null });
  assert(requests[2].method === "thread/resume" && requests[2].params.model === null &&
    requests[3].method === "turn/start" && requests[3].params.model === null, "default selection revived the old model");
  await bridge.forkThread("restored", "fixture-fork");
  await bridge.startThread();
  assert(requests[4].params.model === "fixture-fork" && requests[5].params.model === "fixture-old",
    "fork override or legacy profile fallback lost");
  bridge.dispose();
}

async function testResumeCompatibility() {
  let legacyReads = 0;
  const { bridge, requests } = bridgeWithResponses(({ method, params }) => {
    if (method === "thread/resume") {
      if (params.excludeTurns) return { error: { code: -32602, message: "Invalid params: unknown field `excludeTurns`" } };
      legacyReads++;
      return { result: { thread: { id: params.threadId, turns: [{ id: "old" }] } } };
    }
    if (method === "turn/start") return { result: { turn: { id: "new" } } };
    throw new Error(method);
  });
  await bridge.sendTurn("First", "fixture");
  await bridge.sendTurn("Later", "fixture");
  assert(requests.map(r => r.method).join(",") === "thread/resume,thread/resume,turn/start,turn/start",
    "strict legacy server must fall back once without replaying a turn or reattaching the same chat");
  const full = await bridge.resumeThread("other") as { thread: { turns: unknown[] } };
  assert(full.thread.turns.length === 1 && legacyReads === 2, "explicit full resume lost its transcript");
  bridge.dispose();
}

async function testSlowResume() {
  const { bridge, requests } = bridgeWithResponses(() => undefined);
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const failure = bridge.sendTurn("Never sent", "fixture").then(() => null, error => error);
    mock.timers.tick(45_001);
    await Promise.resolve();
    const internals = bridge as unknown as TestBridge & { pending: Map<number | string, unknown> };
    assert(internals.pending.has(requests[0].id), "slow historical attach still uses the old 45s timeout");
    mock.timers.tick(135_000);
    assert(await failure instanceof ThreadResumeError, "pre-start timeout must be identified as not sent");
    internals.handleLine(JSON.stringify({ id: requests[0].id, result: { thread: { id: "fixture" } } }));
    assert(requests.length === 1, "late attach must never start or retry the failed send");
  } finally {
    mock.timers.reset();
    bridge.dispose();
  }
  const uncertain = bridgeWithResponses(({ method }) => method === "thread/resume"
    ? { result: { thread: { id: "ok" } } }
    : { error: { code: -32000, message: "turn/start timed out" } });
  const error = await uncertain.bridge.sendTurn("Uncertain", "ok").then(() => null, e => e);
  assert(error instanceof Error && !(error instanceof ThreadResumeError), "uncertain turn/start was classified as unsent");
  assert(uncertain.requests.length === 2, "uncertain turn/start was retried");
  uncertain.bridge.dispose();
}

async function testUnsupportedPaginationFallback() {
  let readCount = 0;
  const { bridge, requests } = bridgeWithResponses((request) => {
    if (request.method === "thread/read") {
      readCount += 1;
      return readCount === 1
        ? { result: { thread: { id: "thread-legacy", turns: [] } } }
        : { result: { thread: { id: "thread-legacy", turns: [{ id: "turn-legacy", items: [] }] } } };
    }
    if (request.method === "thread/turns/list") {
      return { error: { code: -32601, message: "thread/turns/list is not supported yet" } };
    }
    throw new Error(`Unexpected method: ${request.method}`);
  });

  const result = await bridge.readThread("thread-legacy") as { thread: { turns: unknown[] } };
  const reads = requests.filter((request) => request.method === "thread/read");
  assert(result.thread.turns.length === 1, "legacy history fallback did not return the transcript");
  assert(reads.length === 2, "legacy history fallback did not retry thread/read");
  assert(reads[0].params.includeTurns === false && reads[1].params.includeTurns === true, "legacy fallback used the wrong read mode");
  bridge.dispose();
}

async function testEmptySummaryLoadsFullHistory() {
  let readCount = 0;
  const { bridge, requests } = bridgeWithResponses((request) => {
    if (request.method === "thread/read") {
      readCount += 1;
      return readCount === 1
        ? { result: { thread: { id: "thread-resume", turns: [] } } }
        : {
            result: {
              thread: {
                id: "thread-resume",
                turns: [{
                  id: "turn-restored",
                  status: "completed",
                  items: [{ type: "agentMessage", id: "item-restored", text: "Restored" }]
                }]
              }
            }
          };
    }
    if (request.method === "thread/turns/list") {
      return {
        result: {
          data: [{ id: "turn-empty", status: "completed", itemsView: "summary", items: [] }],
          nextCursor: null
        }
      };
    }
    throw new Error(`Unexpected method: ${request.method}`);
  });

  const result = await bridge.readThread("thread-resume") as {
    thread: { turns: Array<{ items: Array<{ id: string }> }> };
  };
  assert(result.thread.turns[0]?.items[0]?.id === "item-restored", "empty summary did not load full history");
  assert(requests.filter((request) => request.method === "thread/read").length === 2, "empty summary did not trigger a full read");
  assert(requests.filter((request) => request.method === "thread/read")[1]?.params.includeTurns === true, "empty summary fallback omitted turns");
  bridge.dispose();
}

async function testEmptySummaryPageLoadsFullHistory() {
  let readCount = 0;
  const { bridge, requests } = bridgeWithResponses((request) => {
    if (request.method === "thread/read") {
      readCount += 1;
      return readCount === 1
        ? { result: { thread: { id: "thread-empty-page", turns: [] } } }
        : {
            result: {
              thread: {
                id: "thread-empty-page",
                turns: [{
                  id: "turn-restored",
                  status: "completed",
                  items: [{ type: "agentMessage", id: "item-restored", text: "Restored" }]
                }]
              }
            }
          };
    }
    if (request.method === "thread/turns/list") {
      return { result: { data: [], nextCursor: null } };
    }
    throw new Error(`Unexpected method: ${request.method}`);
  });

  const result = await bridge.readThread("thread-empty-page") as {
    thread: { turns: Array<{ items: Array<{ id: string }> }> };
  };
  assert(result.thread.turns[0]?.items[0]?.id === "item-restored", "empty summary page did not load full history");
  assert(requests.filter((request) => request.method === "thread/read").length === 2, "empty summary page did not trigger a full read");
  assert(requests.filter((request) => request.method === "thread/read")[1]?.params.includeTurns === true, "empty summary page fallback omitted turns");
  bridge.dispose();
}

async function testNonDisplayableSummaryLoadsFullHistory() {
  let readCount = 0;
  const { bridge, requests } = bridgeWithResponses((request) => {
    if (request.method === "thread/read") {
      readCount += 1;
      return readCount === 1
        ? { result: { thread: { id: "thread-non-displayable", turns: [] } } }
        : {
            result: {
              thread: {
                id: "thread-non-displayable",
                turns: [{
                  id: "turn-restored",
                  status: "completed",
                  items: [{ type: "agentMessage", id: "item-restored", text: "Restored" }]
                }]
              }
            }
          };
    }
    if (request.method === "thread/turns/list") {
      return {
        result: {
          data: [{
            id: "turn-summary-only",
            status: "completed",
            itemsView: "summary",
            items: [{ type: "reasoning", id: "item-reasoning", summary: [] }]
          }],
          nextCursor: null
        }
      };
    }
    throw new Error(`Unexpected method: ${request.method}`);
  });

  const result = await bridge.readThread("thread-non-displayable") as {
    thread: { turns: Array<{ items: Array<{ id: string }> }> };
  };
  assert(result.thread.turns[0]?.items[0]?.id === "item-restored", "non-displayable summary did not load full history");
  assert(requests.filter((request) => request.method === "thread/read").length === 2, "non-displayable summary did not trigger a full read");
  assert(requests.filter((request) => request.method === "thread/read")[1]?.params.includeTurns === true, "non-displayable summary fallback omitted turns");
  bridge.dispose();
}

async function testUnmaterializedThreadOpensEmpty() {
  const { bridge, requests } = bridgeWithResponses((request) => {
    if (request.method === "thread/read") {
      return { result: { thread: { id: "thread-new", turns: [] } } };
    }
    if (request.method === "thread/turns/list") {
      return {
        error: {
          code: -32602,
          message: "thread thread-new is not materialized yet; thread/turns/list is unavailable before first user message"
        }
      };
    }
    throw new Error(`Unexpected method: ${request.method}`);
  });

  const result = await bridge.readThread("thread-new") as { thread: { turns: unknown[] } };
  assert(Array.isArray(result.thread.turns) && result.thread.turns.length === 0, "unmaterialized thread did not open with empty history");
  assert(requests.filter((request) => request.method === "thread/read").length === 1, "unmaterialized thread triggered an unnecessary extra read");
  assert(!requests.some((request) => request.method === "thread/read" && request.params.includeTurns === true), "unmaterialized thread fell back to the legacy monolithic read");
  bridge.dispose();
}

await testPaginatedHistory();
await testSteerContract();
await testTurnModelSelection();
await testResumeCompatibility();
await testSlowResume();
await testUnsupportedPaginationFallback();
await testEmptySummaryLoadsFullHistory();
await testEmptySummaryPageLoadsFullHistory();
await testNonDisplayableSummaryLoadsFullHistory();
await testUnmaterializedThreadOpensEmpty();

console.log("codex history: ok");
