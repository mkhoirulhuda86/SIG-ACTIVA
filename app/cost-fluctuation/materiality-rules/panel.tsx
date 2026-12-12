import { prisma } from '@/lib/prisma';
import MaterialityRuleAdmin from './rule-admin';

export default async function MaterialityRulesPanel() {
  const [companyRows,rules]=await Promise.all([prisma.costCompany.findMany({where:{active:true},select:{id:true,companyCode:true,groups:{where:{active:true},select:{id:true,code:true,name:true},orderBy:{code:'asc'}}},orderBy:{companyCode:'asc'}}),prisma.costMaterialityRule.findMany({include:{company:true,costGroup:true},orderBy:[{companyId:'asc'},{comparisonType:'asc'},{validFrom:'desc'}]})]);
  const companies=companyRows.map(company=>({id:company.id,companyCode:company.companyCode,costGroups:company.groups}));
  const serialized=rules.map(rule=>({...rule,amountThreshold:rule.amountThreshold?.toString()??null,percentThreshold:rule.percentThreshold?.toString()??null,validFrom:rule.validFrom.toISOString(),validTo:rule.validTo?.toISOString()??null}));
  return <MaterialityRuleAdmin masters={companies} initialRules={serialized} />;
}
