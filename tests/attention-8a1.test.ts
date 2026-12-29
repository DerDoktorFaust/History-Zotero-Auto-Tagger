import assert from "node:assert/strict";
import { test } from "node:test";
import { processingPresentation } from "../src/classification/presentation.ts";
import {
  attentionReason,
  outcome,
  overview,
  summaryState,
  resultMatches,
} from "../src/manager/model.ts";
import { historySummary } from "../src/history/records.ts";
import { performanceSummary } from "../src/statistics/model.ts";
import { readinessBatch } from "./fixtures/readiness.ts";
import { proposal } from "./fixtures/batch.ts";
function row(missing = 1) {
  const b = readinessBatch("attention", 1),
    e = b.entries[0]!;
  e.proposal = proposal();
  e.status = "Incomplete";
  e.proposal.result.dimensions = Array.from({ length: 11 }, (_, i) => ({
    id: `dimension${i}`,
    evaluated: i >= missing,
    valid: i >= missing,
    status: i < missing ? "unresolved" : "none",
    selectedTermIds: [],
    rationale: "",
    evidence: [],
    issues: [],
    queries: [],
  })) as typeof e.proposal.result.dimensions;
  return { b, e };
}
test("8A.1 isolated dimension gaps and uncertain/rejected/withheld candidates are informational successful processing", () => {
  const { b, e } = row();
  e.proposal!.warnings = [
    "One candidate rejected; one tag withheld; uncertain chronology",
  ];
  const before = JSON.stringify(e);
  assert.equal(attentionReason(e), undefined);
  assert.equal(outcome(e), "successful");
  assert.equal(
    processingPresentation(e).status,
    "Completed with informational notices",
  );
  assert.equal(overview(b).successful, 1);
  assert.equal(overview(b).attention, 0);
  assert.equal(overview(b).notices, 1);
  assert.ok(resultMatches(e, "successful", ""));
  assert.ok(!resultMatches(e, "attention", ""));
  assert.equal(JSON.stringify(e), before);
  b.finished = true;
  b.queue!.state = "completed_with_failures";
  assert.equal(summaryState(historySummary(b)), "completed");
});
test("8A.1 substantial dimension loss and infrastructure failure expose concrete reasons", () => {
  const { b, e } = row(6);
  assert.match(attentionReason(e)!, /6 of 11/);
  assert.equal(outcome(e), "partial");
  assert.equal(overview(b).successful, 0);
  assert.equal(
    historySummary(b).entries[0]!.presentation!.attentionReason,
    attentionReason(e),
  );
  e.infrastructureFailure = true;
  e.error = "Server offline; intervention required";
  assert.equal(attentionReason(e), e.error);
});
test("8A.1 material missing judgments differ from uncertain or withheld judgments", () => {
  const { e } = row(0);
  e.proposal!.adjudication = {
    coverage: {
      admitted: 100,
      adjudicated: 99,
      withheldPositive: 40,
      uncertain: 40,
      complete: false,
      decisionCoverageComplete: false,
    },
  } as never;
  assert.equal(attentionReason(e), undefined);
  e.proposal!.adjudication!.coverage.adjudicated = 40;
  assert.match(attentionReason(e)!, /60 of 100/);
  assert.doesNotMatch(attentionReason(e)!, /resource|budget|request limits/iu);
  e.proposal!.adjudication!.coverage.admitted = 1;
  e.proposal!.adjudication!.coverage.adjudicated = 0;
  assert.match(attentionReason(e)!, /1 of 1/);
});
test("8A.1 extraction failures, failed results and unknown legacy incompleteness remain visible", () => {
  const { e } = row(0);
  e.proposal!.attachments = [{ status: "failed" }] as never;
  assert.match(attentionReason(e)!, /metadata-only/);
  e.status = "Failed";
  e.error = "Unrecoverable response";
  assert.equal(attentionReason(e), e.error);
  delete e.proposal;
  e.status = "Incomplete";
  assert.ok(attentionReason(e));
});
test("8A.1 clean completion differs from informational completion and statistics retain reasons", () => {
  const { e } = row(0);
  e.status = "Completed";
  assert.equal(processingPresentation(e).status, "Successful classification");
  e.status = "Completed with unresolved issues";
  assert.equal(
    processingPresentation(e).status,
    "Completed with informational notices",
  );
  const stats = performanceSummary([
    {
      jobID: "j",
      timestamp: "",
      publication: "1:p",
      model: "m",
      connection: "c",
      outcome: "successful",
      attention: false,
    },
    {
      jobID: "j",
      timestamp: "",
      publication: "1:q",
      model: "m",
      connection: "c",
      outcome: "failed",
      attention: true,
      attentionReason: "Persistence failure",
    },
  ]);
  assert.equal(stats.outcomes.successful, 1);
  assert.deepEqual(stats.attentionReasons, ["Persistence failure"]);
});
