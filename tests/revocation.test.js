import assert from "node:assert/strict";
import test from "node:test";
import { harness } from "./scenario.js";
import { detail, list } from "../casework/projections.js";
import { totals, outstanding } from "../casework/financial.js";
import { integrity, closeReadiness } from "../casework/integrity.js";
import { dashboard, freeze } from "../casework/report.js";
import { reconcile } from "../casework/reconciliation.js";

function dualCase(app, fineAmount = 800, rescueAmount = 9200) {
  const { id } = app.observe();
  app.assess(id);
  app.fine(id, fineAmount);
  app.cost(id, rescueAmount);
  return id;
}

test("行政复核撤销只退出行政项，调查结论与救援费用继续有效", () => {
  const app = harness(),
    id = dualCase(app);
  app.step("collectFine", { actor: "county", id, minute: 492, amount: 300, reference: "F-1" });
  const before = app.state().cases[id];
  app.step("revokeFine", {
    actor: "county",
    id,
    minute: 500,
    reviewReference: "REV-2026-01",
    basis: "行政复核决定撤销原行政处理",
  });
  const record = app.state().cases[id];
  assert.equal(record.fine.status, "revoked");
  assert.equal(record.fine.revocation.reviewReference, "REV-2026-01");
  assert.equal(record.stage, "dual");
  assert.equal(record.assessment.outcome, "substantiated");
  assert.equal(record.rescue.status, before.rescue.status);
  assert.equal(record.rescue.amount, 9200);
  assert.equal(record.fine.receipts.length, 1);
});

test("撤销后旧页不能继续登记行政回款，救援岗仍可按同一案号登记到账", () => {
  const app = harness(),
    id = dualCase(app);
  app.step("collectFine", { actor: "county", id, minute: 492, amount: 300, reference: "F-1" });
  app.step("revokeFine", {
    actor: "county",
    id,
    minute: 500,
    reviewReference: "REV-1",
    basis: "撤销行政处理",
  });
  app.reject(
    "collectFine",
    { actor: "county", id, minute: 501, amount: 10, reference: "F-2" },
    "revoked",
  );
  app.step("collectRescue", {
    actor: "rescue",
    id,
    minute: 502,
    amount: 1200,
    reference: "R-1",
  });
  assert.equal(outstanding(app.state().cases[id], "rescue").received, 1200);
});

test("撤销岗位能力独立，救援岗不能撤销行政处理且不能登记行政到账", () => {
  const app = harness(),
    id = dualCase(app);
  app.reject(
    "revokeFine",
    { actor: "rescue", id, minute: 492, reviewReference: "R", basis: "越权撤销" },
    "role",
  );
  app.reject(
    "settleFineReceipt",
    { actor: "rescue", id, minute: 492, reference: "F-1", outcome: "refunded", note: "越权" },
    "role",
  );
});

test("已入账行政款项逐笔核清最终处理，未核清不能结案", () => {
  const app = harness(),
    id = dualCase(app);
  app.step("collectFine", { actor: "county", id, minute: 492, amount: 300, reference: "F-1" });
  app.step("collectFine", { actor: "county", id, minute: 493, amount: 200, reference: "F-2" });
  app.step("revokeFine", {
    actor: "county",
    id,
    minute: 500,
    reviewReference: "REV-2",
    basis: "撤销行政处理",
  });
  app.reject(
    "settleFineReceipt",
    { actor: "county", id, minute: 501, reference: "F-9", outcome: "refunded", note: "无此凭据" },
    "receipt",
  );
  app.reject(
    "settleFineReceipt",
    { actor: "county", id, minute: 501, reference: "F-1", outcome: "other", note: "方式非法" },
    "outcome",
  );
  app.step("settleFineReceipt", {
    actor: "county",
    id,
    minute: 501,
    reference: "F-1",
    outcome: "refunded",
    note: "原路退回",
  });
  app.reject(
    "settleFineReceipt",
    { actor: "county", id, minute: 502, reference: "F-1", outcome: "refunded", note: "重复核清" },
    "receipt",
  );
  app.recommend(id);
  app.remedy(id, 100);
  app.verify(id, true);
  app.reject("close", { actor: "oversight", id, minute: 510, summary: "结案" }, "revoked");
  assert.equal(closeReadiness(app.state().cases[id]).ready, false);
  app.step("settleFineReceipt", {
    actor: "county",
    id,
    minute: 511,
    reference: "F-2",
    outcome: "retained",
    note: "依规留存",
  });
  assert.equal(closeReadiness(app.state().cases[id]).ready, true);
  app.close(id);
  assert.equal(app.state().cases[id].stage, "closed");
});

test("零金额行政处理撤销后无待核款项，可直接走整改结案", () => {
  const app = harness(),
    id = dualCase(app, 0, 0);
  app.step("revokeFine", {
    actor: "county",
    id,
    minute: 495,
    reviewReference: "REV-0",
    basis: "零额决定撤销",
  });
  app.recommend(id);
  app.remedy(id, 100);
  app.verify(id, true);
  app.close(id);
  assert.equal(app.state().cases[id].stage, "closed");
  assert.equal(integrity(app.state()).failed, 0);
});

test("撤销行政项移出追偿合计，撤销款项单列且金额守恒", () => {
  const app = harness(),
    id = dualCase(app, 800, 9200);
  app.step("collectFine", { actor: "county", id, minute: 492, amount: 500, reference: "F-1" });
  app.step("collectRescue", { actor: "rescue", id, minute: 493, amount: 1000, reference: "R-1" });
  app.step("revokeFine", {
    actor: "county",
    id,
    minute: 500,
    reviewReference: "REV-3",
    basis: "撤销",
  });
  app.step("settleFineReceipt", {
    actor: "county",
    id,
    minute: 501,
    reference: "F-1",
    outcome: "refunded",
    note: "退",
  });
  const money = totals([app.state().cases[id]]);
  assert.deepEqual(money.rows.map((row) => row.kind), ["rescue"]);
  assert.equal(money.assessed, 9200);
  assert.equal(money.received, 1000);
  assert.equal(money.balance, 8200);
  assert.equal(money.revokedAssessed, 800);
  assert.equal(money.revokedReceived, 500);
  assert.equal(money.revokedSettled, 500);
  assert.equal(money.revokedUnsettled, 0);
  const check = integrity(app.state());
  assert.equal(check.failed, 0);
  assert.equal(check.money.assessed, 9200);
  const recon = reconcile(app.state());
  assert.equal(recon.consistent, true);
  const row = recon.accountability[0];
  assert.equal(row.fine.revoked, true);
  assert.equal(row.fine.active, false);
  assert.equal(row.fine.unsettled, 0);
});

test("列表首屏只传可办状态，撤销依据与回款历史全文仅在详情返回", () => {
  const app = harness(),
    id = dualCase(app);
  app.step("collectFine", { actor: "county", id, minute: 492, amount: 300, reference: "F-1" });
  app.step("revokeFine", {
    actor: "county",
    id,
    minute: 500,
    reviewReference: "REV-4",
    basis: "包含完整撤销依据的正文，不应出现在列表首屏",
  });
  const brief = list(app.state()).cases.find((row) => row.id === id);
  assert.equal(brief.fine.status, "revoked");
  assert.equal(brief.fine.receiptCount, 1);
  assert.equal(brief.fine.settledCount, 0);
  assert.equal(Array.isArray(brief.fine.receipts), false);
  assert.equal("basis" in brief.fine, false);
  assert.equal("revocation" in brief.fine, false);
  assert.equal(brief.rescue.receiptCount, 0);
  const full = detail(app.state(), id);
  assert.equal(full.fine.revocation.basis.includes("完整撤销依据"), true);
  assert.equal(full.fine.receipts[0].reference, "F-1");
  assert.equal(full.rescue.receipts.length, 0);
});

test("已发布冻结报告在撤销与款项核清后仍可读且不被改写", () => {
  const app = harness(),
    id = dualCase(app, 500, 1500);
  app.step("collectFine", { actor: "county", id, minute: 492, amount: 120, reference: "FX-1" });
  const frozen = freeze(app.state(), {
    name: "shift-lock-001",
    version: app.state().revision,
  });
  app.step("revokeFine", {
    actor: "county",
    id,
    minute: 500,
    reviewReference: "REV-5",
    basis: "撤销",
  });
  app.step("settleFineReceipt", {
    actor: "county",
    id,
    minute: 501,
    reference: "FX-1",
    outcome: "refunded",
    note: "退回",
  });
  const reread = freeze(app.state(), { name: "shift-lock-001", version: 99 });
  assert.equal(JSON.stringify(reread), JSON.stringify(frozen));
  assert.equal(frozen.records[0].fine.status, "issued");
  assert.equal(frozen.records[0].fine.receipts[0].settlement, null);
});

test("运营概览与监督视图区分退出项和有效项", () => {
  const app = harness(),
    id = dualCase(app, 800, 9200);
  app.step("collectFine", { actor: "county", id, minute: 492, amount: 400, reference: "F-1" });
  app.step("revokeFine", {
    actor: "county",
    id,
    minute: 500,
    reviewReference: "REV-6",
    basis: "撤销",
  });
  const data = dashboard(app.state());
  assert.equal(data.dual.administrative, 0);
  assert.equal(data.dual.rescue, 9200);
  assert.equal(data.dual.revokedFines, 1);
  assert.equal(data.dual.revokedAmount, 800);
  assert.equal(data.dual.revokedUnsettled, 1);
  assert.equal(data.recovery.revokedUnsettled, 400);
});

test("撤销只能发生在双项核定之后，闭环案卷不能再撤销", () => {
  const app = harness(),
    id = dualCase(app);
  app.recommend(id);
  app.remedy(id, 100);
  app.verify(id, true);
  app.close(id);
  app.reject(
    "revokeFine",
    { actor: "county", id, minute: 530, reviewReference: "REV-X", basis: "闭环后撤销" },
    "stage",
  );
  const fresh = harness();
  const other = fresh.observe().id;
  fresh.assess(other);
  fresh.reject(
    "revokeFine",
    { actor: "county", id: other, minute: 492, reviewReference: "REV-Y", basis: "未核定先撤销" },
    "decision",
  );
});
