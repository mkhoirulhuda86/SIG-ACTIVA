// Vercel starts the first Preview build when the GitHub branch is published,
// before any branch-scoped environment variables can be saved. Fail before
// Next or any module reads project-wide settings in that first build.
const branch = process.env.VERCEL_GIT_COMMIT_REF;
const enabled = process.env.COST_TB_PREVIEW === 'true';
if (branch === 'fix/tb-agent-bridge-preview' || enabled) {
  if (process.env.VERCEL_ENV !== 'preview' || !enabled ||
      !process.env.COST_TB_PREVIEW_AUTH_SECRET ||
      !process.env.COST_TB_PREVIEW_DB_CA ||
      !process.env.COST_TB_PREVIEW_DATABASE_URL) {
    console.error('Set the branch-scoped Cost Structure Preview configuration before deploying.');
    process.exit(1);
  }
}
