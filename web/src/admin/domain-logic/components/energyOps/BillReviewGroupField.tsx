import {useState} from 'react';
import {Alert,MenuItem,TextField} from '@mui/material';
import {energyHttp} from '@/api/energy';

export default function BillReviewGroupField({base,billId,value,editable,onSaved}:{
 base:string;billId:number;value:string|null;editable:boolean;onSaved:()=>void|Promise<void>;
}) {
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState(false);
 return <>
  <TextField select fullWidth sx={{mb:2}} label="資料審核組別" value={value??''} disabled={!editable||saving}
   helperText="組內任一人確認即可。其他購電公司的單據請確認承辦組別，不依公司名稱猜測；租金另走租金作業。"
   onChange={async e=>{setSaving(true);setError(false);try{
    await energyHttp.patch(`${base}/bills/${billId}`,{reviewGroup:e.target.value});await onSaved();
   }catch{setError(true);}finally{setSaving(false);}}}>
   <MenuItem value="" disabled>待確認承辦組別</MenuItem>
   <MenuItem value="bill-reviewers">台電電費單審核人員</MenuItem>
   <MenuItem value="tianneng-reviewers">天能電費單審核人員</MenuItem>
  </TextField>
  {error&&<Alert severity="error">審核組別未儲存，請重新載入確認權限及單據狀態後再試。</Alert>}
 </>;
}
