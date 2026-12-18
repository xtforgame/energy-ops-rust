import {PDFDocument} from '../mail-intake/node_modules/pdf-lib/es/index.js';
/** Merge approved page references only. Original files are never changed. */
export async function mergeInvoicePdf(plan,read){
 if(plan?.state!=='matched'||!Array.isArray(plan.parts)||plan.parts.length<2||plan.parts[0]?.role!=='tiannengBill'||plan.parts.slice(1).some(p=>p?.role!=='taipowerFeeList'))throw Error('invoice_attachment_pair_not_ready');
 if(plan.members?.some(m=>m.state!=='matched'||!m.parts?.some(p=>p.role==='taipowerFeeList')||m.parts.some(p=>!plan.parts.some(q=>q.role===p.role&&q.attachmentId===p.attachmentId&&p.pages.every(n=>q.pages.includes(n))))))throw Error('incomplete_invoice_group');
 const output=await PDFDocument.create(),sources=new Map(),seen=new Set();
 for(const part of plan.parts){
  if(!Number.isSafeInteger(part.attachmentId)||part.attachmentId<1||!Array.isArray(part.pages)||!part.pages.length)throw Error('invalid_invoice_attachment_reference');
  if(!sources.has(part.attachmentId))sources.set(part.attachmentId,await PDFDocument.load(await read(part.attachmentId)));
  const source=sources.get(part.attachmentId),indices=[];
  for(const page of part.pages){if(!Number.isSafeInteger(page)||page<1||page>source.getPageCount())throw Error('invoice_attachment_page_out_of_range');const key=part.attachmentId+':'+page;if(seen.has(key))throw Error('invoice_attachment_duplicate_page');seen.add(key);indices.push(page-1);}
  for(const page of await output.copyPages(source,indices))output.addPage(page);
 }
 output.setCreationDate(new Date(0));output.setModificationDate(new Date(0));output.setTitle('天能開立發票附件');return output.save({useObjectStreams:false});
}
