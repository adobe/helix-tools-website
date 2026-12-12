import aemAdmin from '../../../scripts/aem-admin.js';
import helixAdmin from '../../../scripts/helix-admin.js';
import { executeAdminRequest } from '../../../utils/admin-request.js';

// Exception to the admin-compat rule: a new site does not exist yet, so the compat
// layer's backend detection (a probe of the site) cannot run. Creation is routed by
// the user's content-source choice instead: built-in -> H6, otherwise H5.
export const createSite = async ({
  org, site, siteConfig, byogit, builtIn,
}) => {
  const admin = builtIn ? aemAdmin : helixAdmin;
  const coords = { org, site };
  const config = admin.config(coords);
  const results = [];

  const siteResult = await executeAdminRequest(
    () => config.create(JSON.stringify(siteConfig)),
    coords,
  );
  results.push(siteResult);
  if (!siteResult?.ok || !byogit) return { success: !!siteResult?.ok, results };

  const sourceUrls = {
    url: 'https://cm-repo.adobe.io/api',
    raw_url: 'https://cm-repo.adobe.io/api/raw',
    secretId: 'cm-byog',
  };
  const codeConfig = {
    owner: byogit.owner,
    repo: byogit.repo,
    source: {
      type: 'byogit', ...sourceUrls, owner: byogit.owner, repo: byogit.repo,
    },
  };
  const codeResult = await executeAdminRequest(
    () => config.select('code.json').update(JSON.stringify(codeConfig)),
    coords,
  );
  results.push(codeResult);
  return { success: !!codeResult?.ok, results };
};

export default createSite;
