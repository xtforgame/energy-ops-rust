def terms():
    # 10.5% 已含租金稅，未稅租金 7,486 加 374，不能再外加。
    return dict(sourceConflicts=[],payee='滿庭芳床業有限公司',payeeKind='company',basis='untaxed',
        percent='10.5',taxMode='included',taxPercent='5',rounding='total',invoiceTiming='before',
        paymentDeadline='台電公司電費單送達日之次月25日前匯付，年度保證另依契約結算。',
        paymentDeadlineSource='京承_滿庭芳付款申請_20260401.pdf 第1頁第三條，付款 AE28',
        verifiedSettlementPeriods=[dict(start='2026-01-16',end='2026-03-16',transfer=False,formulaConfirmed=True,source='滿庭芳付款原件第1、2頁')],
        verifiedWorksheet=dict(file='京承_滿庭芳付款申請_20260401.pdf',pages=[1,2],income=74860,contractPercent='10.5',worksheetBase=7486,worksheetGross=7860,baseRent=7486,tax=374,grossRent=7860,periodStart='2026-01-16',periodEnd='2026-03-16',conflict=False))
