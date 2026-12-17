import React from 'react';
import {Alert,Button,Dialog,DialogActions,DialogContent,DialogTitle,MenuItem,Stack,TextField,Typography} from '@mui/material';
import {energyHttp} from '@/api/energy';
import type {Contract} from './RuleCatalogue';

export function matchContract(file:string,rows:Contract[]){
 const stem=file.replace(/\.pdf$/i,'').trim();
 const matches=rows.filter(c=>c.contractNo&&(stem===c.contractNo||stem.startsWith(c.contractNo+'_')));
 return matches.length===1?matches[0].id:0;
}

type Item={file:File;id:number;status:string};
export function ContractBatch({rows,base,reload}:{rows:Contract[];base:string;reload:()=>void}){
 const [items,set]=React.useState<Item[]>([]);
 const [busy,wait]=React.useState(false);
 const duplicate=(it:Item)=>items.some(o=>o!==it&&it.id===o.id&&it.file.name===o.file.name);
 async function run(){
  wait(true);
  const next=items.slice();
  try{
   for(const [i,item] of items.entries()){
    if(item.status||!item.id||duplicate(item))continue;
    let status='無法查核原件，未上傳';
    try{
     const url=base+'/contracts/'+item.id+'/attachments';
     const res=await energyHttp.get(url);
     if(!Array.isArray(res.data))throw Error();
     if(res.data.some((a:{originalFilename:string})=>a.originalFilename===item.file.name))status='同名原件已存在，未覆蓋';
     else{
      const data=new FormData();data.append('file',item.file,item.file.name);
      status='結果待查，請先核對合約原件';
      await energyHttp.post(url,data);status='已上傳';
     }
    }catch{/* Preserve the stage, never replay a request with an unknown outcome. */}
    next[i]={...item,status};set(next.slice());
   }
  }finally{wait(false);reload();}
 }
 const pending=items.filter(it=>!it.status);
 return <><Button component="label" variant="outlined">批次掛接舊約 PDF
 <input hidden multiple type="file" accept=".pdf" onChange={e=>{
   set(Array.from(e.target.files??[]).map(file=>({file,id:matchContract(file.name,rows),status:/\.pdf$/i.test(file.name)&&file.size?'':'略過空檔或非 PDF'})));e.target.value='';
 }}/></Button>
 <Dialog open={!!items.length} fullWidth maxWidth="md" onClose={()=>!busy&&set([])}>
 <DialogTitle>核對舊約附件</DialogTitle><DialogContent dividers>
 <Alert severity="info">依「合約編號.pdf」或「合約編號_說明.pdf」預選唯一合約。請逐份確認，重複檔名不覆蓋。上傳只新增附件，保留原有效期與計算條件。</Alert>
 {items.map((it,i)=><Stack key={i} gap={1} my={2}>
 <Typography>{it.file.name}　{it.status||(duplicate(it)?'同批同名，請重新選檔':'')}</Typography>
 <TextField select size="small" disabled={busy||!!it.status} value={it.id} label="對應合約" onChange={e=>set(items.map((o,j)=>i===j?{...o,id:Number(e.target.value)}:o))}>
 <MenuItem value={0}>請選擇合約</MenuItem>{rows.map(c=><MenuItem key={c.id} value={c.id}>{c.contractNo} · {c.stations.map(s=>s.name).join('、')} · {c.validFrom} ～ {c.validTo||'未定'}</MenuItem>)}</TextField>
 </Stack>)}</DialogContent><DialogActions>
 <Button disabled={busy} onClick={()=>set([])}>關閉</Button>
 <Button variant="contained" disabled={busy||!pending.length||pending.some(it=>!it.id||duplicate(it))} onClick={run}>確認掛接 {pending.length} 份</Button>
 </DialogActions></Dialog></>;
}
