import type { Course } from './types.ts';

export interface LanguageSummary {
  id: string;
  title: string;
}

export interface LearningResource {
  title: string;
  url: string;
}

export function courseMatches(
  course: Pick<Course, 'id' | 'title' | 'shortName' | 'aliases' | 'languages'>,
  query: string,
  languageId = '',
): boolean {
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

export function catalogLanguages(catalog: Course[]): LanguageSummary[] {
  const languages = new Map<string, LanguageSummary>();
  for (const course of catalog) {
    for (const { id, title } of course.languages) {
      languages.set(id, { id, title });
    }
  }
  return [...languages.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export const learningResources: Record<string, LearningResource> = {
  go: {
    title: 'A Tour of Go · source and exercises',
    url: 'https://github.com/golang/website/tree/master/tour',
  },
  rust: {
    title: 'Rustlings · open-source Rust exercises',
    url: 'https://github.com/rust-lang/rustlings',
  },
};
