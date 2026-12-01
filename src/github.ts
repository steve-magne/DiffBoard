import { COMMENT_MARKER } from './render/markdown.js';

export interface CommentOptions {
  token: string;
  /** owner/name */
  repo: string;
  pr: number;
  body: string;
  apiUrl?: string;
}

/** Creates or updates (“sticky”) the DiffBoard comment of a PR. Returns its URL. */
export async function upsertComment({ token, repo, pr, body, apiUrl = 'https://api.github.com' }: CommentOptions): Promise<string> {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'diffboard',
    'Content-Type': 'application/json',
  };
  const call = async (method: string, url: string, payload?: unknown) => {
    const res = await fetch(url, { method, headers, body: payload ? JSON.stringify(payload) : undefined });
    if (!res.ok) throw new Error(`GitHub API ${method} ${url} → ${res.status} ${await res.text()}`);
    return res.json() as Promise<any>;
  };

  // The marker always opens the body: it is what allows finding the comment again on the next run.
  const text = body.startsWith(COMMENT_MARKER) ? body : `${COMMENT_MARKER}\n${body}`;
  // Anyone can write the marker (invisible once rendered) in a comment: only a bot's comment
  // (github-actions[bot] with GITHUB_TOKEN, or a GitHub App) starting with the marker is reused.
  // ponytail: with a personal token (User-type author), a new comment is posted on every run;
  // compare with the token identity (GET /user) if this case becomes common.
  let existing: { id: number } | undefined;
  for (let page = 1; page <= 10 && !existing; page++) {
    const comments: any[] = await call('GET', `${apiUrl}/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`);
    existing = comments.find((c) => c.user?.type === 'Bot' && typeof c.body === 'string' && c.body.startsWith(COMMENT_MARKER));
    if (comments.length < 100) break;
  }
  const result = existing
    ? await call('PATCH', `${apiUrl}/repos/${repo}/issues/comments/${existing.id}`, { body: text })
    : await call('POST', `${apiUrl}/repos/${repo}/issues/${pr}/comments`, { body: text });
  return result.html_url;
}
