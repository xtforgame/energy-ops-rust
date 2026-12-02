function Get-IntakeCredential {
    param([string]$Directory, [string]$BaseUrl, [int]$OrgId)
    $file=Join-Path $Directory 'platform.private.json'
    if(Test-Path -LiteralPath $file){
        $settings=Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
        if($settings.baseUrl.TrimEnd('/') -ne $BaseUrl.TrimEnd('/') -or [int]$settings.orgId -ne $OrgId){
            throw '私人帳密綁定的平台網址或組織不符，未傳送帳密。請修改 platform.private.json。'
        }
        if(-not $settings.username -or -not $settings.password){throw '私人帳密設定不完整。'}
        $secure=ConvertTo-SecureString -String $settings.password -AsPlainText -Force
        return New-Object System.Management.Automation.PSCredential($settings.username,$secure)
    }
    return Get-Credential -Message '輸入平台帳號（不是 Outlook 信箱密碼）'
}
