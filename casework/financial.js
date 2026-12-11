import { assertThat, number, text } from "../intake/guards.js";

export function liability(record, stream) {
  const item = stream === "fine" ? record.fine : record.rescue;
  assertThat(item, "liability", "该追偿项目尚未核定");
  return item;
}
export function outstanding(record, stream) {
  const item = liability(record, stream);
  const received = item.receipts.reduce((sum, row) => sum + row.amount, 0);
  return { assessed: item.amount, received, balance: item.amount - received };
}
export function postReceipt(record, stream, raw, department) {
  const item = liability(record, stream),
    ledger = outstanding(record, stream);
  assertThat(["dual", "remedy", "review", "closed"].includes(record.stage), "stage", "此阶段不能登记追偿到账");
  assertThat(item.status !== "revoked", "revoked", "行政处理已经行政复核撤销，旧页不能继续登记行政回款", 409);
  const amount = number(raw.amount, 1, ledger.balance, "到账金额");
  const reference = text(raw.reference, "到账凭据编号", 70);
  assertThat(!item.receipts.some((row) => row.reference === reference), "receipt", "到账凭据编号重复", 409);
  const receipt = { amount, reference, department, minute: raw.minute };
  item.receipts.push(receipt);
  return receipt;
}
function rowOf(record, kind, stream) {
  const item = record[stream];
  if (!item) return null;
  const received = item.receipts.reduce((sum, entry) => sum + entry.amount, 0);
  return {
    caseId: record.id,
    kind,
    status: item.status,
    assessed: item.amount,
    received,
    balance: item.amount - received,
  };
}
export function totals(records) {
  const rows = records.flatMap((record) => [
    ...(record.fine && record.fine.status !== "revoked" ? [rowOf(record, "fine", "fine")] : []),
    ...(record.rescue ? [rowOf(record, "rescue", "rescue")] : []),
  ]);
  const revokedFines = records
    .filter((record) => record.fine?.status === "revoked")
    .map((record) => {
      const row = rowOf(record, "fine", "fine"),
        settled = record.fine.receipts
          .filter((entry) => entry.settlement)
          .reduce((sum, entry) => sum + entry.amount, 0);
      return {
        ...row,
        settled,
        unsettled: row.received - settled,
      };
    });
  return {
    rows,
    assessed: rows.reduce((sum, row) => sum + row.assessed, 0),
    received: rows.reduce((sum, row) => sum + row.received, 0),
    balance: rows.reduce((sum, row) => sum + row.balance, 0),
    revokedFines,
    revokedAssessed: revokedFines.reduce((sum, row) => sum + row.assessed, 0),
    revokedReceived: revokedFines.reduce((sum, row) => sum + row.received, 0),
    revokedSettled: revokedFines.reduce((sum, row) => sum + row.settled, 0),
    revokedUnsettled: revokedFines.reduce((sum, row) => sum + row.unsettled, 0),
  };
}
