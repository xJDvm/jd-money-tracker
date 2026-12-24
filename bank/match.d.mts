export function matchPeople<T extends { name: string; aliases?: string[] }>(query: string, people: T[]): T[];
