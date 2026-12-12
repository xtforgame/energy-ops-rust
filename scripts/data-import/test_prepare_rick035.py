import json,subprocess,sys,tempfile,unittest
from pathlib import Path
import openpyxl
class ExemptionImportTest(unittest.TestCase):
 def test_exempt_without_project_is_included_and_existing_rule_is_preserved(self):
  with tempfile.TemporaryDirectory() as d:
   d=Path(d); w=openpyxl.Workbook();s=w.active
   for row,meter in [(7,'01-23-4567-89-0'),(8,'11-23-4567-89-0')]:
    s.cell(row,1,meter);s.cell(row,2,'測試免租案'+str(row));s.cell(row,6,'不需付租金（業主自建案）')
   s.cell(6,29,'專案編號')
   s.cell(9,29,'113RZZ0004');s.cell(9,2,'有專案無電號');s.cell(9,6,'不需付租金（業主自建案）')
   w.save(d/'core.xlsx')
   old={'sourceKey':'existing','sourceProjectCode':'old','sourceMeter':'11-23-4567-89-0','leaseEvidence':{'status':'missing','attachmentIds':[]},'notes':['保留原始註記']}
   (d/'old.json').write_text(json.dumps({'items':[{'customerNumber':'11-23-4567-89-0','after':old}]}),encoding='utf8')
   subprocess.run([sys.executable,str(Path(__file__).with_name('prepare-rick035.py')),str(d/'core.xlsx'),str(d/'old.json'),str(d/'out.json')],check=True,capture_output=True)
   items=json.loads((d/'out.json').read_text(encoding='utf8'))['items'];self.assertEqual(len(items),3);self.assertIsNone(items[2]["customerNumber"]);self.assertEqual(items[2]["projectCode"],"113RZZ0004")
   for i in items:self.assertFalse(i['after']['rentRequired']);self.assertEqual(i['after']['calculationType'],'notApplicable');self.assertEqual(i['after']['sourceMissing'],[])
   self.assertEqual(items[1]['after']['notes'],['保留原始註記']);self.assertEqual(items[1]['after']['sourceKey'],'existing')
if __name__=='__main__':unittest.main()
