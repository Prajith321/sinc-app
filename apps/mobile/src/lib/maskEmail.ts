/** "siva.kumar@example.com" -> "s•••r@example.com": enough to recognise, not enough to read over a shoulder. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return email;
  const name = email.slice(0, at);
  return `${name[0]}•••${name.length > 2 ? name[name.length - 1] : ''}${email.slice(at)}`;
}
