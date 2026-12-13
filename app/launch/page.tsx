import type { Metadata } from "next";
import { discoverProfiles } from "@/lib/discovery";
import { listProjectGroups } from "@/lib/sessions";
import { Badge, PageHeader } from "../components/ui";
import { LaunchClient, type DiscoveredDTO } from "./launch-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Launch" };

// Projects to offer, and when they were read (recent launches print "2h ago" against it).
async function readProjects() {
  const groups = await listProjectGroups();
  return { projects: groups.map((g) => ({ name: g.projectName, path: g.projectPath })), readAt: Date.now() };
}

export default async function LaunchPage() {
  const [{ profiles, ollamaRunning }, { projects, readAt }] = await Promise.all([discoverProfiles(), readProjects()]);

  const discovered: DiscoveredDTO[] = profiles.map((p) => ({
    model: p.model,
    source: p.source,
    detail: p.detail,
    isDefault: p.isDefault,
  }));
  const ollamaCount = discovered.filter((d) => d.source === "ollama").length;

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-20 pt-6 sm:px-6">
      <PageHeader
        title="Launch"
        description="Start a new Claude Code session on any model this machine can reach, then copy the command into a terminal."
        actions={
          <Badge tone="outline" className="h-7 px-2.5 text-[12px]">
            <span className={`h-1.5 w-1.5 rounded-full ${ollamaRunning ? "bg-success" : "bg-muted-soft"}`} />
            {ollamaRunning ? `Ollama running · ${ollamaCount} model${ollamaCount === 1 ? "" : "s"}` : "Ollama not detected"}
          </Badge>
        }
      />
      <div className="mt-6">
        <LaunchClient discovered={discovered} projects={projects} now={readAt} />
      </div>
    </div>
  );
}
