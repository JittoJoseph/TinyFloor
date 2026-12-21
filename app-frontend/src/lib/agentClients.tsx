import { CLIENT_MARKS, type ClientMark } from "./agentMarks";
import { AgentGlyph, agentSvg } from "./noteIcons";
import { cn } from "web-shared/lib/utils";

/**
 * The tools an agent runs in (shared-protocol AGENT_CLIENTS): their names and
 * brand marks, for where an agent shows and for how to connect it.
 */
export const CLIENT_NAMES: Record<ClientMark, string> = {
  claude: "Claude",
  claudeCode: "Claude Code",
  chatgpt: "ChatGPT",
  codex: "Codex",
  cursor: "Cursor",
  copilot: "Copilot",
  gemini: "Gemini CLI",
  windsurf: "Windsurf",
  mcp: "MCP",
};

export const isClientMark = (client: string | null | undefined): client is ClientMark => !!client && client in CLIENT_MARKS;

/** A tool's brand mark, at the size of the text around it. */
export function ClientLogo({ client, className, label }: { client: ClientMark; className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn("size-4 shrink-0", className)}
      {...(label ? { "aria-label": label, role: "img" } : { "aria-hidden": true })}
      dangerouslySetInnerHTML={{ __html: CLIENT_MARKS[client] }}
    />
  );
}

/** What marks an agent beside its name: the tool it runs in, or the plain agent mark when that's not known. */
export function AgentMark({ client, label, className }: { client?: string | null; label: string; className?: string }) {
  if (!isClientMark(client) || client === "mcp") return <AgentGlyph label={label} className={className} />;
  return <ClientLogo client={client} label={`${label} · ${CLIENT_NAMES[client]}`} className={cn("size-3.5 text-foreground", className)} />;
}

/** The same mark as SVG markup, for the floor's name tags (SceneLabel.setAgent). */
export function agentMarkSvg(client: string | null | undefined, size = 10): string {
  if (!isClientMark(client) || client === "mcp") return agentSvg(size);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="currentColor" aria-hidden="true">${CLIENT_MARKS[client]}</svg>`;
}
