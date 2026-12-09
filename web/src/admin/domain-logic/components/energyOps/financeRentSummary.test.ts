import {describe,it,expect} from 'vitest';
import {financeRentSummary,financeRentNotices,financeRentHtml} from './financeRentSummary';
describe('finance rental summary',()=>{
it('shows formula and single bill trial even with a complete cycle; missing cycle is independent',()=>{
 const r={grossRent:'5400',sourceContributions:[{income:10000,sourceContributionRaw:'1800',formulaSummary:'未稅收入 × 18%',start:'2026-11-01',end:'2026-11-30'}]};
 expect(financeRentHtml(r)).toContain('1,800');expect(financeRentHtml(r)).toContain('未稅收入 × 18%');expect(financeRentHtml(r)).toContain('5,400');
});
it('shows fixed monthly reference without inventing bill income',()=>{
 expect(financeRentHtml({grossRent:null,sourceContributions:[{sourceContributionRaw:'8000',trialLabel:'每月固定租金試算',formulaSummary:'固定租金 8000 / month'}]})).toContain('8,000');
});
it('shows known contribution and actionable gaps without internal income errors',()=>{const r={grossRent:null,sourceContributions:[{income:127848,sourceContributionRaw:'19292.2632',start:'2026-06-09',end:'2026-08-10'}],financeSummary:{missing:['請確認半年結算的起訖日期，再核對這張跨期單據歸屬。']},issues:['缺少試算收入 incomeAmount']};expect(financeRentSummary(r).amounts[0].sourceContributionRaw).toBe('19292.2632');expect(financeRentNotices(r)).not.toContain('缺少試算收入 incomeAmount');expect(financeRentHtml(r)).toContain('19,292.2632');expect(financeRentHtml(r)).toContain('起訖');});
it('keeps zero as known, does not invent a payable',()=>{const r={grossRent:null,sourceContributions:[{income:0,sourceContributionRaw:'0'}]};expect(financeRentSummary(r).amounts.length).toBe(1);expect(financeRentHtml(r)).toContain('尚未結算');});
it('uses final amount only when available',()=>expect(financeRentHtml({grossRent:'12982',sourceContributions:[]})).toContain('12,982'));
});
