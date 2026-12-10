export function intakeProgress(i:{status?:string;reviewStatus?:string|null;approvalState?:string|null}):string {
 if(i.status==='discarded')return '已排除';
 if(i.status==='supporting')return '佐證附件';
 if(i.approvalState==='approved')return '審核通過，接續 EF';
 if(i.approvalState==='rejected')return '已退回';
 if(i.status==='submitted')return '審核中';
 if(i.status==='failed')return '辨識失敗，待處理';
 if(i.status==='unmatched'||i.reviewStatus==='pendingMatch')return '待對應案場';
 if(i.reviewStatus==='reviewed')return '已校對，可送審';
 return '未校對';
}
