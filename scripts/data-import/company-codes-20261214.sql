\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='10s';
LOCK TABLE tbl_energy_landowner,tbl_energy_station IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE ef_verified(short text PRIMARY KEY,company text UNIQUE,code text UNIQUE CHECK(code ~ '^[0-9]{3}$')) ON COMMIT DROP;
INSERT INTO ef_verified VALUES
('綠順','綠順科技股份有限公司','049'),
('橡光能源','橡光能源股份有限公司','013'),
('綠青','綠青能源股份有限公司','050'),
('恩富資本','恩富資本太陽能股份有限公司','016'),
('帝崴電力','帝崴電力股份有限公司','034'),
('京杰能源','京杰能源股份有限公司','029'),
('暮光能源','暮光能源股份有限公司','022'),
('光量','光量能源股份有限公司','014');
INSERT INTO tbl_energy_landowner(organization_id,name,party_type,status,note)
SELECT :org,company,'subsidiary','active','EF 公司清單 2026-12-14'
FROM ef_verified v WHERE code='014' AND NOT EXISTS(SELECT 1 FROM tbl_energy_landowner WHERE organization_id=:org AND deleted_at IS NULL AND name IN (v.short,v.company));
CREATE TEMP TABLE ef_link ON COMMIT DROP AS
SELECT v.*,p.id,p.data->>'easyflowCompanyCode' old FROM ef_verified v JOIN tbl_energy_landowner p ON p.name IN(v.short,v.company)
WHERE p.organization_id=:org AND p.deleted_at IS NULL AND p.party_type='subsidiary';
CREATE UNIQUE INDEX ON ef_link(code);
CREATE TEMP TABLE ef_mismatch ON COMMIT DROP AS
SELECT v.code FROM ef_link v JOIN tbl_energy_landowner p ON p.organization_id=:org AND p.deleted_at IS NULL AND p.party_type='subsidiary' AND p.id<>v.id AND p.data->>'easyflowCompanyCode'=v.code
UNION SELECT v.code FROM ef_link v JOIN tbl_energy_station s ON s.spv_payee_id=v.id WHERE s.organization_id=:org AND s.deleted_at IS NULL AND NULLIF(trim(s.data->'easyflowDefaults'->>'companyCode'),'')<>v.code
UNION SELECT code FROM ef_link WHERE NULLIF(trim(old),'')<>code;
DO $$ BEGIN
 IF (SELECT count(*) FROM ef_link)<>8 OR EXISTS(SELECT 1 FROM ef_mismatch) THEN RAISE EXCEPTION 'Company identity missing or code conflict; no changes';END IF;
END $$;
UPDATE tbl_energy_station s SET spv_payee_id=l.id,updated_at=clock_timestamp()
FROM ef_link l WHERE l.code='014' AND s.organization_id=:org AND s.deleted_at IS NULL AND s.project_code='112RGL0001' AND s.name='嘉義義竹室內型漁電共生案' AND s.spv_payee_id IS NULL AND COALESCE(NULLIF(trim(s.data->'easyflowDefaults'->>'companyCode'),''),'014')='014';
SELECT count(*)=1 AS unique_yizhu FROM tbl_energy_station s LEFT JOIN ef_link l ON s.spv_payee_id=l.id WHERE s.organization_id=:org AND s.deleted_at IS NULL AND s.project_code='112RGL0001' AND s.name='嘉義義竹室內型漁電共生案' AND l.code='014' \gset
\if :unique_yizhu
\else
DO $$ BEGIN RAISE EXCEPTION 'Confirm Yizhu company link';END $$;
\endif
UPDATE tbl_energy_landowner p SET data=COALESCE(p.data,'{}'::jsonb)||jsonb_build_object('easyflowCompanyCode',l.code,'easyflowCompanyName',l.company,'easyflowCompanyCodeSource','EF 公司清單 2026-12-14'),updated_at=clock_timestamp(),
note=replace(p.note,'；EF公司代碼尚未提供','')
FROM ef_link l WHERE p.id=l.id AND (l.old IS DISTINCT FROM l.code OR p.data->>'easyflowCompanyName' IS DISTINCT FROM l.company);
UPDATE tbl_energy_station s SET data=jsonb_set(COALESCE(s.data,'{}'::jsonb),'{easyflowDefaults}',COALESCE(NULLIF(s.data->'easyflowDefaults','null'::jsonb),'{}'::jsonb)||jsonb_build_object('companyCode',l.code)),updated_at=clock_timestamp()
FROM ef_link l WHERE s.organization_id=:org AND s.deleted_at IS NULL AND s.spv_payee_id=l.id AND NULLIF(trim(s.data->'easyflowDefaults'->>'companyCode'),'') IS NULL;
SELECT l.code,l.company,count(s.id) FROM ef_link l LEFT JOIN tbl_energy_station s ON s.spv_payee_id=l.id AND s.deleted_at IS NULL AND s.organization_id=:org AND s.data->'easyflowDefaults'->>'companyCode'=l.code GROUP BY l.code,l.company ORDER BY l.code;
\if :apply
COMMIT;
\else
ROLLBACK;
\endif
