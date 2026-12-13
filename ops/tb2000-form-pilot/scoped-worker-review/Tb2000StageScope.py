from calendar import monthrange
from datetime import date
from pathlib import Path
import json
import sys

def describe(company: str, year: int, month: int) -> dict:
    if company != '2000' or type(year) is not int or not 2000 <= year <= 2100 or type(month) is not int or not 2 <= month <= 12:
        raise ValueError('Only exact TB2000 fiscal months 02–12 are supported')
    return {'companyCode': company, 'fiscalYear': year, 'fiscalPeriod': month,
        'postingFrom': date(year, month, 1).isoformat(), 'postingTo': date(year, month, monthrange(year,month)[1]).isoformat(),
        'ytdHeaders': [f'FY {year} 1 - {month}',f'FY {year} 1 - {month-1}'],
        'selectors': ['SI2000_ADM','SI2000_PSR','SI2000_DRV']}

def exact_stage(request: dict, granted: str):
    if type(request) is not dict or set(request) != {'companyCode','fiscalYear','fiscalPeriod'}:
        raise ValueError('Required exact scope missing')
    r=describe(request['companyCode'],request['fiscalYear'],request['fiscalPeriod'])
    if f"{r['fiscalYear']:04}-{r['fiscalPeriod']:02}" != granted:
        raise ValueError('Requested scope is outside the approved stage grant')
    return r

if __name__ == '__main__':
    if len(sys.argv)!=3: raise SystemExit('Usage: request.json YYYY-MM')
    print(json.dumps(exact_stage(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8-sig')),sys.argv[2]),separators=(',',':')))
