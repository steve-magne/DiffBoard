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

  // Le marqueur ouvre toujours le corps : c'est lui qui permet de retrouver le commentaire au passage suivant.
  const text = body.startsWith(COMMENT_MARKER) ? body : `${COMMENT_MARKER}\n${body}`;
  // N'importe qui peut écrire le marqueur (invisible au rendu) dans un commentaire : seul celui d'un bot
  // (github-actions[bot] avec GITHUB_TOKEN, ou une GitHub App) qui commence par le marqueur est repris.
  // ponytail: avec un jeton personnel (auteur de type User), un nouveau commentaire est publié à chaque passage ;
  // comparer à l'identité du jeton (GET /user) si ce cas devient courant.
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
