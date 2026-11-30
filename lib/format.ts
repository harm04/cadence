/** "1 project", "3 projects". Pass the plural when it is not the singular plus "s". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
