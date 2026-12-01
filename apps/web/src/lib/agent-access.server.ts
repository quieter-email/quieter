export const prefersMarkdown = (request: Request) =>
  (request.headers.get("accept") ?? "").toLowerCase().includes("text/markdown");
