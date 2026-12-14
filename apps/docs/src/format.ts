import { prefersMarkdown } from "@quieter/env/http";

export const vary = "Accept, Format, X-Format, User-Agent";

const agentReader =
  /\b(?:[\w-]*agent|GPTBot|ChatGPT(?:-User)?|OAI-SearchBot|Claude(?:Bot|-User|-Code|-SearchBot)?|Codex|Perplexity(?:Bot|-User)|Gemini(?:-CLI)?|Cursor(?:Bot)?|OpenCode|Cline|Aider)\b/iu;

export const wantsMarkdown = (request: Request): boolean => {
  const { headers } = request;
  for (const value of [
    new URL(request.url).searchParams.get("format"),
    headers.get("format"),
    headers.get("x-format"),
  ]) {
    const format = value?.trim().toLowerCase();
    if (
      format === "markdown" ||
      format === "md" ||
      format === "text/markdown"
    ) {
      return true;
    }
    if (format === "html" || format === "text/html") {
      return false;
    }
  }

  const accept = headers.get("accept")?.toLowerCase() ?? "";
  if (accept.includes("text/markdown")) {
    return prefersMarkdown(request);
  }
  const userAgent = headers.get("user-agent") ?? "";
  if (agentReader.test(userAgent)) {
    return true;
  }
  return (
    (!accept || accept === "*/*" || accept === "text/*") &&
    /\b(?:curl|wget)\b/iu.test(userAgent)
  );
};
