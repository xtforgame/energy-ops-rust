import {Stack,MenuItem,TextField,Typography} from '@mui/material';
import type {Answers} from './groups';

export function PaymentScope({a,onChange}:{a:Answers;onChange:(key:string,value:any)=>void}){
 const group=a.paymentGroup;
 const mode=a.scopeMode??group?.calculation??a.paymentMode??'legacy';
 const fixed=a.calculationType==='fixed';
 const multi=['monthlyThenTax','monthlyTaxThenSum','fixedGroupOnce'].includes(mode);
 const field=(k:string,label:string,initial='')=><TextField label={label} value={a[k]??initial} onChange={e=>onChange(k,e.target.value)}/>;
 return <Stack gap={2} my={2}>
  <Typography variant="h6">本規則如何請款</Typography>
  <TextField select label="付款方式與取整" value={mode} onChange={e=>onChange('scopeMode',e.target.value)}>
   <MenuItem value="legacy">沿用同案同期合併</MenuItem>
   <MenuItem value="separate">本收款人獨立請款</MenuItem>
   {mode==='aggregateThenRound'&&<MenuItem value={mode}>既有跨案收入合計後取整</MenuItem>}
   {fixed&&<MenuItem value="fixedGroupOnce">多案共用同一固定總額，只付一次</MenuItem>}
   {!fixed&&<MenuItem value="monthlyThenTax">逐電號逐月取整，整期合計後加稅</MenuItem>}
   {!fixed&&<MenuItem value="monthlyTaxThenSum">逐電號逐月取整，每月合計計稅後加總</MenuItem>}
  </TextField>
  {multi&&<>
   <Typography>請在每個成員的規則填入同一組資料。固定租金請填整組總額。逐月計租須選比例租金、外加稅及完整月份。</Typography>
   {field('scopeKey','付款群組代碼',group?.key)}
   {field('scopeSource','合併付款依據',group?.source)}
   {field('scopeMeters','全部成員電號（以逗號分隔）',group?.meters?.join('、'))}
   {field('scopeRepresentative','代表案場電號',group?.representativeMeter)}
  </>}
 </Stack>;
}
