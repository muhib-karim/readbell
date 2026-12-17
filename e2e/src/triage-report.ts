import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  Finding,
  RuntimeAgentReport,
  WebPersonaReport,
} from './types.js';

function findJsonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...findJsonFiles(full));
    } else if (
      entry.endsWith('.json') &&
      (entry.startsWith('web-') || entry.startsWith('runtime-'))
    ) {
      results.push(full);
    }
  }
  return results;
}

function escapeAnnotation(text: string): string {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function main() {
  const rootDir = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const artifactsDir = resolve(
    process.env.ARTIFACTS_DIR ??
      fileURLToPath(new URL('../artifacts', import.meta.url))
  );
  mkdirSync(artifactsDir, { recursive: true });

  const files = findJsonFiles(artifactsDir);
  const webReports: WebPersonaReport[] = [];
  const runtimeReports: RuntimeAgentReport[] = [];

  for (const file of files) {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as
      | WebPersonaReport
      | RuntimeAgentReport;
    if (raw.kind === 'web') webReports.push(raw);
    else if (raw.kind === 'runtime') runtimeReports.push(raw);
  }

  const allFindings: Finding[] = [];
  for (const w of webReports) allFindings.push(...w.findings);
  for (const r of runtimeReports) allFindings.push(...r.findings);

  // Completeness checks
  const expectedRuntimes = [
    'cloudflare-workers-d1',
    'node24-sqlite',
    'docker-container',
  ];
  for (const rt of expectedRuntimes) {
    const found = runtimeReports.find((r) => r.runtime === rt);
    if (!found) {
      allFindings.push({
        id: `missing-runtime-${rt}`,
        surface: rt,
        persona: 'ci-gate',
        category: 'parity',
        severity: 'high',
        confidence: 'high',
        title: `Missing runtime report for ${rt}`,
        detail: `Expected runtime artifact runtime-${rt}.json was not produced.`,
      });
    } else if (!found.completed) {
      allFindings.push({
        id: `incomplete-runtime-${rt}`,
        surface: rt,
        persona: 'ci-gate',
        category: 'functional',
        severity: 'high',
        confidence: 'high',
        title: `Runtime agent did not complete all journeys on ${rt}`,
        detail: JSON.stringify(found.journeys.filter((j) => !j.passed)),
      });
    }
  }

  const expectedCorePersonas = [
    'desktop-dark-chromium',
    'desktop-light-firefox',
    'mobile-dark-webkit',
    'mobile-rtl-ar-chromium',
    'a11y-large-text-chromium',
    'degraded-network-chromium',
  ];
  for (const p of expectedCorePersonas) {
    const found = webReports.find((w) => w.persona_id === p);
    if (!found) {
      allFindings.push({
        id: `missing-web-${p}`,
        surface: 'web-docs',
        persona: p,
        category: 'parity',
        severity: 'high',
        confidence: 'high',
        title: `Missing web persona report for ${p}`,
        detail: `Expected web artifact web-${p}.json was not produced.`,
      });
    } else if (!found.completed) {
      allFindings.push({
        id: `incomplete-web-${p}`,
        surface: 'web-docs',
        persona: p,
        category: 'functional',
        severity: 'high',
        confidence: 'high',
        title: `Web persona ${p} failed to complete all journeys`,
        detail: JSON.stringify(found.journeys.filter((j) => !j.passed)),
      });
    }
  }

  // Cross-runtime behavioral parity comparison
  // 1) Shared core tracking/classification/MCP behavior across ALL runtimes
  const completedRuntimes = runtimeReports.filter((r) => r.parity !== null);
  const coreSlice = (r: RuntimeAgentReport) => ({
    mcp_tools: r.parity?.mcp_tools ?? [],
    llms_discoverable: r.parity?.llms_discoverable ?? false,
    skill_discoverable: r.parity?.skill_discoverable ?? false,
    gif_status: r.parity?.gif_status ?? 0,
    gif_bytes_length: r.parity?.gif_bytes_length ?? 0,
    gif_cache_control: r.parity?.gif_cache_control ?? '',
    human_only_classifications: r.parity?.human_only_classifications ?? [],
    all_classifications: r.parity?.all_classifications ?? [],
  });
  if (completedRuntimes.length >= 2) {
    const base = completedRuntimes[0]!;
    const baseCore = JSON.stringify(coreSlice(base));
    for (const candidate of completedRuntimes.slice(1)) {
      const candCore = JSON.stringify(coreSlice(candidate));
      if (baseCore !== candCore) {
        allFindings.push({
          id: `core-parity-${base.runtime}-vs-${candidate.runtime}`,
          surface: `${base.runtime} vs ${candidate.runtime}`,
          persona: 'cross-surface-judge',
          category: 'parity',
          severity: 'high',
          confidence: 'high',
          title: `Core tracking/MCP divergence: ${base.runtime} vs ${candidate.runtime}`,
          detail: `Core parity snapshots differ.\n${base.runtime}: ${baseCore}\n${candidate.runtime}: ${candCore}`,
        });
      }
    }
  }

  // 2) Full parity comparison within each deployment mode (self-hosted vs self-hosted)
  const byMode = new Map<string, RuntimeAgentReport[]>();
  for (const r of completedRuntimes) {
    const mode = r.mode ?? 'self-hosted';
    const arr = byMode.get(mode) ?? [];
    arr.push(r);
    byMode.set(mode, arr);
  }
  for (const group of byMode.values()) {
    if (group.length < 2) continue;
    const baseline = group[0]!;
    for (const candidate of group.slice(1)) {
      const a = JSON.stringify(baseline.parity);
      const b = JSON.stringify(candidate.parity);
      if (a !== b) {
        allFindings.push({
          id: `parity-${baseline.runtime}-vs-${candidate.runtime}`,
          surface: `${baseline.runtime} vs ${candidate.runtime}`,
          persona: 'cross-surface-judge',
          category: 'parity',
          severity: 'high',
          confidence: 'high',
          title: `Cross-runtime behavioral divergence: ${baseline.runtime} vs ${candidate.runtime}`,
          detail: `Normalized parity snapshots differ.\n${baseline.runtime}: ${a}\n${candidate.runtime}: ${b}`,
        });
      }
    }
  }

  // Deduplicate identical findings while keeping affected personas visible
  const highConfidenceBugs = allFindings.filter(
    (f) => f.confidence === 'high' && f.severity === 'high'
  );
  const warnings = allFindings.filter(
    (f) => !(f.confidence === 'high' && f.severity === 'high')
  );

  const lines: string[] = [
    '# Readbell End-User Cloud QA Report',
    '',
    `- **Web Personas Executed:** ${webReports.length}`,
    `- **Live Runtimes Executed:** ${runtimeReports.length} (${runtimeReports.map((r) => r.runtime).join(', ') || 'none'})`,
    `- **Blocking High-Confidence Product Bugs:** ${highConfidenceBugs.length}`,
    `- **Non-Blocking Warnings / Observations:** ${warnings.length}`,
    '',
    '## Surface Matrix Summary',
    '',
    '| Surface / Persona | Result | Journeys | Findings |',
    '| --- | --- | --- | --- |',
  ];

  for (const w of webReports.sort((a, b) => a.persona_id.localeCompare(b.persona_id))) {
    const passed = w.journeys.filter((j) => j.passed).length;
    lines.push(
      `| Web: \`${w.persona_id}\` (${w.browser}, ${w.viewport.width}x${w.viewport.height}, ${w.color_scheme}, ${w.dir}, ${w.text_scale_pct}%) | ${w.completed && w.findings.length === 0 ? 'PASS' : 'FAIL'} | ${passed}/${w.journeys.length} | ${w.findings.length} |`
    );
  }
  for (const r of runtimeReports.sort((a, b) => a.runtime.localeCompare(b.runtime))) {
    const passed = r.journeys.filter((j) => j.passed).length;
    lines.push(
      `| Runtime: \`${r.runtime}\` (${r.mode ?? 'self-hosted'}) | ${r.completed && r.findings.length === 0 ? 'PASS' : 'FAIL'} | ${passed}/${r.journeys.length} | ${r.findings.length} |`
    );
  }

  lines.push('');
  if (highConfidenceBugs.length > 0) {
    lines.push('## Blocking High-Confidence Product Bugs');
    lines.push('');
    const grouped = new Map<string, { bug: Finding; scopes: string[] }>();
    for (const bug of highConfidenceBugs) {
      const key = `${bug.category}::${bug.title}`;
      const scope = `${bug.surface}/${bug.persona}`;
      const entry = grouped.get(key);
      if (entry) {
        if (!entry.scopes.includes(scope)) entry.scopes.push(scope);
      } else {
        grouped.set(key, { bug, scopes: [scope] });
      }
    }
    for (const { bug, scopes } of grouped.values()) {
      lines.push(
        `- **[${bug.category.toUpperCase()}] ${bug.title}** (${scopes.map((s) => `\`${s}\``).join(', ')}): ${bug.detail}`
      );
      console.log(
        `::error title=${escapeAnnotation(`[${scopes.join(' | ')}] ${bug.title}`)}::${escapeAnnotation(bug.detail)}`
      );
    }
    lines.push('');
  } else {
    lines.push('## Blocking High-Confidence Product Bugs');
    lines.push('');
    lines.push('None. All attempted end-user journeys and cross-surface parity checks passed.');
    lines.push('');
  }

  if (warnings.length > 0) {
    lines.push('## Warnings & Observations');
    lines.push('');
    for (const w of warnings) {
      lines.push(`- **${w.title}** (\`${w.surface}\` / \`${w.persona}\`): ${w.detail}`);
    }
    lines.push('');
  }

  const md = lines.join('\n');
  const outMd = join(artifactsDir, 'triaged-report.md');
  const outJson = join(artifactsDir, 'triaged-report.json');

  writeFileSync(outMd, md);
  writeFileSync(
    outJson,
    JSON.stringify(
      {
        web_personas: webReports.length,
        runtimes: runtimeReports.length,
        blocking_bugs: highConfidenceBugs,
        warnings,
        passed: highConfidenceBugs.length === 0,
      },
      null,
      2
    )
  );

  // Also ensure root dir exists check doesn't fail
  void rootDir;

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  }

  console.log(md);

  if (highConfidenceBugs.length > 0) {
    console.log(
      `::notice::Readbell End-User Cloud QA failed with ${highConfidenceBugs.length} blocking bug(s).`
    );
    process.exit(1);
  }

  console.log(
    `::notice::Readbell End-User Cloud QA passed (${webReports.length} web personas, ${runtimeReports.length} runtimes).`
  );
}

main();
