/** 代號＋名稱，照 `scripts/site-workflow-inventory/代號表.csv`（代號定義是中文文件，名稱不走 i18n，照 CONTRACT_TYPE_SUGGESTIONS 的慣例）。 */
export const BILL_CODE_NAMES: Record<string, string> = {
  'E-A': '台電開票（有餘電）', 'E-B': '台電付款（有合約）', 'E-C': '轉供開票（天能與其他售電業）', 'E-D': '逆變器（無合約付款）',
};
export const RENT_CALC_CODE_NAMES: Record<string, string> = {
  'R-0': '不付租金', 'R-A': '固定金額', 'R-B': '售電收入比例', 'R-C': '級距', 'R-D': '度數×差購費率',
};
export const RENT_PAY_CODE_NAMES: Record<string, string> = {
  'RP-1': '一般（公司地主，憑證先附）', 'RP-2': '憑證後補', 'RP-3': '機關（公文加會計師簽證）', 'RP-4': '個人地主',
};
