import { readFile, readdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { format } from 'prettier';
import { parse } from 'yaml';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const sources = JSON.parse(await read('catalog/sources.json'));
const languages = JSON.parse(await read('catalog/languages.json'));

const catalog = [];
for (const source of sources) {
  const courseDir = `courses/upstream/${source.repository}`;
  const testerDir = `courses/upstream/${source.tester}`;
  for (const [dir, revision] of [
    [courseDir, source.revision],
    [testerDir, source.testerRevision],
  ]) {
    const actual = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: new URL(dir, root),
      encoding: 'utf8',
    }).trim();
    if (actual !== revision) throw new Error(`${dir} must be at ${revision}`);
  }

  const course = parse(await read(`${courseDir}/course-definition.yml`));
  const files = await readdir(
    new URL(`${courseDir}/stage_descriptions/`, root),
  );
  const tester = await read(`${testerDir}/internal/tester_definition.go`);
  const tested = new Set(
    [...tester.matchAll(/\bSlug:\s*"([^"]+)"/g)].map((match) => match[1]),
  );
  const supported = [];
  for (const { slug: id } of course.languages) {
    const [title, path, runtime] = languages[id] ?? [];
    if (!title)
      throw new Error(`Missing starter metadata for ${source.id}/${id}`);
    const entry =
      typeof path === 'string'
        ? path.replace('{package}', source.id.replaceAll('-', '_'))
        : (path[source.id] ?? path.default);
    const extension = entry.split('.').at(-1);
    await read(`${courseDir}/compiled_starters/${id}/${entry}`);
    await read(`${courseDir}/compiled_starters/${id}/your_program.sh`);
    supported.push({ id, title, entry, extension, runtime });
  }

  const tracks = [
    { id: 'base', title: 'Base stages' },
    ...(course.extensions ?? []).map(({ slug, name }) => ({
      id: slug,
      title: name,
    })),
  ]
    .map(({ id, title }) => ({
      id,
      title,
      prerequisites:
        id === 'base'
          ? []
          : ['base', ...(source.trackDependencies?.[id] ?? [])],
      stages: course.stages
        .filter(
          (stage) =>
            (stage.primary_extension_slug ?? 'base') === id &&
            tested.has(stage.slug),
        )
        .map(({ slug, name }) => {
          const file = files.find((entry) => entry.endsWith(`-${slug}.md`));
          if (!file)
            throw new Error(`Missing description for ${source.id}/${slug}`);
          return { slug, title: name, file };
        }),
    }))
    .filter(({ stages }) => stages.length);

  const { trackDependencies: dependencies, ...config } = source;
  for (const [id, required] of Object.entries(dependencies ?? {})) {
    if (
      ![id, ...required].every((slug) =>
        tracks.some((track) => track.id === slug),
      )
    ) {
      throw new Error(`Unknown track in prerequisites for ${source.id}/${id}`);
    }
  }
  catalog.push({
    ...config,
    title: course.name,
    shortName: course.short_name,
    languages: supported,
    tracks,
  });
}

await writeFile(
  new URL('catalog/catalog.json', root),
  await format(JSON.stringify(catalog), { parser: 'json' }),
);
