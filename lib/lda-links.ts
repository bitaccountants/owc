// Links into LDA's website (rebuilt in 2026; the old .php addresses no longer work).

const LDA = "https://lda.gop.pk";

/** LDA's status page loads an application when the number is passed as `app_no`. */
export function ldaStatusUrl(applicationNumber: number | string) {
  return `${LDA}/one-window-status?app_no=${encodeURIComponent(String(applicationNumber))}`;
}

function decodeTwice(value: string) {
  try {
    return atob(atob(decodeURIComponent(value)));
  } catch {
    return "";
  }
}

function downloadUrl(applicationNumber: number | string, path: string) {
  const clean = path.replace(/^\/+/, "").replace(/^test\//i, "").replace(/^DFPS\//i, "");
  const encoded = clean.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `${LDA}/download-reply/letter/${encodeURIComponent(String(applicationNumber))}/${encoded}`;
}

export type LdaLink = { label: string; href?: string };

/**
 * Turns one stored link value into something that can be opened today.
 * Stored values are a mix of three generations:
 *  - a file path such as "2026/February/2119985-2026-20-2-10-35-59.pdf"
 *  - an old "owc_reply_download.php?k=..." address, whose k is the file path encoded twice in base64
 *  - a letter or challan number, or an old generated-letter address, which have no direct address now
 */
export function resolveLdaLink(applicationNumber: number | string, raw: string): LdaLink {
  const value = raw.trim();
  if (/\.(pdf|zip)$/i.test(value) && !value.includes("?")) {
    return { label: value.split("/").pop() ?? value, href: downloadUrl(applicationNumber, value) };
  }
  const legacy = /owc_reply_download\.php\?(.*)$/i.exec(value);
  if (legacy) {
    const path = decodeTwice(new URLSearchParams(legacy[1]).get("k") ?? "");
    if (/\.(pdf|zip)$/i.test(path)) {
      return { label: path.split("/").pop() ?? path, href: downloadUrl(applicationNumber, path) };
    }
  }
  if (/case_letter\.php/i.test(value)) {
    return { label: "Letter (see status page)", href: ldaStatusUrl(applicationNumber) };
  }
  return { label: value };
}
