import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const catalog = JSON.parse(
  readFileSync(new URL('../courses/catalog.json', import.meta.url)),
);
const [courseId, languageId, slug] = process.argv.slice(2);
const course = catalog.find(({ id }) => id === courseId);
const language = course?.languages.find(({ id }) => id === languageId);
if (!course || !language) {
  console.error('Usage: node scripts/test-course.mjs COURSE LANGUAGE [STAGE]');
  process.exit(2);
}

const base = course.tracks[0];
const stage = slug ?? base.stages[0].slug;
const track = course.tracks.find(({ stages }) =>
  stages.some(({ slug }) => slug === stage),
);
if (!track) {
  console.error(`Unknown ${course.id} stage: ${stage}`);
  process.exit(2);
}
const trackStages = track.stages.slice(
  0,
  track.stages.findIndex(({ slug }) => slug === stage) + 1,
);
const prerequisites = track.prerequisites.flatMap(
  (id) => course.tracks.find((item) => item.id === id).stages,
);
const stages = [...prerequisites, ...trackStages];
const cases = stages.map(({ slug, title }, index) => ({
  slug,
  title,
  tester_log_prefix: `stage-${index + 1}`,
}));

mkdirSync(`${root}.build`, { recursive: true });
const result = spawnSync(
  '/usr/bin/lockf',
  [
    '-k',
    '-t',
    '0',
    `${root}.build/workspace.lock`,
    '/bin/sh',
    '-ec',
    'workspace=$1 repository=$2 revision=$3 tester=$4 tester_rev=$5 profile=$6 language=$7 entry=$8 port=$9 cases=${10}; shift 10; sh scripts/setup-course.sh "$workspace" "$repository" "$revision" "$tester" "$tester_rev" "$profile" "$language" "$entry" "$@"; export AUTOCRAFTER_TESTER_REVISION="$tester_rev"; exec sh scripts/run-course.sh "$workspace" "$tester" "$profile" "$port" "$cases" "$@"',
    'autocrafter',
    root,
    course.repository,
    course.revision,
    course.tester,
    course.testerRevision,
    `${course.id}-${language.id}`,
    language.id,
    language.entry,
    String(course.port ?? ''),
    JSON.stringify(cases),
    ...language.runtime,
  ],
  { cwd: root, stdio: 'inherit' },
);
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
