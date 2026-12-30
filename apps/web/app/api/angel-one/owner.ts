/** The server's Angel One credentials belong to one account: only listed emails may use them. */
export function isAngelOwner(email: string | null | undefined, allowed = process.env.ANGEL_ALLOWED_EMAILS): boolean {
  if (!email) return false;
  return (allowed ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean).includes(email.toLowerCase());
}
