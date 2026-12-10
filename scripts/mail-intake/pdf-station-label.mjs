import fs from 'node:fs/promises';
import path from 'node:path';
import {PDFDocument,rgb,degrees} from 'pdf-lib';
import {PDFDocument as EncryptedPDFDocument} from '@cantoo/pdf-lib';
import fontkit from '@pdf-lib/fontkit';

// New derivative only: source bytes never change. Added margin avoids covering the bill.
export async function labelStationPdf(bytes,station,{fontPath}={}){
 if(!station?.trim()||station.length>240)throw Error('invalid_station_label');
 // Variable CJK fonts can extract correct text while painting missing glyphs after subsetting.
 const candidates=fontPath?[fontPath]:['kaiu.ttf'].map(n=>path.join(process.env.SystemRoot||'C:/Windows','Fonts',n));
 let fontBytes;for(const p of candidates){try{fontBytes=await fs.readFile(p);break;}catch(e){if(e.code!=='ENOENT')throw e;}}
 if(!fontBytes)throw Error('chinese_font_missing');
 let src;try{src=await PDFDocument.load(bytes);}catch(e){
  if(!/encrypted/i.test(e.message))throw e;
  // Authenticate only with an empty open password; never ignore encrypted streams.
  const decrypted=await EncryptedPDFDocument.load(bytes,{password:''});
  const normalized=await decrypted.save();
  src=await PDFDocument.load(normalized);
 }if(!src.getPageCount())throw Error('empty_pdf');
 const out=await PDFDocument.create();out.registerFontkit(fontkit);out.setCreationDate(new Date(0));out.setModificationDate(new Date(0));
 const font=await out.embedFont(fontBytes,{subset:true});
 const title=`案場：${station}`;const chars=new Set(font.getCharacterSet());
 if([...title].some(c=>!chars.has(c.codePointAt(0))))throw Error('station_font_missing_glyph');
 for(const p of src.getPages()){
  const crop=p.getCropBox(),rawW=crop.width,rawH=crop.height;
  const angle=((p.getRotation().angle%360)+360)%360;
  if(![0,90,180,270].includes(angle))throw Error('unsupported_page_rotation');
  const w=angle%180?rawH:rawW,h=angle%180?rawW:rawH;
  if(w<100||h<100)throw Error('pdf_page_too_small');
  const embedded=await out.embedPage(p,{left:crop.x,bottom:crop.y,right:crop.x+rawW,top:crop.y+rawH});
  const page=out.addPage([w,h+64]);
  const placement={0:{x:0,y:0},90:{x:0,y:rawW},180:{x:rawW,y:rawH},270:{x:rawH,y:0}}[angle];
  page.drawPage(embedded,{...placement,rotate:degrees(-angle),width:rawW,height:rawH});
  let size=16;while(size>8&&font.widthOfTextAtSize(title,size)>w-32)size-=0.5;
  if(font.widthOfTextAtSize(title,size)>w-32)throw Error('station_label_too_long');
  page.drawText(title,{x:16,y:h+36,size,font,color:rgb(.1,.2,.3)});
  page.drawText('案場加註歸檔副本｜原始附件另行保留',{x:16,y:h+14,size:9,font,color:rgb(.4,.4,.4)});
 }
 out.setTitle(title);out.setProducer('EnergyOps station archive copy');
 return Buffer.from(await out.save());
}
