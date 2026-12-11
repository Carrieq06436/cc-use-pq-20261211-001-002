import { button, el, field, form, input, liabilityLabel, metrics, panel, status, table, minute } from "./ui.js";
import { get, query } from "./api.js";

const actionLabels = {
  observe: "线索登记",
  evidence: "证据补充",
  investigate: "启动调查",
  assess: "调查结论",
  fine: "行政处理",
  cost: "救援核算",
  recommend: "整改要求",
  remedy: "整改进度",
  verify: "整改复查",
  close: "监督闭环",
  collectFine: "登记处罚到账",
  collectRescue: "登记救援到账",
  revokeFine: "撤销行政处理",
  settleFineReceipt: "行政款项最终处理",
  publish: "冻结批次",
};
function liabilityPanel(data) {
  const blocks = [];
  if (data.fine) {
    const fine = data.fine;
    const rows = [
      el("p", {}, "行政处理：" + liabilityLabel(fine, "fine") + " · 核定 " + fine.amount),
    ];
    if (fine.status === "revoked") {
      rows.push(
        panel(
          el("h3", {}, "行政复核撤销决定"),
          el("p", {}, "复核决定编号：" + fine.revocation.reviewReference),
          el("p", {}, "撤销依据：" + fine.revocation.basis),
          el("p", { class: "muted" }, fine.revocation.department + " · " + minute(fine.revocation.minute)),
        ),
        table(
          "行政到账与最终处理",
          ["凭据", "金额", "到账时点", "最终处理"],
          fine.receipts.map((row) => [
            row.reference,
            row.amount,
            minute(row.minute),
            row.settlement
              ? (row.settlement.outcome === "refunded" ? "已退回" : "依规留存") + " · " + row.settlement.note
              : "待核清",
          ]),
        ),
      );
    }
    blocks.push(panel(el("h2", {}, "行政处理"), ...rows));
  }
  if (data.rescue) {
    blocks.push(
      panel(
        el("h2", {}, "救援费用"),
        el("p", {}, liabilityLabel(data.rescue, "rescue") + " · 核定 " + data.rescue.amount),
        table(
          "救援费用到账",
          ["凭据", "金额", "时点"],
          data.rescue.receipts.map((row) => [row.reference, row.amount, minute(row.minute)]),
        ),
      ),
    );
  }
  return blocks;
}

export async function openEvidence(target, id, version, signal) {
  const page = await get("evidence?" + query({ id, version, size: 5 }), {
    signal,
  });
  const list = el("div");
  for (const file of page.items) {
    const reveal = button("展开 " + file.name),
      body = el("div");
    reveal.addEventListener("click", async () => {
      reveal.disabled = true;
      try {
        const content = await get("evidence-body?" + query({ id, version, evidence: file.id }), { signal });
        if (signal.aborted) return;
        body.replaceChildren(el("p", {}, content.body), el("p", { class: "muted" }, content.digest));
        reveal.hidden = true;
      } catch (error) {
        if (!signal.aborted) body.replaceChildren(status(error.message, true));
      } finally {
        reveal.disabled = false;
      }
    });
    list.append(panel(el("h3", {}, file.name + " · " + file.kind), el("p", {}, "来源 " + file.author + " · " + minute(file.created)), reveal, body));
  }
  target.replaceChildren(el("h2", {}, "原始证据 · 第 " + version + " 版"), list);
}
export async function detail(root, signal) {
  const id = new URLSearchParams(location.search).get("id");
  const data = await get("case?" + query({ id }), { signal });
  if (signal.aborted) return;
  const evidence = el("div"),
    show = button("按需查阅证据摘要");
  show.addEventListener("click", async () => {
    show.disabled = true;
    try {
      await openEvidence(evidence, id, data.revision, signal);
      show.hidden = true;
    } catch (error) {
      if (!signal.aborted) evidence.replaceChildren(status(error.message, true));
    } finally {
      show.disabled = false;
    }
  });
  const events = table(
    "案卷状态事件",
    ["版次", "时点", "办理", "阶段", "部门"],
    data.events.map((row) => [row.sequence, minute(row.minute), actionLabels[row.action] ?? row.action, row.stage, row.actor]),
  );
  const assessment = data.assessment ? panel(el("h2", {}, "调查结论"), el("p", {}, data.assessment.summary), el("p", {}, data.assessment.outcome), el("p", { class: "muted" }, "引用证据封印 " + data.assessment.seal)) : null;
  root.replaceChildren(
    el("h1", {}, data.id + " · " + data.status),
    panel(
      el("p", {}, data.source + " · " + data.point),
      metrics([
        ["发现", minute(data.observed)],
        ["登记", minute(data.created)],
        ["证据条数", data.evidenceCount],
        ["证据封印", data.evidenceSeal?.slice(0, 12)],
      ]),
      el("p", {}, data.summary),
    ),
    assessment,
    ...liabilityPanel(data),
    panel(show, evidence),
    events,
  );
}
