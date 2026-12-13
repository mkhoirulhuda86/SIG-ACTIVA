import argparse,pathlib as P,re,hashlib,json
from decimal import Decimal as D
ap=argparse.ArgumentParser()
ap.add_argument('sealed_processor',type=P.Path);ap.add_argument('expected_sha256');ap.add_argument('reviewed_totals_json',type=P.Path)
x=ap.parse_args()
data=x.sealed_processor.read_bytes()
if hashlib.sha256(data).hexdigest()!=x.expected_sha256:raise SystemExit('SEALED_REGRESSION_REFERENCE_FAILED')
p=re.search(rb'\$gold=@\{([^}]+)\}',data)
if not p:raise SystemExit('GOLDEN_REGRESSION_REFERENCE_NOT_FOUND')
expected=dict((k.decode(),D(v.decode())) for k,v in re.findall(rb'\b(TB|ADM|PSR|DRV)=(\d+\.\d+)',p[1]))
t=json.loads(x.reviewed_totals_json.read_text(encoding='utf-8'),parse_float=D,parse_int=D)
if set(expected)!={'TB','ADM','PSR','DRV'} or set(t)!=set(expected):raise SystemExit('GOLDEN_CONTROL_SHAPE')
if any(type(t[k]) is not D or abs(t[k]-expected[k])>D('0.5') for k in expected):raise SystemExit('GOLDEN_CONTROL_DIFFERENCE')
print('AUGUST_HISTORICAL_GOLDEN_OFFLINE_PASS')
