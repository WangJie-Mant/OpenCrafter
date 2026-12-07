import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const project = fileURLToPath(new URL('../', import.meta.url));
const root = resolve(
  process.env.OPENCRAFTER_WORKSPACE ?? join(project, 'courses'),
);
const catalog = JSON.parse(
  readFileSync(new URL('../catalog/catalog.json', import.meta.url)),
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

if (process.platform === 'win32') {
  console.error('Run the course CLI in WSL using Linux Node.js.');
  process.exit(2);
}
const build = join(root, '.build');
mkdirSync(build, { recursive: true });
const lockFile = join(build, 'workspace.lock');
const lockArgs = process.platform === 'darwin' ? ['-k', '-t', '0'] : ['-n'];
const result = spawnSync(
  process.platform === 'darwin' ? 'lockf' : 'flock',
  [
    ...lockArgs,
    lockFile,
    '/bin/sh',
    '-ec',
    'workspace=$1 repository=$2 revision=$3 tester=$4 tester_rev=$5 profile=$6 language=$7 entry=$8 port=$9 cases=${10}; shift 10; sh scripts/setup-course.sh "$workspace" "$repository" "$revision" "$tester" "$tester_rev" "$profile" "$language" "$entry" "$@"; export OPENCRAFTER_TESTER_REVISION="$tester_rev"; exec sh scripts/run-course.sh "$workspace" "$tester" "$profile" "$port" "$cases" "$@"',
    'opencrafter',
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
  { cwd: project, stdio: 'inherit' },
);
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
