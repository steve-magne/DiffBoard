import { COMMENT_MARKER } from './render/markdown.js';

export interface CommentOptions {
  token: string;
  /** owner/name */
  repo: string;
  pr: number;
  body: string;
  apiUrl?: string;
}

/** Crée ou met à jour (« sticky ») le commentaire DiffBoard d'une PR. Retourne son URL. */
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

  let existing: { id: number } | undefined;
  for (let page = 1; page <= 10 && !existing; page++) {
    const comments: any[] = await call('GET', `${apiUrl}/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`);
    existing = comments.find((c) => typeof c.body === 'string' && c.body.includes(COMMENT_MARKER));
    if (comments.length < 100) break;
  }
  const result = existing
    ? await call('PATCH', `${apiUrl}/repos/${repo}/issues/comments/${existing.id}`, { body })
    : await call('POST', `${apiUrl}/repos/${repo}/issues/${pr}/comments`, { body });
  return result.html_url;
}
