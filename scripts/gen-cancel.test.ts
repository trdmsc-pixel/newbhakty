import test from "node:test";
import assert from "node:assert/strict";
import { canResume, cancelled, cancelTool, SEND_LIMIT_MS, sendCutOff, stopAtEngine } from "../server/phase9/genCancel.js";
import { acceptGen } from "../src/studio-os/prompts/genProgress.js";

const at = "2026-01-01T10:00:00.000Z", T = Date.parse(at);
const base = { server: "Engine", status: "queued", job_ids: ["7"], tool: "make", updated_at: at, started_at: at };

test("a send without a job number is given up only after its time", () => {
  const g = { status: "submitting", job_ids: [], updated_at: at };
  assert.equal(sendCutOff(g, T + SEND_LIMIT_MS - 1000), false);
  assert.equal(sendCutOff(g, T + SEND_LIMIT_MS + 1000), true);
  assert.equal(sendCutOff({ ...g, job_ids: ["7"] }, T + 9e9), false);
  assert.equal(sendCutOff({ ...g, status: "queued" }, T + 9e9), false);
});

test("a run is called stopped only when the engine said so", async () => {
  const asked: any[] = [], call = (answer: any) => async (tool: string, args: any) => { asked.push([tool, args]); if (answer instanceof Error) throw answer; return answer; };
  const fuser = { ...base, server: "Fuser", tool: "run_start", canvas_id: "c" };
  assert.equal((await stopAtEngine(fuser, call({}))).stopped, true);
  assert.deepEqual([asked[0][0], asked[0][1].runId], ["run_cancel", "7"]);
  assert.equal((await stopAtEngine({ ...fuser, status: "processing" }, call({}))).stopped, false);
  assert.equal((await stopAtEngine(fuser, call({ isError: true }))).stopped, false);
  assert.equal((await stopAtEngine(fuser, call(new Error("down")))).stopped, false);
  assert.equal((await stopAtEngine(base, call({ tools: [{ name: "make" }] }))).stopped, false);
  const n = asked.length;
  assert.equal((await stopAtEngine({ ...base, job_ids: [] }, call({}))).stopped, false);
  assert.equal(asked.length, n, "nothing to ask about");
});

test("only a plain cancel tool that needs one number is used", () => {
  const t = (name: string, required: string[]) => ({ name, inputSchema: { required } });
  assert.deepEqual(cancelTool([t("edit_cancel", ["id"]), t("cancel_job", ["job_id"])]), { name: "cancel_job", key: "job_id" });
  assert.equal(cancelTool([t("cancel_trial_auto_renewal", []), t("cancel_job", ["job_id", "reason"]), t("cancel_subscription", ["id"])]), null);
});

test("a cancelled run keeps its number and can be brought back when it was not stopped", () => {
  const c = cancelled(base, { stopped: false, note: "n" }, "2026-01-01T10:05:00.000Z");
  assert.deepEqual([c.status, c.job_ids, canResume(c)], ["cancelled", ["7"], true]);
  assert.equal(canResume(cancelled(base, { stopped: true, note: "n" })), false);
  assert.equal(canResume(cancelled({ ...base, job_ids: [] }, { stopped: false, note: "n" })), false);
  assert.equal(acceptGen(c as any, { ...base } as any), false, "an old answer does not undo it");
  assert.equal(acceptGen(c as any, { ...base, updated_at: "2026-01-01T10:06:00.000Z" } as any), true);
});
