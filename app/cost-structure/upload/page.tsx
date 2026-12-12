import { getActiveCostCompanies } from '@/lib/cost-structure/master-data';
import { productionTbArchiveConfig } from '@/lib/cost-structure/agent/tb-production-release';
import UploadWorkspace from './upload-workspace';

export default async function CostStructureUploadPage() {
  const companies=await getActiveCostCompanies();
  return <UploadWorkspace enableSapTb={!!productionTbArchiveConfig(process.env)} companies={companies.map(c=>({companyCode:c.companyCode,name:c.companyName}))}/>;
}
