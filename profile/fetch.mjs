// Reads public profile data from the GitHub GraphQL API into profile/data/github.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN set: skipping the fetch. render.mjs will use any saved data, or sample data.');
  process.exit(0);
}
const { username } = JSON.parse(await readFile(new URL('config.json', import.meta.url), 'utf8'));

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) throw new Error(`GitHub API ${res.status}: ${JSON.stringify(body.errors ?? body.message)}`);
  return body.data;
}

// commits, pull requests and issues cover the last 12 months, the same window as the calendar
const { user } = await gql(`query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel weekday } }
      }
    }
  }
}`, { login: username });
if (!user) throw new Error(`No GitHub user called "${username}"`);

let after = null, repoCount = 0, stars = 0;
const languages = new Map();
do {
  const page = await gql(`query($login: String!, $after: String) {
    user(login: $login) {
      repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { stargazerCount languages(first: 20) { edges { size node { name } } } }
      }
    }
  }`, { login: username, after });
  const repos = page.user.repositories;
  repoCount = repos.totalCount;
  for (const repo of repos.nodes) {
    stars += repo.stargazerCount;
    for (const { size, node } of repo.languages.edges) languages.set(node.name, (languages.get(node.name) ?? 0) + size);
  }
  after = repos.pageInfo.hasNextPage ? repos.pageInfo.endCursor : null;
} while (after);

const c = user.contributionsCollection;
const LEVEL = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
// projects: pinned repos first, then the most recently pushed ones
const FIELDS = 'name url description isPrivate primaryLanguage { name } repositoryTopics(first: 3) { nodes { topic { name } } }';
const picks = await gql(`query($login: String!) {
  user(login: $login) {
    pinnedItems(first: 6, types: REPOSITORY) { nodes { ... on Repository { ${FIELDS} } } }
    repositories(first: 20, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, orderBy: { field: PUSHED_AT, direction: DESC }) { nodes { ${FIELDS} } }
  }
}`, { login: username });
const seen = new Set([username.toLowerCase()]); // skip the profile repo itself
const projects = [...picks.user.pinnedItems.nodes, ...picks.user.repositories.nodes]
  .filter((r) => r?.name && !r.isPrivate && !seen.has(r.name.toLowerCase()) && seen.add(r.name.toLowerCase()))
  .slice(0, 4)
  .map((r) => ({
    name: r.name, url: r.url, description: r.description ?? '', language: r.primaryLanguage?.name ?? '',
    tags: r.repositoryTopics.nodes.map((n) => n.topic.name),
  }));

const data = {
  projects,
  total: c.contributionCalendar.totalContributions,
  weeks: c.contributionCalendar.weeks.map((w) => w.contributionDays.map((d) => ({
    date: d.date, count: d.contributionCount, level: LEVEL[d.contributionLevel], weekday: d.weekday,
  }))),
  commits: c.totalCommitContributions,
  pullRequests: c.totalPullRequestContributions,
  issues: c.totalIssueContributions,
  stars,
  repos: repoCount,
  followers: user.followers.totalCount,
  languages: [...languages].map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size),
};
await mkdir(new URL('data/', import.meta.url), { recursive: true });
await writeFile(new URL('data/github.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
console.log(`Saved data for ${username}: ${data.total} contributions, ${data.repos} repos.`);
