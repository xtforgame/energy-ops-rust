import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {installDialogPolicy, handoffToOperator} from '../operator-handoff.mjs';

test('two forms: explicit end closes all owned pages and advances; stop ends polling', async()=>{
 for(const action of ['next','stop']){
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
   const context=await browser.newContext();const policy=installDialogPolicy(context);
   const page=await context.newPage();await page.setContent('<input value="test"><button id="save">save</button><button id="submit">submit</button>');
   await page.evaluate(()=>{window.writes=0;document.querySelectorAll('button').forEach(b=>b.onclick=()=>window.writes++);});
   const popup=await context.newPage();
   const pending=handoffToOperator({browser,context,page,policy});
   await assert.doesNotReject(async()=>{
    for(let i=0;i<100&&!context.pages().some(p=>p!==page&&p!==popup&&p.url().startsWith('data:'));i++)await new Promise(r=>setTimeout(r,30));
   });
   const control=context.pages().find(p=>p!==page&&p!==popup);
   await control.locator('#ack').waitFor();
   assert.equal(await control.locator('#next').isDisabled(),true);
   assert.equal(await page.evaluate(()=>window.writes),0);
   await control.locator('#ack').check();
   await control.locator('#'+action).click();
   const result=await pending;
   assert.equal(result.action,action);assert.equal(result.saved,false);assert.equal(result.submitted,false);
   assert.equal(browser.isConnected(),false);
  }finally{await browser.close();}
 }
});

test('operator closing form with beforeunload is allowed; disconnect is not successful submission',async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const context=await browser.newContext();const policy=installDialogPolicy(context);
  const page=await context.newPage();await page.setContent('<button>activate</button>');await page.click('button');
  await page.evaluate(()=>window.onbeforeunload=()=> 'unsaved');
  const pending=handoffToOperator({browser,context,page,policy});
  await page.close({runBeforeUnload:true});
  const result=await pending;assert.equal(result.action,'window_closed');assert.equal(result.submitted,false);
 }finally{await browser.close();}
});
