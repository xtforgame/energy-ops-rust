// Deliberately local-only: real EF fill must not be inferred from a simulator pass.
export async function fillMock(frame,plan,attachments){
 const u=new URL(frame.url());if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname))throw Error('只允許本地模擬表單');
 if(await frame.locator('[data-ef-mock="true"]').count()!==1)throw Error('缺少模擬環境標記');
 const results=[];
 for(const op of plan.operations){
  const control=frame.locator(op.selector);
  if(await control.count()!==1)throw Error('定位不唯一：'+op.key);
  if(op.kind==='radio')await control.check();else await control.fill(op.value);
  const actual=op.kind==='radio'?await control.isChecked():await control.inputValue();
  if(actual!==(op.kind==='radio'?true:op.value))throw Error('讀回不一致：'+op.key);
  results.push({...op,actual,status:'matched'});
 }
 if(plan.type==='payment')for(const line of plan.lines){
  await frame.locator('#MasterPage_MasterPageContent_odmfa002b007_txt').fill(line.description);
  await frame.locator('#MasterPage_MasterPageContent_odmfa002b006_ddl').selectOption({label:line.currency??'TWD'});
  await frame.locator('#MasterPage_MasterPageContent_odmfa002b005_txt').fill(String(line.amount));
  await frame.locator('#MasterPage_MasterPageContent_GridUserControl1_btnType25Add').click();
 }
 const lines=await frame.locator('#mock-lines').evaluate(e=>JSON.parse(e.textContent||'[]'));
 if(plan.type==='payment'&&JSON.stringify(lines)!==JSON.stringify(plan.lines.map(l=>({description:l.description,currency:l.currency??'TWD',amount:String(l.amount)}))))throw Error('明細讀回不符');
 // Actual attachment entry is not captured yet. This tests file transport only.
 const verified=attachments.filter(a=>a.status==='verified');
 await frame.locator('#mock-upload').setInputFiles(verified.map(a=>a.path));
 const files=await frame.locator('#mock-upload').evaluate(e=>Array.from(e.files).map(f=>({name:f.name,size:f.size})));
 if(files.length!==verified.length||files.some((f,i)=>f.size!==verified[i].bytes))throw Error('附件讀回不符');
 return {operations:results,lines,files,unmapped:plan.unmapped,liveEFVerified:false,submitted:false};
}
