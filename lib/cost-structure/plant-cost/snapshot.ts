import { gzipSync, gunzipSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { heading } from './groups';

export type Snapshot = {
  grid: (string | number | boolean | null)[][];
  merges: [number, number, number, number][];
  header: number;
  glColumn: number;
  nameColumn: number;
};

export function packSnapshot(source: Snapshot) {
  const json = Buffer.from(JSON.stringify(source));
  if(json.length>3_000_000) throw new Error('Isi sheet GHOPO terlalu besar.');
  const bytes = gzipSync(json);
  if (bytes.length > 250_000) throw new Error('Sheet GHOPO terlalu besar untuk disimpan.');
  return Uint8Array.from(bytes);
}
export function unpackSnapshot(bytes: Uint8Array) {
  return JSON.parse(gunzipSync(bytes, {maxOutputLength: 3_000_000}).toString('utf8')) as Snapshot;
}

export async function ghopoWorkbook(months: {period: string; snapshot: Snapshot}[]) {
  const book = new ExcelJS.Workbook();
  for (const {period, snapshot:s} of months) {
    const ws = book.addWorksheet('GHOPO '+period.slice(5)+'.'+period.slice(2,4), {
      views:[{state:'frozen', ySplit:s.header+2, xSplit:s.nameColumn+1, showGridLines:false}],
      pageSetup:{orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0},
    });
    const columns = Math.max(1, ...s.grid.map(row=>row.length));
    for (let i=0;i<columns;i++) ws.getColumn(i+1).width = i===s.nameColumn?53:i===s.glColumn?16:i<s.glColumn?3:17;
    for (let i=0;i<s.grid.length;i++) {
      const values=s.grid[i], row=ws.getRow(i+1);
      row.values=values;
      const gl=String(values[s.glColumn]??'').trim(), name=String(values[s.nameColumn]??'').trim();
      const isHeader=i===s.header || i===s.header+1;
      const isTitle=i===0;
      const isMajor=/^(VAR|FIXED|Total Harga Pokok Penjualan)$/i.test(gl);
      const isMinor=/^TOTAL$/i.test(gl) || !!heading(gl||name);
      if (isHeader || isTitle || isMajor || isMinor) row.height=i===s.header+1?32:23;
      row.eachCell((cell,col)=>{
        const red=isHeader || isTitle, dark=isMajor;
        cell.alignment={vertical:'middle',wrapText:isHeader || col===s.nameColumn+1,horizontal:isHeader&&col>s.nameColumn+1?'center':undefined};
        if (typeof cell.value==='number' && col>s.nameColumn+1) cell.numFmt='#,##0.00;[Red](#,##0.00);0.00';
        if (red || dark || isMinor) {
          cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:red?'FFB71929':dark?'FF17354A':'FFE7F1F5'}};
          cell.font={bold:true,color:{argb:red||dark?'FFFFFFFF':'FF17354A'}};
        }
      });
    }
    for (const [top,left,bottom,right] of s.merges) ws.mergeCells(top,left,bottom,right);
  }
  return book.xlsx.writeBuffer({ useStyles:true, useSharedStrings:true, zip:{compression:'DEFLATE',compressionOptions:{level:6}} });
}