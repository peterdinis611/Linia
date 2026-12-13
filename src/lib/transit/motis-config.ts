export const MOTIS_BASE = (
  process.env.MOTIS_BASE ?? "https://api.transitous.org/api"
).replace(/\/$/, "");

export const USER_AGENT =
  "Linia/0.1 (open-source transit search; https://github.com/peterdinis)";
