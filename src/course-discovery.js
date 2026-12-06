export function courseMatches(course, query, languageId = '') {
  if (languageId && !course.languages.some(({ id }) => id === languageId)) {
    return false;
  }
  const title = [
    course.id,
    course.title,
    course.shortName,
    ...(course.aliases ?? []),
  ]
    .join(' ')
    .toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => title.includes(word));
}

export function catalogLanguages(catalog) {
  const languages = new Map();
  for (const course of catalog) {
    for (const { id, title } of course.languages)
      languages.set(id, { id, title });
  }
  return [...languages.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export const learningResources = {
  go: {
    title: 'A Tour of Go · source and exercises',
    url: 'https://github.com/golang/website/tree/master/tour',
  },
  rust: {
    title: 'Rustlings · open-source Rust exercises',
    url: 'https://github.com/rust-lang/rustlings',
  },
};
