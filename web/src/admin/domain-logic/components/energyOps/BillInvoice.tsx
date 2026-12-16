import * as React from 'react';
import {Alert,Button,Dialog,DialogTitle,DialogContent,DialogActions,Stack,TextField,Typography} from '@mui/material';
import {energyHttp} from '@/api/energy';
import type {BillRow} from './BillsPage';

export type Ledger={combined:boolean;leader:number;received?:string;destination?:string;archiveState?:string;
  invoices?:{id:number;name:string;net:string;issued:string;destination?:string;state?:string}[]};
export function BillInvoice({bill,base,reload,station}:{bill:BillRow;base:string;reload:()=>Promise<void>;station:string}){
  const [open,setOpen]=React.useState(false);
  const [issued,setIssued]=React.useState('');
  const [net,setNet]=React.useState('');
  const [file,setFile]=React.useState<File>();
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState('');
  const {invoices,combined,leader,destination}=bill.ledger??{};
  const netOnBill=bill.detailFields?.purchaseEnergyFee;
  const expected=['renewableSurplus','retailerSale'].includes(bill.docType??'');
  async function save(){
    if(!file||busy)return;
    setBusy(true);
    try{
      const form=new FormData();form.append('file',file);
      await energyHttp.post(base+'/bills/'+bill.id+'/invoice-pdf',form,{params:{net,issued}});
      await reload();setOpen(false);
    }catch(e:any){
      setError(e?.response?.status===409?'這份發票已歸檔，請重新整理。':e?.response?.status===403?'目前帳號無上傳權限。':'歸檔失敗，請檢查 PDF、日期與未稅金額。');
    }finally{setBusy(false);}
  }
  return <Stack alignItems="flex-start">
    {invoices?.length?<>{combined&&<small>合併開票 #{leader}</small>}<strong>{Number(invoices[0].net).toLocaleString('zh-TW')}</strong>{invoices[0].issued}</>:expected?'尚未登錄':'—'}
    <Button size="small" onClick={()=>{setError('');setIssued('');setFile(undefined);setNet(expected&&!combined?String(netOnBill??''):'');setOpen(true);}}>發票與歸檔{invoices?.length?' ('+invoices.length+')':''}</Button>
    {open&&<Dialog open onClose={()=>!busy&&setOpen(false)} fullWidth maxWidth="sm">
      <DialogTitle>{station} · 發票與歸檔</DialogTitle>
      <DialogContent dividers><Stack spacing={2}>
        <Typography>{bill.customerNumberRaw}　{bill.billingPeriodStart} ～ {bill.billingPeriodEnd}</Typography>
        <Typography sx={{overflowWrap:'anywhere'}}>電費單公槽位置　{destination||'尚無歸檔路徑，請查看「公槽歸檔」'}</Typography>
        {combined&&<Alert severity="info">同一份轉供單共用發票，請登錄整張發票金額。各電號不可重複加總。</Alert>}
        <Typography variant="subtitle1">平台發票紀錄（未稅）</Typography>
        {invoices?.map(doc=><div key={doc.id}><a href={base+'/attachments/'+doc.id+'/download'}>{doc.issued}　{doc.net} 元　下載 {doc.name}</a><Typography variant="body2" sx={{overflowWrap:'anywhere'}}>公槽　{doc.destination||'尚未同步，請至公槽歸檔查看進度'}</Typography></div>)}
        <Typography variant="body2">請依實際發票登錄，保留歷次檔案。啟用公槽後，由背景工具同步。此處不會開立發票或送出 EF。</Typography>
        <TextField type="datetime-local" label="發票開立時間（台灣）" slotProps={{inputLabel:{shrink:true}}} value={issued} onChange={e=>setIssued(e.target.value)}/>
        <TextField label="實際開立金額（未稅）" value={net} onChange={e=>setNet(e.target.value)} helperText={expected&&netOnBill!=null?'本電號購電電費（未稅） '+netOnBill+' 元，請核對實際發票。':''}/>
        <input aria-label="發票 PDF" type="file" accept="application/pdf" onChange={e=>setFile(e.target.files?.[0])}/>
        {error&&<Alert severity="error">{error}</Alert>}
      </Stack></DialogContent>
      <DialogActions><Button disabled={busy} onClick={()=>setOpen(false)}>關閉</Button>
        <Button variant="contained" disabled={busy||!issued||!file||!/^\d+(\.\d{1,2})?$/.test(net)} onClick={save}>歸檔到平台</Button></DialogActions>
    </Dialog>}
  </Stack>;
}
