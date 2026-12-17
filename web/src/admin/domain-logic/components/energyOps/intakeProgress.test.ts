import {describe,it,expect} from 'vitest';
import {intakeProgress} from './intakeProgress';
describe('財務處理狀態',()=>{it('校對與審核分開且通過後接 EF',()=>{
 expect(intakeProgress({status:'supporting'})).toBe('佐證附件');
 expect(intakeProgress({status:'unclassified'})).toBe('待確認文件類型');
 expect(intakeProgress({status:'extracted',reviewStatus:'pendingReview'})).toBe('未校對');
 expect(intakeProgress({status:'extracted',reviewStatus:'reviewed'})).toBe('已校對，可送審');
 expect(intakeProgress({status:'submitted',reviewStatus:'reviewed'})).toBe('審核中');
 expect(intakeProgress({status:'submitted',approvalState:'approved'})).toBe('審核通過，接續 EF');
});});
