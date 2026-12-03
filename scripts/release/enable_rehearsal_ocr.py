import json,pathlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);p=root/'compose.yaml';s=p.read_text()
if '  ocr:' in s:raise RuntimeError('OCR already configured')
c=json.loads(subprocess.check_output(['docker','inspect','energy-upgrade-r2-test-ocr-1']))[0]['Config']
env=dict(v.split('=',1) for v in c['Env'])
block='  ocr:\n    image: '+json.dumps(c['Image'])+'\n    environment:\n'+''.join('      '+k+': '+json.dumps(v)+'\n' for k,v in env.items())+'    volumes:\n      - "ocr:/data/jobs"\n'
s=s.replace('\nvolumes:', '\n'+block+'volumes:').replace('  pg: {}','  pg: {}\n  ocr: {}').replace('EO_RECOGNITION_TICK_SECS: "0"','EO_RECOGNITION_TICK_SECS: "2"')
p.write_text(s)
subprocess.run(['docker','compose','-f',str(p),'up','-d','ocr','platform'],check=True)
