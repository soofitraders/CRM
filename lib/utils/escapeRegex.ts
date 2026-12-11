/** Makes user-typed text safe to use inside a RegExp: "(" is searched as "(", not as a pattern. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
