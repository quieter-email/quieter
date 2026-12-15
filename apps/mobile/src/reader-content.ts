import { convert } from "html-to-text";

export const readBodyText = ({
  bodyHtml,
  bodyText,
  snippet,
}: {
  bodyHtml?: string;
  bodyText?: string;
  snippet?: string;
}): string =>
  bodyText?.trim() ||
  (bodyHtml
    ? convert(bodyHtml, {
        selectors: [
          { options: { hideLinkHrefIfSameAsText: true }, selector: "a" },
          { format: "skip", selector: "img" },
        ],
        wordwrap: false,
      }).trim()
    : "") ||
  snippet?.trim() ||
  "";
