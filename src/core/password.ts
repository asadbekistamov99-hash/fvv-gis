/** The same rule as on the server: at least 8 characters with a letter and a digit. */
export function isStrongPassword(value: string): boolean {
  return value.length >= 8 && /\p{L}/u.test(value) && /\d/.test(value);
}
