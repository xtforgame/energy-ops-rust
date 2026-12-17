import {it,expect} from 'vitest';
import {unzipSync,strFromU8} from 'fflate';
import {makeHandoffPackage} from './handoffPackage';
it('includes each attachment once, sanitizes paths, and states actual failures',async()=>{
 const r=await makeHandoffPackage('<h1>預覽</h1>',[{id:1},{id:1},{id:2}],async id=>{if(id===2)throw Error('denied');return {bytes:new Uint8Array([37,80,68,70]).buffer,filename:'../../原單.pdf'};},['完整租約待補']);
 const files=unzipSync(r.bytes);expect(Object.keys(files)).toHaveLength(3);
 const manifest=strFromU8(files['附件與缺件清單.txt']);expect(manifest).toContain('完整租約待補');expect(manifest).toContain('附件 #2 下載失敗');
 expect(Object.keys(files).filter(x=>x.startsWith('附件/'))[0]).not.toContain('../');expect(r.failures).toHaveLength(1);
});

it('keeps all source references but stores identical rental documents only once',async()=>{
 const r=await makeHandoffPackage('核對',[26,27,28].map(id=>({id,filename:'北港.pdf'})),async id=>({bytes:new Uint8Array([37,80,68,id===28?71:70]).buffer}),[]);
 const files=unzipSync(r.bytes);
 expect(Object.keys(files).filter(n=>n.startsWith('附件/'))).toHaveLength(2);
 expect(strFromU8(files['附件與缺件清單.txt'])).toContain('附件 #27 與 附件/26-北港.pdf');
});
