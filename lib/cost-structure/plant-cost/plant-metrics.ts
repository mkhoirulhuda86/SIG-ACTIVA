import { costSeries, limitCostWindow, type CostDetail, type CostSeries } from './analysis';
import type { PlantReport } from './report';

export type MetricKind='total'|'fixed'|'variable'|'group'|'account';
export type MapMetric=Extract<MetricKind,'total'|'fixed'|'variable'>;
export type Metric={kind:MetricKind;id?:string};
export const metricLabels:Record<MetricKind,string>={total:'Total biaya',fixed:'Biaya tetap (Fixed)',variable:'Biaya variabel (Variable)',group:'Grup akun',account:'Akun tertentu'};

export function metricRows(rows:CostDetail[],metric:Metric) {
  switch(metric.kind){
    case 'total': return rows;
    case 'fixed': return rows.filter(r=>r.costType==='FIXED');
    case 'variable': return rows.filter(r=>r.costType==='VAR');
    case 'group': return rows.filter(r=>JSON.stringify([r.costType,r.group])===metric.id);
    case 'account': return rows.filter(r=>r.account===metric.id);
  }
}

export function allPlantSeries(report:PlantReport,metric:Metric):CostSeries[] {
  const found=new Map(costSeries(metricRows(report.rows,metric),'plant').map(s=>[s.id,s]));
  return report.plants.map(({code,name})=>found.get(code)??{id:code,label:code+' · '+name,monthly:{},total:0});
}

export type DrillScope={plant:string;period?:string;metric:Metric};
export function drillRows(report:PlantReport,scope:DrillScope) {
  const rows=metricRows(report.rows,scope.metric).filter(r=>r.plant===scope.plant);
  return scope.period?limitCostWindow(rows,[scope.period]):rows;
}
