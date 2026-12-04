"""Local-only restore rehearsal. Reads the isolated R2 fixture; never touches customer containers."""
import hashlib, http.cookiejar, json, pathlib, subprocess, time, urllib.request, uuid, sys

def run(*args, **kwargs):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, **kwargs).stdout
def inspect(name): return json.loads(run('docker','inspect',name))[0]
def env(name): return dict(v.split('=',1) for v in inspect(name)['Config']['Env'])
image=sys.argv[1] if len(sys.argv)>1 else 'local/energy-ops:20261204-delivery'
stamp=uuid.uuid4().hex[:10]
root=pathlib.Path('/tmp/energy-delivery-restore-'+stamp);root.mkdir()
source_pg='energy-upgrade-r2-test-postgres-1'
source_app='energy-upgrade-r2-test-platform-1'
source_minio='energy-upgrade-r2-test-minio-1'
target_pg='energy-ef-task-test-db'
database='eo_restore_'+stamp
app_name='energy-delivery-restore-'+stamp
minio_name=app_name+'-minio'
tables=['tbl_user','tbl_organization','tbl_energy_bill','tbl_energy_attachment','tbl_energy_station','tbl_energy_landowner','tbl_energy_contract','tbl_energy_station_meter','tbl_energy_station_rent_rule']
def sql(container,db,statement):
    return run('docker','exec',container,'psql','-U','energy','-d',db,'-At','-v','ON_ERROR_STOP=1','-c',statement).decode().strip()
def inventory(container,db):
    return {table:json.loads(sql(container,db,f"SELECT json_build_object('count',count(*),'hash',md5(COALESCE(string_agg(to_jsonb(t)::text,'' ORDER BY id),''))) FROM {table} t")) for table in tables}
before=inventory(source_pg,'energy_ops')
dump=root/'database.dump'
with dump.open('wb') as out:
    subprocess.run(['docker','exec',source_pg,'pg_dump','-U','energy','-d','energy_ops','-Fc'],stdout=out,check=True)
sql(target_pg,'postgres','CREATE DATABASE '+database)
run('docker','cp',str(dump),target_pg+':/tmp/'+database+'.dump')
run('docker','exec',target_pg,'pg_restore','-U','energy','-d',database,'--exit-on-error','/tmp/'+database+'.dump')
assert inventory(target_pg,database)==before,'database restore differs before migration'
data=root/'minio';data.mkdir()
run('docker','cp',source_minio+':/data/.',str(data))
def files(folder):
    return {str(p.relative_to(folder)):hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.rglob('*') if p.is_file() and '.minio.sys' not in p.parts}
copied=files(data)
assert copied,'attachment copy empty'
minio_env=env(source_minio)
args=['docker','run','-d','--name',minio_name,'--network','energy-ef-task-test','-p','127.0.0.1:56901:9000','-v',str(data)+':/data']
for k in ('MINIO_ROOT_USER','MINIO_ROOT_PASSWORD'):
    if k in minio_env: args+=['-e',k+'='+minio_env[k]]
args += [inspect(source_minio)['Config']['Image'],'server','/data']
run(*args)
for _ in range(60):
    try: urllib.request.urlopen('http://127.0.0.1:56901/minio/health/ready',timeout=2);break
    except Exception: time.sleep(1)
else: raise RuntimeError('restored object storage not ready')
config=env(source_app)
db_config=env('energy-ef-task-test-platform')['EO_DATABASE_URL']
config['EO_DATABASE_URL']=db_config.rsplit('/',1)[0]+'/'+database
config['EO_S3_ENDPOINT']='http://'+minio_name+':9000'
config.pop('EO_S3_PUBLIC_ENDPOINT',None)
config['EO_RECOGNITION_TICK_SECS']='0'
config['EO_REMINDER_CHECK_SECS']='0'
config['EO_DEMO_SEED']='false'
config['EO_DEMO_SAMPLE_BILLS']='false'
args=['docker','run','-d','--name',app_name,'--network','energy-ef-task-test','-p','127.0.0.1:11958:10950']
for k,v in config.items(): args+=['-e',k+'='+v]
args+=[image]
try:
    run(*args)
    base='http://127.0.0.1:11958'
    for _ in range(60):
        try: urllib.request.urlopen(base+'/health',timeout=2);break
        except Exception: time.sleep(1)
    else: raise RuntimeError('restored application health failed')
    client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    body=json.dumps({'username':config['EO_BOOTSTRAP_ADMIN_USER'],'password':config['EO_BOOTSTRAP_ADMIN_PASSWORD']}).encode()
    client.open(urllib.request.Request(base+'/api/v1/auth/login',data=body,headers={'Content-Type':'application/json'}))
    after=inventory(target_pg,database)
    # Login changes last-login/session metadata; business rows must remain exact.
    assert all(after[t]==before[t] for t in tables if t!='tbl_user'), 'business rows changed during migration'
    assert after['tbl_user']['count']==before['tbl_user']['count']
    attachments=json.loads(sql(target_pg,database,"SELECT COALESCE(json_agg(json_build_object('id',id,'org',organization_id,'hash',hash,'algo',hash_algo)),'[]') FROM tbl_energy_attachment WHERE deleted_at IS NULL AND status='active'"))
    verified=[]
    for a in attachments:
        content=client.open(base+f"/api/v1/orgs/{a['org']}/energy/attachments/{a['id']}/download").read()
        algo=a['algo'].lower().replace('-','')
        assert hashlib.new(algo,content).hexdigest()==a['hash'], 'restored attachment differs'
        verified.append({'id':a['id'],'bytes':len(content),'hashVerified':True})
    task_list=json.load(client.open(base+'/api/v1/orgs/1/energy/ef-tasks'))
    assert isinstance(task_list.get('items'),list)
    html=client.open(base+'/').read().decode()
    assert '/assets/' in html
    report={'source':'isolated R2 rehearsal fixture','image':image,'before':before,'after':after,'attachments':verified,'attachmentFilesCopied':len(copied),'backupBytes':dump.stat().st_size,'backupSha256':hashlib.sha256(dump.read_bytes()).hexdigest(),'login':True,'taskApi':True,'frontend':True,'claimedTasks':0,'savedOrSubmittedEF':False,'database':database}
    (root/'verification.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    print(json.dumps({'result':'PASS','report':str(root/'verification.json'),'verifiedAttachments':len(verified),'billCount':before['tbl_energy_bill']['count'],'stationCount':before['tbl_energy_station']['count']}))
finally:
    for name in (app_name,minio_name):
        subprocess.run(['docker','stop',name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
