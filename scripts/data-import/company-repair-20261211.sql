\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '10s';
LOCK TABLE tbl_energy_station, tbl_energy_landowner IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE company_repair_input (payload jsonb) ON COMMIT DROP;
INSERT INTO company_repair_input VALUES ($repair${"bindings": [{"name": "大村鄉公所公墓", "company": "辰宇能源", "meter": null, "sourceRows": [{"row": 10, "meter": "None", "name": "大村鄉公所公墓", "company": "辰宇"}]}, {"name": "貓兒干段1201地號", "company": "橡光能源", "meter": "19-91-7274-01-8", "sourceRows": [{"row": 12, "meter": "19-91-7274-01-8", "name": "貓兒干段1201地號", "company": "橡光"}]}, {"name": "大豐段239地號第一期", "company": "橡光能源", "meter": "19-91-6572-22-2", "sourceRows": [{"row": 13, "meter": "19-91-6572-22-2", "name": "大豐段239地號第一期", "company": "橡光"}]}, {"name": "英業達", "company": "京承能源", "meter": null, "sourceRows": [{"row": 103, "meter": "N/A", "name": "英業達", "company": "京承"}]}, {"name": "大豐段239地號第二期", "company": "橡光能源", "meter": "19-91-6572-22-2", "sourceRows": [{"row": 14, "meter": "19-91-6572-22-2", "name": "大豐段239地號第二期", "company": "橡光"}]}, {"name": "大豐段240地號第二期", "company": "橡光能源", "meter": "19-91-6544-02-3", "sourceRows": [{"row": 16, "meter": "19-91-6544-02-3", "name": "大豐段240地號第二期", "company": "橡光"}]}, {"name": "許厝寮段601-12地號第一期", "company": "橡光能源", "meter": "19-91-2298-86-7", "sourceRows": [{"row": 17, "meter": "19-91-2298-86-7", "name": "許厝寮段601-12地號第一期", "company": "橡光"}]}, {"name": "許厝寮段601-12地號第二期", "company": "橡光能源", "meter": "19-91-2298-86-7", "sourceRows": [{"row": 18, "meter": "19-91-2298-86-7", "name": "許厝寮段601-12地號第二期", "company": "橡光"}]}, {"name": "精中電", "company": "富迪能源", "meter": "06-48-7024-99-3", "sourceRows": [{"row": 122, "meter": "06-48-7024-99-3", "name": "精中電", "company": "富迪"}]}, {"name": "智慧森林", "company": "台灣電能發展", "meter": "10-57-1215-93-3", "sourceRows": [{"row": 123, "meter": "10-57-1215-93-3", "name": "智慧森林", "company": "台灣電能"}]}, {"name": "南投豐造", "company": "橡光能源", "meter": "17-10-7232-53-0", "sourceRows": [{"row": 124, "meter": "17-10-7232-53-0", "name": "南投豐造", "company": "橡光"}]}], "codes": {"京承能源": "002", "辰宇能源": "003", "富迪能源": "004", "旭孝電力": "007", "台灣電能發展": "010"}, "source": "核心資料大表及資產管理清單2026；EF代碼依使用者提供公司清單截圖已見項目，非SPV專案代碼"}$repair$);
CREATE TEMP TABLE binding_plan ON COMMIT DROP AS
SELECT s.id,s.name,s.spv_payee_id AS old_id,
 (SELECT min(p.id) FROM tbl_energy_landowner p WHERE p.organization_id=:org AND p.deleted_at IS NULL AND p.party_type='subsidiary' AND p.name=b->>'company' HAVING count(*)=1) AS new_id,
 b AS evidence
FROM company_repair_input i CROSS JOIN LATERAL jsonb_array_elements(i.payload->'bindings') b
JOIN tbl_energy_station s ON s.name=b->>'name' AND s.organization_id=:org AND s.deleted_at IS NULL
WHERE (SELECT count(*) FROM tbl_energy_station x WHERE x.name=s.name AND x.organization_id=:org AND x.deleted_at IS NULL)=1
 AND (NULLIF(s.customer_number,'') IS NULL OR NULLIF(b->>'meter','') IS NULL OR regexp_replace(s.customer_number,'[^0-9A-Za-z]','','g')=regexp_replace(b->>'meter','[^0-9A-Za-z]','','g'));
SELECT name,CASE WHEN new_id IS NULL THEN 'company_missing_or_ambiguous' WHEN old_id IS NULL THEN 'fill_binding' WHEN old_id=new_id THEN 'unchanged' ELSE 'conflict_kept' END AS result FROM binding_plan ORDER BY name;
\if :apply
UPDATE tbl_energy_station s SET spv_payee_id=b.new_id,
 data=COALESCE(s.data,'{}'::jsonb)||jsonb_build_object('companyBindingEvidence',b.evidence),updated_at=clock_timestamp()
FROM binding_plan b WHERE s.id=b.id AND b.old_id IS NULL AND b.new_id IS NOT NULL;
\endif
CREATE TEMP TABLE code_plan ON COMMIT DROP AS
SELECT s.id,s.name,p.id AS company_id,p.name AS company,
 NULLIF(btrim(s.data->'easyflowDefaults'->>'companyCode'),'') AS old_code,
 NULLIF(btrim(p.data->>'easyflowCompanyCode'),'') AS master_code,
 i.payload->'codes'->>p.name AS new_code
FROM tbl_energy_station s
LEFT JOIN binding_plan b ON b.id=s.id
JOIN tbl_energy_landowner p ON p.id=COALESCE(s.spv_payee_id,b.new_id) AND p.organization_id=s.organization_id AND p.deleted_at IS NULL AND p.party_type='subsidiary'
CROSS JOIN company_repair_input i
WHERE s.organization_id=:org AND s.deleted_at IS NULL AND i.payload->'codes'->>p.name IS NOT NULL;
SELECT company,count(*) AS stations,count(*) FILTER(WHERE old_code IS NULL AND (master_code IS NULL OR master_code=new_code)) AS fill_codes,
 count(*) FILTER(WHERE (old_code IS NOT NULL AND old_code<>new_code) OR (master_code IS NOT NULL AND master_code<>new_code)) AS conflicts_kept
FROM code_plan GROUP BY company ORDER BY company;
\if :apply
UPDATE tbl_energy_landowner p SET data=COALESCE(p.data,'{}'::jsonb)||jsonb_build_object('easyflowCompanyCode',c.new_code,'easyflowCompanyCodeSource','使用者提供的EF公司選擇清單截圖'),updated_at=clock_timestamp()
FROM (SELECT DISTINCT company_id,new_code FROM code_plan WHERE master_code IS NULL) c WHERE p.id=c.company_id;
UPDATE tbl_energy_station s SET data=jsonb_set(COALESCE(s.data,'{}'::jsonb),'{easyflowDefaults}',COALESCE(NULLIF(s.data->'easyflowDefaults','null'::jsonb),'{}'::jsonb)||jsonb_build_object('companyCode',c.new_code),true),updated_at=clock_timestamp()
FROM code_plan c WHERE s.id=c.id AND c.old_code IS NULL AND (c.master_code IS NULL OR c.master_code=c.new_code);
COMMIT;
\else
ROLLBACK;
\endif
