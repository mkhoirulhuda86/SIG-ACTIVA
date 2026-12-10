import ExcelJS from 'exceljs';
import { summarizeGroups, type PlantReport, type PlantFilters } from './report';
import { sectionName } from './groups';

const amount = (cents?:number) => cents === undefined ? null : cents/100;
const rupiah = '#,##0.00;[Red](#,##0.00);0.00';

export async function createPlantExport(report: PlantReport, filters: PlantFilters) {
  const book = new ExcelJS.Workbook();
  const header = (ws: ExcelJS.Worksheet, rowNo=1) => {
    ws.getRow(rowNo).eachCell(cell => {
      cell.fill = {type:'pattern', pattern:'solid', fgColor:{argb:'FFB71929'}};
      cell.font = {bold:true, color:{argb:'FFFFFFFF'}};
    });
    ws.getRow(rowNo).height = 23;
  };
  const summary = book.addWorksheet('Ringkasan', {views:[{state:'frozen', ySplit:6}]});
  summary.addRows([
    ['Biaya per Plant | Company 7000', 'Rupiah penuh'],
    ['Rentang', filters.from + ' s.d. ' + filters.to],
    ['Plant', filters.plant || 'Semua'], ['Akun G/L', filters.account || 'Semua'],
    ['Total biaya', amount(report.total)],
    ['Periode', 'Biaya (Rp)', 'Status data', 'Workbook sumber', 'Sheet'],
    ...report.months.map(month => {
      const source = report.periods.find(p => p.period === month);
      return [month, amount(report.monthly[month]),
        source ? (report.monthly[month] === undefined ? 'Tidak ada rincian untuk filter' : 'Tersedia') : 'Belum diterbitkan', source?.source ?? '', source?.sheet ?? ''];
    }),
  ]);
  [31,23,29,58,25].forEach((w, i) => {summary.getColumn(i + 1).width = w;});
  summary.getColumn(2).numFmt = rupiah;
  header(summary);
  header(summary,6);

  const groups = book.addWorksheet('Tren Jenis Biaya',{views:[{state:'frozen',ySplit:1,xSplit:2}]});
  groups.addRow(['Kelompok','Jenis Biaya',...report.months,'Total (Rp)']);
  for (const g of summarizeGroups(report.rows)) groups.addRow([sectionName(g.costType),g.name,
    ...report.months.map(m=>amount(g.monthly[m])),amount(g.total)]);
  groups.getColumn(1).width=22;
  groups.getColumn(2).width=41;
  for(let i=3;i<=report.months.length+3;i++){
    groups.getColumn(i).width=21;
    groups.getColumn(i).numFmt=rupiah;
  }
  groups.autoFilter={from:{row:1,column:1},to:{row:1,column:report.months.length+3}};
  header(groups);

  const pivot = book.addWorksheet('Tren Akun dan Plant', {views:[{state:'frozen', ySplit:1, xSplit:2}]});
  pivot.addRow(['Akun G/L', 'Uraian Akun','Plant','Nama Plant',...report.months,'Total (Rp)','Kelompok','Jenis Biaya']);
  pivot.addRows(report.rows.map(row => [
    row.account,row.accountName,row.plant,row.plantName,
    ...report.months.map(month => amount(row.monthly[month])),amount(row.total),sectionName(row.costType),row.group,
  ]));
  for (let i = 1; i <= report.months.length + 5; i++) {
    pivot.getColumn(i).width = [14,54,12,26][i - 1] ?? 20;
    if (i > 4) pivot.getColumn(i).numFmt = rupiah;
  }
  pivot.getColumn(report.months.length+6).width=22;
  pivot.getColumn(report.months.length+7).width=41;
  pivot.autoFilter = { from: { row:1,column:1 }, to: { row:1,column:report.months.length + 7 } };
  header(pivot);
  return book.xlsx.writeBuffer();
}