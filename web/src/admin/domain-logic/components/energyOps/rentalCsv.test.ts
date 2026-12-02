import {it,expect} from 'vitest';
import {rentalCsv} from './rentalCsv';
it('exports rental values, zeros and attachment roles',()=>{
 const csv=rentalCsv({stationId:1,stationName:'測試',periodStart:'2026-10-01',periodEnd:'2026-10-31',payee:'地主',grossRent:'12982',application:{fields:{companyCode:'002',summary:'中文,摘要\n第二行',paymentDate:'2026-11-15'},state:'dataConfirmed'},sourceAttachments:[{id:3,originalFilename:'電費.pdf'}],leaseEvidence:{attachmentIds:[4]},lines:[]});
 expect(csv).toContain('"applicationKind","申請用途","rent"');expect(csv).toContain('"companyCode","公司代碼","002"');expect(csv).toContain('12982');expect(csv).toContain('電費.pdf');expect(csv).toContain('lease');
 expect(rentalCsv({grossRent:null,application:{fields:{amount:'123'}},lines:[]})).toContain('"amount","6. 總金額",""');
});
