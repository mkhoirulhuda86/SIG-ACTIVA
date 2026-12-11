export const STAGING_SUPABASE_REF = "hrphqahroytajufkfkxg";

export function pilotDatabaseMatches(url: string | undefined, remote: boolean) {
  try {
    const target = new URL(url ?? "");
    if (!["postgres:", "postgresql:"].includes(target.protocol)) return false;
    if (!remote) return ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
    const direct = target.hostname === "db." + STAGING_SUPABASE_REF + ".supabase.co";
    const pooler = target.hostname.endsWith(".pooler.supabase.com") &&
      decodeURIComponent(target.username).endsWith("." + STAGING_SUPABASE_REF);
    return direct || pooler;
  } catch {
    return false;
  }
}
