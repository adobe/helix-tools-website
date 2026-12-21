/*
 * Copyright 2026 Adobe. All rights reserved.
 * Licensed under the Apache License, Version 2.0:
 * https://www.apache.org/licenses/LICENSE-2.0
 */
import { normalizeUser, parseUsersFromAccessConfig } from '../../utils/users/users.js';

// Glob syntax and normalization follow @adobe/helix-shared-string.
function compilePathGlob(glob) {
  const normalized = glob
    .replace(/\*{3,}/g, '**')
    .replaceAll('(/**?)', '(/**)?')
    .replace(/\/\*\*(?:\/\*\*?(?=\/|$))+/g, '/**')
    .replace(/(?:\(\/\*\*\)\?){2,}/g, '(/**)?');
  const tokens = {
    '*': '[^/]*',
    '**': '.*',
    '(/*)?': '(?:/[^/]*)?',
    '(/**)?': '(?:/.*)?',
  };
  const matches = [...normalized.matchAll(/\(\/\*\*?\)\?|\*\*|\*/g)];
  if (!normalized || matches.length > 2 || matches.some((match) => {
    const end = match.index + match[0].length;
    return match[0].startsWith('(') && end < normalized.length && normalized[end] !== '/';
  })) return null;
  const escape = (literal) => literal.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  let end = 0;
  const parts = matches.map((match) => {
    const literal = escape(normalized.slice(end, match.index));
    end = match.index + match[0].length;
    return literal + tokens[match[0]];
  });
  return new RegExp(`^${parts.join('')}${escape(normalized.slice(end))}$`);
}

/**
 * Keep each configured grant's origin, rather than merging identities across scopes.
 */
export function collectPermissionGrants({
  users, scope, rules = {}, inherited = null,
}) {
  const grants = [];
  const addUsers = (entries, source, paths = null) => {
    (entries || []).forEach((user) => {
      grants.push({ ...user, source, paths });
    });
  };
  const addRules = (entries, source) => {
    Object.values(entries).forEach((entry) => {
      addUsers(parseUsersFromAccessConfig({ admin: entry }), source, entry.paths);
    });
  };
  addUsers(users, scope);
  addRules(rules, 'site');
  if (inherited) {
    addUsers(inherited.profile.users, 'profile');
    addRules(inherited.profile.rules || {}, 'profile');
    addUsers(inherited.org, 'org');
  }
  return grants;
}

export function matchPermissionGrants(grants, { path = '', userGroup = '' } = {}) {
  const selectedPath = path.trim() || '/';
  const selectedUserGroup = userGroup.trim().toLowerCase();
  const matches = [];
  const patterns = new Map();
  const invalidGlobs = new Set();
  grants.forEach((grant) => {
    if (grant.paths && !grant.paths.some((glob) => {
      if (!patterns.has(glob)) patterns.set(glob, compilePathGlob(glob));
      const regexp = patterns.get(glob);
      if (!regexp) invalidGlobs.add(glob);
      return regexp?.test(selectedPath);
    })) return;
    if (grant.email.toLowerCase().includes(selectedUserGroup)) matches.push(grant);
  });
  return { matches, invalidGlobs: [...invalidGlobs] };
}

/**
 * Consolidate only after matching so unrelated paths cannot contribute roles or sources.
 */
export function consolidatePermissionGrants(grants) {
  const entries = new Map();
  grants.forEach(({ email, roles, source }) => {
    const key = normalizeUser(email).toLowerCase();
    if (!entries.has(key)) entries.set(key, { email, roles: [], sources: [] });
    const entry = entries.get(key);
    entry.roles = [...new Set([...entry.roles, ...roles])];
    if (!entry.sources.includes(source)) entry.sources.push(source);
  });
  return [...entries.values()];
}
