"""Creates a separate compose installation from a completed local restore rehearsal."""
import json,pathlib,subprocess,sys,urllib.parse
root=pathlib.Path(sys.argv[1]).resolve();root.mkdir(parents=True,exist_ok=False)
restore=pathlib.Path(sys.argv[2]).resolve()
def run(*args):return subprocess.run(args,check=True,stdout=subprocess.PIPE).stdout
def env(name):return dict(v.split('=',1) for v in json.loads(run('docker','inspect',name))[0]['Config']['Env'])
e=env('energy-upgrade-r2-test-platform-1');m=env('energy-upgrade-r2-test-minio-1')
database=urllib.parse.urlparse(e['EO_DATABASE_URL'])
e.update(EO_DATABASE_URL=f'postgres://{database.username}:{database.password}@postgres:5432/energy_ops',EO_S3_ENDPOINT='http://minio:9000',EO_RECOGNITION_TICK_SECS='0',EO_REMINDER_CHECK_SECS='0')
e.pop('EO_S3_PUBLIC_ENDPOINT',None)
compose={'name':'energy-delivery-update-rehearsal','services':{
 'postgres':{'image':'postgres:18','environment':{'POSTGRES_USER':database.username,'POSTGRES_PASSWORD':database.password,'POSTGRES_DB':'energy_ops'},'volumes':['pg:/var/lib/postgresql']},
 'minio':{'image':'local/minio:2025-04-22-source','command':['server','/data'],'environment':{k:v for k,v in m.items() if k.startswith('MINIO_ROOT_')},'volumes':[str(restore/'minio')+':/data']},
 'platform':{'image':'local/energy-ops:20261202-r3-csv','environment':e,'ports':['127.0.0.1:11959:10950']}
 },'volumes':{'pg':{}}}
(root/'compose.yaml').write_text(json.dumps(compose,indent=2))
(root/'.env').write_text('ADMIN_USER='+e['EO_BOOTSTRAP_ADMIN_USER']+'\nADMIN_PASSWORD='+e['EO_BOOTSTRAP_ADMIN_PASSWORD']+'\nPLATFORM_PORT=11959\n')
# JSON is valid YAML, but updater intentionally matches standard image: lines.
import re
text=(root/'compose.yaml').read_text()
# Use JSON as compose source for setup, then emit YAML using a small local dumper.
def yaml(v,level=0):
 indent=' '*level
 if isinstance(v,dict):
  return '\n'.join(indent+str(k)+':'+(('\n'+yaml(x,level+2)) if isinstance(x,(dict,list)) and x else ' '+('{}' if x=={} else json.dumps(x))) for k,x in v.items())
 if isinstance(v,list):return '\n'.join(indent+'- '+json.dumps(x) for x in v)
 return indent+json.dumps(v)
text=yaml(compose).replace('image: "local/energy-ops:20261202-r3-csv"','image: local/energy-ops:20261202-r3-csv')
(root/'compose.yaml').write_text(text+'\n')
prefix=['docker','compose','-f',str(root/'compose.yaml')]
run(*prefix,'up','-d','postgres','minio')
pg=run(*prefix,'ps','-q','postgres').decode().strip()
import time
for _ in range(60):
 if subprocess.run(['docker','exec',pg,'pg_isready','-U','energy'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:break
 time.sleep(1)
run('docker','cp',str(restore/'database.dump'),pg+':/tmp/rehearsal.dump')
run('docker','exec',pg,'pg_restore','-U','energy','-d','energy_ops','--exit-on-error','/tmp/rehearsal.dump')
time.sleep(2)
run(*prefix,'up','-d','platform')
print('Prepared isolated old installation: '+str(root))
