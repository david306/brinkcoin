// Where the online node and pool hosted by the Brinkcoin site can be reached.
// The downloadable programs try these addresses in order and keep the first one that answers,
// so an older address stays in the list as a fallback when the site moves.
export const SITE_URL = "https://mybrinkcoin.com";
/** The version of the downloadable programs the site serves. */
export const PROGRAM_VERSION = 13;

export const ONLINE_NODES = [
  `${SITE_URL}/api/public`,
  "https://gpu-powered-coin-launchpad.lovable.app/api/public",
  "https://project--40125e36-95f5-4fb7-a52a-512990802d34.lovable.app/api/public",
] as const;

export const NODE_URL = ONLINE_NODES[0];
/** The address any mining program connects to. */
export const POOL_URL = `${NODE_URL}/pool`;
