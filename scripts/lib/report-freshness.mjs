// Is the committed security report (docs/security/report.md and the README badge block) honest
// about the code it describes? Used by `pnpm run check-report` before a release.

const HEADER = /at commit \[`([0-9a-f]{7,40})`\]\(https:\/\/github\.com\/[^)]+\/commit\/([0-9a-f]{40})\)([^\n]*)/;
const README_LINE = /Last full run: [^\n]*? at `([0-9a-f]{7,40})`([^\n]*)/;
const OVERALL = /Overall: \*\*([^*]+)\*\*/;
const BADGE = /!\[[^\]]+\]\(https:\/\/img\.shields\.io\/[^)\s]+\)/g;
const README_BLOCK = /<!-- security-report:start -->([\s\S]*?)<!-- security-report:end -->/;
const alts = (md) => [...md.matchAll(BADGE)].map((m) => m[0]);

/**
 * @param {{ report: string, readme: string, isAncestor: (sha: string) => boolean, codeChangedSince: (sha: string) => string[] }} input
 * @returns {string[]} problems (empty when the report may be published)
 */
export function reportProblems({ report, readme, isAncestor, codeChangedSince }) {
  const problems = [];
  const h = HEADER.exec(report);
  if (!h) return ["docs/security/report.md: no 'at commit [`sha`](…/commit/<full sha>)' header"];
  const [, short, full, rest] = h;
  if (!full.startsWith(short)) problems.push("docs/security/report.md: the short and full commit in the header differ");
  if (/uncommitted changes/.test(rest)) problems.push("docs/security/report.md: rendered from a tree with uncommitted changes");
  if (/partial run/.test(rest)) problems.push("docs/security/report.md: rendered from a partial run (--only/--skip)");
  const r = README_LINE.exec(readme);
  if (!r) problems.push("README.md: no 'Last full run: … at `sha`' line in the security-report block");
  else {
    if (!full.startsWith(r[1])) problems.push(`README.md: badges are from ${r[1]}, the report from ${short}`);
    const overall = OVERALL.exec(report)?.[1];
    const status = /—\s*(.+?)\.?\s*(Generated|<\/sub>|$)/.exec(r[2])?.[1]?.trim();
    if (overall && status !== overall) problems.push(`README.md: the status line doesn't say the report's overall result (${overall})`);
  }
  const block = README_BLOCK.exec(readme)?.[1] ?? "";
  const mine = alts(block).join("\n");
  const theirs = alts(report).join("\n");
  if (mine !== theirs) problems.push("README.md: the badges differ from the ones in docs/security/report.md (edited by hand?)");
  if (!isAncestor(full)) problems.push(`docs/security/report.md: commit ${short} is not in this branch's history`);
  else {
    const changed = codeChangedSince(full).filter((f) => !f.endsWith(".md"));
    if (changed.length)
      problems.push(
        `docs/security/report.md: ${changed.length} non-documentation file(s) changed since ${short} (e.g. ${changed[0]}); run pnpm run ci:full and pnpm run report`,
      );
  }
  return problems;
}
