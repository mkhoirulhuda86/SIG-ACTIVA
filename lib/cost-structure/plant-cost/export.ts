import ExcelJS from 'exceljs';
import type { PlantReport, PlantFilters } from './report';

export async function createPlantExport(report: PlantReport, filters: PlantFilters) {
  const book = new ExcelJS.Workbook();
  const header = (ws: ExcelJS.Worksheet) => {
    ws.getRow(1).eachCell(cell => {
      cell.fill = {type:'pattern', pattern:'solid', fgColor:{argb:'FFB71929'}};
      cell.font = {bold:true, color:{argb:'FFFFFFFF'}};
    });
    ws.getRow(1).height = 23;
  };
  const summary = book.addWorksheet('Ringkasan', {views:[{state:'frozen', ySplit:1}]});
  summary.addRows([
    ['Biaya per Plant | Company 7000', 'Rupiah penuh'],
    ['Rentang', filters.from + ' s.d. ' + filters.to],
    ['Plant', filters.plant || 'Semua'], ['Akun G/L', filters.account || 'Semua'],
    ['Total biaya', report.total / 100],
    ['Periode', 'Biaya (Rp)', 'Status data', 'Workbook sumber', 'Sheet'],
    ...report.months.map(month => {
      const source = report.periods.find(p => p.period === month);
      return [month, report.monthly[month] === undefined ? null : report.monthly[month] / 100,
        source ? (report.monthly[month] === undefined ? 'Tidak ada rincian untuk filter' : 'Tersedia') : 'Belum diterbitkan', source?.source ?? '', source?.sheet ?? ''];
    }),
  ]);
  [31, 23, 29, 58, 25].forEach((w, i) => {summary.getColumn(i + 1).width = w;});
  summary.getColumn(2).numFmt = '#,##0.00;[Red](#,##0.00);0.00';
  header(summary);
  const pivot = book.addWorksheet('Tren Akun dan Plant', {views:[{state:'frozen', ySplit:1, xSplit:2}]});
  pivot.addRow(['Akun G/L', 'Uraian Akun','Plant','Nama Plant',...report.months,'Total (Rp)']);
  pivot.addRows(report.rows.map(row => [
    row.account,row.accountName,row.plant,row.plantName,
    ...report.months.map(month => row.monthly[month] === undefined ? null : row.monthly[month] / 100),row.total / 100,
  ]));
  for (let i = 1; i <= report.months.length + 5; i++) {
    pivot.getColumn(i).width = [14,54,12,26][i - 1] ?? 20;
    if (i > 4) pivot.getColumn(i).numFmt = '#,##0.00;[Red](#,##0.00);0.00';
  }
  pivot.autoFilter = { from: { row:1,column:1 }, to: { row:1,column:report.months.length + 5 } };
  header(pivot);
  return book.xlsx.writeBuffer();
}