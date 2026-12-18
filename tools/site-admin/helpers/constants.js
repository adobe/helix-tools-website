export const PSI_STORAGE_KEY = 'site-admin-psi-scores';
export const FAVORITES_STORAGE_KEY = 'site-admin-favorites';
export const VIEW_STORAGE_KEY = 'site-admin-view';

export const AUTH_STATUS_MAP = {
  none: {
    status: 'public',
    label: 'Public',
    description: 'Anyone can access this site',
    color: 'green',
  },
  site: {
    status: 'protected',
    label: 'Authenticated',
    description: 'Preview and Live require authentication',
    color: 'blue',
  },
  preview: {
    status: 'preview-only',
    label: 'Preview Authenticated',
    description: 'Only Preview requires authentication',
    color: 'orange',
  },
  live: {
    status: 'live-only',
    label: 'Live Authenticated',
    description: 'Only Live requires authentication',
    color: 'orange',
  },
};

// All roles of the Admin API, from the fewest permissions to the most.
// See https://www.aem.live/docs/authentication-setup-authoring (Roles).
export const API_KEY_ROLES = [
  { id: 'view', label: 'View', description: 'Read-only access' },
  { id: 'config', label: 'Config', description: 'Read the redacted configuration' },
  { id: 'basic_author', label: 'Basic author', description: 'Preview content, reindex and purge the cache; no code changes' },
  { id: 'basic_publish', label: 'Basic publish', description: 'Basic author, plus publish and unpublish content' },
  { id: 'author', label: 'Author', description: 'Read/write content' },
  { id: 'publish', label: 'Publish', description: 'Preview, publish, and unpublish content' },
  { id: 'develop', label: 'Develop', description: 'Author, plus forced code deletion; cannot publish content' },
  { id: 'config_admin', label: 'Config admin', description: 'Publish, plus read and update the configuration' },
  { id: 'admin', label: 'Admin', description: 'Full access' },
];
