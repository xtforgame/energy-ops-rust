"""Export previews from the isolated upgraded fixture, without approval or EF tasks."""
import http.cookiejar,json,pathlib,subprocess,sys,urllib.request
root=pathlib.Path(sys.argv[1]);root.mkdir(parents=True,exist_ok=True)
def run(*args):return subprocess.check_output(args)
env=dict(x.split('=',1) for x in json.loads(run('docker','inspect','energy-delivery-update-rehearsal-platform-1'))[0]['Config']['Env'])
client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()));base='http://127.0.0.1:11959'
client.open(urllib.request.Request(base+'/api/v1/auth/login',data=json.dumps({'username':env['EO_BOOTSTRAP_ADMIN_USER'],'password':env['EO_BOOTSTRAP_ADMIN_PASSWORD']}).encode(),headers={'Content-Type':'application/json'}))
def sql(query):return json.loads(run('docker','exec','energy-delivery-update-rehearsal-postgres-1','psql','-U','energy','-d','energy_ops','-At','-c',query))
def get(org,route):return json.load(client.open(base+f'/api/v1/orgs/{org}/energy'+route,timeout=90))
bills=sql("SELECT COALESCE(json_agg(json_build_object('id',id,'org',organization_id,'stationId',station_id)),'[]') FROM tbl_energy_bill WHERE deleted_at IS NULL")
results=[]
for bill in bills:
    try:
        form=get(bill['org'],f"/bills/{bill['id']}/easyflow-application")
        rent=get(bill['org'],f"/bills/{bill['id']}/rent-payment")
        (root/f"bill-{bill['id']}.json").write_text(json.dumps({'bill':bill,'application':form,'rent':rent},ensure_ascii=False,indent=2))
        results.append({'billId':bill['id'],'applicationType':form.get('applicationType'),'amount':next((x['value'] for x in form.get('fields',[]) if x['key']=='amount'),None),'pending':form.get('pending',[]),'rent':[{k:r.get(k) for k in ('stationName','periodStart','periodEnd','grossRent','issues','sourceBlockers')} for r in rent.get('items',[])]})
    except Exception as e:results.append({'billId':bill['id'],'error':str(e)})
stations=sql("SELECT COALESCE(json_agg(json_build_object('id',id,'org',organization_id,'name',name,'meter',customer_number)),'[]') FROM tbl_energy_station WHERE deleted_at IS NULL")
inventory=[]
for station in stations:
    try:
        r=get(station['org'],f"/stations/{station['id']}/rent-payment?periodStart=2026-10-01")
        inventory.append({**station,'items':r.get('items',[])})
    except Exception as e:inventory.append({**station,'error':str(e)})
(root/'bill-results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
(root/'station-inventory.json').write_text(json.dumps(inventory,ensure_ascii=False,indent=2))
print(json.dumps({'bills':len(results),'billErrors':sum('error'in r for r in results),'stations':len(inventory),'stationErrors':sum('error'in r for r in inventory),'folder':str(root)}))
