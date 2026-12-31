"""Makes the language file of the page from the Bislama pack and the extra lines.
   python3 i18n/build.py          writes site/v-*/lang.js and reports what has no Bislama yet
   VSS-Bislama.json  the pack by R.J. Welin. A line is used where its English is the same as on the page
   extra.txt         the lines the pack does not have, or that need another form where they are shown:  English = Bislama
                     {0} {1} are values the page fills in. They can stand in any order in the Bislama"""
import json,glob,os,re,sys
D=os.path.dirname(os.path.abspath(__file__)); S=D+'/../site'
pack={}; clash={}
for g,m in json.load(open(D+'/VSS-Bislama.json',encoding='utf8'))['messages'].items():
    for k,v in m.items():
        pack[g+'.'+k]=v['bi']
        if '{' not in v['en']: clash.setdefault(v['en'],set()).add(v['bi'])
BI={}
for en,s in clash.items():
    if len(s)==1: BI[en]=next(iter(s))
BI.update({k:v for k,v in pack.items() if k in('map.then2','map.then3')})
n=0
for l in open(D+'/extra.txt',encoding='utf8'):
    l=l.rstrip('\n')
    if not l or l.startswith('#'): continue
    a,b=l.split(' = ',1); BI[a]=b; n+=1
    pa,pb=set(re.findall(r'\{\d+\}',a)),set(re.findall(r'\{\d+\}',b))
    if '|' not in a and pa!=pb and '.' not in a[:12]: print('values differ:',a,pa^pb)
extra={x.split(' = ',1)[0] for x in open(D+'/extra.txt',encoding='utf8') if ' = ' in x and x[0]!='#'}
V=glob.glob(S+'/v-*')[0]; src=''.join(open(f,encoding='utf8').read() for f in [S+'/index.html',V+'/app.js',V+'/feeds.js',V+'/ships.js']).replace('\\u2019','\u2019')
if '--need' in sys.argv:
    need=dict(json.loads(sys.stdin.read())); need.pop('Bislama',None); miss=[k for k in need if k not in BI]; print(len(need),'lines on the page,',len(miss),'without Bislama')
    for k in miss: print('  -',k if k==need[k] else k+'|'+need[k])
    print('extra lines not found on the page:',sorted(k for k in extra if k not in need))
BI={k:v for k,v in BI.items() if k in extra or k in src}
r=open(D+'/runtime.js',encoding='utf8').read(); r=re.sub(r'/\*BI\*/.*?/\*END\*/',lambda _:json.dumps(BI,ensure_ascii=False,separators=(',',':')),r)
open(glob.glob(S+'/v-*')[0]+'/lang.js','w',encoding='utf8').write(r); print(len(BI),'lines in the language file')
