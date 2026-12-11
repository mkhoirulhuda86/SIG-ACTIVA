import { getActiveCostCompanies } from '@/lib/cost-structure/master-data';
import {tbPreviewReady} from '@/lib/cost-structure/agent/tb-preview';
import UploadWorkspace from './upload-workspace';

export default async function CostStructureUploadPage() {
  const companies=await getActiveCostCompanies();
  return <UploadWorkspace tbPreview={tbPreviewReady(process.env)} companies={companies.map(c=>({companyCode:c.companyCode,name:c.companyName}))}/>;
}
