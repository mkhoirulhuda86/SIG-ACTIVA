from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from xml.etree import ElementTree as ET
from hashlib import sha256
import sys,re
if len(sys.argv)!=3:raise ValueError('Usage: Normalize-Tb2000Excel.py ORIGINAL OUTPUT')
src,dest=map(Path,sys.argv[1:])
if src.suffix.lower()!='.xlsx' or dest.suffix.lower()!='.xlsx':raise ValueError('XLSX paths required')
ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
tag=re.compile(r'<(/?)(row|c|v|f|is|t)(?=[\s/>])([^>]*?)>')
def canon(x):
 text=x.decode('utf-8-sig')
 if f'xmlns:x="{ns}"' not in text or '<x:worksheet' not in text: return x,0
 def pref(m):
  return '<'+m[1]+'x:'+m[2]+m[3].replace(' xmlns="'+ns+'"','')+'>'
 text,count=tag.subn(pref,text)
 if not count:return x,0
 y=text.encode('utf-8')
 if ET.tostring(ET.fromstring(x),encoding='utf-8')!=ET.tostring(ET.fromstring(y),encoding='utf-8'):
  raise ValueError('normalized XML changed sheet structure, attributes or values')
 return y,count
with ZipFile(src) as a:
 out=[];edits=[]
 for n in a.namelist():
  x=a.read(n)
  if re.fullmatch(r'xl/worksheets/sheet\d+\.xml',n):
   x,c=canon(x)
   if c:edits.append((n,c))
  out.append((n,x))
 if len(edits)!=7:raise ValueError('unexpected number of normalized sheets')
 with ZipFile(dest,'x',compression=ZIP_DEFLATED) as z:
  for n,x in out:z.writestr(n,x)
print('CANONICALIZED_7_SHEETS_NO_VALUE_OR_FORMULA_CHANGE')
print('SHA256='+sha256(dest.read_bytes()).hexdigest())
