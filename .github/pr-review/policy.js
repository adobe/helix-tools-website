// The commit statuses of the AI review (ai-review.yml), one per reviewer.
export const REVIEW_CONTEXTS = ['review / claude', 'review / codex'];
export const STATUS_CREATOR = 'github-actions[bot]';

function scopeForPath(path, { sourceDirs, testsDir }) {
  const [first, ...rest] = path.split('/');
  const parts = first === testsDir ? rest : [first, ...rest];
  return parts.length > 2 && sourceDirs.includes(parts[0]) && parts.every(Boolean)
    ? `${parts[0]}/${parts[1]}`
    : undefined;
}

/**
 * @param reviewStatuses the newest commit status of the head for each of REVIEW_CONTEXTS,
 *   in that order (undefined where there is none)
 */
export default function evaluatePullRequest(pr, files, config, reviewStatuses = []) {
  const {
    trustedContributors, maxLines, maxFiles, maxScopes, sourceDirs, testsDir,
  } = config;
  const reasons = [];
  const total = pr.additions + pr.deletions;
  const isTest = (file) => file.filename.split('/')[0] === testsDir;
  const countLines = (list) => list
    .reduce((sum, file) => sum + file.additions + file.deletions, 0);
  const lines = countLines(files.filter((file) => !isTest(file)));
  const testLines = countLines(files.filter(isTest));
  const paths = files.flatMap((file) => [file.filename, file.previous_filename].filter(Boolean));
  const scopes = new Set(paths.map((path) => scopeForPath(path, config)));
  const touched = [...new Set(paths.map((path) => scopeForPath(path, config) ?? path))].join(', ');

  if (pr.state !== 'open' || pr.draft) reasons.push('PR must be open and non-draft.');
  if (pr.user.type !== 'User'
    || !trustedContributors.some((login) => login.toLowerCase() === pr.user.login.toLowerCase())) {
    reasons.push('Author is not on the trusted-contributor list.');
  }
  if (!files.length || scopes.has(undefined) || scopes.size > maxScopes) {
    reasons.push(`Changes must stay within at most ${maxScopes} ${sourceDirs.map((dir) => `${dir}/`).join(' or ')} director${maxScopes === 1 ? 'y' : 'ies'} and mirrored ${testsDir}/. This PR touches: ${touched}.`);
  }
  if (files.length > maxFiles) {
    reasons.push(`This PR changes ${files.length} files; at most ${maxFiles} are allowed.`);
  }
  if (!Number.isSafeInteger(pr.additions) || !Number.isSafeInteger(pr.deletions)
    || pr.additions < 0 || pr.deletions < 0 || lines > maxLines) {
    reasons.push(`This PR changes ${lines} source lines (additions + deletions, ${testsDir}/ files not counted; ${testLines} test lines); at most ${maxLines} are allowed.`);
  }
  if (files.length !== pr.changed_files
    || files.some((file) => !file.patch
      || !Number.isSafeInteger(file.additions) || file.additions < 0
      || !Number.isSafeInteger(file.deletions) || file.deletions < 0)
    || files.reduce((sum, file) => sum + file.additions + file.deletions, 0) !== total) {
    reasons.push('Complete, countable text changes are required.');
  }
  if (REVIEW_CONTEXTS.some((context, i) => reviewStatuses[i]?.context !== context
    || reviewStatuses[i].state !== 'success' || reviewStatuses[i].creator?.login !== STATUS_CREATOR)) {
    reasons.push(`The AI review (${REVIEW_CONTEXTS.join(', ')}) must approve the current head. It runs on every push.`);
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    lines,
    testLines,
    tool: scopes.has(undefined) ? undefined : [...scopes].join(', '),
  };
}
