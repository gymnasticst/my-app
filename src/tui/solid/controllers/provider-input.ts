/** Remove terminal paste line breaks without altering valid API-key characters. */
export function sanitizePastedSecret(value: string): string {
  return value.replace(/[\r\n]/g, "");
}
