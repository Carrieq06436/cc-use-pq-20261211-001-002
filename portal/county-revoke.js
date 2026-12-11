import { el, field, form, input, panel, table, minute, status } from "./ui.js";

const settlementText = { refunded: "已退回", retained: "依规留存" };

function receiptTable(record) {
  return table(
    "行政处理到账（撤销后只读）",
    ["凭据", "金额", "到账时点", "最终处理"],
    record.fine.receipts.map((row) => [
      row.reference,
      row.amount,
      minute(row.minute),
      row.settlement ? settlementText[row.settlement.outcome] + " · " + row.settlement.note : "待核清",
    ]),
  );
}
function settleForms(record, revision, now, send) {
  return record.fine.receipts
    .filter((row) => !row.settlement)
    .map((row) =>
      form(
        [
          field("到账凭据", el("input", { value: row.reference, readonly: true, "aria-readonly": "true" })),
          field(
            "最终处理方式",
            (() => {
              const select = document.createElement("select");
              select.name = "outcome";
              for (const [value, label] of [
                ["refunded", "退回已收行政款项"],
                ["retained", "依规留存并移交"],
              ]) {
                const option = document.createElement("option");
                option.value = value;
                option.textContent = label;
                select.append(option);
              }
              return select;
            })(),
          ),
          field("处理说明", input("note", "记录退款或留存的合成回执说明", { required: true, maxlength: 200 })),
        ],
        "核清 " + row.reference,
        (values) =>
          send({
            action: "settleFineReceipt",
            actor: "county",
            revision,
            minute: now,
            id: record.id,
            reference: row.reference,
            outcome: values.outcome,
            note: values.note,
          }),
      ),
    );
}
function revokeForm(record, revision, now, send) {
  return form(
    [
      field("行政复核决定编号", input("reviewReference", "REV-合成-001", { required: true, maxlength: 80 })),
      field("撤销依据", el("textarea", { name: "basis", required: true, maxlength: 500 }, "行政复核决定撤销原行政处理，调查结论与救援费用核定继续有效")),
    ],
    "撤销行政处理",
    (values) =>
      send({
        action: "revokeFine",
        actor: "county",
        revision,
        minute: now,
        id: record.id,
        reviewReference: values.reviewReference,
        basis: values.basis,
      }),
  );
}
export async function finePanel(target, record, revision, now, send) {
  const fine = record.fine;
  const received = fine.receipts.reduce((sum, row) => sum + row.amount, 0);
  const blocks = [
    el(
      "p",
      {},
      fine.status === "revoked"
        ? "行政处理已退出追偿 · 原核定金额 " +
            fine.amount +
            " · 已到账 " +
            received +
            " · 复核决定 " +
            fine.revocation.reviewReference +
            "（" +
            minute(fine.revocation.minute) +
            "）"
        : "行政处理仍有效 · 核定金额 " + fine.amount + " · 已到账 " + received,
    ),
  ];
  if (fine.status === "revoked") {
    blocks.push(
      panel(el("h4", {}, "撤销依据"), el("p", {}, fine.revocation.basis), el("p", { class: "muted" }, fine.revocation.department + " · " + minute(fine.revocation.minute))),
      receiptTable(record),
      ...settleForms(record, revision, now, send),
      status("行政回款入口已关闭，救援费用仍由救援核算岗按同一案号独立登记。"),
    );
  } else {
    blocks.push(revokeForm(record, revision, now, send), status("撤销后调查结论与两项责任分岗约定保持不变，已到账款项须逐笔核清最终处理。"));
  }
  target.replaceChildren(panel(el("h3", {}, "行政处理 · " + record.id), ...blocks));
}
