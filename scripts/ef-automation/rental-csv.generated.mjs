// web/src/admin/domain-logic/components/energyOps/rentalFormFields.ts
var rentalLabels = { companyName: "1. \u516C\u53F8\u540D\u7A31\uFF08\u8CA0\u8CAC\u4ED8\u6B3E\u516C\u53F8\uFF09", contractOption: "2. \u8CBB\u7528\u7A2E\u985E", summary: "3. \u7533\u8ACB\u6458\u8981", expenseDescription: "4. \u8CBB\u7528\u8AAA\u660E\uFF08\u516C\u5F0F\u8207\u4ED8\u6B3E\u65E5\u671F\u9650\u5236\uFF09", payee: "5. \u4ED8\u6B3E\u5C0D\u8C61\uFF08\u5EE0\u5546\uFF09", amount: "6. \u7E3D\u91D1\u984D", currency: "\u5E63\u5225", subtotal: "\u5C0F\u8A08", paymentMethod: "7. \u4ED8\u6B3E\u65B9\u5F0F", paymentDate: "8. \u8ACB\u5B89\u6392\u65BC\u6307\u5B9A\u6642\u9593\u4ED8\u6B3E", voucherStatus: "9. \u6191\u8B49\u55AE\u64DA", companyCode: "\u516C\u53F8\u4EE3\u78BC", department: "\u7533\u8ACB\u90E8\u9580", applicant: "\u7533\u8ACB\u4EBA", applicationDate: "\u7533\u8ACB\u65E5\u671F", paymentDeadline: "\u5408\u7D04\u7E73\u8CBB\u671F\u9650" };

// web/src/admin/domain-logic/components/energyOps/rentPreviewFields.ts
function rentCalculationDescription(r) {
  if (r.calculationType === "notApplicable" && r.rentRequired === false) return "\u696D\u4E3B\u81EA\u5EFA\u6848\uFF0C\u4E0D\u9700\u4ED8\u79DF\u91D1\uFF1B\u4E0D\u5F71\u97FF\u96FB\u8CBB\u6D41\u7A0B";
  const basis = r.calculationType === "fixed" ? "\u4E0D\u9069\u7528\uFF08\u56FA\u5B9A\u79DF\u91D1\uFF09" : r.calculationType === "areaRate" ? "\u4E0D\u9069\u7528\uFF08\u9762\u7A4D\u8A08\u50F9\uFF09" : r.basis === "gross" ? "\u542B\u7A05\u552E\u96FB\u6536\u5165" : r.basis === "untaxed" ? "\u672A\u7A05\u552E\u96FB\u6536\u5165" : "\u6536\u5165\u57FA\u5E95\u5F85\u78BA\u8A8D";
  const formula = r.formulaSummary || (r.calculationType === "annualReference" ? `\u552E\u96FB\u6536\u5165 \xD7 ${r.percent ?? "\u5F85\u78BA\u8A8D"}%\uFF1D\u53C3\u8003\u5E74\u79DF\u91D1 ${r.referenceRent ?? "\u5F85\u78BA\u8A8D"} \u5143\uFF1B\u5DEE\u8DDD\u672A\u9054 ${r.tolerancePercent ?? "\u5F85\u78BA\u8A8D"}% \u7DAD\u6301\u5951\u7D04\u5E74\u79DF\u91D1 ${r.annualRent ?? "\u5F85\u78BA\u8A8D"} \u5143\uFF1B\u9054\u9580\u6ABB\u6642\u53E6\u6838\u5C0D\u7D1A\u8DDD\uFF0C\u672C\u9810\u89BD\u4E0D\u63A8\u5B9A\u3002` : `\u6BD4\u4F8B ${r.percent ?? "\u5F85\u78BA\u8A8D"}${r.percent == null ? "" : "%"}`);
  const unit = r.minimumUnit === "month" ? "\u6BCF\u6708" : r.minimumUnit === "year" ? "\u6BCF\u5E74" : r.minimumUnit === "cycle" ? "\u6BCF\u671F" : "\u671F\u9593\u5F85\u78BA\u8A8D";
  const floor = r.calculationType === "percentageFloor" ? `\uFF1B\u6700\u4F4E\u984D ${r.minimumRent ?? "\u5F85\u78BA\u8A8D"} \u5143\uFF0F${unit}\uFF08${r.minimumBasis === "gross" ? "\u542B\u7A05" : r.minimumBasis === "untaxed" ? "\u672A\u7A05" : "\u7A05\u57FA\u5F85\u78BA\u8A8D"}\uFF09` : "";
  const tax = r.amountTaxBasis?.startsWith("\u539F\u8868\u7A05\u52D9\u6B04N/A") ? "\u6309\u539F\u8868\u7533\u8ACB\u91D1\u984D\uFF1B\u7A05\u984D\u62C6\u5206\u672A\u63D0\u4F9B" : r.taxMode === "included" && r.taxPercent == null ? "\u7533\u8ACB\u7E3D\u984D\u542B\u7A05\uFF1B\u7A05\u984D\u62C6\u5206\u672A\u63D0\u4F9B" : `${r.taxMode === "included" ? "\u5167\u542B" : "\u5916\u52A0"}\u7A05\u7387 ${r.taxPercent ?? "\u5F85\u78BA\u8A8D"}${r.taxPercent == null ? "" : "%"}`;
  const rounding = r.rounding?.startsWith("monthly") ? "\u9010\u96FB\u865F\u6309\u6708\u56DB\u6368\u4E94\u5165\u81F3\u5143" : r.rounding === "perReceipt" ? "\u5404\u7B46\u79DF\u91D1\u56DB\u6368\u4E94\u5165\u5F8C\u52A0\u7E3D" : r.rounding === "total" ? "\u8A08\u7B97\u79DF\u91D1\u7E3D\u984D\u5F8C\u56DB\u6368\u4E94\u5165" : "\u672A\u8A2D\u5B9A\u5951\u7D04\u9032\u4F4D\uFF1B\u7533\u8ACB\u984D\u63A1\u7CFB\u7D71\u5C0F\u65782\u4F4D\u56DB\u6368\u4E94\u5165\uFF0C\u539F\u59CB\u503C\u4FDD\u7559\u4F9B\u6838\u5C0D";
  return `${formula}${floor}\uFF1B${basis}\uFF1B${rounding}\uFF1B${tax}\uFF1B\u5408\u7D04\u7E73\u8CBB\u671F\u9650 ${(r.paymentDeadline || "\u5F85\u78BA\u8A8D").replace(/。+$/, "")}\u3002${r.historicalPayment ? `\u672C\u671F\u4ED8\u6B3E\u65E5\u53D6\u81EA\u539F\u4ED8\u6B3E\u7D00\u9304 ${r.historicalPayment.paymentDate}\uFF1B\u4ED8\u6B3E\u55AE\u865F ${r.historicalPayment.applicationNumber}\uFF0C\u6B77\u53F2\u6838\u5C0D\u4E0D\u91CD\u9001\u3002` : r.mailReceivedDate ? `\u7CFB\u7D71\u9810\u8A2D\u4ED8\u6B3E\u65E5\u4F9D\u539F\u4FE1\u6536\u4EF6\u65E5 ${r.mailReceivedDate} \u52A010\u500B\u65E5\u66C6\u5929\uFF1B\u5BE6\u969B\u5B89\u6392\u4EE5\u6307\u5B9A\u4ED8\u6B3E\u65E5\u6B04\u70BA\u6E96\u3002` : ""}`;
}

// web/src/admin/domain-logic/components/energyOps/rentalCsv.ts
function rentalCsv(r) {
  const a = r.application ?? {};
  const components = r.components?.length ? r.components : [r];
  const description = r.combinedPaymentLine ? rentCalculationDescription(r) : components.map((c) => `${components.length > 1 ? `${c.payee}\uFF1A` : ""}${rentCalculationDescription(c)}`).join("\n");
  const fields = { ...a.fields, amount: r.grossRent ?? null, subtotal: r.grossRent ?? null, payee: r.payee ?? null, currency: "TWD", expenseDescription: description, paymentDeadline: components.map((c) => c.paymentDeadline).filter(Boolean).join("\uFF1B") || null };
  const refs = /* @__PURE__ */ new Map();
  const add = (id, role, name) => {
    if (!Number.isSafeInteger(id) || id < 1) return;
    const old = refs.get(id);
    refs.set(id, { id, originalFilename: old?.originalFilename ?? name ?? null, roles: [.../* @__PURE__ */ new Set([...old?.roles ?? [], role])] });
  };
  for (const f of r.sourceAttachments ?? []) add(f.id, "source", f.originalFilename);
  for (const l of r.lines ?? []) add(l.attachmentId, "source");
  for (const id of r.leaseEvidence?.attachmentIds ?? []) add(id, "lease");
  for (const id of a.voucherAttachmentIds ?? []) add(id, "voucher");
  const rows = Object.entries(rentalLabels).map(([k, label]) => [k, label, fields[k] ?? "", fields[k] == null ? "\u5F85\u78BA\u8A8D" : "\u5DF2\u53D6\u5F97\uFF08\u8349\u7A3F\uFF09", "platform.rentPayment"]);
  const extra = { schemaVersion: 1, applicationType: "payment", applicationKind: "rent", stationId: r.stationId, ruleId: r.ruleId, periodStart: r.periodStart, periodEnd: r.periodEnd, sourceRevision: a.sourceRevision, draftRevision: a.draftRevision, state: a.state, stale: a.stale ?? false, counterpartyName: fields.payee, paymentTerms: "\u8ACB\u5B89\u6392\u65BC\u6307\u5B9A\u6642\u9593\u4ED8\u6B3E", attachments: [...refs.values()], paymentLineItems: (r.combinedPaymentLine ? [r] : components).filter((c) => c.grossRent != null).map((c) => ({ description: (components.length > 1 ? String(c.payee) + "\uFF5C" : "") + (c.application?.fields?.summary || fields.summary || ""), currency: "TWD", amount: String(c.grossRent) })), pending: [...r.issues ?? [], ...r.requirements ?? [], ...a.missingFields ?? []].map((message) => ({ message })), attachmentRequirements: r.agencyProject ? ["\u5168\u6848\u5730\u4E3B\u79DF\u91D1\u8A08\u7B97\u8868", "ERP \u767C\u7968"] : ["\u79DF\u91D1\u8A08\u7B97\u8868", "\u5408\u7D04\u79DF\u91D1\u9801\u9762", "\u4F50\u8B49\u96FB\u8CBB\u55AE", "\u767C\u7968\u6216\u6536\u64DA\uFF08\u4F9D\u6848\u4EF6\uFF09"] };
  for (const [k, v] of Object.entries(extra)) rows.push([k, k === "applicationKind" ? "\u7533\u8ACB\u7528\u9014" : k, typeof v === "object" ? JSON.stringify(v) : v ?? "", "\u8349\u7A3F\uFF0C\u672A\u9001\u51FA", "platform.rentPayment"]);
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return "\uFEFF\u6B04\u4F4D\u9375,\u6B04\u4F4D\u540D\u7A31,\u503C,\u72C0\u614B,\u8CC7\u6599\u4F86\u6E90\r\n" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
export {
  rentalCsv
};
