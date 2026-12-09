import * as React from 'react';
import {Alert,Button,Checkbox,FormControlLabel,MenuItem,Stack,TextField,Typography} from '@mui/material';
import {energyHttp} from '@/api/energy';

type Contract={id:number;contractNo:string;stations:{id:number}[];landowners:{id:number;name:string}[];validFrom?:string;validTo?:string|null;paymentTerms?:string|null};
type Attachment={id:number;originalFilename:string};
export default function RentRuleContract({base,stationId,ids,onIds,onUse,busy=false}:{base:string;stationId:number;ids:number[];onIds:(ids:number[])=>void;onUse:(data:{payee?:string;validFrom?:string;validTo?:string|null;ruleSource:string;paymentDeadline?:string|null})=>void;busy?:boolean}){
 const [contracts,setContracts]=React.useState<Contract[]>([]),[selected,setSelected]=React.useState(''),[files,setFiles]=React.useState<Attachment[]>([]),[error,setError]=React.useState(''),[loading,setLoading]=React.useState(false),[uploading,setUploading]=React.useState(false);
 const generation=React.useRef(0);
 const load=async()=>{setLoading(true);setError('');try{const {data}=await energyHttp.get(`${base}/contracts`);setContracts((Array.isArray(data)?data:data.items??[]).filter((c:Contract)=>c.stations?.some(s=>s.id===stationId)));}catch{setError('合約清單讀取失敗，請重新載入；原規則資料保留。');}finally{setLoading(false);}};
 React.useEffect(()=>{void load();return()=>{generation.current++;};},[base,stationId]);
 const loadFiles=async(id:string)=>{const token=++generation.current;setFiles([]);if(!id)return;setLoading(true);setError('');try{const {data}=await energyHttp.get(`${base}/contracts/${id}/attachments`);if(token===generation.current)setFiles(Array.isArray(data)?data:data.items??[]);}catch{if(token===generation.current)setError('合約附件讀取失敗，請重新選取合約。');}finally{if(token===generation.current)setLoading(false);}};
 const c=contracts.find(x=>String(x.id)===selected);
 const upload=async(file:File)=>{if(!c)return;setUploading(true);setError('');try{const data=new FormData();data.append('file',file,file.name);await energyHttp.post(`${base}/contracts/${c.id}/attachments`,data);await loadFiles(String(c.id));}catch{setError('附件上傳失敗，未變更規則附件。請確認檔案與權限後重試。');}finally{setUploading(false);}};
 // 標題由外層收合區提供；這裡不再加框與重複標題。
 return <Stack spacing={1}>
  <Typography variant="body2" color="text.secondary">先選已建好的合約，再勾選要佐證此規則的檔案。上傳只保存合約附件；規則須另按儲存。合約分類不等於租金公式，比例或金額仍須核對填寫。</Typography>
  <Stack direction="row" flexWrap="wrap"><Button href="#/energyContractConsole" target="_blank" rel="noreferrer">開啟合約建檔</Button><Button disabled={loading||uploading||busy} onClick={load}>重新載入合約</Button></Stack>
  {error&&<Alert severity="error">{error}</Alert>}
  <TextField select label="本案場合約" value={selected} disabled={loading||uploading||busy} onChange={e=>{setSelected(e.target.value);void loadFiles(e.target.value);}}><MenuItem value="">選擇合約（可暫不提供）</MenuItem>{contracts.map(x=><MenuItem key={x.id} value={String(x.id)}>{x.contractNo}</MenuItem>)}</TextField>
  {!loading&&!contracts.length&&<Typography variant="body2" color="text.secondary">本案場尚無已關聯合約；可先儲存租金規則，合約與附件後補。</Typography>}
  {c&&<>
   <Button disabled={busy||uploading} onClick={()=>onUse({ruleSource:`合約 ${c.contractNo}`,validFrom:c.validFrom,validTo:c.validTo,paymentDeadline:c.paymentTerms})}>帶入合約來源、效期及付款條件（僅補空白欄位）</Button>
   <TextField select label="帶入合約收款人" value="" disabled={busy||uploading} onChange={e=>onUse({payee:e.target.value,ruleSource:`合約 ${c.contractNo}`})}><MenuItem value="">選擇一位收款人</MenuItem>{c.landowners?.map(x=><MenuItem key={x.id} value={x.name}>{x.name}</MenuItem>)}</TextField>
   <Typography variant="caption">多位地主請分別建立規則與其金額或比例；不自動均分。</Typography>
   {files.map(f=><Stack key={f.id} direction="row" alignItems="center"><FormControlLabel control={<Checkbox disabled={busy||uploading} checked={ids.includes(f.id)} onChange={e=>onIds(e.target.checked?[...new Set([...ids,f.id])]:ids.filter(id=>id!==f.id))}/>} label={f.originalFilename}/><Button href={`${base}/attachments/${f.id}/download`} target="_blank" rel="noreferrer">查看</Button></Stack>)}
   {!loading&&!files.length&&<Typography variant="body2">此合約尚無附件，請選檔上傳。</Typography>}
   <Button component="label" disabled={loading||uploading||busy}>{uploading?'上傳中…':'上傳租約或租金頁至此合約'}<input aria-label="上傳租約檔案" type="file" hidden disabled={loading||uploading||busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void upload(f);}}/></Button>
   <Typography variant="caption">上傳完成後，請勾選要關聯的附件，並依實際內容選擇「租金頁摘錄」或「完整合約」。</Typography>
  </>}
 </Stack>;
}
