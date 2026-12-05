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
    'sh scripts/setup-course.sh "$1" "$2" "$3" "$4" "$5" "$6" "$7" "$8"; exec sh scripts/run-course.sh "$1" "$4" "$6" "$9" "${10}"',
    'autocrafter',
    root,
    course.repository,
    course.revision,
    course.tester,
    course.testerRevision,
    `${course.id}-${language.id}`,
    language.id,
    language.entry,
    String(course.port),
    JSON.stringify(cases),
  ],
  { cwd: root, stdio: 'inherit' },
);
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
