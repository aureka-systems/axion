export interface GitHubIssue {
  number: number;
  title: string;
  state: 'open' | 'closed';
  stateReason: string | null;
}

export interface GitHub {
  createIssue(repo: string, title: string, body: string): Promise<GitHubIssue>;
  /** null if there is no such issue. */
  getIssue(repo: string, number: number): Promise<GitHubIssue | null>;
  /** All issues, or those changed since a point in time (Unix seconds). */
  listIssues(repo: string, since: number | null): Promise<GitHubIssue[]>;
}

interface ApiIssue {
  number: number;
  title: string;
  state: 'open' | 'closed';
  state_reason?: string | null;
  pull_request?: unknown;
}

const PAGE_SIZE = 100;

function convert(issue: ApiIssue): GitHubIssue {
  const { number, title, state } = issue;
  return { number, title, state, stateReason: issue.state_reason ?? null };
}

export class GitHubApi implements GitHub {
  readonly #token: string;

  constructor(token: string) {
    this.#token = token;
  }

  async #request(path: string, body?: object): Promise<Response> {
    const response = await fetch(`https://api.github.com/repos/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        accept: 'application/vnd.github+json',
        ...(body && { 'content-type': 'application/json' }),
        authorization: `Bearer ${this.#token}`,
        'user-agent': 'axion',
        'x-github-api-version': '2022-11-28',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    return response;
  }

  async createIssue(repo: string, title: string, body: string): Promise<GitHubIssue> {
    const response = await this.#request(`${repo}/issues`, { title, body });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to creating an issue`);
    return convert((await response.json()) as ApiIssue);
  }

  async getIssue(repo: string, number: number): Promise<GitHubIssue | null> {
    const response = await this.#request(`${repo}/issues/${number}`);
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to reading an issue`);
    const issue = (await response.json()) as ApiIssue;
    return issue.pull_request ? null : convert(issue);
  }

  async listIssues(repo: string, since: number | null): Promise<GitHubIssue[]> {
    const issues: GitHubIssue[] = [];
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({ state: 'all', per_page: `${PAGE_SIZE}`, page: `${page}` });
      if (since !== null) query.set('since', new Date(since * 1000).toISOString());
      const response = await this.#request(`${repo}/issues?${query}`);
      if (!response.ok) throw new Error(`GitHub answered ${response.status} to listing issues`);
      const batch = (await response.json()) as ApiIssue[];
      // GitHub lists pull requests as issues too.
      issues.push(...batch.filter((issue) => !issue.pull_request).map(convert));
      if (batch.length < PAGE_SIZE) return issues;
    }
  }
}

/** Stands in for GitHub in the demo and in tests. */
export class FakeGitHub implements GitHub {
  readonly issues: (GitHubIssue & { repo: string; body: string })[] = [];

  async createIssue(repo: string, title: string, body: string): Promise<GitHubIssue> {
    const number = this.issues.filter((issue) => issue.repo === repo).length + 1;
    const issue = { repo, number, title, body, state: 'open' as const, stateReason: null };
    this.issues.push(issue);
    return issue;
  }

  async getIssue(repo: string, number: number): Promise<GitHubIssue | null> {
    return this.issues.find((issue) => issue.repo === repo && issue.number === number) ?? null;
  }

  async listIssues(repo: string): Promise<GitHubIssue[]> {
    return this.issues.filter((issue) => issue.repo === repo);
  }
}
