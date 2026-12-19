import { buildAccessConfig } from '../../utils/users/users.js';

export const ACL_NAME_PATTERN = /^[a-z0-9_-]+$/;

export function normalizeRuleName(value) {
  return value.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '');
}

export function parseAclPaths(value) {
  return [...new Set(value.split(/\r?\n/).map((path) => path.trim()).filter(Boolean))];
}

export function aclError({ name, paths, users }, acls, originalName) {
  if (!ACL_NAME_PATTERN.test(name)) {
    return 'Use lowercase letters, numbers, hyphens or underscores for the rule name.';
  }
  if (name !== originalName && Object.hasOwn(acls, name)) {
    return 'A rule with this name already exists. Choose another name.';
  }
  if (!paths.length || paths.some((path) => !/^[/*]/.test(path))) {
    return 'Enter at least one path or pattern, starting with / or *, one per line.';
  }
  if (!users.length) return 'Add at least one user and select their roles.';
  return null;
}

/**
 * Replace, rename or delete one ACL without changing any other access settings.
 * A null entry deletes the ACL. Computed keys also preserve names like "__proto__".
 */
export function buildAclConfig(access, name, entry, originalName = name) {
  const acls = Object.fromEntries(
    Object.entries(access?.admin?.acl || {}).filter(([key]) => key !== originalName),
  );
  const updated = entry ? {
    ...acls,
    [name]: {
      ...access?.admin?.acl?.[originalName],
      paths: entry.paths,
      role: buildAccessConfig({}, entry.users).admin.role,
    },
  } : acls;
  return { ...access, admin: { ...access?.admin, acl: updated } };
}
