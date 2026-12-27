import json
def h2(c): c=c.lstrip('#'); return [int(c[i:i+2],16) for i in (0,2,4)]
def hx(r): return '#%02x%02x%02xff'%tuple(round(max(0,min(255,v))) for v in r)
def mix(a,b,t): a,b=h2(a),h2(b); return hx([x+(y-x)*t for x,y in zip(a,b)])[:7]
def al(c,a): return c.lower()+'%02x'%round(a*255)
def lum(c):
    f=lambda v:(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4); r,g,b=[f(v/255) for v in h2(c)]; return .2126*r+.7152*g+.0722*b
def cr(a,b): a,b=sorted((lum(a),lum(b)),reverse=True); return (a+.05)/(b+.05)
def tema(dark,base,deep,l1,l2,l3,text,muted,faint,acc,acc_ink,acc_text,ok,bad,warn,info,syn):
    # o realce dos fundos sai da tinta do texto
    ov=lambda a: al(text,a)
    com,s,kw,prop,ty,cons=syn
    d={ 'background-bg-base':base,'background-bg-deep':deep,'background-bg-layer-01':l1,'background-bg-layer-02':l2,'background-bg-layer-03':l3,'background-bg-layer-04':mix(l3,text,.12),
    'background-bg-contrast':mix(l3,text,.2) if dark else text,'background-bg-accent':acc,'background-bg-button-neutral':ov(.07) if dark else base,'background-bg-icon-button-contrast':acc,'background-bg-inverse':text,'background-bg-code-path':l2,
    'text-text-base':text,'text-text-muted':muted,'text-text-faint':faint,'text-text-accent':acc_text,'text-text-accent-hover':mix(acc_text,text,.3),'text-text-inverse':acc_ink if dark else base,'text-text-contrast':acc_ink if not dark else text,'text-text-code-accent':acc_text,'text-text-code-path':acc_text,
    'icon-icon-base':mix(text,muted,.4),'icon-icon-muted':muted,'icon-icon-faint':faint,'icon-icon-contrast':acc_ink if not dark else text,'icon-icon-inverse':base,'icon-icon-accent':acc_text,'icon-icon-accent-hover':mix(acc_text,text,.3),
    'border-border-base':ov(.14),'border-border-muted':ov(.09),'border-border-strong':ov(.26),'border-border-inverse':text,'border-border-focus':acc_text,
    'overlay-simple-overlay-hover':ov(.06),'overlay-simple-overlay-pressed':ov(.11),'overlay-simple-overlay-contrast-hover':ov(.12),'overlay-simple-overlay-contrast-pressed':ov(.2),'overlay-simple-overlay-scrim':al('#000000',.5 if dark else .28),
    'illustration-illustration-layer-01':l2,'illustration-illustration-layer-02':l3,'illustration-illustration-layer-03':mix(l3,text,.15),
    'blue-400':info,'blue-500':info,'blue-700':mix(info,base,.5),'blue-1100':mix(info,base,.75),'grey-300':mix(text,muted,.3),'grey-500':muted,'grey-700':l3,'grey-800':acc if not dark else l3,'red-900':bad,'yellow-900':warn,
    'text-stronger':text,'text-strong':text,'text-base':text,'text-weak':muted,'background-stronger':l1,'surface-raised-stronger-non-alpha':l1,'surface-raised-base-hover':l2,'icon-base':muted,'icon-weak-base':faint,'icon-warning-base':warn,'icon-interactive-base':acc_text,
    'syntax-comment':com,'syntax-string':s,'syntax-keyword':kw,'syntax-primitive':prop,'syntax-property':prop,'syntax-type':ty,'syntax-constant':cons,'syntax-punctuation':muted,'syntax-operator':muted,'syntax-regexp':s,'syntax-info':ty,'syntax-variable':text,'syntax-diff-add':ok,'syntax-diff-delete':bad}
    for n,c in(('info',info),('success',ok),('danger',bad),('warning',warn)):
        d[f'state-bg-{n}']=mix(base,c,.16); d[f'state-fg-{n}']=c; d[f'state-border-{n}']=mix(base,c,.4)
    for n,c in(('plan',info),('build',acc),('explore',ok),('review',warn),('writer',bad)): d[f'agent-{n}-solid']=c
    for n,c,b in(('texto',text,base),('apagado',muted,base),('fraco',faint,base),('acento em texto',acc_text,base),('tinta no acento',acc_ink,acc),('comentario',com,l1)):
        r=cr(c,b); 
        if r<4.5: print('  contraste baixo',n,round(r,2))
    return {k:(v if len(v)==9 else v+'ff') for k,v in d.items()}
T=[]
def add(id,nome,l,d):
    print(id); T.append({'id':id,'name':nome,'light':tema(False,**l),'dark':tema(True,**d)})
add('quati','Quati',
 dict(base='#FFFFFF',deep='#0E0F13',l1='#F6F6F9',l2='#EDEEF3',l3='#DFE1EA',text='#0E0F13',muted='#555A68',faint='#6B7080',acc='#5A2EFF',acc_ink='#FFFFFF',acc_text='#5A2EFF',ok='#0B7A4B',bad='#C92A3F',warn='#8F5600',info='#5A2EFF',
  syn=('#6B7080','#0B7A4B','#5A2EFF','#A13A86','#0B6F86','#8F5600')),
 dict(base='#0E0F13',deep='#000000',l1='#17181E',l2='#20222A',l3='#2D303B',text='#F5F6FA',muted='#A9ADB9',faint='#8A8F9E',acc='#9176FF',acc_ink='#0E0F13',acc_text='#AC98FF',ok='#6FDCA9',bad='#FF8F9C',warn='#F0C987',info='#AC98FF',
  syn=('#8A8F9E','#6FDCA9','#AC98FF','#F0A3DA','#7FD8EC','#F0C987')))
from pathlib import Path
import subprocess
f=Path(__file__).resolve().parents[1]/'apps/desktop/assets/themes.json'
# acrescenta no fim, sem reescrever a lista do quati
raw=subprocess.run(['git','show','v2.6.7:packages/desktop/apps/desktop/assets/themes.json'],cwd=f.parent,capture_output=True,text=True).stdout.rstrip()
assert raw.endswith(']')
f.write_text(raw[:-1].rstrip()+',\n'+json.dumps(T,ensure_ascii=False,indent=1)[2:]+'\n'); assert len(json.load(open(f)))==48
