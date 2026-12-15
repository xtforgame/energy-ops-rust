import * as React from 'react';
import RentRecipients from './RentRecipients';
import RentRuleContract from './RentRuleContract';
import {rentReferenceFields,type RentReferenceData} from './rentPreviewFields';
import {Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableRow, TextField, Typography, useMediaQuery, useTheme} from '@mui/material';
import { FormDisclosure, PendingList } from './FieldTierViews';
import {energyHttp} from '@/api/energy';
import {apiErrorPayload} from '../../../dataProvider/apiError';
import { rentRuleManageRoute } from './rentRule/routes';
import { stationRoute } from './routes';

type Assessment = RentReferenceData & {referenceRent?:string|null;formulaSummary?:string;readiness?:string;missingInputs?:string[];warnings?:string[];baseRentRaw?:string|null;baseRent?:string|null;taxRaw?:string|null;grossRentRaw?:string|null;tax?:string|null;grossRent?:string|null};
type Rule = RentReferenceData & {feedInTariff?:string|null;paymentDeadline?:string|null;invoiceTiming?:string|null;sourceOwnerEvidence?:{name:string|null;amount?:string|number|null;paymentSchedule?:string|null;sourceSheet?:string;sourceRow?:number;noRent?:boolean}[];taxMode?:string|null;fixedAmount?:string|null;fixedUnit?:string|null;area?:string|null;areaUnit?:string|null;rateUnit?:string|null;rateAreaUnit?:string|null;minimumBasis?:string|null;unitRate?:string|null;ratePeriod?:string|null;minimumRent?:string|null;minimumUnit?:string|null;annualRent?:string|null;tolerancePercent?:string|null;partyGroup?:{label:string;count:number|null;members:{name:string;share?:string|null}[];allocationStatus:string};calculationType?:string;sourceValues?:Record<string,unknown>;sourceRow?:number;sourceProjectCode?:string;notes?:string[];payee?:string|null;basis?:string|null;percent?:string|null;taxPercent?:string|null;rounding?:string|null;transfer?:boolean|null;cycleMonths?:number|null;cycleAnchor?:string|null;validFrom?:string|null;validTo:string|null;status:string;ruleSource:string;leaseEvidence:{status:string;attachmentIds:number[]}};
type Entry = {id:number;version:number;rule:Rule;assessment?:Assessment};
const evidenceLabels:Record<string,string> = {missing:'合約尚缺',excerpt:'已有租金頁摘錄',complete:'完整合約已備'};
const sourceTerms:Record<string,string> = {AS:'面積',AT:'申報地價',AU:'年租率',AV:'稅額',AW:'固定金額',AY:'收入含稅',AZ:'稅額處理',BA:'比例',BB:'金額',BC:'週期',BD:'付款時點'};
const emptyRule = ():Rule => ({payee:'',basis:'untaxed',percent:'',taxPercent:'',rounding:'perReceipt',transfer:false,cycleMonths:3,cycleAnchor:'',validFrom:'',validTo:null,status:'pending',ruleSource:'',leaseEvidence:{status:'missing',attachmentIds:[]}});

/** The rule is reusable; lease evidence is tracked independently of confirmation. */
/**
 * 卡 20261209-1202 第三輪驗收：入口不重複。
 * - primaryShown＝租金區標題旁已經有「建立／續作租金規則」（這個案場的下一步）。這時還沒有任何規則，就不再放同一個按鈕；
 * - 已經有規則時，這裡的按鈕是「新增另一條規則」（不同期間或受款人），與下一步不同；
 * - 空規則的說明依權限：有維護權只說還沒建立（主動作在上方或這裡），沒有權限才說由主檔維護人員建立。
 * - primaryRuleId＝標題旁「續作租金規則」要接著做的那一條：那一列不再放「編輯規則」（同一件事只留一個主要動作）。
 */
export default function StationRentRules({base,stationId,primaryShown=false,primaryRuleId=null}:{base:string;stationId:number;primaryShown?:boolean;primaryRuleId?:number|null}) {
 const theme=useTheme();const phone=useMediaQuery(theme.breakpoints.down('sm'));
  const [items,setItems]=React.useState<Entry[]>([]),[canManage,setCanManage]=React.useState(false);
  const [loading,setLoading]=React.useState(true),[saving,setSaving]=React.useState(false),[error,setError]=React.useState('');
  const [open,setOpen]=React.useState(false),[editing,setEditing]=React.useState<Entry|null>(null),[form,setForm]=React.useState<Rule>(emptyRule),[attachments,setAttachments]=React.useState('');
  const endpoint=`${base}/stations/${stationId}/rent-rules`;
  // 卡 20261209-1202：新增／編輯改到「案場管理頁」（真正的頁面），不再開整表 modal。
  const manageHref=(rule:number|'new')=>`${rentRuleManageRoute(stationId, stationRoute(stationId))}&rule=${rule}`;
  const load=React.useCallback(async()=>{
    setLoading(true);setError('');
    try {const {data}=await energyHttp.get(endpoint);setItems(data.items);setCanManage(data.canManage===true);}
    catch {setError('租金規則載入失敗，請重試。');setCanManage(false);}
    finally {setLoading(false);}
  },[endpoint]);
  React.useEffect(()=>{void load();},[load]);
  const edit=(entry:Entry|null)=>{setEditing(entry);setForm(entry?{...entry.rule,leaseEvidence:{...entry.rule.leaseEvidence}}:emptyRule());setAttachments(entry?.rule.leaseEvidence.attachmentIds.join('、')??'');setError('');setOpen(true);};
  const change=(key:keyof Rule,value:unknown)=>setForm(f=>({...f,[key]:value}));
  const unsupported=!!form.calculationType&&!['percentage','fixed','areaRate','percentageFloor','annualReference','generationTariff','notApplicable'].includes(form.calculationType);
  const confirmationUnsupported=!!form.calculationType&&!['percentage','fixed','areaRate','percentageFloor','annualReference','generationTariff'].includes(form.calculationType);
  const isPercentage=!form.calculationType||['percentage','percentageFloor','annualReference','generationTariff'].includes(form.calculationType);
  const confirming=form.status==='confirmed';
  const missingFields = confirming ? confirmBlockers(form, isPercentage, confirmationUnsupported) : [];
  const paymentNeedsInput = confirming && (!form.cycleMonths || !form.rounding || (isPercentage && form.transfer == null));
  const needsEvidence = form.leaseEvidence.status !== 'missing' && !attachments.trim();
  const ids=attachments.trim()?attachments.split(/[,，、\s]+/).map(Number):[];
  const attachmentsInvalid=ids.some(n=>!Number.isSafeInteger(n)||n<=0);
  const save=async()=>{
    if(confirmationUnsupported&&form.status==='confirmed'){setError('此計算類型尚未支援，請保留待確認狀態。');return;}
    if(attachmentsInvalid){setError('附件編號請填正整數，並以逗號分隔。');return;}
    setSaving(true);setError('');
    try {
      await energyHttp.post(endpoint,{...form,validFrom:form.validFrom||null,validTo:form.validTo||null,leaseEvidence:{...form.leaseEvidence,attachmentIds:ids},...(editing?{id:editing.id,expectedVersion:editing.version}:{})});
      setOpen(false);await load();
    } catch(e:any) {
      const details=apiErrorPayload(e)?.details;
      setError(e?.response?.status===409?'規則已被更新或效期重疊。請保留修改內容，關閉後重新載入確認；本次未覆蓋既有規則。':details?.message||'規則未儲存，請確認必填欄位、日期、附件與管理權限後重試。');
    } finally {setSaving(false);}
  };
  return <Card sx={{my:2}}><CardContent><Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap"><Typography variant="h6">案場租金規則</Typography><Stack direction="row" flexWrap="wrap"><Button onClick={load} disabled={loading||saving}>重新載入規則</Button>{canManage&&(items.length>0||!primaryShown)&&<Button href={`#${manageHref('new')}`} data-testid="rr-open-new">{items.length?'新增另一條規則（不同期間或受款人）':'建立租金規則'}</Button>}</Stack></Stack>
    <Typography variant="body2" color="text.secondary" sx={{my:1}}>規則確認後可沿用至後續帳單，依付款週期自動彙整租金預覽。租約備件狀態另外追蹤；預覽不代表付款核准。</Typography>
    {error&&!open&&<Alert severity="error">{error}</Alert>}{loading&&<Typography>載入規則中…</Typography>}{!loading&&!items.length&&!error&&<Typography variant="body2" color="text.secondary" data-testid="rr-empty">{canManage?(primaryShown?'尚未建立租金規則；從租金區上方的「建立租金規則」開始。':'尚未建立租金規則。'):'尚未建立租金規則；由主檔維護人員建立。'}</Typography>}
    {/* 每條規則一段摘要文字，段落間只用分隔線；細節、原表、試算收在無外框的展開區。 */}
    {items.map(entry=><Box key={entry.id} component="section" aria-label={`規則 #${entry.id}`} sx={{mt:2,pt:2,borderTop:1,borderColor:'divider'}}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap><Typography fontWeight={600}>{entry.rule.payee}｜規則 #{entry.id} · 第 {entry.version} 版</Typography><Chip size="small" label={entry.rule.status==='confirmed'?'規則已確認':'來源條件已整理'}/><Chip size="small" variant="outlined" label={evidenceLabels[entry.rule.leaseEvidence.status]??'租約待確認'}/>{canManage&&entry.id!==primaryRuleId&&<Button size="small" href={`#${manageHref(entry.id)}`} data-testid="rr-open-edit">編輯規則 #{entry.id}</Button>}</Stack>
      <RentRecipients entry={entry} endpoint={endpoint} canManage={canManage} reload={load}/>
      <Typography sx={{mt:1}}>計算方式：{formulaText(entry.assessment?.formulaSummary||fallbackFormula(entry.rule))}</Typography>
      {rentReferenceFields({...entry.rule,...entry.assessment}).map(([label,value])=><Typography key={label} fontWeight={600}>{label}：{value}</Typography>)}
      {entry.rule.partyGroup&&<Typography variant="body2" sx={{my:.5}}>收款群組：{entry.rule.partyGroup.label}（{entry.rule.partyGroup.count??'人數待確認'} 人）；成員：{entry.rule.partyGroup.members?.length?entry.rule.partyGroup.members.map(m=>`${m.name}${m.share?`（份額 ${m.share}）`:''}`).join('、'):'姓名待補'}。分配方式：{entry.rule.partyGroup.allocationStatus==='confirmed'?'已確認':'待確認，不推定均分'}。</Typography>}
      <Typography variant="body2">{entry.rule.rentRequired!==false&&<>每 {entry.rule.cycleMonths??'待確認'} 個月一期，起算日 {entry.rule.cycleAnchor??'來源未載'}{['fixed','areaRate'].includes(entry.rule.calculationType??'')?'':`；${entry.rule.transfer==null?'帳單來源範圍未載':entry.rule.transfer?'彙整台電與轉供單':'彙整台電單'}`}。</>}效期：{entry.rule.validFrom??'來源未載'} ～ {entry.rule.validTo||'未設迄日'}。規則來源：{entry.rule.ruleSource||'待補'}</Typography>
      {!!entry.assessment?.missingInputs?.length&&<Typography variant="body2" sx={{color:'warning.dark'}}>仍待補：{entry.assessment.missingInputs.map(conditionText).join('；')}</Typography>}
      {entry.rule.status!=='confirmed'&&entry.rule.rentRequired!==false&&<Typography variant="caption" color="text.secondary">正式確認尚未完成；已知公式仍可手動試算。</Typography>}
      {!!entry.rule.leaseEvidence.attachmentIds.length&&<Stack direction="row" flexWrap="wrap">{entry.rule.leaseEvidence.attachmentIds.map(id=><Button key={id} size="small" href={`${base}/attachments/${id}/download`} target="_blank" rel="noreferrer">查看租約附件 #{id}</Button>)}</Stack>}
      <FormDisclosure title="已知條件與來源備註" summary={`${entry.rule.notes?.length?`備註 ${entry.rule.notes.length} 則`:'無備註'}${entry.rule.sourceOwnerEvidence?.length?`・所有權人 ${entry.rule.sourceOwnerEvidence.length} 位`:''}`}>
        <Typography variant="body2">已知條件：{knownConditions(entry.rule)}</Typography>
        {!!entry.rule.sourceOwnerEvidence?.length&&<Typography variant="body2">土地所有權人來源：{entry.rule.sourceOwnerEvidence.map(o=>`${o.name??'姓名未提供'}${o.noRent?'（無付租金）':''}`).join('、')}</Typography>}
        {entry.rule.notes?.map((note,i)=><Typography key={i} variant="body2" color="text.secondary">{note}</Typography>)}
      </FormDisclosure>
      {entry.rule.sourceValues&&<FormDisclosure title="查看資產總表原始租金條件">
        <Typography variant="body2">來源專案：{entry.rule.sourceProjectCode??String(entry.rule.sourceValues.C??'待確認')}；來源列：{entry.rule.sourceRow??'待確認'}</Typography>
        <Typography variant="caption" color="text.secondary">以下保留原表數值與單位寫法，尚未換算為已確認租金規則；空白不代表零。</Typography>
        <Box sx={{overflowX:'auto'}}><Table size="small" aria-label="資產總表原始租金條件"><TableBody>{Object.entries(sourceTerms).map(([column,label])=><TableRow key={column}><TableCell component="th" scope="row">{label}（{column}）</TableCell><TableCell>{entry.rule.sourceValues?.[column]==null||entry.rule.sourceValues[column]===''?'原表未填':String(entry.rule.sourceValues[column])}</TableCell></TableRow>)}</TableBody></Table></Box>
      </FormDisclosure>}
      {entry.rule.rentRequired!==false&&<RuleTrial key={`${entry.id}-${entry.version}`} entry={entry} endpoint={endpoint}/>}
    </Box>)}
  </CardContent></Card>;
}

/** 與「儲存租金規則」按鈕的停用條件相同，只是把原因列出來（2026-12-08 欄位分級：② 待補集中）。 */
export function confirmBlockers(form: Partial<Rule>, isPercentage: boolean, unsupported: boolean): string[] {
  const kind = form.calculationType;
  const fields: Array<[unknown, string]> = [
    [form.payee, '收款對象'], [form.ruleSource, '規則來源／確認依據'],
  ];
  if (isPercentage) fields.push([form.percent, '租金比例（%）']);
  fields.push(
    [form.taxPercent, '租金稅率（%）'], [form.validFrom, '規則生效日'], [form.cycleAnchor, '週期起算日'],
    [form.cycleMonths, '付款週期（月）'], [form.rounding, '進位方式'],
  );
  if (isPercentage) { if(kind!=='generationTariff')fields.push([form.basis, '收入基底']);fields.push([form.transfer, '是否已轉供']); }
  if (kind === 'fixed') fields.push([form.fixedAmount, '固定租金金額（元）'], [form.fixedUnit, '固定租金時間單位']);
  if (kind === 'areaRate') fields.push([form.area, '面積'], [form.areaUnit, '面積單位'], [form.unitRate, '每單位面積租金（元）'], [form.rateAreaUnit ?? form.rateUnit, '單價對應面積單位'], [form.ratePeriod, '面積租金時間單位']);
  if (kind === 'percentageFloor') fields.push([form.minimumRent, '保底租金（元）'], [form.minimumBasis, '保底金額稅基'], [form.minimumUnit, '保底租金時間單位']);
  if (kind === 'annualReference') fields.push([form.annualRent, '契約年租金（元）'], [form.tolerancePercent, '年租金比較門檻（%）']);
  const missing = fields.filter(([value]) => value == null || String(value).trim() === '').map(([, label]) => label);
  return unsupported ? ['此公式尚不支援確認（請保留待確認）', ...missing] : missing;
}
const calculationLabels:Record<string,string>={notApplicable:'不需付租金',percentage:'收入比例',fixed:'固定租金',areaRate:'面積計租',percentageFloor:'收入比例與保底比較',annualReference:'年租金參考比較',generationTariff:'度數 × 躉購費率 × 比例'};
function fallbackFormula(r:Rule){
 if(r.calculationType==='notApplicable'&&r.rentRequired===false)return '業主自建案，不需付租金；不影響電費流程';
 if(r.calculationType==='fixed')return `固定租金 ${r.fixedAmount??'金額待補'} 元／${r.fixedUnit??'時間單位待補'}`;
 if(r.calculationType==='areaRate')return `${r.area??'面積待補'} ${r.areaUnit??'單位待補'} × ${r.unitRate??'單價待補'} 元／${r.ratePeriod??'時間單位待補'}`;
 if(r.calculationType&&r.calculationType!=='percentage')return calculationLabels[r.calculationType]??'來源公式尚待釐清';
 return `${r.basis==='gross'?'含稅':r.basis==='untaxed'?'未稅':'基底待確認'}售電收入 × ${r.percent??'比例待補'}%`;
}
function UnitField({label,value,onChange,required}:{label:string;required:boolean;value?:string|null;onChange:(v:string|null)=>void}){return <TextField select required={required} label={label} value={value??''} onChange={e=>onChange(e.target.value||null)}><MenuItem value="">待確認</MenuItem><MenuItem value="month">每月</MenuItem><MenuItem value="year">每年</MenuItem><MenuItem value="cycle">每付款週期</MenuItem></TextField>;}
function RuleTrial({entry,endpoint}:{entry:Entry;endpoint:string}){
 const [income,setIncome]=React.useState(''),[months,setMonths]=React.useState(''),[result,setResult]=React.useState<Assessment|null>(null),[error,setError]=React.useState(''),[loading,setLoading]=React.useState(false);
 const [kwh,setKwh]=React.useState(''),[tariff,setTariff]=React.useState('');
 const a=result??entry.assessment;
 const preview=async()=>{setLoading(true);setError('');setResult(null);try{const {data}=await energyHttp.post(`${endpoint}/${entry.id}/preview`,{...(entry.rule.calculationType==='generationTariff'?{generationKwh:kwh,feedInTariff:tariff}:{}),...(income.trim()?{incomeAmount:income.trim()}:{}),...(months?{periodMonths:Number(months)}:{})});setResult(data);}catch{setError('試算失敗，請核對收入、期間與規則後重試。');}finally{setLoading(false);}};
 const invalidate=()=>{setResult(null);setError('');};
 return <FormDisclosure title={`公式試算與待補條件 #${entry.id}`}>
  <Typography variant="body2" color="text.secondary">手動試算，不是實際帳單或付款申請。可先計算已知公式；稅額、進位與分配條件分別核對。</Typography>
  {entry.rule.calculationType==='generationTariff'&&<Stack direction="row" spacing={2}><TextField label="發電度數" value={kwh} onChange={e=>{setKwh(e.target.value);invalidate();}}/><TextField label="躉購費率（元／度）" value={tariff} onChange={e=>{setTariff(e.target.value);invalidate();}}/></Stack>}
  <Stack direction={{xs:'column',sm:'row'}} spacing={2}><TextField disabled={loading} label={`手動收入（元）#${entry.id}`} value={income} onChange={e=>{setIncome(e.target.value);invalidate();}} helperText="依上方收入基底填寫；固定或面積租金可留空"/><TextField disabled={loading} label={`試算期間（月）#${entry.id}`} type="number" value={months} inputProps={{min:1,step:1}} onChange={e=>{setMonths(e.target.value);invalidate();}} helperText="依實際欲比較的期間輸入"/><Button disabled={loading} onClick={preview}>{loading?'試算中…':'手動試算'}</Button></Stack>
  {error&&<Alert severity="error">{error}</Alert>}
  <Box>
  {result&&<Typography>本次手動公式：{formulaText(result.formulaSummary??'')}</Typography>}
  {result&&rentReferenceFields({...entry.rule,...result}).map(([label,value])=><Typography key={label} fontWeight={600}>{label}：{value}</Typography>)}
  {a?.baseRentRaw==null&&a?.referenceRent!=null&&<Typography fontWeight={600}>比例計算參考額（尚未套用最低額／年度調整）：{a.referenceRent} 元</Typography>}
  {a?.baseRentRaw!=null&&<Typography fontWeight={600}>租金基額（未進位）：{a.baseRentRaw} 元</Typography>}
  {a?.baseRent!=null&&<Typography>租金基額（試算）：{a.baseRent} 元</Typography>}
  {a?.taxRaw!=null&&<Typography>{entry.rule.taxMode==='included'?'內含稅額':'稅額'}（未進位）：{a.taxRaw} 元</Typography>}
  {a?.grossRentRaw!=null&&<Typography>含稅試算合計（未進位）：{a.grossRentRaw} 元</Typography>}
  {result&&<Typography>{entry.rule.taxMode==='included'?'內含稅額':'稅額'}：{a?.tax??'稅額待確認'}；含稅試算額：{a?.grossRent??'待稅額與進位條件確認'}</Typography>}
  {!!a?.missingInputs?.length&&<><Typography fontWeight={600} sx={{mt:1}}>待補條件</Typography>{a.missingInputs.map((v,i)=><Typography key={i}>・{conditionText(v)}</Typography>)}</>}
  {a?.warnings?.map((v,i)=><Typography key={i} color="text.secondary">{conditionText(v)}</Typography>)}
  </Box>
 </FormDisclosure>;
}

/** 收起「付款週期、稅額與憑證」時仍看得到已填值。 */
function paymentSummary(r:Rule){
 const labels:Record<string,string>={included:'內含稅額',added:'外加稅額',perReceipt:'逐筆四捨五入',total:'合計後四捨五入',before:'先附憑證',later:'後補憑證'};
 return [r.cycleMonths!=null&&`每 ${r.cycleMonths} 個月一期`,r.taxMode&&(labels[r.taxMode]??r.taxMode),r.rounding&&(labels[r.rounding]??r.rounding),r.transfer!=null&&(r.transfer?'已轉供':'未轉供'),r.invoiceTiming&&r.invoiceTiming!=='unknown'&&(labels[r.invoiceTiming]??r.invoiceTiming),r.paymentDeadline&&`付款條件：${r.paymentDeadline}`].filter(Boolean).join('・')||'皆待確認';
}

function knownConditions(r:Rule){
 const fields:[keyof Rule,string][]=[['feedInTariff','躉購費率（元／度）'],['percent','租金比例 %'],['basis','收入基底'],['fixedAmount','固定金額'],['fixedUnit','固定金額單位'],['area','面積'],['areaUnit','面積單位'],['rateAreaUnit','單價對應面積單位'],['rateUnit','原單價面積單位'],['unitRate','面積單價'],['ratePeriod','單價期間'],['minimumRent','保底金額'],['minimumUnit','保底期間'],['minimumBasis','保底金額稅基'],['annualRent','契約年租金'],['tolerancePercent','比較門檻 %'],['taxMode','稅額處理'],['taxPercent','稅率 %']];
 const labels:Record<string,string>={included:'內含稅額',added:'外加稅額',gross:'含稅',untaxed:'未稅',month:'每月',year:'每年',cycle:'每付款週期'};
 return fields.filter(([k])=>r[k]!=null&&r[k]!=='').map(([k,label])=>`${label}：${labels[String(r[k])]??String(r[k])}`).join('；')||'來源原文已保留，數值尚待核對';
}

function conditionText(text:string){
 const labels:Record<string,string>={monthlyComponentFormula:'每月款計算公式',monthlyComponentBasis:'每月款計算基底',paymentDeductions:'付款扣項',taxPercent:'租金稅率',cycleMonths:'付款週期',minimumBasis:'保底金額稅基',areaUnitConversion:'面積單位換算依據',annualAdjustmentMethod:'年度調整方式',annualAndPercentageRelationship:'年額與收入比例的關係',sharedGroupAllocation:'整組金額的案場分配',formula:'計算公式',incomeAmount:'試算收入',periodMonths:'試算月數',percent:'租金比例',fixedAmount:'固定租金金額',fixedUnit:'固定租金時間單位',area:'面積',areaUnit:'面積單位',rateAreaUnit:'單價面積單位',rateUnit:'單價面積單位',unitRate:'面積單價',ratePeriod:'單價期間',minimumRent:'保底租金',minimumUnit:'保底期間',annualRent:'契約年租金',tolerancePercent:'年租金比較門檻',basis:'收入基底'};
 if(/^缺少[\u4e00-\u9fff]/.test(text))return text.replace(/\s+[A-Za-z][A-Za-z /]*$/, '');
 return text.replace(/\b[A-Za-z]+\b/g,key=>labels[key]??key);
}

function formulaText(text:string){return text.replace(/\b(month|year|cycle|ping|sqm|m2|hectare|fenLand)\b/g,v=>({hectare:'公頃',fenLand:'分地',month:'月',year:'年',cycle:'付款週期',ping:'坪',sqm:'平方公尺',m2:'平方公尺'}[v]??v));}
