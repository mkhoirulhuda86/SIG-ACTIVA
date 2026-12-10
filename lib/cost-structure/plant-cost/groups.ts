export const unclassified = 'Belum dikelompokkan';

export const sections: Record<string, { type: string; name: string }> = {
  'bahan baku & penolong': { type: 'VAR', name: 'Bahan Baku & Penolong' },
  'pembelian semen': { type: 'VAR', name: 'Pembelian Semen' },
  kemasan: { type: 'VAR', name: 'Kemasan' },
  'bahan bakar': { type: 'VAR', name: 'Bahan Bakar' },
  listrik: { type: 'VAR', name: 'Listrik' },
  perniagaan: { type: 'VAR', name: 'Perniagaan' },
  'ongkos angkut fg & wip': { type: 'VAR', name: 'Ongkos Angkut FG & WIP' },
  'tenaga kerja': { type: 'FIXED', name: 'Tenaga Kerja' },
  pemeliharaan: { type: 'FIXED', name: 'Pemeliharaan' },
  'depresiasi, penyusutan & amortisasi': { type: 'FIXED', name: 'Depresiasi, Penyusutan & Amortisasi' },
  'urusan umum & adm kantor': { type: 'FIXED', name: 'Urusan Umum & Administrasi' },
  'pajak dan asuransi': { type: 'FIXED', name: 'Pajak & Asuransi' },
  'biaya penunjang': { type: 'FIXED', name: 'Biaya Penunjang' },
  'selisih persediaan': { type: 'FIXED', name: 'Selisih Persediaan' },
};

export function heading(value: string) {
  return Object.hasOwn(sections, value.toLowerCase()) ? sections[value.toLowerCase()] : undefined;
}

export function sectionName(type: string) {
  return type === 'VAR' ? 'Biaya Variabel' : type === 'FIXED' ? 'Biaya Tetap' : 'Perlu Klasifikasi';
}