import { NextResponse, type NextRequest } from "next/server";
import { configDir, loadClientsConfig, loadSalt } from "@/lib/export/config";
import { buildUsageExport, usageExportToCsv } from "@/lib/export/usage-export";
import { getUsage } from "@/lib/sessions";

// Always read fresh from disk — usage changes as the user works.
export const dynamic = "force-dynamic";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/export?format=csv|json&since=YYYY-MM-DD&until=YYYY-MM-DD
// The opt-in team export: token and cost rows only, no prompts or paths.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const format = params.get("format") === "json" ? "json" : "csv";
  const since = params.get("since");
  const until = params.get("until");
  for (const [name, v] of [["since", since], ["until", until]] as const) {
    if (v && !DATE.test(v)) {
      return NextResponse.json({ error: `${name} must be YYYY-MM-DD` }, { status: 400 });
    }
  }

  try {
    const dir = configDir();
    const [{ sessions, usage }, config, salt] = await Promise.all([
      getUsage(1),
      loadClientsConfig(dir),
      loadSalt(dir),
    ]);
    const exp = buildUsageExport(sessions, usage, config, salt, { since, until });
    const stamp = exp.generatedAt.slice(0, 10);
    const filename = `agentsessions-usage-${stamp}.${format}`;
    const body = format === "json" ? JSON.stringify(exp, null, 2) + "\n" : usageExportToCsv(exp);
    return new NextResponse(body, {
      headers: {
        "Content-Type": format === "json" ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Usage-Source": exp.source,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to build the export" },
      { status: 500 },
    );
  }
}
