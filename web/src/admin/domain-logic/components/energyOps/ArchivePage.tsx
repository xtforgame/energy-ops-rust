import * as React from 'react';
import {Alert,Box,Button,Stack,TextField,Typography,Switch,FormControlLabel,MenuItem} from '@mui/material';
import {useNotify} from 'react-admin';
import {energyBase,energyHttp} from '@/api/energy';
import {useSelection} from '@/platform/selection/store';
import RefreshIcon from '@mui/icons-material/Refresh';
import {EnergyPageFrame} from './shared';
import {jvTokens} from '../../../themes/jvTheme';
import {OutlinedFields,PageHeader,SectionCard,StatusPill} from './uiKit';
const labels:Record<string,string>={retained:'僅保留附件，無須電費單歸檔',waiting_review:'待辨識或校對',queued:'已校對，等待歸檔',copying:'正在處理（中斷後會重試）',archived:'已歸檔',duplicate:'相同內容已存在，未重複複製',archived_conflict:'同名不同內容已隔離，請核對',needs_metadata:'待校對或補分類資料',retry:'連線或複製失敗，待重試',classification_changed_needs_review:'歸檔後分類有變更，請核對原位置'};
const reasons:Record<string,string>={unmatched_fee_pages:'清單內仍有頁面未與主單配對，請先核對各頁案場',station_label_too_long:'案場名稱合併後過長，請拆分單據',ambiguous_rent_invoice:'憑證關聯多個期間，請核對',unlinked_rent_invoice:'請先將憑證儲存至本期租金申請',invalid_rent_period:'租金起訖日期待補',encrypted_pdf_annotation_failed:'原始 PDF 已保留；檔案加密，無法產生案場加註副本',missing_or_invalid_notice_month:'歸檔月份待補：請核對電費單最上方年月',incomplete_pdf_requires_review:'同一原始 PDF 尚有辨識未完成或失敗的單據',missing_bills:'尚未辨識出電費單',awaiting_review:'請先完成平台數據校對',missing_stationId:'尚未對應案場',missing_stationName:'缺少案場名稱',missing_companyName:'缺少公司名稱',missing_or_invalid_date:'選定日期沒有資料',mixed_pdf_requires_split:'同一 PDF 包含不同案場或分類，請拆分',unknown_docType:'尚不支援此單據分類',ENOENT:'公槽或檔案尚未連線',EACCES:'公槽讀寫權限不足',EPERM:'系統拒絕存取',archive_timeout:'公槽回應逾時',source_hash_changed:'附件內容校驗不符'};
const issueNames:Record<string,string>={mail_timeout:'信件或附件載入逾時',download_failed:'下載失敗',mail_read_failed:'收信異常，請查本輪收信紀錄',pending:'待審核',approved:'審核通過',rejected:'退回',submitted:'已送審',recognizing:'辨識中',uploaded:'已上傳',supporting:'佐證附件',discarded:'已捨棄',extracted:'已辨識',unclassified:'待分類',recognized:'已辨識',failed:'辨識失敗',error:'上傳處理失敗',download_missing:'有下載紀錄但找不到 PDF',invalid_receipt:'下載紀錄異常',receipt_content_mismatch:'下載紀錄與內容不符',awaiting_download_receipt:'缺下載紀錄',needs_reconciliation:'請核對批次，避免重傳',not_pdf:'檔案格式異常',too_large:'檔案過大',still_downloading:'下載中'};
export default function ArchivePage(){
 const org=useSelection()?.organizationId,base=energyBase(org),notify=useNotify();
 const [config,setConfig]=React.useState<any>(null),[draft,setDraft]=React.useState<any>(null),[manage,setManage]=React.useState(false),[rows,setRows]=React.useState<any[]>([]),[next,setNext]=React.useState<number|null>(null),[loading,setLoading]=React.useState(false),[denied,setDenied]=React.useState(false);
 const [health,setHealth]=React.useState<{state:string;at:string}|null>(null);
 const [invoices,setInvoices]=React.useState<any[]>([]);
 const [openOnly,showOpen]=React.useState(false);
 const [rent,setRent]=React.useState<any[]>([]);
 const [audit,setAudit]=React.useState<any>(null),[query,setQuery]=React.useState('');
 const request=React.useRef(0);
 const load=React.useCallback(async(after=0)=>{if(!org)return;const n=++request.current;setLoading(true);try{const [c,r]=await Promise.all([energyHttp.get(`${base}/archive/config`),energyHttp.get(`${base}/archive/tasks?after=${after}`)]);if(n!==request.current)return;setInvoices(c.data.invoiceArchives??[]);setRent(c.data.rentArchives??[]);setAudit(c.data.mailAudit??null);setHealth(c.data.health??null);setConfig(c.data.config);setManage(c.data.canManage);setRows(old=>after?[...old,...r.data.items]:r.data.items);setNext(r.data.nextAfter);setDenied(false);}catch(e:any){if(n!==request.current)return;setRows([]);setDenied(e?.response?.status===403);notify('無法讀取歸檔結果，請確認權限與平台版本',{type:'error'});}finally{if(n===request.current)setLoading(false);}},[org,base,notify]);
 React.useEffect(()=>{setInvoices([]);showOpen(false);setRent([]);setAudit(null);setQuery('');setConfig(null);setDraft(null);setRows([]);void load();return()=>{request.current++;};},[load]);
 const save=async()=>{const n=request.current;setLoading(true);try{await energyHttp.post(`${base}/archive/config`,draft);if(n!==request.current)return;setDraft(null);await load();notify('設定已儲存，歸檔服務下次檢查時套用');}catch{if(n===request.current)notify('儲存失敗或設定已被其他人修改，請重新整理',{type:'error'});}finally{if(n===request.current)setLoading(false);}};
 // 卡 20261216-0757（第 2 批）：統一頁首；「歸檔設定」一張卡（狀態膠囊＋路徑＋設定表單）；「歸檔結果」一張卡，每份 PDF 一列＋狀態膠囊。
 const tone=(st:string)=>st==='archived'||st==='duplicate'?'ok':st==='queued'||st==='copying'||st==='retry'?'wait':'todo';
 return <EnergyPageFrame orgId={org} loading={loading} denied={denied}>
  <PageHeader testId="archive-page-header" title="公槽歸檔" subtitle={`已列 ${rows.length} 份原始 PDF`}
   actions={<Button variant="outlined" startIcon={<RefreshIcon/>} disabled={loading} onClick={()=>load()} data-testid="archive-refresh">重新整理</Button>}/>
  <Alert severity="info" sx={{mb:2}}>手動上傳與收信匯入的原始 PDF 都在這裡。完成數據校對後，由 Windows 歸檔服務自動複製到公槽，無須開啟收信工具，保留原檔名。歸檔不會替您審核或送出 EF。</Alert>
  <SectionCard sx={{mb:2}} testId="archive-config" title="歸檔設定"
   meta={config?<StatusPill tone={config.enabled?'ok':'wait'} label={config.enabled?'已啟用':'尚未啟用'} testId="archive-config-state"/>:undefined}
   actions={manage&&!draft?<Button variant="outlined" onClick={()=>setDraft({...config})} disabled={!config}>設定路徑與日期分類</Button>:undefined}>
  {config&&<Typography variant="body2" color="text.secondary" sx={{overflowWrap:'anywhere'}} data-testid="archive-config-note">{config.enabled?`已啟用：${config.root}`:'尚未啟用歸檔，平台資料仍保留。拿到公槽路徑後再設定。'}</Typography>}
  <OutlinedFields>
  {config?.enabled&&<Typography sx={{mt:1}} variant="body2">
   {health?'歸檔服務'+(Date.now()-Date.parse(health.at)>150000?'逾時，請查排程':health.state==='error'?'異常，請查看失敗原因':health.state==='disabled'?'等待啟動':'在線')+' ・ 最後回報 '+new Date(health.at).toLocaleString('zh-TW'):'尚未收到歸檔服務回報，請稍後重新整理'}
   <br/>已載入資料中，歸檔成功 {rows.filter(r=>r.state==='archived').length}，相同檔案 {rows.filter(r=>r.state==='duplicate').length}，待重試 {rows.filter(r=>r.state==='retry').length}，同名異檔 {rows.filter(r=>r.state==='archived_conflict').length}
  </Typography>}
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
  {invoices.length>0&&<SectionCard testId="invoice-archive" title="合併開票附件（最近 50 筆）">{invoices.map(r=><Typography key={r.taskId} sx={{overflowWrap:'anywhere'}}>EF 任務 #{r.taskId} · {r.state==='archived'?r.result.destination:'待重試 · '+(reasons[r.result.reason]||r.result.reason)}</Typography>)}</SectionCard>}
  {rent.length>0&&<SectionCard testId="rent-archive" title="租金付款歸檔（最近 50 筆）">{rent.map(r=><Typography key={r.taskId} sx={{overflowWrap:'anywhere'}}>#{r.taskId} · {r.station} · {r.start} · {r.state==='archived'?r.result.destination:r.state==='retry'?'五分鐘後重試 · '+r.result.reason:'待歸檔'}</Typography>)}</SectionCard>}
  <SectionCard testId="mail-audit" title="收信對帳">
   {audit?<Stack gap={1}>
    <Typography>最近回報 {new Date(audit.at).toLocaleString('zh-TW')} · 檢查 {audit.messages??'—'} 封 · 新下載 {audit.downloaded??'—'} 份</Typography>
    <Typography variant="body2">已處理附件 {audit.existing??'—'} 份 · 內容重複 {audit.contentDuplicates??'—'} 份 · 略過 {audit.skipped??'—'} 份 · 未偵測附件 {audit.noAttachmentDetected??'—'} 封</Typography>
    <Typography>資料夾掃描（含歷次下載） · 交付 {audit.uploaded} 份{audit.newUploads!=null&&audit.backlogUploads!=null?`（本輪新增檔 ${audit.newUploads}、舊檔補傳 ${audit.backlogUploads}）`:"（無掃描前清冊）"} · 已交付免重傳 {audit.duplicates} 份 · 待處理 {audit.pending} 份</Typography>
    {(audit.scanError||audit.pendingRetries>0||audit.failed>0||audit.pending>0)&&<Alert severity="warning">
     {audit.scanError?'收信未正常完成，請核對收信工具紀錄。':''}信件待重試 {audit.pendingRetries??'—'} 封 · 本次失敗 {audit.failed??'—'} 件
     {audit.issues?.map((x:any,i:number)=><div key={i}>{x.name} · {issueNames[x.status]??x.status} {x.batchId?<a href={`#/energyIngestConsole/${x.batchId}?org=${org}`}>查看送件 #{x.batchId}</a>:'請核對原信及下載紀錄'}</div>)}
     {audit.pending+(audit.failed??0)>100?'僅列前 100 項，請查收信及上傳紀錄':''}
    </Alert>}
   </Stack>:<Typography>尚無收信回報，可由下方核對已上傳附件。</Typography>}
   <Button aria-pressed={openOnly} onClick={()=>showOpen(!openOnly)}>{openOnly?'顯示所有歸檔狀態':'只看尚未歸檔（已載入）'}</Button>
   <TextField size="small" fullWidth sx={{mt:2}} label="篩選已載入的檔名、首次收信日期、電號或批次" value={query} onChange={e=>setQuery(e.target.value)}/>
  </SectionCard>
  <SectionCard testId="archive-results" title="歸檔結果" flush>
  {!loading&&!rows.length&&<Typography sx={{px:2.5,py:2}} color="text.secondary">目前沒有上傳的 PDF。</Typography>}
  {rows.filter(r=>(!openOnly||!['archived','duplicate','retained'].includes(r.state))&&[r.id,r.originalFilename,r.mail?.date,r.batchId,...(r.bills??[]).map((b:any)=>b.meter)].join(' ').includes(query.trim())).map((r,i)=><Box key={r.id} data-testid="archive-row" data-state={r.state} sx={{px:2.5,py:1.5,borderTop:i?`1px solid ${jvTokens.cardBorder}`:0,overflowWrap:'anywhere',minWidth:0}}>
   <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{minWidth:0}}><Typography fontWeight="bold" sx={{minWidth:0,overflowWrap:'anywhere'}}>{r.kind==='billInvoice'?'【電費發票】':r.kind==='rentInvoice'?'【租金憑證】':''}{r.originalFilename}</Typography><StatusPill tone={tone(r.state)} state={r.state} label={labels[r.state]||r.state}/></Stack>
   {r.batchId&&<Typography variant="body2">{r.mail?.date?'首次收信 '+r.mail.date+' · '+r.mail.count+' 封來源':'無收信日期'} · <a href={`#/energyIngestConsole/${r.batchId}?org=${org}`}>送件 #{r.batchId} · {r.state==='waiting_review'?'前往校對':r.state==='needs_metadata'?'核對原件與案場':'查看處理進度'}</a> · {(r.recognition??[]).map((s:string)=>issueNames[s]??s).join('、')}</Typography>}
   {r.bills?.map((b:any)=><Typography variant="body2" key={b.id}>單據 #{b.id} · {b.meter} · {b.review==='reviewed'?'已校對':'待校對'} · {issueNames[b.approval]??b.approval??'未送審'}</Typography>)}
   {r.result?.destination&&<Typography variant="body2">歸檔位置：{r.result.destination}</Typography>}{r.result?.originalDestination&&<Typography variant="body2">原始附件：{r.result.originalDestination}</Typography>}{r.result?.reason&&<Typography variant="body2" sx={{color:jvTokens.warn}}>原因：{reasons[r.result.reason]||r.result.reason}</Typography>}{r.retryAt&&<Typography variant="body2">下次重試：{new Date(r.retryAt).toLocaleString()}</Typography>}<Typography variant="caption" color="text.secondary">附件 #{r.id} · 嘗試 {r.attempt} 次 · {r.updatedAt?new Date(r.updatedAt).toLocaleString():'等待工具處理'}</Typography></Box>)}
  {next&&<Box sx={{px:2.5,py:1.5,borderTop:`1px solid ${jvTokens.cardBorder}`}}><Button variant="outlined" disabled={loading} onClick={()=>load(next)}>載入更多</Button></Box>}
  </SectionCard>
 </EnergyPageFrame>;
}
