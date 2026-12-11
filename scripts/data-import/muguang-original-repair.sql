\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='10s';
LOCK TABLE tbl_energy_landowner,tbl_energy_station IN SHARE ROW EXCLUSIVE MODE;
-- 原件：114.12.01-114.12.31_電能躉售電費通知單_暮光(永冠)_115.01.28(傳真影本).pdf 第1頁。
-- 確認公司全名與統編；沒有 EF 公司代碼，不以統編或專案代碼代填。
INSERT INTO tbl_energy_landowner(organization_id,name,tax_id,party_type,status,note)
SELECT :org,'暮光能源股份有限公司','85089429','subsidiary','active','原始台電單第1頁：電號07-72-9900-02-4；EF公司代碼尚未提供'
WHERE NOT EXISTS(SELECT 1 FROM tbl_energy_landowner WHERE organization_id=:org AND deleted_at IS NULL AND (name='暮光能源股份有限公司' OR tax_id='85089429'));
WITH candidate AS (
 SELECT min(id) id FROM tbl_energy_landowner WHERE organization_id=:org AND deleted_at IS NULL AND name='暮光能源股份有限公司' AND tax_id='85089429' AND party_type='subsidiary' HAVING count(*)=1
)
UPDATE tbl_energy_station s SET spv_payee_id=c.id,updated_at=clock_timestamp(),data=COALESCE(data,'{}'::jsonb)||jsonb_build_object('companyBindingEvidence','暮光(永冠)115.01.28台電原檔第1頁，電號07-72-9900-02-4')
FROM candidate c WHERE s.organization_id=:org AND s.deleted_at IS NULL AND s.spv_payee_id IS NULL AND (regexp_replace(s.customer_number,'[^0-9]','','g')='07729900024' OR EXISTS(SELECT 1 FROM tbl_energy_station_meter m WHERE m.station_id=s.id AND m.organization_id=s.organization_id AND m.deleted_at IS NULL AND m.customer_number_key='07729900024'));
SELECT s.name,p.name company,p.tax_id,p.data->>'easyflowCompanyCode' ef_code FROM tbl_energy_station s LEFT JOIN tbl_energy_landowner p ON p.id=s.spv_payee_id WHERE s.organization_id=:org AND s.deleted_at IS NULL AND (regexp_replace(s.customer_number,'[^0-9]','','g')='07729900024' OR EXISTS(SELECT 1 FROM tbl_energy_station_meter m WHERE m.station_id=s.id AND m.organization_id=s.organization_id AND m.deleted_at IS NULL AND m.customer_number_key='07729900024'));
\if :apply
COMMIT;
\else
ROLLBACK;
\endif
