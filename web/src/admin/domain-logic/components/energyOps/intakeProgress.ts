export function intakeProgress(i:{retainedKind?:string|null;status?:string;reviewStatus?:string|null;approvalState?:string|null}):string {
 if(i.status==='unclassified')return '待確認文件類型';
 if(i.status==='recognizing'||i.status==='uploaded')return '辨識中';
 if(i.status==='discarded')return '已排除';
 if(i.status==='supporting')return i.retainedKind?'僅保留原檔':'佐證附件';
 if(i.approvalState==='approved')return '審核通過，接續 EF';
 if(i.approvalState==='rejected')return '已退回';
 if(i.status==='submitted')return '審核中';
 if(i.status==='failed')return '辨識失敗，待處理';
 if(i.status==='unmatched'||i.reviewStatus==='pendingMatch')return '待對應案場';
 if(i.reviewStatus==='reviewed')return '已校對，可送審';
 return '未校對';
}
