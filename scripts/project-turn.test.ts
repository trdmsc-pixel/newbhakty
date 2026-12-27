import test from "node:test";
import assert from "node:assert/strict";
import { projectDates, projectTurn } from "../src/studio-os/lib/projectTurn.ts";

const live = { status: "active", health: "on_track", closed_at: undefined } as const;
const stage = (status: string) => ({ status }) as any;

test("a project sits with whoever has to act next", () => {
  assert.equal(projectTurn(live, [stage("approved"), stage("in_work")], 0), "making");
  assert.equal(projectTurn(live, [stage("waiting_on_client")], 0), "client");
  assert.equal(projectTurn(live, [stage("waiting_on_client")], 2), "you", "new feedback comes first");
  assert.equal(projectTurn(live, [stage("revising")], 0), "you");
  assert.equal(projectTurn({ ...live, health: "late" }, [], 0), "you");
  assert.equal(projectTurn({ ...live, status: "quoted" }, [], 0), "leads");
  assert.equal(projectTurn({ ...live, status: "paid" }, [stage("revising")], 0), "delivered");
  assert.equal(projectTurn({ ...live, status: "lost" }, [], 3), "lost");
});

test("dates start with the first real work and end with the firmest promise", () => {
  const d = projectDates({ promised_date: "2027-02-01", forecast_date: "2027-01-20" } as any, [{ started_at: "2026-12-10T10:00:00Z" }, { started_at: "2026-12-02T10:00:00Z" }] as any);
  assert.deepEqual(d, { from: "2026-12-02", to: "2027-02-01" });
});
