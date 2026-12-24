import { useSelector } from 'react-redux';

import { getFileUrl } from '../lib/utils';

/**
 * The university name, short name, system name and logo as set in Configuration, for every screen to show. Nothing
 * else in the app writes these out, so changing them there changes them everywhere. The fallbacks are neutral and
 * only show until the settings arrive.
 */
const useBranding = () => {
  const settings = useSelector((state) => state.auth.systemSettings);
  const orgName = settings?.orgName || '';
  return {
    systemName: settings?.displayName || 'KPI Monitoring System',
    orgName,
    shortName: settings?.orgShortName || orgName,
    logoUrl: getFileUrl(settings?.systemLogo),
  };
};

export default useBranding;
