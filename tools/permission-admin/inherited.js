import { parseUsersFromAccessConfig } from '../../utils/users/users.js';

/**
 * @typedef {{ email: string, roles: string[] }} RoleGrant
 */

/**
 * Derive the role grants a site inherits. Org users always apply. A site uses
 * the profile it extends, or `default` when it extends none; profiles do not
 * extend other profiles. The aggregated config unions the profile's roles
 * with the site's own, so the site's grants are subtracted.
 *
 * @param {object} params
 * @param {RoleGrant[]} params.siteUsers grants defined on the site itself
 * @param {object|null} params.aggregated site config merged with its profile
 * @param {object|null} params.orgConfig org config
 * @returns {{
 *   org: RoleGrant[]|null,
 *   profile: { name: string, users: RoleGrant[]|null },
 * }} null users mean the source could not be read
 */
export default function getInheritedUsers({ siteUsers, aggregated, orgConfig }) {
  const own = new Set(siteUsers.flatMap(({ email, roles }) => roles.map((role) => `${role}\n${email}`)));
  const profileUsers = aggregated
    ? parseUsersFromAccessConfig(aggregated.access)
      .map(({ email, roles }) => ({
        email,
        roles: roles.filter((role) => !own.has(`${role}\n${email}`)),
      }))
      .filter(({ roles }) => roles.length)
    : null;

  const orgUsers = orgConfig
    ? (Array.isArray(orgConfig.users) ? orgConfig.users : [])
      .filter((user) => typeof user?.email === 'string' && Array.isArray(user.roles) && user.roles.length)
      .map(({ email, roles }) => ({ email, roles: [...roles] }))
    : null;

  return {
    org: orgUsers,
    profile: { name: aggregated?.extends?.profile || 'default', users: profileUsers },
  };
}
