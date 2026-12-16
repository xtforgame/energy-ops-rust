import * as React from 'react';
import {Alert,Box,Button,Stack,TextField,Typography,Switch,FormControlLabel,MenuItem} from '@mui/material';
import {useNotify} from 'react-admin';
import {energyBase,energyHttp} from '@/api/energy';
import {useSelection} from '@/platform/selection/store';
import RefreshIcon from '@mui/icons-material/Refresh';
import {EnergyPageFrame} from './shared';
import {jvTokens} from '../../../themes/jvTheme';
import {OutlinedFields,PageHeader,SectionCard,StatusPill} from './uiKit';
const labels:Record<string,string>={queued:'等待歸檔工具',copying:'正在處理（中斷後會重試）',archived:'已歸檔',duplicate:'相同內容已存在，未重複複製',archived_conflict:'同名不同內容已隔離，請核對',needs_metadata:'待校對或補分類資料',retry:'連線或複製失敗，待重試',classification_changed_needs_review:'歸檔後分類有變更，請核對原位置'};
const reasons:Record<string,string>={ambiguous_rent_invoice:'憑證關聯多個期間，請核對',unlinked_rent_invoice:'請先將憑證儲存至本期租金申請',invalid_rent_period:'租金起訖日期待補',encrypted_pdf_annotation_failed:'原始 PDF 已保留；檔案加密，無法產生案場加註副本',missing_or_invalid_notice_month:'歸檔月份待補：請核對電費單最上方年月',incomplete_pdf_requires_review:'同一原始 PDF 尚有辨識未完成或失敗的單據',missing_bills:'尚未辨識出電費單',awaiting_review:'請先完成平台數據校對',missing_stationId:'尚未對應案場',missing_stationName:'缺少案場名稱',missing_companyName:'缺少公司名稱',missing_or_invalid_date:'選定日期沒有資料',mixed_pdf_requires_split:'同一 PDF 包含不同案場或分類，請拆分',unknown_docType:'尚不支援此單據分類',ENOENT:'公槽或檔案尚未連線',EACCES:'公槽讀寫權限不足',EPERM:'系統拒絕存取',archive_timeout:'公槽回應逾時',source_hash_changed:'附件內容校驗不符'};
export default function ArchivePage(){
 const org=useSelection()?.organizationId,base=energyBase(org),notify=useNotify();
 const [config,setConfig]=React.useState<any>(null),[draft,setDraft]=React.useState<any>(null),[manage,setManage]=React.useState(false),[rows,setRows]=React.useState<any[]>([]),[next,setNext]=React.useState<number|null>(null),[loading,setLoading]=React.useState(false),[denied,setDenied]=React.useState(false);
 const request=React.useRef(0);
 const load=React.useCallback(async(after=0)=>{if(!org)return;const n=++request.current;setLoading(true);try{const [c,r]=await Promise.all([energyHttp.get(`${base}/archive/config`),energyHttp.get(`${base}/archive/tasks?after=${after}`)]);if(n!==request.current)return;setConfig(c.data.config);setManage(c.data.canManage);setRows(old=>after?[...old,...r.data.items]:r.data.items);setNext(r.data.nextAfter);setDenied(false);}catch(e:any){if(n!==request.current)return;setRows([]);setDenied(e?.response?.status===403);notify('無法讀取歸檔結果，請確認權限與平台版本',{type:'error'});}finally{if(n===request.current)setLoading(false);}},[org,base,notify]);
 React.useEffect(()=>{setConfig(null);setDraft(null);setRows([]);void load();return()=>{request.current++;};},[load]);
 const save=async()=>{const n=request.current;setLoading(true);try{await energyHttp.post(`${base}/archive/config`,draft);if(n!==request.current)return;setDraft(null);await load();notify('設定已儲存，下一輪匯入工具會套用');}catch{if(n===request.current)notify('儲存失敗或設定已被其他人修改，請重新整理',{type:'error'});}finally{if(n===request.current)setLoading(false);}};
 // 卡 20261216-0757（第 2 批）：統一頁首；「歸檔設定」一張卡（狀態膠囊＋路徑＋設定表單）；「歸檔結果」一張卡，每份 PDF 一列＋狀態膠囊。
 const tone=(st:string)=>st==='archived'||st==='duplicate'?'ok':st==='queued'||st==='copying'||st==='retry'?'wait':'todo';
 return <EnergyPageFrame orgId={org} loading={loading} denied={denied}>
  <PageHeader testId="archive-page-header" title="公槽歸檔" subtitle={`已列 ${rows.length} 份原始 PDF`}
   actions={<Button variant="outlined" startIcon={<RefreshIcon/>} disabled={loading} onClick={()=>load()} data-testid="archive-refresh">重新整理</Button>}/>
  <Alert severity="info" sx={{mb:2}}>手動上傳與收信匯入的原始 PDF 都在這裡。完成數據校對後，由原本的收信／匯入工具定期複製到公槽，保留原檔名。歸檔不會替您審核或送出 EF。</Alert>
  <SectionCard sx={{mb:2}} testId="archive-config" title="歸檔設定"
   meta={config?<StatusPill tone={config.enabled?'ok':'wait'} label={config.enabled?'已啟用':'尚未啟用'} testId="archive-config-state"/>:undefined}
   actions={manage&&!draft?<Button variant="outlined" onClick={()=>setDraft({...config})} disabled={!config}>設定路徑與日期分類</Button>:undefined}>
  {config&&<Typography variant="body2" color="text.secondary" sx={{overflowWrap:'anywhere'}} data-testid="archive-config-note">{config.enabled?`已啟用：${config.root}`:'尚未啟用歸檔，平台資料仍保留。拿到公槽路徑後再設定。'}</Typography>}
  <OutlinedFields>
  {draft&&<Stack spacing={2} mt={config?2:0} data-testid="archive-config-form">
   <FormControlLabel label="啟用公槽歸檔" control={<Switch checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/>}/>
   <TextField required={draft.enabled} label="公槽根路徑" value={draft.root} onChange={e=>setDraft({...draft,root:e.target.value})} helperText="財務分類請填 Z:\ 或 \\伺服器\共用資料夾，也可填 Z:\案場電費單據，系統不會重複建立這層。Windows 帳號須有讀寫權限。"/>
   <TextField select label="資料夾結構" value={draft.layout??'legacy'} onChange={e=>setDraft({...draft,layout:e.target.value})}><MenuItem value="legacy">既有分類（年／月／公司）</MenuItem><MenuItem value="finance">財務分類（案場電費單據）</MenuItem></TextField>
   {draft.layout==='finance'&&<><TextField label="台電月份資料夾後綴" value={draft.taipowerFolderLabel??''} onChange={e=>setDraft({...draft,taipowerFolderLabel:e.target.value})} helperText="例如 Lynn(京承辰宇)。選填，套用所有台電公司。未設定時使用公司名稱，不會因缺承辦人而停止歸檔。"/><Typography>台電：案場電費單據／台電電費單／2026年電費單／2026年11月_承辦分類；轉供：案場電費單據／轉供電費單／公司／案場／2026年10月。</Typography>{Object.entries(draft.companyAliases??{}).map(([name,value])=><TextField key={name} label={`${name} 的資料夾名稱`} value={value} onChange={e=>setDraft({...draft,companyAliases:{...draft.companyAliases,[name]:e.target.value}})}/>)}{Object.entries(draft.companyAliases??{}).map(([name])=><TextField key={`label-${name}`} label={`${name} 的台電指定分類（選填）`} value={draft.taipowerFolderLabels?.[name]??''} onChange={e=>{const labels={...draft.taipowerFolderLabels};if(e.target.value.trim())labels[name]=e.target.value;else delete labels[name];setDraft({...draft,taipowerFolderLabels:labels});}} helperText="例如 Lynn(京承辰宇)；空白時使用公司名稱。"/>)}<Button onClick={()=>setDraft({...draft,companyAliases:{'京承能源股份有限公司':'京承','辰宇能源股份有限公司':'辰宇',...draft.companyAliases}})}>加入京承、辰宇公司名稱對照</Button></>}
   <FormControlLabel label="另產生加註案場名稱的 PDF（原檔保留在「原始檔」）" control={<Switch checked={draft.stampStation===true} onChange={e=>setDraft({...draft,stampStation:e.target.checked})}/>}/>
   <TextField select label="年份月份依據" value={draft.layout==='finance'?'noticeYearMonth':draft.dateField} onChange={e=>setDraft({...draft,dateField:e.target.value})}>{(draft.layout==='finance'?[['noticeYearMonth','電費單最上方年月（通知年月）']]:[['noticeYearMonth','電費單最上方年月（通知年月）'],['billingPeriodStart','計費期間起日'],['billingPeriodEnd','計費期間迄日'],['issuedAt','單據開立日期']]).map(([k,v])=><MenuItem key={k} value={k}>{v}</MenuItem>)}</TextField>
   <TextField select label="年份格式" value={draft.yearFormat} onChange={e=>setDraft({...draft,yearFormat:e.target.value})}><MenuItem value="gregorian">西元年（2026）</MenuItem><MenuItem value="roc">民國年（115）</MenuItem></TextField>
   <Typography>{draft.layout!=='finance'&&'台電：台電電費單／年／月／公司；轉供：轉供電費單／公司／案場／年／月。'}變更設定不會搬動已歸檔檔案。</Typography>
   <Stack direction="row" gap={1} flexWrap="wrap"><Button variant="contained" onClick={save} disabled={loading}>儲存設定</Button><Button variant="outlined" onClick={()=>setDraft(null)} disabled={loading}>取消</Button></Stack>
  </Stack>}
  </OutlinedFields>
  </SectionCard>
  <SectionCard testId="archive-results" title="歸檔結果" flush>
  {!loading&&!rows.length&&<Typography sx={{px:2.5,py:2}} color="text.secondary">目前沒有上傳的 PDF。</Typography>}
  {rows.map((r,i)=><Box key={r.id} data-testid="archive-row" data-state={r.state} sx={{px:2.5,py:1.5,borderTop:i?`1px solid ${jvTokens.cardBorder}`:0,overflowWrap:'anywhere',minWidth:0}}>
   <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{minWidth:0}}><Typography fontWeight="bold" sx={{minWidth:0,overflowWrap:'anywhere'}}>{r.kind==='billInvoice'?'【電費發票】':r.kind==='rentInvoice'?'【租金憑證】':''}{r.originalFilename}</Typography><StatusPill tone={tone(r.state)} state={r.state} label={labels[r.state]||r.state}/></Stack>
   {r.result?.destination&&<Typography variant="body2">歸檔位置：{r.result.destination}</Typography>}{r.result?.originalDestination&&<Typography variant="body2">原始附件：{r.result.originalDestination}</Typography>}{r.result?.reason&&<Typography variant="body2" sx={{color:jvTokens.warn}}>原因：{reasons[r.result.reason]||r.result.reason}</Typography>}{r.retryAt&&<Typography variant="body2">下次重試：{new Date(r.retryAt).toLocaleString()}</Typography>}<Typography variant="caption" color="text.secondary">附件 #{r.id} · 嘗試 {r.attempt} 次 · {r.updatedAt?new Date(r.updatedAt).toLocaleString():'等待工具處理'}</Typography></Box>)}
  {next&&<Box sx={{px:2.5,py:1.5,borderTop:`1px solid ${jvTokens.cardBorder}`}}><Button variant="outlined" disabled={loading} onClick={()=>load(next)}>載入更多</Button></Box>}
  </SectionCard>
 </EnergyPageFrame>;
}
