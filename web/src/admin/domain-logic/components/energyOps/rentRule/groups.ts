/**
 * 卡 20261209-1202：租金規則欄位分三組，以及「當前必填而未填」的計算。
 *
 * 必填規則與 StationRentRules 的 `confirmBlockers`（存為已確認的條件，現有業務規則）同一份：
 * 這裡逐欄標出它在哪一組，群組標頭的「N 項待填」＝該組可見欄位中 required && isEmpty 的數量。
 * - 「空」只看 null／undefined／空白字串；0 與 false 都是合法值（稅率 0、只有台電單＝false）。
 * - 選填欄位（付款條件、憑證提供方式、規則迄日）空白不算缺。
 * - 依租金類型即時決定哪些欄位出現、哪些必填；類型切換後重算。
 */
export type Answers = Record<string, any>;
export type Kind = 'text' | 'number' | 'date' | 'select' | 'bool' | 'attachments';
export interface Ctx {
  /** 合約租金代號容許的計算類型；只有一種時不讓選。 */
  allowedTypes: string[];
  /** 受款人要人填（有歧義或沒有可帶入的值）。 */
  payeeEditable: boolean;
  /** 合約租金代號與合約編號（選取元件標示來源用）。 */
  code?: string;
  contractNo?: string | null;
  /** 租約附件（合約帶入）元件要用的 API 根路徑與案場。 */
  base?: string;
  stationId?: number;
}
export interface FieldDef {
  key: string; label: string; kind: Kind; unit?: string; hint?: string; wide?: boolean;
  options?: Array<[string, string]>;
  /** 這個欄位在目前答案下要不要出現。 */
  shown?: (a: Answers, c: Ctx) => boolean;
  /** 出現時是否必填（存為已確認的條件）。 */
  required: boolean | ((a: Answers) => boolean);
  /** 有值時的格式檢查；回傳一句說明。 */
  check?: (v: any) => string | null;
}
export interface GroupDef { id: 'calc' | 'pay' | 'basis'; title: string; fields: FieldDef[] }

export const PCT_TYPES = ['percentage', 'percentageFloor', 'annualReference', 'generationTariff'];
export const TYPE_LABEL: Record<string, string> = {
  fixed: '固定租金', areaRate: '面積計租', percentage: '售電收入比例', percentageFloor: '收入比例與保底比較', annualReference: '年租金參考比較', generationTariff:'度數 × 躉購費率 × 比例',
};
/** 合約租金代號 → 可選類型（與 RentRuleTask 相同；R-D 使用度數乘費率）。 */
export const TYPES_BY_CODE: Record<string, string[]> = {
  'R-A': ['fixed', 'areaRate'], 'R-B': ['percentage', 'percentageFloor'], 'R-C': ['annualReference'], 'R-D': ['generationTariff'],
};
export const CODE_LABEL: Record<string, string> = { 'R-0': '不付租金', 'R-A': '固定金額', 'R-B': '售電收入比例', 'R-C': '級距', 'R-D': '度數×躉購費率' };
const UNIT: Array<[string, string]> = [['month', '每月'], ['year', '每年'], ['cycle', '每付款週期']];

const isPct = (a: Answers) => PCT_TYPES.includes(a.calculationType);
const type = (...t: string[]) => (a: Answers) => t.includes(a.calculationType);
/** 日期欄：要是 yyyy-mm-dd（年 4 位數）。瀏覽器日期欄的年可以打到 6 位數，打錯不會自己發現。 */
const date = (label: string, extra?: (v: string) => string | null) => (v: any) => {
  const s = String(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) return `${label}的日期格式不對（年要 4 位數）`;
  return extra ? extra(s) : null;
};
const num = (min: number, max: number | null, label: string) => (v: any) => {
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n)) return `${label}請填數字`;
  if (n < min || (max != null && n > max)) return max != null ? `${label}要在 ${min}～${max} 之間` : `${label}不能小於 ${min}`;
  return null;
};

export const GROUPS: GroupDef[] = [
  {
    id: 'calc', title: '計算方式', fields: [
      { key: 'payee', label: '受款對象', kind: 'text', wide: true, required: true, shown: (_a, c) => c.payeeEditable, hint: '合約出租方與土地所有權人不同，請依資產管理核實結果填寫' },
      { key: 'calculationType', label: '租金類型', kind: 'select', wide: true, required: true, shown: (_a, c) => c.allowedTypes.length > 1, options: [] },
      { key: 'fixedAmount', label: '固定租金（元）', kind: 'number', required: true, shown: type('fixed'), check: num(0, null, '金額') },
      { key: 'fixedUnit', label: '金額是每', kind: 'select', required: true, shown: type('fixed'), options: UNIT },
      { key: 'area', label: '面積', kind: 'number', required: true, shown: type('areaRate'), check: num(0, null, '面積') },
      { key: 'areaUnit', label: '面積單位', kind: 'text', required: true, shown: type('areaRate') },
      { key: 'unitRate', label: '每單位面積租金（元）', kind: 'number', required: true, shown: type('areaRate'), check: num(0, null, '單價') },
      { key: 'rateAreaUnit', label: '單價對應面積單位', kind: 'text', required: true, shown: type('areaRate') },
      { key: 'ratePeriod', label: '單價是每', kind: 'select', required: true, shown: type('areaRate'), options: UNIT },
      { key:'feedInTariff',label:'躉購費率（元／度，依合約或原單）',kind:'number',required:false,shown:type('generationTariff'),check:num(0,null,'躉購費率'),hint:'可保存適用費率；未提供時需從單據取得，不能以售電收入替代' },
      { key: 'percent', label: '租金比例（%）', kind: 'number', required: true, shown: isPct, check: num(0, 100, '租金比例') },
      { key: 'basis', label: '收入基底', kind: 'select', required: true, shown: (a)=>isPct(a)&&a.calculationType!=='generationTariff', options: [['untaxed', '未稅售電收入'], ['gross', '含稅售電收入']] },
      { key: 'transfer', label: '收入來源', kind: 'bool', required: true, shown: isPct, options: [['false', '只有台電單'], ['true', '台電單＋轉供單']] },
      { key: 'minimumRent', label: '保底租金（元）', kind: 'number', required: true, shown: type('percentageFloor'), check: num(0, null, '保底租金') },
      { key: 'minimumBasis', label: '保底金額稅基', kind: 'select', required: true, shown: type('percentageFloor'), options: [['untaxed', '未稅'], ['gross', '含稅']] },
      { key: 'minimumUnit', label: '保底金額是每', kind: 'select', required: true, shown: type('percentageFloor'), options: UNIT },
      { key: 'annualRent', label: '契約年租金（元）', kind: 'number', required: true, shown: type('annualReference'), check: num(0, null, '年租金') },
      { key: 'tolerancePercent', label: '年租金比較門檻（%）', kind: 'number', required: true, shown: type('annualReference'), check: num(0, 100, '門檻') },
      { key: 'rounding', label: '進位方式', kind: 'select', required: true, options: [['total', '合計後四捨五入'], ['perReceipt', '逐筆四捨五入後加總']] },
      { key: 'taxPercent', label: '租金稅率（%）', kind: 'number', required: true, check: num(0, 100, '稅率') },
      // 審查 1：後端 rent_rules.rs 依 taxMode 決定稅額內含或外加；未填時照外加算。內含稅的案場一定要能選。
      { key: 'taxMode', label: '稅額處理（選填）', kind: 'select', required: false, options: [['added', '外加稅額'], ['included', '內含稅額']], hint: '未填時依外加計算' },
    ],
  },
  {
    id: 'pay', title: '付款安排', fields: [
      { key: 'cycleMonths', label: '付款週期（月）', kind: 'number', required: true, check: (v) => (/^\d+$/.test(String(v)) && +v >= 1 && +v <= 12 ? null : '付款週期要是 1～12 的整數') },
      { key: 'cycleAnchor', label: '週期起算日', kind: 'date', required: true, check: date('週期起算日', (v) => (Number(v.slice(8, 10)) <= 28 ? null : '起算日要在每月 1～28 日')) },
      { key: 'paymentDeadline', label: '付款條件（選填）', kind: 'text', required: false, hint: '照合約原文，例如次月 15 日前' },
      { key: 'invoiceTiming', label: '憑證提供方式（選填）', kind: 'select', required: false, options: [['before', '先附發票／收據'], ['later', '後補發票／收據'], ['unknown', '待確認']] },
    ],
  },
  {
    id: 'basis', title: '生效與依據', fields: [
      { key: 'validFrom', label: '規則生效日', kind: 'date', required: true, check: date('規則生效日') },
      { key: 'validTo', label: '規則迄日（選填）', kind: 'date', required: false, check: date('規則迄日') },
      { key: 'ruleSource', label: '確認依據', kind: 'text', wide: true, required: true, hint: '例如：租約第 4 條、付款紀錄' },
      // 審查 1：租約備件與附件（原本在案場頁 modal）。狀態不是「合約尚缺」時要指定附件（後端同一條規則，草稿也擋）。
      { key: 'leaseStatus', label: '租約備件狀態（選填）', kind: 'select', required: false, options: [['missing', '合約尚缺'], ['excerpt', '已有租金頁摘錄'], ['complete', '完整合約已備']] },
      { key: 'leaseAttachmentIds', label: '租約附件與合約帶入', kind: 'attachments', wide: true, required: (a) => !!a.leaseStatus && a.leaseStatus !== 'missing' },
    ],
  },
];

export const isEmpty = (v: any) => v == null || (Array.isArray(v) ? v.length === 0 : String(v).trim() === '');

/** 租約備件選了摘錄或完整卻沒有附件：後端連草稿都不收（rent_rules.rs:10）。 */
export const needsEvidence = (a: Answers) => !!a.leaseStatus && a.leaseStatus !== 'missing' && isEmpty(a.leaseAttachmentIds);

export function visibleFields(g: GroupDef, a: Answers, c: Ctx): FieldDef[] {
  return g.fields.filter((f) => !f.shown || f.shown(a, c));
}
const isRequired = (f: FieldDef, a: Answers) => (typeof f.required === 'function' ? f.required(a) : f.required);

/** 這一組「當前必填且未填」的欄位（順序＝畫面順序，第一個就是要定位的欄位）。 */
export function missingIn(g: GroupDef, a: Answers, c: Ctx): FieldDef[] {
  return visibleFields(g, a, c).filter((f) => isRequired(f, a) && isEmpty(a[f.key]));
}
/** 有值但格式不合的欄位與說明。 */
export function invalidIn(g: GroupDef, a: Answers, c: Ctx): Array<{ field: FieldDef; message: string }> {
  return visibleFields(g, a, c).flatMap((f) => {
    if (isEmpty(a[f.key]) || !f.check) return [];
    const m = f.check(a[f.key]);
    return m ? [{ field: f, message: m }] : [];
  });
}
export const isRequiredField = isRequired;

/** 目前類型用得到的欄位（含共用欄位）；儲存時只送這些答案。 */
export function activeKeys(a: Answers, c: Ctx): string[] {
  return GROUPS.flatMap((g) => g.fields.filter((f) => !f.shown || f.shown(a, { ...c, payeeEditable: true, allowedTypes: ['x', 'y'] })).map((f) => f.key));
}

/** 總缺項（三組合計）；確認儲存要 0。 */
export function totalMissing(a: Answers, c: Ctx) {
  return GROUPS.reduce((n, g) => n + missingIn(g, a, c).length, 0);
}

/**
 * 送後端的本體：以伺服器上原本的規則為底（保留來源原值、備註、收款群組等本頁不編的欄位），
 * 只覆寫「共用欄位＋目前類型欄位」的答案；別的類型在這次暫存裡打過的值不送。
 */
export function buildPayload(original: Answers | null, a: Answers, c: Ctx, status: 'pending' | 'confirmed'): Answers {
  const body: Answers = { ...(original ?? { leaseEvidence: { status: 'missing', attachmentIds: [] } }) };
  body.leaseEvidence = { ...(body.leaseEvidence ?? {}), status: a.leaseStatus || 'missing', attachmentIds: Array.isArray(a.leaseAttachmentIds) ? a.leaseAttachmentIds : [] };
  for (const k of activeKeys(a, c)) {
    if (k === 'leaseStatus' || k === 'leaseAttachmentIds') continue;
    const v = a[k];
    if (k === 'cycleMonths') body[k] = isEmpty(v) ? null : Number(v);
    else if (k === 'transfer') body[k] = v == null || v === '' ? null : v === true || v === 'true';
    else body[k] = isEmpty(v) ? null : typeof v === 'string' ? v.trim() : v;
  }
  if (!body.calculationType) body.calculationType = c.allowedTypes[0] ?? null;
  if (Object.keys(a).some(k=>k.startsWith('scope'))) {
    const g=a.paymentGroup;
    const mode=a.scopeMode??g?.calculation;
    delete body.paymentMode;
    delete body.paymentGroup;
    if(mode==='separate')body.paymentMode='separate';
    else if(mode==='aggregateThenRound')body.paymentGroup=g;
    else if(mode!=='legacy'){
      const meters=String(a.scopeMeters??g?.meters?.join(',')??'').split(/[,，、\s]+/).filter(Boolean).map(v=>v.replace(/-/g,'')).sort();
      body.paymentGroup={calculation:mode,meters,key:(a.scopeKey??g?.key??'').trim(),source:(a.scopeSource??g?.source??'').trim(),representativeMeter:String(a.scopeRepresentative??g?.representativeMeter??'').trim().replace(/-/g,'')};
    }
  }
  body.status = status;
  return body;
}
