import { ImageResponse } from "next/og";
import { OgCard, OG_SIZE } from "@/features/journey/lib/og-card";
import { parseShareQuery } from "@/features/journey/lib/share";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { interpolate } from "@/i18n/translate";

/** Cap unique share URLs so ImageResponse cannot be farmed unbounded. */
const MAX_QUERY_CHARS = 1_800;
const MAX_NAME_CHARS = 80;

function clipName(value: string | undefined) {
  if (!value) return value;
  const trimmed = value.trim();
  if (trimmed.length <= MAX_NAME_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_NAME_CHARS - 1)}…`;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ locale: string }> },
) {
  const url = new URL(request.url);
  if (url.search.length > MAX_QUERY_CHARS) {
    return new Response("Share link too long", { status: 414 });
  }

  const allowed = new Set([
    "from",
    "to",
    "via",
    "at",
    "day",
    "arrive",
    "mode",
    "scope",
    "city",
    "xfers",
    "trip",
    "board",
    "access",
    "bike",
    "night",
    "back",
    "rtrip",
  ]);
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key)) {
      return new Response("Unknown share parameter", { status: 400 });
    }
  }

  const { locale } = await context.params;
  const dict = getDictionary(isLocale(locale) ? locale : "en");
  const snapshot = parseShareQuery(url.searchParams);
  const fromName = clipName(snapshot?.from.name);
  const toName = clipName(snapshot?.to?.name);
  const headline = snapshot?.board
    ? interpolate(dict.meta.shareBoardTitle, { from: fromName ?? "" })
    : snapshot?.to
      ? interpolate(dict.meta.shareTitle, {
          from: fromName ?? "",
          to: toName ?? "",
        })
      : dict.meta.title;

  return new ImageResponse(
    (
      <OgCard
        kicker={dict.brand.kicker}
        headline={headline}
        from={fromName}
        to={toName}
      />
    ),
    {
      ...OG_SIZE,
      headers: {
        "Cache-Control": "public, max-age=300, stale-while-revalidate=86400",
      },
    },
  );
}
